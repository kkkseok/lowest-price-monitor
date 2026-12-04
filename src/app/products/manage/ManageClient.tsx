'use client';

import { invalidateDashboard } from '@/hooks/useDashboard';
import { useState, useMemo, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import Pagination from '@/components/Pagination';
import dynamic from 'next/dynamic';
import { useProductList } from '@/hooks/useProductList';
import { useBrands } from '@/hooks/useBrands';
import {
  useUrlState,
  stringCodec,
  stringSetCodec,
  enumCodec,
} from '@/hooks/useUrlState';
import Modal from '@/components/Modal';
import SearchInput from '@/components/SearchInput';
import BrandFilter, { UNCATEGORIZED_BRAND_ID } from '@/components/BrandFilter';
import ActiveFilterChips from '@/components/ActiveFilterChips';
import { ProductRowSkeleton } from '@/components/Skeleton';
import { useToast } from '@/components/Toast';
import type {
  Product,
  ChannelInfo,
  CreateProductInput,
  ProductIdsResponse,
  ProductOpsFilter,
} from '@/types/database';
import { isProductOpsFilter } from '@/types/database';
import UrlCoverage from '@/components/UrlCoverage';
import { useCompany } from '@/components/RoleProvider';
import ProductSidePanel from '@/components/ProductSidePanel';
import { useChannels } from '@/hooks/useChannels';
import { visibleChannels } from '@/lib/channel-utils';
import { dateKeyKST } from '@/lib/date-utils';
import { detailHref, parseBack } from '@/lib/back-link';
import { useHereHref } from '@/hooks/useHereHref';

// SheetJS를 포함한 무거운 모달은 사용자가 "Excel 일괄 등록" 버튼을 눌러
// open=true가 될 때까지 코드 다운로드를 미룬다.
const SoldoutImportModal = dynamic(() => import('@/components/SoldoutImportModal'), { ssr: false });
const CsvImportModal = dynamic(() => import('@/components/CsvImportModal'), {
  ssr: false,
});

type StatusFilter = 'all' | 'active' | 'inactive';
type OpsPreset = ProductOpsFilter;
type SortKey = 'name' | 'created' | 'status';
type SortDir = 'asc' | 'desc';

const STATUS_CODEC = enumCodec<StatusFilter>(['all', 'active', 'inactive'], 'all');
// 정렬·열린 패널도 주소에 남겨, 가격 상세에서 돌아왔을 때 보던 화면이 그대로 복원되게 한다
const SORT_CODEC = enumCodec<SortKey>(['created', 'name', 'status'], 'created');
const DIR_CODEC = enumCodec<SortDir>(['desc', 'asc'], 'desc');
const PANEL_CODEC = {
  parse: (raw: string | null): string | null => raw || null,
  format: (v: string | null) => v,
};
// missing:<채널코드>는 채널 수만큼 늘어나 고정 enum으로 못 묶는다 — 형식 검사로 대신
const OPS_CODEC = {
  parse: (raw: string | null): OpsPreset => (isProductOpsFilter(raw) ? raw : 'none'),
  format: (v: OpsPreset) => (v === 'none' ? null : v),
};
// 페이지 번호 URL 동기화 — 1이 기본이라 1일 땐 query에서 제거
const PAGE_CODEC = {
  parse: (raw: string | null) => {
    const n = raw ? parseInt(raw, 10) : 1;
    return Number.isFinite(n) && n >= 1 ? n : 1;
  },
  format: (v: number) => (v <= 1 ? null : String(v)),
};

const PAGE_SIZE = 50;
// 패널을 새 상품 등록으로 열 때의 panelId (상품 id는 uuid라 겹치지 않는다)
const NEW_PRODUCT = 'new';

export default function ManageProductsPage() {
  const toast = useToast();
  const { channels: registry } = useChannels();
  const channels = useMemo(() => visibleChannels(registry ?? []), [registry]);
  const searchParams = useSearchParams();
  const focusId = searchParams.get('id');
  // 상세의 '상품 수정'으로 한 상품만 연 경우, 다시 상세로 갈 때 처음 목록(대시보드 등)으로 돌아가게 넘겨받은 주소
  const backLink = focusId ? parseBack(searchParams.get('back')) : null;
  const passBack = backLink?.href ?? null;

  const [search, setSearchRaw] = useUrlState('q', '', stringCodec);
  const [statusFilter, setStatusFilterRaw] = useUrlState<StatusFilter>(
    'status',
    'all',
    STATUS_CODEC
  );
  const [opsPreset, setOpsPresetRaw] = useUrlState<OpsPreset>('ops', 'none', OPS_CODEC);
  const [brandSelection, setBrandSelectionRaw] = useUrlState(
    'brand',
    new Set<string>(),
    stringSetCodec
  );
  const [page, setPage] = useUrlState('page', 1, PAGE_CODEC);
  const [sortKey, setSortKey] = useUrlState<SortKey>('sort', 'created', SORT_CODEC);
  const [sortDir, setSortDir] = useUrlState<SortDir>('dir', 'desc', DIR_CODEC);
  const [panelId, setPanelId] = useUrlState<string | null>('panel', null, PANEL_CODEC);
  const router = useRouter();
  const here = useHereHref();
  const [selected, setSelected] = useState<Set<string>>(new Set());

  // 필터가 바뀌면 1페이지로 리셋 — 기존 페이지 번호를 유지하면 빈 페이지가 보인다.
  // 선택도 함께 비운다: "필터 결과 모두 선택" 뒤 검색으로 범위를 좁혀도 선택은 그대로라
  // 화면엔 12개만 보이는데 삭제하면 이전 필터의 수천 개가 이력째 지워진다. (페이지 이동은 유지)
  const setSearch = (next: string | ((prev: string) => string)) =>
    guardList(() => {
      setSearchRaw(next);
      setPage(1);
      setSelected(new Set());
    });
  const setStatusFilter = (next: StatusFilter) =>
    guardList(() => {
      setStatusFilterRaw(next);
      setPage(1);
      setSelected(new Set());
    });
  const setOpsPreset = (next: OpsPreset) =>
    guardList(() => {
      setOpsPresetRaw(next);
      setPage(1);
      setSelected(new Set());
    });
  const setBrandSelection = (
    next: Set<string> | ((prev: Set<string>) => Set<string>)
  ) =>
    guardList(() => {
      setBrandSelectionRaw(next);
      setPage(1);
      setSelected(new Set());
    });

  const brandIdsArr = useMemo(() => [...brandSelection].sort(), [brandSelection]);
  const { items, total, facets, loading, error, refetch, searchPending } = useProductList({
    page,
    pageSize: PAGE_SIZE,
    q: search,
    status: statusFilter,
    brandIds: brandIdsArr,
    ops: opsPreset,
    sort: sortKey,
    dir: sortDir,
    includeFacets: true,
  });

  const brands = useBrands();

  const [csvOpen, setCsvOpen] = useState(false);
  // JKM은 품절 목록에서 온 상품 — 자재코드로 구분하고 브랜드·채널 누락은 정리할 일이 아니다
  const isJkm = useCompany() === 'jkm';
  const [soldoutOpen, setSoldoutOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<{
    ids: string[];
    label: string;
  } | null>(null);
  const [actionMenu, setActionMenu] = useState<string | null>(null);

  // 작업 메뉴는 바깥 클릭으로만 닫혀 키보드로는 닫을 수 없었다 — Esc로 닫고 트리거로 포커스 복귀
  useEffect(() => {
    if (!actionMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      const id = actionMenu;
      setActionMenu(null);
      document.querySelector<HTMLButtonElement>(`[data-menu-trigger="${id}"]`)?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [actionMenu]);

  // 상품 상세 → '상품 관리' 진입 시 해당 상품만 보여주는 포커스 모드 (단건 조회)
  const [focusVersion, setFocusVersion] = useState(0);
  // 결과에 요청 키를 붙여 두고 로딩·표시 여부는 렌더에서 계산 — effect 안의 동기 setState를 피한다
  const [focusResult, setFocusResult] = useState<{
    id: string;
    version: number;
    product: Product | null;
  } | null>(null);
  useEffect(() => {
    if (!focusId) return;
    let cancelled = false;
    const done = (product: Product | null) => {
      if (!cancelled) setFocusResult({ id: focusId, version: focusVersion, product });
    };
    fetch(`/api/products/${focusId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => done((data as Product | null) ?? null))
      .catch(() => done(null));
    return () => {
      cancelled = true;
    };
  }, [focusId, focusVersion]);
  // 뮤테이션 후 재조회 중에는 이전 단건을 그대로 보여 깜빡임을 막는다
  const focusedProduct = focusResult?.id === focusId ? focusResult.product : null;
  const focusLoading =
    !!focusId && (focusResult?.id !== focusId || focusResult.version !== focusVersion);

  // 뮤테이션 후 목록 + (포커스 모드면) 단건도 함께 갱신
  const refetchAll = () => {
    refetch();
    invalidateDashboard();
    if (focusId) setFocusVersion((v) => v + 1);
  };

  // 검색/필터/정렬/페이지는 전부 서버에서 처리 — 여기서는 표시할 목록만 결정
  const displayItems = focusId ? (focusedProduct ? [focusedProduct] : []) : items;
  const listLoading = focusId ? focusLoading : loading;
  // 일괄 비활성화·삭제로 지금 쪽이 비면 남은 마지막 쪽으로 — 빈 쪽에 머물면 이전 버튼도 사라진다
  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
  useEffect(() => {
    if (!focusId && !loading && !error && total > 0 && page > lastPage) setPage(lastPage);
  }, [focusId, loading, error, total, page, lastPage, setPage]);
  const panelProduct = panelId ? displayItems.find((p) => p.id === panelId) ?? null : null;

  // 절대값 카운트 (필터와 무관) — products_facets RPC 결과
  const counts = facets?.status ?? { all: total, active: 0, inactive: 0 };
  const opsCounts = facets?.ops ?? { noUrl: 0, partialUrl: 0, noBrand: 0 };
  const brandCounts = {
    byId: facets?.brands ?? {},
    uncategorized: facets?.uncategorized ?? 0,
  };

  // 적용된 필터 요약 — 메모하지 않는다: 해제 버튼이 최신 편집 상태(입력 중 확인)를 봐야 한다
  const activeChips = (() => {
    const items: Array<{
      label: string;
      tone?: 'search' | 'filter' | 'brand';
      onRemove?: () => void;
    }> = [];
    if (search.trim())
      items.push({
        label: `검색: "${search.trim()}"`,
        tone: 'search',
        onRemove: () => setSearch(''),
      });
    if (statusFilter !== 'all')
      items.push({
        label: statusFilter === 'active' ? '활성만' : '비활성만',
        tone: 'filter',
        onRemove: () => setStatusFilter('all'),
      });
    if (opsPreset !== 'none') {
      const baseLabels: Record<string, string> = {
        noUrl: 'URL 미등록',
        partialUrl: 'URL 일부 누락',
        noBrand: '브랜드 미분류',
      };
      const missingCode = opsPreset.startsWith('missing:') ? opsPreset.slice('missing:'.length) : null;
      const label = missingCode
        ? `${channels.find((c) => c.code === missingCode)?.name ?? missingCode} URL 없음`
        : baseLabels[opsPreset] ?? opsPreset;
      items.push({
        label,
        tone: 'filter',
        onRemove: () => setOpsPreset('none'),
      });
    }
    if (brandSelection.size > 0) {
      const idToName = new Map(brands.map((b) => [b.id, b.name]));
      for (const id of brandSelection) {
        const name = id === UNCATEGORIZED_BRAND_ID ? '미분류' : idToName.get(id) ?? '브랜드';
        items.push({
          label: `브랜드: ${name}`,
          tone: 'brand',
          onRemove: () =>
            setBrandSelection((prev) => {
              const next = new Set(prev);
              next.delete(id);
              return next;
            }),
        });
      }
    }
    return items;
  })();

  // 확인 한 번에 전부 — 개별 setter를 이어 부르면 확인이 마지막 것만 남는다
  const clearAllFilters = () =>
    guardList(() => {
      setSearchRaw('');
      setStatusFilterRaw('all');
      setOpsPresetRaw('none');
      setBrandSelectionRaw(new Set());
      setPage(1);
      setSelected(new Set());
    });

  const allVisibleSelected =
    displayItems.length > 0 && displayItems.every((p) => selected.has(p.id));

  // 헤더 체크박스는 "현재 페이지"만 선택/해제 — 선택 Set은 페이지 이동에도 유지된다
  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelected((prev) => {
        const next = new Set(prev);
        displayItems.forEach((p) => next.delete(p.id));
        return next;
      });
    } else {
      setSelected((prev) => {
        const next = new Set(prev);
        displayItems.forEach((p) => next.add(p.id));
        return next;
      });
    }
  };

  // 필터 결과 전체(모든 페이지) 선택 — 서버에서 id만 받아온다
  const [selectingAll, setSelectingAll] = useState(false);
  // 응답이 오기 전에 검색·필터가 바뀌면 그 응답은 버린다 — 화면에 없는 상품이 일괄 작업 대상에 들어가지 않게
  const filterKey = JSON.stringify([search.trim(), statusFilter, brandIdsArr, opsPreset]);
  const filterKeyRef = useRef(filterKey);
  useEffect(() => {
    filterKeyRef.current = filterKey;
  }, [filterKey]);
  const selectAllFiltered = async () => {
    const startedKey = filterKey;
    setSelectingAll(true);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('q', search.trim());
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (brandIdsArr.length > 0) params.set('brand_ids', brandIdsArr.join(','));
      if (opsPreset !== 'none') params.set('ops', opsPreset);
      const res = await fetch(`/api/products/ids?${params.toString()}`);
      if (!res.ok) {
        toast.error('필터 결과를 모두 선택하지 못했어요. 다시 시도해 주세요.');
        return;
      }
      const body = (await res.json()) as ProductIdsResponse;
      if (filterKeyRef.current !== startedKey) return;
      setSelected(new Set(body.ids));
    } catch {
      toast.error('필터 결과를 모두 선택하지 못했어요. 다시 시도해 주세요.');
    } finally {
      setSelectingAll(false);
    }
  };

  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSort = (key: SortKey) =>
    guardList(() => {
      if (sortKey === key) {
        setSortDir(sortDir === 'asc' ? 'desc' : 'asc');
      } else {
        setSortKey(key);
        setSortDir(key === 'name' ? 'asc' : 'desc');
      }
      setPage(1);
    });

  // 같은 상품을 다시 누르면 닫는다
  const togglePanel = (id: string) => goPanel(panelId === id ? null : id);

  const handleCreate = async (data: CreateProductInput) => {
    const res = await fetch('/api/products', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error || '상품을 등록하지 못했어요.');
      return false;
    }
    toast.success(`"${data.name}" 등록했어요. 가격은 다음 정기 수집 때 채워져요.`);
    setPanelDirty(false);
    refetchAll();
    return true;
  };

  const handleUpdate = async (id: string, data: CreateProductInput) => {
    const res = await fetch(`/api/products/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error || '변경 사항을 저장하지 못했어요.');
      return;
    }
    toast.success(`"${data.name}" 저장했어요.`);
    setPanelDirty(false);
    refetchAll();
  };

  const handleToggleActive = async (id: string) => {
    setActionMenu(null);
    const res = await fetch(`/api/products/${id}/toggle`, { method: 'PATCH' });
    if (!res.ok) {
      toast.error('활성/비활성을 바꾸지 못했어요. 다시 시도해 주세요.');
      return;
    }
    refetchAll();
  };

  // 진행 중인 일괄 작업 — 요청이 끝나기 전 재클릭으로 같은 요청(특히 DELETE)이 중복 전송되지 않게
  const [pendingAction, setPendingAction] = useState<'delete' | 'activate' | 'deactivate' | null>(
    null
  );

  const handleDelete = async (ids: string[]) => {
    if (pendingAction) return;
    setPendingAction('delete');
    try {
      const res =
        ids.length === 1
          ? await fetch(`/api/products/${ids[0]}`, { method: 'DELETE' })
          : await fetch('/api/products/bulk-action', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ids, action: 'delete' }),
            });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        toast.error(`삭제하지 못했어요. 잠시 후 다시 시도해 주세요. (${body.error ?? res.statusText})`);
        return;
      }
      toast.success(`상품 ${ids.length.toLocaleString('ko-KR')}개를 삭제했어요.`);
      setConfirmDelete(null);
      setSelected(new Set());
      refetchAll();
    } catch {
      toast.error('삭제하지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.');
    } finally {
      setPendingAction(null);
    }
  };

  const handleBulkAction = async (action: 'activate' | 'deactivate') => {
    const ids = [...selected];
    if (ids.length === 0 || pendingAction) return;
    setPendingAction(action);
    try {
      const res = await fetch('/api/products/bulk-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, action }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        toast.error(
          `${action === 'activate' ? '활성화' : '비활성화'}하지 못했어요. 잠시 후 다시 시도해 주세요. (${body.error ?? res.statusText})`
        );
        return;
      }
      toast.success(
        `상품 ${ids.length.toLocaleString('ko-KR')}개를 ${action === 'activate' ? '활성화' : '비활성화'}했어요.`
      );
      setSelected(new Set());
      refetchAll();
    } catch {
      toast.error(`${action === 'activate' ? '활성화' : '비활성화'}하지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.`);
    } finally {
      setPendingAction(null);
    }
  };

  // 버리기를 누르면 실행할 일 — 패널 닫기·전환
  const [confirmDiscard, setConfirmDiscard] = useState<(() => void) | null>(null);

  // 패널에서 입력하던 것을 저장 없이 떠나면 한 번 묻는다
  const [panelDirty, setPanelDirty] = useState(false);
  const goPanel = (next: string | null) => {
    const go = () => {
      setPanelDirty(false);
      setPanelId(next);
    };
    // 지운 상품처럼 패널이 이미 사라졌으면 물을 게 없다
    const panelShown = panelId === NEW_PRODUCT || panelProduct !== null;
    if (panelDirty && panelShown && next !== panelId) setConfirmDiscard(() => go);
    else go();
  };
  // 쪽·검색·필터·정렬이 바뀌면 열린 상품이 목록에서 빠져 패널이 닫힐 수 있다 — 입력 중이면 먼저 묻는다
  function guardList(apply: () => void) {
    // 입력 중인 상품이 목록에서 빠질 수 있을 때만 묻는다. 새 상품 등록 패널은 목록과 무관해 그대로 두고
    // 미저장 상태도 유지한다. 버리기로 했으면 패널도 닫는다(같은 상품이 새 목록에 남아도 입력값이 남지 않게)
    if (panelDirty && panelProduct !== null)
      setConfirmDiscard(() => () => {
        setPanelDirty(false);
        setPanelId(null);
        apply();
      });
    else apply();
  }
  const goPage = (next: number) => guardList(() => setPage(next));
  // 아래쪽 이동은 새 쪽의 첫 상품부터 보이게 목록 위로 올린다 (대시보드와 같은 방식)
  const listTopRef = useRef<HTMLDivElement>(null);
  const goPageFromBottom = (next: number) =>
    guardList(() => {
      setPage(next);
      listTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

  // 입력 중에 메뉴 등 링크로 화면을 떠나면 같은 확인을 띄운다(새로고침·창 닫기는 브라우저 확인)
  useEffect(() => {
    if (!panelDirty) return;
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || a.target === '_blank' || a.origin !== location.origin) return;
      if (a.pathname === location.pathname) return;
      e.preventDefault();
      e.stopPropagation();
      const href = a.pathname + a.search + a.hash;
      setConfirmDiscard(() => () => {
        setPanelDirty(false);
        router.push(href);
      });
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    document.addEventListener('click', onClick, true);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      document.removeEventListener('click', onClick, true);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [panelDirty, router]);

  return (
    <div onClick={() => setActionMenu(null)}>
      <div className="flex items-center justify-between mb-4 sm:mb-6 flex-wrap gap-3">
        <h1 className="text-xl sm:text-2xl font-bold text-gray-900">상품 관리</h1>
        <div className="flex items-center gap-2 w-full sm:w-auto">
          {isJkm ? (
            <button
              onClick={() => setSoldoutOpen(true)}
              className="flex-1 sm:flex-none min-h-9 px-3 py-2 text-sm border border-gray-300 rounded-md hover:bg-gray-50 text-gray-700 whitespace-nowrap"
            >
              품절 목록 업로드
            </button>
          ) : (
            <button
              onClick={() => setCsvOpen(true)}
              className="flex-1 sm:flex-none min-h-9 px-3 py-2 text-sm border border-gray-300 rounded-md hover:bg-gray-50 text-gray-700 whitespace-nowrap"
            >
              엑셀 일괄 등록
            </button>
          )}
          <button
            onClick={() => goPanel(NEW_PRODUCT)}
            className="flex-1 sm:flex-none min-h-9 px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 text-sm whitespace-nowrap"
          >
            + 새 상품 등록
          </button>
        </div>
      </div>

      {/* 포커스 모드: 상품 상세에서 '상품 관리'로 진입한 단일 상품 컨텍스트 */}
      {focusId && (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm">
          <span className="text-blue-800 truncate">
            <span className="font-semibold">
              {focusedProduct?.name ?? '선택한 상품'}
            </span>
            <span className="ml-1 text-blue-600">관리 모드</span>
          </span>
          <span className="shrink-0 flex items-center gap-2">
            {/* 수집 실패·대시보드 등에서 왔으면 보던 목록(검색·필터 그대로)으로 바로 돌아가게 */}
            {backLink && backLink.pathname !== '/products/manage' && (
              <Link
                href={backLink.href}
                className="px-2.5 py-1 text-xs border border-blue-300 bg-white text-blue-700 rounded hover:bg-blue-100"
              >
                ← {backLink.label}
              </Link>
            )}
            <Link
              href="/products/manage"
              className="px-2.5 py-1 text-xs border border-blue-300 bg-white text-blue-700 rounded hover:bg-blue-100"
            >
              전체 상품 보기
            </Link>
          </span>
        </div>
      )}

      {/* 검색 + 필터 + 카운트 (포커스 모드에서는 의미 없으므로 숨김) */}
      {!focusId && (
      <div className="bg-white rounded-lg border border-gray-200 p-3 mb-4 flex flex-wrap items-center gap-3">
        <SearchInput value={search} onChange={setSearch} placeholder={isJkm ? '상품명·자재코드 검색…' : undefined} />
        <div className="flex gap-2">
          <FilterChip
            label="전체"
            count={counts.all}
            active={statusFilter === 'all'}
            onClick={() => setStatusFilter('all')}
          />
          <FilterChip
            label="활성"
            count={counts.active}
            active={statusFilter === 'active'}
            onClick={() => setStatusFilter('active')}
          />
          <FilterChip
            label="비활성"
            count={counts.inactive}
            active={statusFilter === 'inactive'}
            onClick={() => setStatusFilter('inactive')}
          />
        </div>
        {!isJkm && (
        <BrandFilter
          brands={brands}
          selected={brandSelection}
          onChange={setBrandSelection}
          counts={brandCounts.byId}
          uncategorizedCount={brandCounts.uncategorized}
        />
        )}
        {/* 운영 프리셋 — 정리 작업이 필요한 상품을 한 번에 찾기 위한 빠른 칩 */}
        <div className="flex flex-wrap gap-2 ml-auto">
          <OpsChip
            label="URL 미등록"
            count={opsCounts.noUrl}
            active={opsPreset === 'noUrl'}
            onClick={() => setOpsPreset(opsPreset === 'noUrl' ? 'none' : 'noUrl')}
          />
          {!isJkm && (
          <>
          <OpsChip
            label="URL 일부 누락"
            count={opsCounts.partialUrl}
            active={opsPreset === 'partialUrl'}
            onClick={() =>
              setOpsPreset(opsPreset === 'partialUrl' ? 'none' : 'partialUrl')
            }
          />
          <OpsChip
            label="브랜드 미분류"
            count={opsCounts.noBrand}
            active={opsPreset === 'noBrand'}
            onClick={() =>
              setOpsPreset(opsPreset === 'noBrand' ? 'none' : 'noBrand')
            }
          />
          </>
          )}
        </div>
      </div>
      )}

      {!focusId && (
        <ActiveFilterChips
          items={activeChips}
          onClearAll={activeChips.length > 0 ? clearAllFilters : undefined}
          matchedCount={total}
          totalCount={counts.all}
        />
      )}

      {/* 필터 결과가 여러 페이지일 때 전체 선택 진입점 */}
      {!focusId && total > displayItems.length && (
        <div className="mb-3 flex items-center gap-2 text-sm">
          <button
            type="button"
            onClick={selectAllFiltered}
            // 새 결과가 보이기 전에는 잠근다 — 보이는 건수와 실제 선택 범위가 달라지지 않게
            disabled={selectingAll || loading || searchPending}
            className="px-2 py-1 text-blue-600 hover:underline disabled:opacity-50"
          >
            {selectingAll
              ? '선택 중…'
              : `필터 결과 ${total.toLocaleString('ko-KR')}개 모두 선택`}
          </button>
          {selected.size > 0 && (
            <span className="text-gray-500">
              (현재 {selected.size.toLocaleString('ko-KR')}개 선택됨)
            </span>
          )}
        </div>
      )}

      {/* 일괄 작업 바 — 데스크톱: 인라인, 모바일: sticky bottom */}
      {selected.size > 0 && (
        <div className="md:mb-4 fixed md:static bottom-0 left-0 right-0 z-20 md:z-auto p-3 bg-blue-50 border-t md:border md:border-blue-200 border-blue-300 md:rounded-lg shadow-lg md:shadow-none flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm text-blue-800 font-medium">
            {selected.size}개 선택됨
          </span>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => handleBulkAction('activate')}
              disabled={pendingAction !== null}
              className="min-h-9 px-3 py-1.5 text-xs bg-green-600 text-white rounded hover:bg-green-700 disabled:opacity-50"
            >
              {pendingAction === 'activate' ? '활성화 중…' : '활성화'}
            </button>
            <button
              type="button"
              onClick={() => handleBulkAction('deactivate')}
              disabled={pendingAction !== null}
              className="min-h-9 px-3 py-1.5 text-xs bg-gray-500 text-white rounded hover:bg-gray-600 disabled:opacity-50"
            >
              {pendingAction === 'deactivate' ? '비활성화 중…' : '비활성화'}
            </button>
            <button
              onClick={() =>
                setConfirmDelete({
                  ids: [...selected],
                  label: `${selected.size}개 상품`,
                })
              }
              className="min-h-9 px-3 py-1.5 text-xs bg-red-600 text-white rounded hover:bg-red-700"
            >
              삭제
            </button>
            <button
              onClick={() => setSelected(new Set())}
              className="min-h-9 px-3 py-1.5 text-xs border border-gray-300 rounded bg-white hover:bg-gray-50 text-gray-700"
            >
              해제
            </button>
          </div>
        </div>
      )}

      <div ref={listTopRef} className="scroll-mt-4" />
      {/* 위쪽 페이지 이동 — 목록 끝까지 내리지 않고 쪽을 넘기게 (대시보드와 같은 컴포넌트) */}
      {!focusId && !listLoading && !error && total > PAGE_SIZE && (
        <div className="mb-2 flex justify-end">
          <Pagination
            page={page}
            totalPages={Math.ceil(total / PAGE_SIZE)}
            totalItems={total}
            onChange={goPage}
            compact
          />
        </div>
      )}

      {/* 목록 — 모바일 카드 리스트 */}
      <div className="md:hidden mb-20">
        {listLoading && (
          <div className="space-y-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <ProductRowSkeleton key={i} />
            ))}
          </div>
        )}
        {error && <ListError message={error} onRetry={refetchAll} />}
        {!listLoading && !error && displayItems.length === 0 && (
          <div className="bg-white rounded-lg border border-gray-200 text-center py-12 text-gray-400">
            {counts.all === 0
              ? '등록된 상품이 없어요.'
              : '조건에 맞는 상품이 없어요.'}
          </div>
        )}
        {!listLoading && !error && displayItems.length > 0 && (
          <div className="space-y-2">
            {displayItems.map((product) => {
              const isSelected = selected.has(product.id);
              return (
                <ProductCardMobile
                  key={product.id}
                  product={product}
                  channels={channels}
                  isSelected={isSelected}
                  isOpen={panelId === product.id}
                  onToggleSelect={() => toggleSelect(product.id)}
                  onOpen={() => togglePanel(product.id)}
                />
              );
            })}
          </div>
        )}
      </div>

      {/* 목록 — 데스크톱 테이블 */}
      <div className="hidden md:block bg-white rounded-lg shadow-sm border border-gray-200">
        {listLoading && (
          <div className="p-4 space-y-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <ProductRowSkeleton key={i} />
            ))}
          </div>
        )}
        {error && <ListError message={error} onRetry={refetchAll} />}
        {!listLoading && !error && displayItems.length === 0 && (
          <div className="text-center py-12 text-gray-400">
            {counts.all === 0
              ? '등록된 상품이 없어요.'
              : '조건에 맞는 상품이 없어요.'}
          </div>
        )}
        {!listLoading && !error && displayItems.length > 0 && (
          <table className="min-w-full">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                <th className="w-10 px-3 py-2 text-center">
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={toggleSelectAll}
                    aria-label="전체 선택"
                  />
                </th>
                <SortableHeader
                  label="상품명"
                  active={sortKey === 'name'}
                  dir={sortDir}
                  onClick={() => handleSort('name')}
                />
                <th className="px-3 py-2 text-left text-sm font-semibold text-gray-700 whitespace-nowrap">
                  {isJkm ? '자재코드' : '사방넷코드'}
                </th>
                <th className="px-3 py-2 text-left text-sm font-semibold text-gray-700 w-72 whitespace-nowrap">
                  {isJkm ? '등록 채널' : '채널 URL'}
                </th>
                <SortableHeader
                  label="상태"
                  active={sortKey === 'status'}
                  dir={sortDir}
                  onClick={() => handleSort('status')}
                  align="center"
                />
                <SortableHeader
                  label="등록일"
                  active={sortKey === 'created'}
                  dir={sortDir}
                  onClick={() => handleSort('created')}
                  align="center"
                />
                <th scope="col" className="w-12">
                  <span className="sr-only">작업</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {displayItems.map((product) => {
                const isSelected = selected.has(product.id);
                return (
                  <ProductRow
                    key={product.id}
                    product={product}
                    channels={channels}
                    isOpen={panelId === product.id}
                    isSelected={isSelected}
                    onOpen={() => togglePanel(product.id)}
                    onToggleSelect={() => toggleSelect(product.id)}
                    actionMenuOpen={actionMenu === product.id}
                    onActionMenuToggle={(e) => {
                      e.stopPropagation();
                      setActionMenu(actionMenu === product.id ? null : product.id);
                    }}
                    onEdit={() => {
                      setActionMenu(null);
                      goPanel(product.id);
                    }}
                    onToggleActive={() => handleToggleActive(product.id)}
                    onDelete={() =>
                      setConfirmDelete({
                        ids: [product.id],
                        label: product.name,
                      })
                    }
                  />
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {panelProduct && (
        <ProductSidePanel
          product={panelProduct}
          channels={channels}
          focusChannel={searchParams.get('focus') ?? undefined}
          onClose={() => goPanel(null)}
          onSave={(data) => handleUpdate(panelProduct.id, data)}
          onDirtyChange={setPanelDirty}
          onToggleActive={() => handleToggleActive(panelProduct.id)}
          onDelete={() => setConfirmDelete({ ids: [panelProduct.id], label: panelProduct.name })}
          detailHref={detailHref(panelProduct.id, passBack ?? here)}
          onOpenDetail={(e) => {
            if (!panelDirty) return;
            e.preventDefault();
            const href = detailHref(panelProduct.id, passBack ?? here);
            setConfirmDiscard(() => () => {
              setPanelDirty(false);
              router.push(href);
            });
          }}
        />
      )}
      {panelId === NEW_PRODUCT && (
        <ProductSidePanel
          channels={channels}
          onClose={() => goPanel(null)}
          onSave={handleCreate}
          onDirtyChange={setPanelDirty}
        />
      )}

      {/* 페이지네이션 — 서버 페이지 단위 */}
      {!focusId && !listLoading && !error && total > PAGE_SIZE && (
        <div className="mt-4 mb-20 md:mb-4 flex items-center justify-center gap-3 text-sm">
          <button
            type="button"
            onClick={() => goPageFromBottom(Math.max(1, page - 1))}
            disabled={page <= 1}
            className="min-h-9 px-3 py-1.5 border border-gray-300 rounded bg-white text-gray-700 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            ← 이전
          </button>
          <span className="text-gray-600 tabular-nums">
            {page} / {Math.max(1, Math.ceil(total / PAGE_SIZE))} 페이지
            <span className="ml-2 text-gray-400">
              (총 {total.toLocaleString('ko-KR')}개)
            </span>
          </span>
          <button
            type="button"
            onClick={() => goPageFromBottom(page + 1)}
            disabled={page >= Math.ceil(total / PAGE_SIZE)}
            className="min-h-9 px-3 py-1.5 border border-gray-300 rounded bg-white text-gray-700 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            다음 →
          </button>
        </div>
      )}

      {/* 저장 안 한 입력 버리기 확인 */}
      <Modal
        open={confirmDiscard !== null}
        onClose={() => setConfirmDiscard(null)}
        title="저장하지 않고 넘어갈까요?"
        size="sm"
      >
        <div className="space-y-4">
          <p className="text-sm text-gray-700">
            아직 저장하지 않았어요. 넘어가면 입력한 내용이 사라져요.
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmDiscard(null)}
              className="min-h-9 px-3 py-1.5 text-sm border border-gray-300 rounded text-gray-700 hover:bg-gray-50"
            >
              계속 입력
            </button>
            <button
              type="button"
              onClick={() => {
                confirmDiscard?.();
                setConfirmDiscard(null);
              }}
              className="min-h-9 px-3 py-1.5 text-sm bg-red-600 text-white rounded hover:bg-red-700"
            >
              변경 사항 버리기
            </button>
          </div>
        </div>
      </Modal>

      {/* CSV 가져오기 모달 */}
      <CsvImportModal
        open={csvOpen}
        onClose={() => setCsvOpen(false)}
        onImported={refetchAll}
      />
      <SoldoutImportModal open={soldoutOpen} onClose={() => setSoldoutOpen(false)} onImported={refetchAll} />

      {/* 삭제 확인 모달 */}
      <Modal
        open={confirmDelete !== null}
        onClose={() => setConfirmDelete(null)}
        title="상품 삭제 확인"
        size="sm"
      >
        <div className="space-y-4">
          <p className="text-sm text-gray-700">
            <strong className="text-red-600">{confirmDelete?.label}</strong>을(를)
            영구 삭제해요.
          </p>
          <p className="text-xs text-gray-500">
            가격 기록과 수집 실패 기록도 함께 지워지고, 되돌릴 수 없어요.
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setConfirmDelete(null)}
              disabled={pendingAction === 'delete'}
              className="px-3 py-1.5 text-sm border border-gray-300 rounded text-gray-700 hover:bg-gray-50 disabled:opacity-50"
            >
              취소
            </button>
            <button
              type="button"
              onClick={() => confirmDelete && handleDelete(confirmDelete.ids)}
              disabled={pendingAction !== null}
              className="px-3 py-1.5 text-sm bg-red-600 text-white rounded hover:bg-red-700 disabled:opacity-50"
            >
              {pendingAction === 'delete' ? '삭제 중…' : '영구 삭제'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

interface FilterChipProps {
  label: string;
  count: number;
  active: boolean;
  onClick: () => void;
}

interface OpsChipProps {
  label: string;
  count: number;
  active: boolean;
  onClick: () => void;
}

function OpsChip({ label, count, active, onClick }: OpsChipProps) {
  const disabled = count === 0 && !active;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
        active
          ? 'bg-amber-500 text-white border-amber-500'
          : disabled
            ? 'bg-gray-50 text-gray-300 border-gray-200 cursor-not-allowed'
            : 'bg-white text-amber-700 border-amber-300 hover:bg-amber-50'
      }`}
    >
      {label}
      <span className={`ml-1.5 ${active ? 'text-amber-100' : 'text-gray-500'}`}>
        {count}
      </span>
    </button>
  );
}

function FilterChip({ label, count, active, onClick }: FilterChipProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
        active
          ? 'bg-blue-600 text-white border-blue-600'
          : 'bg-white text-gray-700 border-gray-300 hover:border-blue-400 hover:text-blue-600'
      }`}
    >
      {label}
      <span className={`ml-1.5 ${active ? 'text-blue-100' : 'text-gray-500'}`}>
        {count}
      </span>
    </button>
  );
}

interface SortableHeaderProps {
  label: string;
  active: boolean;
  dir: SortDir;
  onClick: () => void;
  align?: 'left' | 'center' | 'right';
}

function SortableHeader({
  label,
  active,
  dir,
  onClick,
  align = 'left',
}: SortableHeaderProps) {
  const alignClass =
    align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : 'text-left';
  const ariaSort = active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none';
  return (
    <th
      scope="col"
      aria-sort={ariaSort}
      className={`px-3 py-2 ${alignClass} text-sm font-semibold text-gray-700 whitespace-nowrap`}
    >
      <button
        type="button"
        onClick={onClick}
        className="inline-flex items-center gap-1 select-none hover:text-blue-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
      >
        {label}
        <span className={`text-xs ${active ? 'text-blue-600' : 'text-gray-300'}`} aria-hidden>
          {active ? (dir === 'asc' ? '▲' : '▼') : '⇅'}
        </span>
      </button>
    </th>
  );
}

function ListError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="py-12 text-center">
      <p className="text-red-600">상품 목록을 불러오지 못했어요: {message}</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-3 min-h-9 rounded-md border border-gray-300 bg-white px-4 py-2 text-sm text-gray-700 hover:bg-gray-50"
      >
        다시 불러오기
      </button>
    </div>
  );
}

