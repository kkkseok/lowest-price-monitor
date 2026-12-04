'use client';

import { useCompany } from '@/components/RoleProvider';

import { useState, useEffect, useMemo } from 'react';
import { useProductList } from '@/hooks/useProductList';
import {
  useUrlState,
  stringCodec,
  stringSetCodec,
  enumCodec,
} from '@/hooks/useUrlState';
import DateRangePicker from '@/components/DateRangePicker';
import BrandFilter from '@/components/BrandFilter';
import {
  exportToExcel,
  exportWideToExcel,
  previewSheet,
  sortExportRows,
  type WideCell,
} from '@/lib/export';
import { useChannels } from '@/hooks/useChannels';
import { visibleChannels } from '@/lib/channel-utils';
import { chunkArray } from '@/lib/query-chunk';
import { useToast } from '@/components/Toast';
import {
  dateKeyKST,
  daysAgoKeyKST,
  monthsAgoKeyKST,
  startOfMonthKeyKST,
} from '@/lib/date-utils';
import {
  EXPORT_IDS_PER_REQUEST,
  EXPORT_PAGE_MAX,
  type ExportRequest,
  type ExportRow,
  type ProductIdsResponse,
} from '@/types/database';

/** 미리보기에서 오른쪽 채널을 볼 때도 어느 상품 줄인지 보이게 상품명 열만 고정 */
const STICKY_NAME_HEAD = 'sticky left-0 z-10 bg-gray-50 shadow-[1px_0_0_0_#e5e7eb]';
const STICKY_NAME_CELL = 'sticky left-0 bg-white shadow-[1px_0_0_0_#e5e7eb]';

/** 회사마다 상품이 달라 마지막 선택도 회사별로 — 다른 회사 상품이 선택 목록에 남지 않게 */
const storageKey = (company: string) => `export:lastSelectedIds:${company}`;
// 마지막 범위(전체/직접 선택) — 선택 목록만 저장하면 '전체'로 받은 뒤에도 다시 열 때 직접 선택으로 돌아간다
const scopeKey = (company: string) => `export:lastScope:${company}`;
const LIST_PAGE_SIZE = 50;
/** 이 수를 넘는 선택은 칩 대신 개수 요약만 표시 (이름을 모두 들고 있지 않음) */
const CHIP_DISPLAY_LIMIT = 50;
/** 원본(raw) 모드 조회 가능 개월 수 — 서버(api/export)와 일치 */
const RAW_RETENTION_MONTHS = 6;
/**
 * 한 번에 받는 총 행 상한 — 브라우저에서 xlsx를 만드는 메모리·시간 한계.
 * 넘으면 받기 전에 기간·상품을 좁히라고 안내한다
 */
const EXPORT_MAX_ROWS = 300_000;
/** 미리보기 줄 수와, 그 줄을 채우려고 받는 기록 수 (채널별 가격표는 채널 수만큼 기록이 한 줄로 합쳐진다) */
const PREVIEW_LINES = 20;
const PREVIEW_FETCH = 300;

/** 미리보기용 API 첫 페이지 — 표 모양은 채널 목록이 바뀌어도 맞게 렌더 때 만든다 */
type PreviewPage = { rows: ExportRow[]; full: boolean };

type ActiveFilter = 'all' | 'active' | 'inactive';
// daily = 채널별 가격표(일별 최저가를 날짜·상품당 1행으로 펼침, 기본) / raw = 원본 기록(수집 1번당 1행)
type ExportMode = 'raw' | 'daily';
const ACTIVE_CODEC = enumCodec<ActiveFilter>(['all', 'active', 'inactive'], 'all');
const MODE_CODEC = enumCodec<ExportMode>(['raw', 'daily'], 'daily');
const MODE_LABELS: Record<ExportMode, string> = { daily: '채널별 가격표', raw: '원본 기록' };

// 날짜는 모두 KST 기준 — toISOString()은 UTC라 KST 00~09시에 '오늘'이 전날로 잡힌다
function todayISO() {
  return dateKeyKST();
}

function daysAgoISO(days: number) {
  return daysAgoKeyKST(days);
}

function startOfMonthISO() {
  return startOfMonthKeyKST();
}

function rawCutoffISO() {
  return monthsAgoKeyKST(RAW_RETENTION_MONTHS);
}

/** 선택 상태 — id → 상품명(모르면 null). 이름은 칩 표시용으로만 쓴다 */
type SelectionMap = Map<string, string | null>;