interface ProductRowProps {
  product: Product;
  channels: ChannelInfo[];
  isOpen: boolean;
  isSelected: boolean;
  onOpen: () => void;
  onToggleSelect: () => void;
  actionMenuOpen: boolean;
  onActionMenuToggle: (e: React.MouseEvent) => void;
  onEdit: () => void;
  onToggleActive: () => void;
  onDelete: () => void;
}

function ProductRow({
  product,
  channels,
  isOpen,
  isSelected,
  onOpen,
  onToggleSelect,
  actionMenuOpen,
  onActionMenuToggle,
  onEdit,
  onToggleActive,
  onDelete,
}: ProductRowProps) {
  const code = useCompany() === 'jkm' ? product.material_code : product.sabangnet_code;
  return (
    <tr
      onClick={onOpen}
      className={`border-b border-gray-100 cursor-pointer transition-colors ${
        isOpen ? 'bg-blue-50' : isSelected ? 'bg-blue-50/40 hover:bg-blue-50/60' : 'hover:bg-gray-50'
      }`}
    >
      <td className="px-3 py-2 text-center" onClick={(e) => e.stopPropagation()}>
        <input
          type="checkbox"
          checked={isSelected}
          onChange={onToggleSelect}
          aria-label={`${product.name} 선택`}
        />
      </td>
      {/* max-w-0 + w-full: 남는 폭을 상품명이 갖고, 넘치면 한 줄로 자른다 */}
      <td className="px-3 py-2 max-w-0 w-full">
        <div className="flex items-center gap-1.5 min-w-0">
          {product.brand_name && (
            <span
              className="shrink-0 text-xs font-semibold text-purple-700 bg-purple-50 border border-purple-200 rounded px-1.5 py-0.5"
              translate="no"
            >
              {product.brand_name}
            </span>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpen();
            }}
            aria-expanded={isOpen}
            title={product.name}
            className="min-w-0 truncate text-left font-medium text-gray-900 hover:text-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
          >
            {product.name}
          </button>
        </div>
      </td>
      <td className="px-3 py-2 text-xs text-gray-600 font-mono tabular-nums whitespace-nowrap">
        {code ?? <span className="text-gray-300">—</span>}
      </td>
      <td className="px-3 py-2 max-w-72">
        <UrlCoverage urls={product.channel_urls} channels={channels} />
      </td>
      <td className="px-3 py-2 text-center">
        <span
          className={`inline-block px-2 py-0.5 text-xs rounded-full whitespace-nowrap ${
            product.is_active ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'
          }`}
        >
          {product.is_active ? '활성' : '비활성'}
        </span>
      </td>
      <td className="px-3 py-2 text-center text-xs text-gray-500 tabular-nums whitespace-nowrap">
        {dateKeyKST(new Date(product.created_at))}
      </td>
      <td className="px-2 py-2 relative" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          onClick={onActionMenuToggle}
          data-menu-trigger={product.id}
          className="w-8 h-8 inline-flex items-center justify-center text-gray-500 hover:bg-gray-100 rounded"
          aria-label={`${product.name} 작업 메뉴`}
          aria-haspopup="true"
          aria-expanded={actionMenuOpen}
        >
          <span aria-hidden="true">⋯</span>
        </button>
        {actionMenuOpen && (
          <div className="absolute right-2 top-9 z-10 bg-white border border-gray-200 rounded shadow-md py-1 min-w-[120px]">
            <button
              type="button"
              onClick={onEdit}
              className="block w-full text-left px-3 py-1.5 text-sm hover:bg-gray-50 text-gray-700"
            >
              수정
            </button>
            <button
              type="button"
              onClick={onToggleActive}
              className="block w-full text-left px-3 py-1.5 text-sm hover:bg-gray-50 text-gray-700"
            >
              {product.is_active ? '비활성화' : '활성화'}
            </button>
            <div className="border-t border-gray-100 my-1" />
            <button
              type="button"
              onClick={onDelete}
              className="block w-full text-left px-3 py-1.5 text-sm hover:bg-red-50 text-red-600"
            >
              삭제
            </button>
          </div>
        )}
      </td>
    </tr>
  );
}