function loadSavedSelection(company: string): SelectionMap {
  try {
    const saved = localStorage.getItem(storageKey(company));
    if (!saved) return new Map();
    const parsed = JSON.parse(saved) as Array<string | { id: string; name?: string | null }>;
    const map: SelectionMap = new Map();
    for (const item of parsed) {
      // 구버전 포맷(string[]) 호환
      if (typeof item === 'string') map.set(item, null);
      else if (item && typeof item.id === 'string') map.set(item.id, item.name ?? null);
    }
    return map;
  } catch {
    return new Map();
  }
}

export default function ExportPage() {
  const company = useCompany();
  const toast = useToast();
  const [startDate, setStartDate] = useState(() => daysAgoISO(29));
  const [endDate, setEndDate] = useState(todayISO);
  const [selected, setSelected] = useState<SelectionMap>(new Map());
  const [hydrated, setHydrated] = useState(false);

  // 하단 고정 다운로드 바가 Tab으로 이동한 입력칸을 가리지 않게 — 이 화면에서만 스크롤 여백
  useEffect(() => {
    const root = document.documentElement;
    const prev = root.style.scrollPaddingBottom;
    root.style.scrollPaddingBottom = '6rem';
    return () => {
      root.style.scrollPaddingBottom = prev;
    };
  }, []);
  const [downloading, setDownloading] = useState(false);
  // 페이지 단위로 받는 동안 받은 행 수 — 대량 다운로드가 멈춘 것처럼 보이지 않게
  const [downloadedRows, setDownloadedRows] = useState<number | null>(null);
  const [bulkSelecting, setBulkSelecting] = useState(false);
  // 예전에는 "선택 0개 = 전체"라는 숨은 규칙이라 체크를 다 풀면 오히려 전부 받아졌다 — 범위를 명시한다
  const [scope, setScope] = useState<'all' | 'pick'>('all');

  const [search, setSearchRaw] = useUrlState('q', '', stringCodec);
  const [activeFilter, setActiveFilterRaw] = useUrlState<ActiveFilter>(
    'status',
    'all',
    ACTIVE_CODEC
  );
  const [brandSelection, setBrandSelectionRaw] = useUrlState(
    'brand',
    new Set<string>(),
    stringSetCodec
  );
  const [mode, setMode] = useUrlState<ExportMode>('mode', 'daily', MODE_CODEC);
  const { channels: registry } = useChannels();
  const channelNames = visibleChannels(registry ?? []).map((c) => c.name);
  const [listPage, setListPage] = useState(1);

  const setSearch = (v: string) => {
    setSearchRaw(v);
    setListPage(1);
  };
  const setActiveFilter = (v: ActiveFilter) => {
    setActiveFilterRaw(v);
    setListPage(1);
  };
  const setBrandSelection = (next: Set<string> | ((prev: Set<string>) => Set<string>)) => {
    setBrandSelectionRaw(next);
    setListPage(1);
  };

  const brandIdsArr = useMemo(() => [...brandSelection].sort(), [brandSelection]);
  // 상품 선택 리스트 — 서버 검색 + 페이지. facets는 BrandFilter 카운트용
  const {
    items: products,
    total: productTotal,
    facets,
    loading: productsLoading,
    error: productsError,
    refetch: refetchProducts,
    searchPending: productsSearchPending,
  } = useProductList({
    page: listPage,
    pageSize: LIST_PAGE_SIZE,
    q: search,
    status: activeFilter,
    brandIds: brandIdsArr,
    includeFacets: true,
  });

  // localStorage에서 마지막 선택 복원 — 서버 렌더에는 localStorage가 없어 초기값으로 읽으면
  // hydration이 어긋난다. 마운트 후 1회 외부 저장소와 맞추는 것이라 effect 안 setState가 맞다
  useEffect(() => {
    const saved = loadSavedSelection(company);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSelected(saved);
    let savedScope: string | null = null;
    try {
      savedScope = localStorage.getItem(scopeKey(company));
    } catch {}
    if (savedScope === 'pick' || (savedScope === null && saved.size > 0)) setScope('pick');
    setHydrated(true);
  }, [company]);

  // 선택이 바뀔 때마다 저장 ({id, name} 쌍 — 전체 목록 없이도 칩 이름 복원)
  useEffect(() => {
    if (!hydrated) return;
    try {
      const entries = Array.from(selected.entries()).map(([id, name]) => ({ id, name }));
      localStorage.setItem(storageKey(company), JSON.stringify(entries));
      localStorage.setItem(scopeKey(company), scope);
    } catch {}
  }, [selected, hydrated, company, scope]);

  const selectAll = scope === 'all';
  const rawTooOld = mode === 'raw' && !!startDate && startDate < rawCutoffISO(); // 날짜가 비면 '보관 기간 지남'이 아니라 날짜 입력 안내만

  const toggleProduct = (id: string, name: string | null) => {
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(id)) next.delete(id);
      else next.set(id, name);
      return next;
    });
  };

  /** 현재 필터(검색/상태/브랜드)에 해당하는 전체 id 조회 */
  const fetchFilteredIds = async (statusOverride?: ActiveFilter): Promise<string[] | null> => {
    const params = new URLSearchParams();
    if (statusOverride === undefined) {
      if (search.trim()) params.set('q', search.trim());
      if (activeFilter !== 'all') params.set('status', activeFilter);
      if (brandIdsArr.length > 0) params.set('brand_ids', brandIdsArr.join(','));
    } else if (statusOverride !== 'all') {
      params.set('status', statusOverride);
    }
    const res = await fetch(`/api/products/ids?${params.toString()}`);
    if (!res.ok) return null;
    const body = (await res.json()) as ProductIdsResponse;
    return body.ids;
  };

  const runBulkSelect = async (fn: () => Promise<void>) => {
    setBulkSelecting(true);
    try {
      await fn();
    } catch {
      toast.error('선택하지 못했어요. 잠시 후 다시 시도해 주세요.');
    } finally {
      setBulkSelecting(false);
    }
  };

  const selectFilteredAll = () =>
    runBulkSelect(async () => {
      const ids = await fetchFilteredIds();
      if (!ids) {
        toast.error('검색 결과를 불러오지 못해 선택하지 못했어요. 다시 시도해 주세요.');
        return;
      }
      setSelected((prev) => {
        const next = new Map(prev);
        const nameById = new Map(products.map((p) => [p.id, p.name]));
        ids.forEach((id) => {
          if (!next.has(id)) next.set(id, nameById.get(id) ?? null);
        });
        return next;
      });
    });

  const deselectFilteredAll = () =>
    runBulkSelect(async () => {
      const ids = await fetchFilteredIds();
      if (!ids) {
        toast.error('검색 결과를 불러오지 못해 해제하지 못했어요. 다시 시도해 주세요.');
        return;
      }
      setSelected((prev) => {
        const next = new Map(prev);
        ids.forEach((id) => next.delete(id));
        return next;
      });
    });

  const selectActiveOnly = () =>
    runBulkSelect(async () => {
      const ids = await fetchFilteredIds('active');
      if (!ids) {
        toast.error('활성 상품 목록을 불러오지 못했어요. 다시 시도해 주세요.');
        return;
      }
      setSelected(new Map(ids.map((id) => [id, null])));
    });

  const clearSelection = () => setSelected(new Map());

  const buildRequest = (countOnly: boolean): ExportRequest => ({
    start_date: startDate,
    end_date: endDate,
    mode,
    count_only: countOnly,
    ...(selectAll ? {} : { product_ids: Array.from(selected.keys()) }),
  });

  // 예상 행 수 — 필터 변경 후 디바운스로 count_only 호출.
  // 결과를 요청 객체와 함께 저장해 "지금 조건의 결과인지"로 로딩·표시를 파생한다 —
  // 조건이 바뀌면 옛 결과는 자동으로 무효가 되고, effect 안에서 상태를 초기화할 필요가 없다
  // 날짜 칸을 비우면 서버가 요청을 거절한다 — 미리보기·내려받기를 막고 날짜 칸에서 바로 알린다
  const noDates = !startDate || !endDate;
  const estEnabled = hydrated && !noDates && !rawTooOld && !(scope === 'pick' && selected.size === 0);
  const estRequest = useMemo<ExportRequest>(
    () => ({
      start_date: startDate,
      end_date: endDate,
      mode,
      count_only: true,
      ...(selectAll ? {} : { product_ids: Array.from(selected.keys()) }),
    }),
    [startDate, endDate, mode, selectAll, selected]
  );
  const [est, setEst] = useState<{
    req: ExportRequest;
    count: number | null;
    failed: boolean;
    preview: PreviewPage | null;
  } | null>(null);
  const estCurrent = est && est.req === estRequest ? est : null;
  const estLoading = estEnabled && !estCurrent;
  const estCount = estEnabled ? (estCurrent?.count ?? null) : null;
  // 예상 행 수 조회 실패를 "-"(값 없음)와 구분 — 실패를 빈 값처럼 보이게 하지 않는다
  const estFailed = estEnabled && !!estCurrent?.failed;
  const previewPage = estEnabled ? (estCurrent?.preview ?? null) : null;
  const previewFailed = estEnabled && !!estCurrent && !estCurrent.preview;
  const preview = previewPage
    ? previewSheet(previewPage.rows, mode, channelNames, previewPage.full, PREVIEW_LINES, company)
    : null;

  useEffect(() => {
    if (!estEnabled) return;
    // clearTimeout은 이미 출발한 요청을 못 멈춘다 — 늦게 온 옛 응답이 새 예상치를 덮지 않게
    // 정리 시 요청을 끊고 결과도 버린다
    let active = true;
    const controller = new AbortController();
    const handle = window.setTimeout(async () => {
      const post = (req: ExportRequest) =>
        fetch('/api/export', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(req),
          signal: controller.signal,
        });
      // 개수와 미리보기를 함께 묻는다. 미리보기는 내려받기의 첫 요청과 같은 조건(첫 상품 묶음·첫 페이지)
      const countTask = (async () => {
        try {
          const res = await post(estRequest);
          if (!res.ok) return { count: null, failed: true };
          const body = (await res.json()) as { rawCount: number };
          return { count: body.rawCount ?? 0, failed: false };
        } catch {
          return { count: null, failed: true };
        }
      })();
      const previewTask = (async (): Promise<PreviewPage | null> => {
        try {
          const ids = estRequest.product_ids
            ? [...estRequest.product_ids].sort().slice(0, EXPORT_IDS_PER_REQUEST)
            : undefined;
          const res = await post({ ...estRequest, count_only: false, product_ids: ids, offset: 0, limit: PREVIEW_FETCH });
          if (!res.ok) return null;
          const page = (await res.json()) as ExportRow[];
          return { rows: page, full: page.length === PREVIEW_FETCH };
        } catch {
          return null;
        }
      })();
      const [result, previewResult] = await Promise.all([countTask, previewTask]);
      if (active) setEst({ req: estRequest, ...result, preview: previewResult });
    }, 500);
    return () => {
      active = false;
      controller.abort();
      window.clearTimeout(handle);
    };
  }, [estEnabled, estRequest]);

  /**
   * 응답 한도(4.5MB) 때문에 API는 페이지로만 내려준다. 선택 상품은 요청당 상한 개수로 묶고,
   * 묶음마다 마지막 페이지(limit보다 짧은 응답)까지 이어 받는다.
   */
  const fetchData = async (onProgress: (rows: number) => void): Promise<ExportRow[]> => {
    const base = buildRequest(false);
    const groups: Array<string[] | undefined> = base.product_ids
      ? chunkArray([...base.product_ids].sort(), EXPORT_IDS_PER_REQUEST)
      : [undefined];
    const acc: ExportRow[] = [];
    for (const ids of groups) {
      for (let offset = 0; ; offset += EXPORT_PAGE_MAX) {
        const req: ExportRequest = { ...base, product_ids: ids, offset, limit: EXPORT_PAGE_MAX };
        const res = await fetch('/api/export', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(req),
        });
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.error || '내보낼 가격 기록을 불러오지 못했어요');
        }
        const page = (await res.json()) as ExportRow[];
        acc.push(...page);
        onProgress(acc.length);
        if (acc.length > EXPORT_MAX_ROWS) {
          throw new Error(
            `${EXPORT_MAX_ROWS.toLocaleString('ko-KR')}행을 넘어 멈췄어요`
          );
        }
        if (page.length < EXPORT_PAGE_MAX) break;
      }
    }
    return sortExportRows(acc);
  };

  const runDownload = async () => {
    if (estCount !== null && estCount > EXPORT_MAX_ROWS) {
      toast.error(
        `예상 ${estCount.toLocaleString('ko-KR')}행이라 한 번에 받을 수 있는 ${EXPORT_MAX_ROWS.toLocaleString('ko-KR')}행을 넘어요. 기간이나 상품을 좁히거나 채널별 가격표를 골라 주세요.`
      );
      return;
    }
    setDownloading(true);
    setDownloadedRows(0);
    try {
      const data = await fetchData(setDownloadedRows);
      if (data.length === 0) {
        toast.show('이 기간에 수집한 가격이 없어요.', 'info');
        return;
      }
      const name = `최저가_${startDate}_${endDate}`;
      const lines =
        mode === 'daily'
          ? await exportWideToExcel(data, channelNames, name, company)
          : (await exportToExcel(data, `${name}_원본기록`, company), data.length);
      toast.success(`${lines.toLocaleString('ko-KR')}줄을 내려받았어요`);
    } catch (err) {
      toast.error(
        `내려받지 못했어요: ${err instanceof Error ? err.message : '알 수 없는 오류'}. 기간을 줄이거나 채널별 가격표로 다시 시도해 주세요.`
      );
    } finally {
      setDownloading(false);
      setDownloadedRows(null);
    }
  };

  // 오늘을 포함해 N일 — 시작일은 N-1일 전
  const presets: { label: string; apply: () => void }[] = [
    { label: '오늘', apply: () => { setStartDate(todayISO()); setEndDate(todayISO()); } },
    { label: '최근 7일', apply: () => { setStartDate(daysAgoISO(6)); setEndDate(todayISO()); } },
    { label: '최근 30일', apply: () => { setStartDate(daysAgoISO(29)); setEndDate(todayISO()); } },
    { label: '최근 90일', apply: () => { setStartDate(daysAgoISO(89)); setEndDate(todayISO()); } },
    { label: '이번 달', apply: () => { setStartDate(startOfMonthISO()); setEndDate(todayISO()); } },
  ];

  const selectedProductChips = useMemo(() => {
    if (selectAll || selected.size > CHIP_DISPLAY_LIMIT) return [];
    // 현재 페이지에서 이름을 알게 된 상품은 이름을 채워 넣는다
    const nameById = new Map(products.map((p) => [p.id, p.name]));
    return Array.from(selected.entries()).map(([id, name]) => ({
      id,
      name: name ?? nameById.get(id) ?? '(이름 없는 상품)',
    }));
  }, [selectAll, selected, products]);

  const listTotalPages = Math.max(1, Math.ceil(productTotal / LIST_PAGE_SIZE));
  const noSelection = scope === 'pick' && selected.size === 0;
  const brandCounts = {
    byId: facets?.brands ?? {},
    uncategorized: facets?.uncategorized ?? 0,
  };

  return (
    <div>
      <h1 className="text-2xl font-bold text-gray-900">가격 이력 내보내기</h1>
      <p className="mt-1 mb-6 text-sm text-gray-500">
        기간을 정해 수집 기록을 엑셀로 받아요. 지금 현재가만 필요하면 대시보드의 ‘현재가 엑셀
        내려받기’로 바로 받을 수 있어요.
      </p>

      {/* 기간 선택 */}
      <div className="bg-white rounded-lg shadow-sm border p-6 mb-6">
        <h2 className="text-lg font-semibold text-gray-800 mb-4">기간 선택</h2>
        <div className="flex flex-wrap gap-2 mb-4">
          {presets.map((p) => (
            <button
              key={p.label}
              onClick={p.apply}
              className="px-3 py-1.5 text-sm rounded-full border border-gray-300 hover:bg-gray-100 text-gray-700"
            >
              {p.label}
            </button>
          ))}
        </div>
        <DateRangePicker
          startDate={startDate}
          endDate={endDate}
          onStartDateChange={setStartDate}
          onEndDateChange={setEndDate}
        />
        {noDates && (
          <p role="alert" className="mt-2 text-sm text-amber-700">
            시작일과 종료일을 모두 골라 주세요.
          </p>
        )}
        {rawTooOld && (
          <div className="mt-3 flex items-center gap-2 text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
            <span>
              모든 수집 기록은 최근 {RAW_RETENTION_MONTHS}개월치만 보관해요. 그보다 오래된 기간은 일별 최저가
              요약으로 받아 주세요.
            </span>
            <button
              onClick={() => setMode('daily')}
              className="shrink-0 px-2 py-1 text-xs border border-amber-300 bg-white rounded hover:bg-amber-100"
            >
              채널별 가격표로 바꾸기
            </button>
          </div>
        )}
      </div>

      {/* 상품 선택 */}
      <div className="bg-white rounded-lg shadow-sm border p-6 mb-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold text-gray-800">상품 선택</h2>
          <span className="text-sm text-gray-500">
            {selectAll ? '전체 상품' : `${selected.size.toLocaleString('ko-KR')}개 선택`}
          </span>
        </div>

        <div className="flex flex-wrap gap-4 mb-4 text-sm" role="radiogroup" aria-label="내보낼 상품 범위">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="radio"
              name="scope"
              checked={scope === 'all'}
              onChange={() => setScope('all')}
            />
            <span>
              <span className="font-medium text-gray-900">전체 상품</span>
              <span className="ml-1 text-gray-500">(활성·비활성 모두)</span>
            </span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="radio"
              name="scope"
              checked={scope === 'pick'}
              onChange={() => setScope('pick')}
            />
            <span className="font-medium text-gray-900">직접 선택</span>
          </label>
        </div>

        {scope === 'pick' && (
        <>

        {/* 검색 + 필터 */}
        <div className="flex flex-wrap gap-2 mb-3 items-center">
          <input
            type="search"
            name="export_q"
            aria-label="내보낼 상품 검색"
            autoComplete="off"
            spellCheck={false}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={company === 'jkm' ? '상품명·자재코드 검색…' : '상품명·사방넷코드·브랜드 검색…'}
            className="flex-1 min-w-[200px] px-3 py-2 border border-gray-300 rounded-md text-sm"
          />
          <div className="flex gap-1" role="group" aria-label="활성 상태">
            {(['all', 'active', 'inactive'] as const).map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={activeFilter === f}
                onClick={() => setActiveFilter(f)}
                className={`px-3 py-2 text-sm rounded-md border ${
                  activeFilter === f
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
                }`}
              >
                {f === 'all' ? '전체' : f === 'active' ? '활성' : '비활성'}
              </button>
            ))}
          </div>
          <BrandFilter
            selected={brandSelection}
            onChange={setBrandSelection}
            counts={brandCounts.byId}
            uncategorizedCount={brandCounts.uncategorized}
          />
        </div>

        {/* 빠른 액션 — 필터 결과 전체는 서버에서 id만 조회 */}
        <div className="flex flex-wrap gap-2 mb-3 text-sm">
          <button
            onClick={selectFilteredAll}
            // 새 결과가 보이기 전에는 잠근다 — 보이는 건수와 실제 선택 범위가 달라지지 않게
            disabled={bulkSelecting || productsLoading || productsSearchPending}
            className="px-2 py-1 text-blue-600 hover:underline disabled:opacity-50"
          >
            검색 결과 {productTotal.toLocaleString('ko-KR')}개 모두 선택
          </button>
          <button
            onClick={deselectFilteredAll}
            disabled={bulkSelecting || productsLoading || productsSearchPending}
            className="px-2 py-1 text-blue-600 hover:underline disabled:opacity-50"
          >
            검색 결과 선택 해제
          </button>
          <button
            onClick={selectActiveOnly}
            disabled={bulkSelecting}
            title="검색·브랜드 조건과 관계없이, 지금 선택을 활성 상품 전체로 바꿔요"
            className="px-2 py-1 text-blue-600 hover:underline disabled:opacity-50"
          >
            전체 활성 상품으로 바꾸기
          </button>
          <button
            onClick={clearSelection}
            disabled={bulkSelecting || selected.size === 0}
            className="px-2 py-1 text-blue-600 hover:underline disabled:opacity-50"
          >
            선택 모두 비우기
          </button>
          {bulkSelecting && <span className="text-gray-400">처리 중…</span>}
        </div>

        {/* 선택된 상품 칩 — 많으면 개수 요약만 */}
        {!selectAll && selected.size > CHIP_DISPLAY_LIMIT && (
          <div className="p-2 mb-3 bg-gray-50 rounded-md text-xs text-gray-600">
            {selected.size.toLocaleString('ko-KR')}개 상품을 선택했어요.
          </div>
        )}
        {selectedProductChips.length > 0 && (
          <div className="flex flex-wrap gap-1.5 p-2 mb-3 bg-gray-50 rounded-md max-h-24 overflow-y-auto">
            {selectedProductChips.map((c) => (
              <span
                key={c.id}
                className="inline-flex items-center gap-1 px-2 py-0.5 bg-white border border-gray-200 rounded-full text-xs text-gray-700"
              >
                {c.name}
                <button
                  type="button"
                  onClick={() => toggleProduct(c.id, null)}
                  className="-my-1 inline-flex w-6 h-6 items-center justify-center rounded-full text-gray-400 hover:text-gray-700"
                  aria-label={`${c.name} 제거`}
                >
                  <span aria-hidden="true">×</span>
                </button>
              </span>
            ))}
          </div>
        )}

        {/* 상품 리스트 (서버 페이지) */}
        <div className="border border-gray-200 rounded-md max-h-72 overflow-y-auto divide-y divide-gray-100">
          {productsError ? (
            // 실패 시 이전 목록을 남겨 두면 지금 검색과 다른 상품을 고를 수 있다
            <div role="alert" className="p-4 text-sm text-center text-red-600">
              상품 목록을 불러오지 못했어요.{' '}
              <button type="button" onClick={() => refetchProducts()} className="underline hover:text-red-700">
                다시 시도
              </button>
            </div>
          ) : productsLoading ? (
            <div className="p-4 text-sm text-gray-500 text-center">불러오는 중…</div>
          ) : products.length === 0 ? (
            <div className="p-4 text-sm text-gray-500 text-center">검색 결과가 없어요.</div>
          ) : (
            products.map((product) => {
              const checked = selectAll || selected.has(product.id);
              return (
                <label
                  key={product.id}
                  className="flex items-center gap-2 px-3 py-2 cursor-pointer hover:bg-gray-50"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleProduct(product.id, product.name)}
                    className="w-4 h-4"
                  />
                  {/* 비슷한 이름의 옵션 상품이 많아 한 줄로 자르면 구분이 안 된다 — 두 줄까지 */}
                  <span className="flex-1 min-w-0 text-sm text-gray-800 line-clamp-2 break-words">
                    {product.brand_name && (
                      <span className="text-xs font-semibold text-purple-700" translate="no">
                        {product.brand_name} -{' '}
                      </span>
                    )}
                    {product.name}
                  </span>
                  {/* 이름이 같은 상품을 구분하고, 코드로 검색했을 때 맞는지 바로 보이게 */}
                  {(product.material_code || product.sabangnet_code) && (
                    <span className="shrink-0 text-xs text-gray-500 tabular-nums" translate="no">
                      {product.material_code || product.sabangnet_code}
                    </span>
                  )}
                  {!product.is_active && (
                    <span className="px-1.5 py-0.5 text-xs bg-gray-200 text-gray-600 rounded">
                      비활성
                    </span>
                  )}
                </label>
              );
            })
          )}
        </div>
        {listTotalPages > 1 && (
          <div className="mt-2 flex items-center justify-center gap-3 text-xs text-gray-600">
            <button
              type="button"
              onClick={() => setListPage((p) => Math.max(1, p - 1))}
              disabled={listPage <= 1}
              aria-label="이전 페이지"
              className="px-2 py-1 border border-gray-300 rounded bg-white hover:bg-gray-50 disabled:opacity-40"
            >
              <span aria-hidden="true">← </span>이전
            </button>
            <span className="tabular-nums" aria-live="polite">
              {listPage} / {listTotalPages}
            </span>
            <button
              type="button"
              onClick={() => setListPage((p) => Math.min(listTotalPages, p + 1))}
              disabled={listPage >= listTotalPages}
              aria-label="다음 페이지"
              className="px-2 py-1 border border-gray-300 rounded bg-white hover:bg-gray-50 disabled:opacity-40"
            >
              다음<span aria-hidden="true"> →</span>
            </button>
          </div>
        )}
        {selected.size === 0 && (
          <p className="mt-3 text-sm text-amber-700">상품을 하나 이상 선택해 주세요.</p>
        )}
        </>
        )}
      </div>

      {/* 출력 형식 */}
      <div className="bg-white rounded-lg shadow-sm border p-6 mb-6">
        <h2 className="text-lg font-semibold text-gray-800 mb-3">출력 형식</h2>
        <div className="space-y-2">
          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="radio"
              name="mode"
              checked={mode === 'daily'}
              onChange={() => setMode('daily')}
              className="mt-1"
            />
            <div>
              <div className="text-sm font-medium text-gray-900">
                {MODE_LABELS.daily} (날짜·상품당 1행)
              </div>
              <div className="text-xs text-gray-500">
                채널마다 한 열에 그날 가장 낮은 가격을 담아요. 그날 마지막 확인 때 품절이었으면 가격 옆에 &lsquo;품절&rsquo;이 붙어요. 쿠팡이 맨 앞이고, 기간 제한 없이 받을 수 있어요.
              </div>
            </div>
          </label>
          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="radio"
              name="mode"
              checked={mode === 'raw'}
              onChange={() => setMode('raw')}
              className="mt-1"
            />
            <div>
              <div className="text-sm font-medium text-gray-900">
                {MODE_LABELS.raw} (수집 1번당 1행)
              </div>
              <div className="text-xs text-gray-500">
                기간 안에 수집한 가격과 판매 상태를 빠짐없이 그대로 담아요. 최근{' '}
                {RAW_RETENTION_MONTHS}개월 안의 기간만 받을 수 있어요.
              </div>
            </div>
          </label>
        </div>
      </div>

      {/* 미리보기 — 받을 파일과 같은 열·같은 표시로 앞부분만 */}
      <div className="bg-white rounded-lg shadow-sm border p-6 mb-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
          <h2 className="text-lg font-semibold text-gray-800">미리보기</h2>
          <span className="text-xs text-gray-500">
            선택한 조건의 예시 최대 {PREVIEW_LINES}줄이에요. 줄 순서는 실제 파일과 다를 수 있어요.
          </span>
        </div>
        {rawTooOld || noSelection || noDates ? (
          <p className="text-sm text-gray-400">조건을 고르면 여기에 보여 줘요.</p>
        ) : estLoading ? (
          <p className="text-sm text-gray-400">불러오는 중…</p>
        ) : previewFailed ? (
          <p className="text-sm text-amber-700">미리보기를 불러오지 못했어요. 내려받기는 그대로 할 수 있어요.</p>
        ) : !preview || preview.rows.length === 0 ? (
          <p className="text-sm text-gray-500">이 기간에 수집한 가격이 없어요.</p>
        ) : (
          <div className="overflow-x-auto border border-gray-200 rounded-md">
            <table className="min-w-full text-xs">
              <thead className="bg-gray-50 text-gray-600">
                <tr>
                  {preview.header.map((h, i) => (
                    <th
                      key={i}
                      scope="col"
                      className={`px-2 py-1.5 text-left font-medium whitespace-nowrap ${h === '상품명' ? STICKY_NAME_HEAD : ''}`}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-gray-800">
                {preview.rows.map((r, ri) => (
                  <tr key={ri}>
                    {r.map((c, ci) => (
                      <td
                        key={ci}
                        className={`px-2 py-1 whitespace-nowrap ${
                          typeof c === 'string' ? '' : 'text-right tabular-nums'
                        } ${preview.header[ci] === '상품명' ? `max-w-[20rem] truncate ${STICKY_NAME_CELL}` : ''}`}
                        title={preview.header[ci] === '상품명' && typeof c === 'string' ? c : undefined}
                      >
                        {previewCell(c)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 다운로드 요약 바 — 설정이 페이지 위쪽에 흩어져 있어, 무엇을 받게 되는지와 버튼을
          스크롤 위치와 무관하게 한곳에서 보이게 하단에 고정한다 */}
      <div className="sticky bottom-0 z-20 -mx-3 sm:-mx-4 mt-6 border-t border-gray-200 bg-white/95 backdrop-blur px-3 sm:px-4 py-3 shadow-[0_-2px_8px_rgba(0,0,0,0.04)]">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <dl className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-gray-700 flex-1 min-w-0">
            <SummaryItem label="기간" value={`${startDate} ~ ${endDate}`} />
            <SummaryItem
              label="상품"
              value={selectAll ? '전체 상품' : `${selected.size.toLocaleString('ko-KR')}개`}
            />
            <SummaryItem label="형식" value={MODE_LABELS[mode]} />
            <div className="flex items-baseline gap-1.5" aria-live="polite">
              {/* 채널별 가격표는 가격 여러 건이 한 줄로 합쳐져, 줄 수 대신 담길 가격 수를 보여 준다 */}
              <dt className="text-xs text-gray-500">{mode === 'daily' ? '담길 기록(품절 포함)' : '예상'}</dt>
              <dd>
                {rawTooOld ? (
                  <span className="text-amber-700">보관 기간이 지났어요. 채널별 가격표를 골라 주세요</span>
                ) : estLoading ? (
                  <span className="text-gray-400">계산 중…</span>
                ) : estFailed ? (
                  <span className="text-amber-700">계산하지 못했어요. 내려받기는 그대로 할 수 있어요</span>
                ) : estCount === null ? (
                  <span className="text-gray-400">-</span>
                ) : (
                  <>
                    <strong className="tabular-nums">{estCount.toLocaleString('ko-KR')}</strong>
                    {mode === 'daily' ? '건' : '행'}
                    {estCount > EXPORT_MAX_ROWS ? (
                      <span className="ml-2 text-red-700 text-xs">
                        한 번에 받을 수 있는 {EXPORT_MAX_ROWS.toLocaleString('ko-KR')}
                        {mode === 'daily' ? '건' : '행'}을 넘어요. 기간이나 상품을 좁혀 주세요
                      </span>
                    ) : mode === 'raw' && estCount > 50000 && (
                      <span className="ml-2 text-amber-700 text-xs">
                        행이 많아 엑셀에서 열 때 느릴 수 있어요
                      </span>
                    )}
                  </>
                )}
              </dd>
            </div>
          </dl>
          <button
            type="button"
            onClick={runDownload}
            // 일괄 선택이 끝나기 전에는 잠근다 — 이전 선택 범위로 파일이 만들어지지 않게
            disabled={downloading || bulkSelecting || noDates || noSelection || rawTooOld || estCount === 0}
            className="shrink-0 px-6 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:opacity-50"
          >
            {downloading
              ? downloadedRows
                ? `받는 중… ${downloadedRows.toLocaleString('ko-KR')}행`
                : '처리 중…'
              : '엑셀 내려받기'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** 엑셀 칸 표시 형식과 같은 글자 — 숫자는 천 단위 쉼표, 품절이면 뒤에 '품절' */
function previewCell(c: string | number | WideCell): string {
  if (typeof c === 'string') return c;
  if (typeof c === 'number') return c.toLocaleString('ko-KR');
  if (c.price === null) return '품절';
  return `${c.price.toLocaleString('ko-KR')}${c.soldOut ? ' 품절' : ''}`;
}

function SummaryItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline gap-1.5 min-w-0">
      <dt className="text-xs text-gray-500 shrink-0">{label}</dt>
      <dd className="font-medium text-gray-900 truncate">{value}</dd>
    </div>
  );
}