interface ProductCardMobileProps {
  product: Product;
  channels: ChannelInfo[];
  isSelected: boolean;
  isOpen: boolean;
  onToggleSelect: () => void;
  onOpen: () => void;
}

function ProductCardMobile({
  product,
  channels,
  isSelected,
  isOpen,
  onToggleSelect,
  onOpen,
}: ProductCardMobileProps) {
  const code = useCompany() === 'jkm' ? product.material_code : product.sabangnet_code;
  return (
    <div
      className={`bg-white border rounded-lg shadow-sm transition-colors ${
        isOpen || isSelected ? 'border-blue-400 bg-blue-50/40' : 'border-gray-200'
      }`}
    >
      <div className="p-3 flex items-start gap-2">
        <input
          type="checkbox"
          checked={isSelected}
          onChange={onToggleSelect}
          className="mt-1 w-4 h-4"
          aria-label={`${product.name} 선택`}
        />
        <button type="button" onClick={onOpen} aria-expanded={isOpen} className="flex-1 text-left min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            {product.brand_name && (
              <span
                className="text-xs font-semibold text-purple-700 bg-purple-50 border border-purple-200 rounded px-1.5 py-0.5"
                translate="no"
              >
                {product.brand_name}
              </span>
            )}
            <span className="font-medium text-gray-900 break-keep">{product.name}</span>
          </div>
          <div className="mt-1.5 flex items-center gap-2 text-xs text-gray-500 min-w-0">
            <UrlCoverage urls={product.channel_urls} channels={channels} />
            <span
              className={`shrink-0 inline-block px-1.5 py-0.5 text-[11px] rounded-full ${
                product.is_active ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'
              }`}
            >
              {product.is_active ? '활성' : '비활성'}
            </span>
            {code && <span className="shrink-0 text-[11px] font-mono">{code}</span>}
          </div>
        </button>
      </div>
    </div>
  );
}
