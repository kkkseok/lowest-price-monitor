'use client';

import { useState, useMemo, useEffect } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import { useProductList } from '@/hooks/useProductList';
import {
  useUrlState,
  stringCodec,
  stringSetCodec,
  enumCodec,
} from '@/hooks/useUrlState';
import ProductForm from '@/components/ProductForm';
import Modal from '@/components/Modal';
import SearchInput from '@/components/SearchInput';
import BrandFilter, { UNCATEGORIZED_BRAND_ID } from '@/components/BrandFilter';
import ActiveFilterChips from '@/components/ActiveFilterChips';
import { ProductRowSkeleton } from '@/components/Skeleton';
import { useToast } from '@/components/Toast';
import type {
  Product,
  Brand,
  ChannelInfo,
  CreateProductInput,
  ProductIdsResponse,
  ProductOpsFilter,
} from '@/types/database';
import { isProductOpsFilter } from '@/types/database';
import ChannelBadges from '@/components/ChannelBadges';
import InlineUrlEditor from '@/components/InlineUrlEditor';
import { useChannels } from '@/hooks/useChannels';
import { channelColor, visibleChannels } from '@/lib/channel-utils';
import { dateKeyKST } from '@/lib/date-utils';

// xlsx-js-style을 포함한 무거운 모달은 사용자가 "Excel 일괄 등록" 버튼을 눌러
// open=true가 될 때까지 코드 다운로드를 미룬다.
const CsvImportModal = dynamic(() => import('@/components/CsvImportModal'), {
  ssr: false,
});

type StatusFilter = 'all' | 'active' | 'inactive';
type OpsPreset = ProductOpsFilter;
type SortKey = 'name' | 'created' | 'status';
type SortDir = 'asc' | 'desc';

const STATUS_CODEC = enumCodec<StatusFilter>(['all', 'active', 'inactive'], 'all');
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

export default function ManageProductsPage() {
  const toast = useToast();
  const { channels: registry } = useChannels();
  const channels = useMemo(() => visibleChannels(registry ?? []), [registry]);
  const searchParams = useSearchParams();
  const focusId = searchParams.get('id');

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
  const [sortKey, setSortKey] = useState<SortKey>('created');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Set<string>>(new Set());

  // 필터가 바뀌면 1페이지로 리셋 — 기존 페이지 번호를 유지하면 빈 페이지가 보인다
  const setSearch = (next: string | ((prev: string) => string)) => {
    setSearchRaw(next);
    setPage(1);
  };
  const setStatusFilter = (next: StatusFilter) => {
    setStatusFilterRaw(next);
    setPage(1);
  };
  const setOpsPreset = (next: OpsPreset) => {
    setOpsPresetRaw(next);
    setPage(1);
  };
  const setBrandSelection = (
    next: Set<string> | ((prev: Set<string>) => Set<string>)
  ) => {
    setBrandSelectionRaw(next);
    setPage(1);
  };

  const brandIdsArr = useMemo(() => [...brandSelection].sort(), [brandSelection]);
  const { items, total, facets, missingByChannel, loading, error, refetch } = useProductList({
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

  // 브랜드 이름 매핑 (필터 칩 라벨·BrandFilter 목록) — 목록이 페이지 단위라 별도 조회
  const [brands, setBrands] = useState<Brand[]>([]);
  useEffect(() => {
    let cancelled = false;
    fetch('/api/brands')
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled && Array.isArray(data)) setBrands(data as Brand[]);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const [formOpen, setFormOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [csvOpen, setCsvOpen] = useState(false);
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
  const [focusedProduct, setFocusedProduct] = useState<Product | null>(null);
  const [focusLoading, setFocusLoading] = useState(false);
  const [focusVersion, setFocusVersion] = useState(0);
  useEffect(() => {
    if (!focusId) {
      setFocusedProduct(null);
      return;
    }
    let cancelled = false;
    setFocusLoading(true);
    fetch(`/api/products/${focusId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled) setFocusedProduct((data as Product | null) ?? null);
      })
      .catch(() => {
        if (!cancelled) setFocusedProduct(null);
      })
      .finally(() => {
        if (!cancelled) setFocusLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [focusId, focusVersion]);

  // 뮤테이션 후 목록 + (포커스 모드면) 단건도 함께 갱신
  const refetchAll = () => {
    refetch();
    if (focusId) setFocusVersion((v) => v + 1);
  };

  // URL ?id= 로 진입하면 해당 행을 1회 펼친다. effect 대신 렌더 중 보정 패턴 —
  // 이전 focusId를 기억해 focusId가 바뀔 때만 seeding하고, 이후 사용자 토글은 자유.
  const [seededFocusId, setSeededFocusId] = useState<string | null>(null);
  if (focusId && focusId !== seededFocusId) {
    setSeededFocusId(focusId);
    setExpanded((prev) => new Set([...prev, focusId]));
  }

  // 검색/필터/정렬/페이지는 전부 서버에서 처리 — 여기서는 표시할 목록만 결정
  const displayItems = focusId ? (focusedProduct ? [focusedProduct] : []) : items;
  const listLoading = focusId ? focusLoading : loading;

  // 절대값 카운트 (필터와 무관) — products_facets RPC 결과
  const counts = facets?.status ?? { all: total, active: 0, inactive: 0 };
  const opsCounts = facets?.ops ?? { noUrl: 0, partialUrl: 0, noBrand: 0 };
  const brandCounts = {
    byId: facets?.brands ?? {},
    uncategorized: facets?.uncategorized ?? 0,
  };

  // 적용된 필터 요약
  const activeChips = useMemo(() => {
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
    // setter들은 useUrlState의 안정 참조 + setPage 조합이라 deps 불필요
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, statusFilter, brandSelection, opsPreset, brands, channels]);

  const clearAllFilters = () => {
    setSearch('');
    setStatusFilter('all');
    setOpsPreset('none');
    setBrandSelection(new Set());
  };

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
  const selectAllFiltered = async () => {
    setSelectingAll(true);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('q', search.trim());
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (brandIdsArr.length > 0) params.set('brand_ids', brandIdsArr.join(','));
      if (opsPreset !== 'none') params.set('ops', opsPreset);
      const res = await fetch(`/api/products/ids?${params.toString()}`);
      if (!res.ok) {
        toast.error('필터 결과 전체 선택 실패');
        return;
      }
      const body = (await res.json()) as ProductIdsResponse;
      setSelected(new Set(body.ids));
    } catch {
      toast.error('필터 결과 전체 선택 실패');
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

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir(sortDir === 'asc' ? 'desc' : 'asc');
    } else {
      setSortKey(key);
      setSortDir(key === 'name' ? 'asc' : 'desc');
    }
    setPage(1);
  };

  const toggleExpand = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleCreate = async (data: CreateProductInput) => {
    const res = await fetch('/api/products', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error || '등록 실패');
      return;
    }
    const created: Product = await res.json();
    toast.success(`"${data.name}" 등록 완료 — 가격 검증 시작`);
    setFormOpen(false);
    refetchAll();

    // 등록 후 즉시 1회 가격 수집을 트리거해 URL 유효성을 실측 검증.
    // fire-and-forget — 폼은 닫히고 결과는 toast로 전달 (60초 내외 소요).
    fetch(`/api/collect/product/${created.id}`, { method: 'POST' })
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!r.ok) {
          toast.error(`"${data.name}" 가격 검증 실패: ${body.error ?? r.statusText}`);
          return;
        }
        const successCount = body.success ?? 0;
        const failedCount = body.failed ?? 0;
        if (successCount > 0 && failedCount === 0) {
          toast.success(`"${data.name}" 가격 검증 완료 — ${successCount}건 성공`);
        } else if (successCount > 0) {
          toast.show(
            `"${data.name}" 가격 검증: ${successCount}건 성공, ${failedCount}건 실패. URL을 확인하세요.`,
            'info'
          );
        } else {
          toast.error(
            `"${data.name}" 모든 채널 검증 실패 (${failedCount}건). URL이 잘못됐을 수 있습니다.`
          );
        }
      })
      .catch((e) => {
        toast.error(
          `"${data.name}" 가격 검증 호출 오류: ${e instanceof Error ? e.message : ''}`
        );
      });
  };

  const handleUpdate = async (data: CreateProductInput) => {
    if (!editingProduct) return;
    const res = await fetch(`/api/products/${editingProduct.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error || '수정 실패');
      return;
    }
    toast.success(`"${data.name}" 수정 완료`);
    setEditingProduct(null);
    setFormOpen(false);
    refetchAll();
  };

  const handleToggleActive = async (id: string) => {
    setActionMenu(null);
    const res = await fetch(`/api/products/${id}/toggle`, { method: 'PATCH' });
    if (!res.ok) {
      toast.error('활성 상태 전환 실패');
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
        toast.error(`삭제 실패: ${body.error ?? res.statusText}. 잠시 후 다시 시도하세요.`);
        return;
      }
      toast.success(`${ids.length.toLocaleString('ko-KR')}개 상품 삭제됨`);
      setConfirmDelete(null);
      setSelected(new Set());
      refetchAll();
    } catch {
      toast.error('삭제 중 네트워크 오류가 났습니다. 연결을 확인하고 다시 시도하세요.');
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
        toast.error(`일괄 작업 실패: ${body.error ?? res.statusText}. 잠시 후 다시 시도하세요.`);
        return;
      }
      toast.success(
        `${ids.length.toLocaleString('ko-KR')}개 상품 ${action === 'activate' ? '활성화' : '비활성화'}됨`
      );
      setSelected(new Set());
      refetchAll();
    } catch {
      toast.error('일괄 작업 중 네트워크 오류가 났습니다. 연결을 확인하고 다시 시도하세요.');
    } finally {
      setPendingAction(null);
    }
  };

  const openEditModal = (product: Product) => {
    setEditingProduct(product);
    setFormDirty(false);
    setFormOpen(true);
    setActionMenu(null);
  };

  const openCreateModal = () => {
    setEditingProduct(null);
    setFormDirty(false);
    setFormOpen(true);
  };

  // 저장 안 한 입력이 있으면 Esc·배경 클릭·취소로 닫을 때 한 번 묻는다
  const [formDirty, setFormDirty] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const forceCloseFormModal = () => {
    setConfirmDiscard(false);
    setFormDirty(false);
    setFormOpen(false);
    setEditingProduct(null);
  };
  const closeFormModal = () => {
    if (formDirty) {
      setConfirmDiscard(true);
      return;
    }
    forceCloseFormModal();
  };

  return (
    <div onClick={() => setActionMenu(null)}>
      <div className="flex items-center justify-between mb-4 sm:mb-6 flex-wrap gap-3">
        <h1 className="text-xl sm:text-2xl font-bold text-gray-900">상품 관리</h1>
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <button
            onClick={() => setCsvOpen(true)}
            className="flex-1 sm:flex-none min-h-9 px-3 py-2 text-sm border border-gray-300 rounded-md hover:bg-gray-50 text-gray-700"
          >
            📥 Excel 일괄 등록
          </button>
          <button
            onClick={openCreateModal}
            className="flex-1 sm:flex-none min-h-9 px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 text-sm"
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
          <Link
            href="/products/manage"
            className="shrink-0 px-2.5 py-1 text-xs border border-blue-300 bg-white text-blue-700 rounded hover:bg-blue-100"
          >
            전체 상품 보기
          </Link>
        </div>
      )}

      {/* 검색 + 필터 + 카운트 (포커스 모드에서는 의미 없으므로 숨김) */}
      {!focusId && (
      <div className="bg-white rounded-lg border border-gray-200 p-3 mb-4 flex flex-wrap items-center gap-3">
        <SearchInput value={search} onChange={setSearch} />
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
        <BrandFilter
          selected={brandSelection}
          onChange={setBrandSelection}
          counts={brandCounts.byId}
          uncategorizedCount={brandCounts.uncategorized}
        />
        {/* 운영 프리셋 — 정리 작업이 필요한 상품을 한 번에 찾기 위한 빠른 칩 */}
        <div className="flex flex-wrap gap-2 ml-auto">
          <OpsChip
            label="URL 미등록"
            count={opsCounts.noUrl}
            active={opsPreset === 'noUrl'}
            onClick={() => setOpsPreset(opsPreset === 'noUrl' ? 'none' : 'noUrl')}
          />
          <OpsChip
            label="URL 일부 누락"
            count={opsCounts.partialUrl}
            active={opsPreset === 'partialUrl'}
            onClick={() =>
              setOpsPreset(opsPreset === 'partialUrl' ? 'none' : 'partialUrl')
            }
          />
          {missingByChannel &&
            channels.map((ch) => {
              const key: OpsPreset = `missing:${ch.code}`;
              return (
                <OpsChip
                  key={key}
                  label={`${ch.name} 없음`}
                  count={missingByChannel[ch.code] ?? 0}
                  active={opsPreset === key}
                  onClick={() => setOpsPreset(opsPreset === key ? 'none' : key)}
                />
              );
            })}
          <OpsChip
            label="브랜드 미분류"
            count={opsCounts.noBrand}
            active={opsPreset === 'noBrand'}
            onClick={() =>
              setOpsPreset(opsPreset === 'noBrand' ? 'none' : 'noBrand')
            }
          />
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
            disabled={selectingAll}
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
              ? '등록된 상품이 없습니다.'
              : '조건에 맞는 상품이 없습니다.'}
          </div>
        )}
        {!listLoading && !error && displayItems.length > 0 && (
          <div className="space-y-2">
            {displayItems.map((product) => {
              const isSelected = selected.has(product.id);
              const isExpanded = expanded.has(product.id);
              return (
                <ProductCardMobile
                  key={product.id}
                  product={product}
                  channels={channels}
                  isSelected={isSelected}
                  isExpanded={isExpanded}
                  onToggleSelect={() => toggleSelect(product.id)}
                  onToggleExpand={() => toggleExpand(product.id)}
                  onEdit={() => openEditModal(product)}
                  onUrlSaved={refetchAll}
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
              ? '등록된 상품이 없습니다.'
              : '조건에 맞는 상품이 없습니다.'}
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
                <th scope="col" className="w-8 px-2 py-2">
                  <span className="sr-only">채널 URL 펼치기</span>
                </th>
                <SortableHeader
                  label="상품명"
                  active={sortKey === 'name'}
                  dir={sortDir}
                  onClick={() => handleSort('name')}
                />
                <th className="px-3 py-2 text-center text-sm font-semibold text-gray-700 w-32">
                  채널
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
                const isExpanded = expanded.has(product.id);
                const isSelected = selected.has(product.id);
                return (
                  <ProductRow
                    key={product.id}
                    product={product}
                    channels={channels}
                    isExpanded={isExpanded}
                    isSelected={isSelected}
                    onToggleExpand={() => toggleExpand(product.id)}
                    onToggleSelect={() => toggleSelect(product.id)}
                    actionMenuOpen={actionMenu === product.id}
                    onActionMenuToggle={(e) => {
                      e.stopPropagation();
                      setActionMenu(actionMenu === product.id ? null : product.id);
                    }}
                    onEdit={() => openEditModal(product)}
                    onUrlSaved={refetchAll}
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

      {/* 페이지네이션 — 서버 페이지 단위 */}
      {!focusId && !listLoading && !error && total > PAGE_SIZE && (
        <div className="mt-4 mb-20 md:mb-4 flex items-center justify-center gap-3 text-sm">
          <button
            type="button"
            onClick={() => setPage(Math.max(1, page - 1))}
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
            onClick={() => setPage(page + 1)}
            disabled={page >= Math.ceil(total / PAGE_SIZE)}
            className="min-h-9 px-3 py-1.5 border border-gray-300 rounded bg-white text-gray-700 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            다음 →
          </button>
        </div>
      )}

      {/* 등록/수정 모달 */}
      <Modal
        open={formOpen}
        onClose={closeFormModal}
        title={editingProduct ? '상품 수정' : '상품 등록'}
        size="md"
      >
        <ProductForm
          key={editingProduct?.id || 'new'}
          initialData={editingProduct || undefined}
          onSubmit={editingProduct ? handleUpdate : handleCreate}
          onCancel={closeFormModal}
          onDirtyChange={setFormDirty}
        />
      </Modal>

      {/* 저장 안 한 입력 버리기 확인 */}
      <Modal
        open={confirmDiscard}
        onClose={() => setConfirmDiscard(false)}
        title="저장하지 않고 닫을까요?"
        size="sm"
      >
        <div className="space-y-4">
          <p className="text-sm text-gray-700">
            입력한 내용이 저장되지 않았습니다. 닫으면 변경 사항이 사라집니다.
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmDiscard(false)}
              className="min-h-9 px-3 py-1.5 text-sm border border-gray-300 rounded text-gray-700 hover:bg-gray-50"
            >
              계속 입력
            </button>
            <button
              type="button"
              onClick={forceCloseFormModal}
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
            영구 삭제합니다.
          </p>
          <p className="text-xs text-gray-500">
            관련된 가격 이력과 수집 에러 기록도 함께 삭제되며 되돌릴 수 없습니다.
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
      className={`px-3 py-2 ${alignClass} text-sm font-semibold text-gray-700`}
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
      <p className="text-red-600">상품 목록을 불러오지 못했습니다: {message}</p>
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
  isExpanded: boolean;
  isSelected: boolean;
  onToggleExpand: () => void;
  onToggleSelect: () => void;
  actionMenuOpen: boolean;
  onActionMenuToggle: (e: React.MouseEvent) => void;
  onEdit: () => void;
  onUrlSaved: () => void;
  onToggleActive: () => void;
  onDelete: () => void;
}

function ProductRow({
  product,
  channels,
  isExpanded,
  isSelected,
  onToggleExpand,
  onToggleSelect,
  actionMenuOpen,
  onActionMenuToggle,
  onEdit,
  onUrlSaved,
  onToggleActive,
  onDelete,
}: ProductRowProps) {

  return (
    <>
      <tr
        className={`border-b border-gray-100 hover:bg-blue-50/30 transition-colors ${
          isSelected ? 'bg-blue-50/40' : ''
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
        <td className="px-2 py-2 text-center">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleExpand();
            }}
            aria-expanded={isExpanded}
            aria-label={`${product.name} 채널 URL ${isExpanded ? '닫기' : '펼치기'}`}
            className="w-7 h-7 inline-flex items-center justify-center text-gray-400 hover:text-blue-600 text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
          >
            <span aria-hidden="true">{isExpanded ? '▼' : '▶'}</span>
          </button>
        </td>
        <td
          className="px-3 py-2 cursor-pointer"
          onClick={onToggleExpand}
        >
          <div className="flex flex-col">
            <div className="flex items-center gap-1.5 flex-wrap">
              {product.brand_name && (
                <span
                  className="text-xs font-semibold text-purple-700 bg-purple-50 border border-purple-200 rounded px-1.5 py-0.5"
                  translate="no"
                >
                  {product.brand_name}
                </span>
              )}
              <span className="font-medium text-gray-900">{product.name}</span>
            </div>
            {product.sabangnet_code && (
              <span className="text-[11px] text-gray-500 font-mono">
                사방넷 {product.sabangnet_code}
              </span>
            )}
          </div>
        </td>
        <td className="px-3 py-2 text-center" onClick={onToggleExpand}>
          <ChannelBadges urls={product.channel_urls} channels={channels} />
        </td>
        <td className="px-3 py-2 text-center" onClick={onToggleExpand}>
          <span
            className={`inline-block px-2 py-0.5 text-xs rounded-full ${
              product.is_active
                ? 'bg-green-100 text-green-700'
                : 'bg-gray-100 text-gray-500'
            }`}
          >
            {product.is_active ? '활성' : '비활성'}
          </span>
        </td>
        <td className="px-3 py-2 text-center text-xs text-gray-500 tabular-nums" onClick={onToggleExpand}>
          {dateKeyKST(new Date(product.created_at))}
        </td>
        <td className="px-2 py-2 relative">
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
            <div
              className="absolute right-2 top-9 z-10 bg-white border border-gray-200 rounded shadow-md py-1 min-w-[120px]"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={onEdit}
                className="block w-full text-left px-3 py-1.5 text-sm hover:bg-gray-50 text-gray-700"
              >
                <span aria-hidden="true">✏ </span>수정
              </button>
              <button
                type="button"
                onClick={onToggleActive}
                className="block w-full text-left px-3 py-1.5 text-sm hover:bg-gray-50 text-gray-700"
              >
                <span aria-hidden="true">{product.is_active ? '🚫 ' : '✅ '}</span>
                {product.is_active ? '비활성화' : '활성화'}
              </button>
              <div className="border-t border-gray-100 my-1" />
              <button
                type="button"
                onClick={onDelete}
                className="block w-full text-left px-3 py-1.5 text-sm hover:bg-red-50 text-red-600"
              >
                <span aria-hidden="true">🗑 </span>삭제
              </button>
            </div>
          )}
        </td>
      </tr>
      {isExpanded && (
        <tr className="bg-gray-50/60 border-b border-gray-100">
          <td colSpan={7} className="px-4 py-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2 text-xs">
              {channels.map((c) => {
                const ch = c.code;
                const url = product.channel_urls[ch];
                return (
                  <div
                    key={ch}
                    className="flex items-center gap-2 p-2 bg-white border border-gray-200 rounded"
                  >
                    <span
                      className="inline-block w-2 h-2 rounded-full flex-shrink-0"
                      style={{ backgroundColor: channelColor(channels, ch) }}
                    />
                    <span className="text-gray-500 w-14 flex-shrink-0 truncate" title={c.name}>
                      {c.name}
                    </span>
                    {url ? (
                      <a
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-blue-600 hover:underline truncate"
                        title={url}
                      >
                        {url}
                      </a>
                    ) : (
                      <InlineUrlEditor
                        productId={product.id}
                        productName={product.name}
                        channel={ch}
                        channelName={c.name}
                        onSaved={onUrlSaved}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

interface ProductCardMobileProps {
  product: Product;
  channels: ChannelInfo[];
  isSelected: boolean;
  isExpanded: boolean;
  onToggleSelect: () => void;
  onToggleExpand: () => void;
  onEdit: () => void;
  onUrlSaved: () => void;
  onToggleActive: () => void;
  onDelete: () => void;
}

function ProductCardMobile({
  product,
  channels,
  isSelected,
  isExpanded,
  onToggleSelect,
  onToggleExpand,
  onEdit,
  onUrlSaved,
  onToggleActive,
  onDelete,
}: ProductCardMobileProps) {
  return (
    <div
      className={`bg-white border rounded-lg shadow-sm transition-colors ${
        isSelected ? 'border-blue-400 bg-blue-50/40' : 'border-gray-200'
      }`}
    >
      <div className="p-3">
        <div className="flex items-start gap-2">
          <input
            type="checkbox"
            checked={isSelected}
            onChange={onToggleSelect}
            className="mt-1 w-4 h-4"
            aria-label={`${product.name} 선택`}
          />
          <button
            type="button"
            onClick={onToggleExpand}
            aria-expanded={isExpanded}
            className="flex-1 text-left min-w-0"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 flex-wrap flex-1">
                {product.brand_name && (
                  <span
                    className="text-xs font-semibold text-purple-700 bg-purple-50 border border-purple-200 rounded px-1.5 py-0.5"
                    translate="no"
                  >
                    {product.brand_name}
                  </span>
                )}
                <span className="font-medium text-gray-900 break-keep">
                  {product.name}
                </span>
              </div>
              <span className="text-gray-400 text-xs shrink-0" aria-hidden="true">
                {isExpanded ? '▼' : '▶'}
              </span>
            </div>
            {product.sabangnet_code && (
              <div className="mt-0.5 text-[11px] text-gray-500 font-mono">
                사방넷 {product.sabangnet_code}
              </div>
            )}
            <div className="mt-1.5 flex items-center gap-2 text-xs text-gray-500">
              <ChannelBadges urls={product.channel_urls} channels={channels} />
              <span
                className={`inline-block px-1.5 py-0.5 text-[11px] rounded-full ${
                  product.is_active
                    ? 'bg-green-100 text-green-700'
                    : 'bg-gray-100 text-gray-500'
                }`}
              >
                {product.is_active ? '활성' : '비활성'}
              </span>
              <span className="text-[11px] tabular-nums">
                {dateKeyKST(new Date(product.created_at))}
              </span>
            </div>
          </button>
        </div>

        {isExpanded && (
          <div className="mt-3 pt-3 border-t border-gray-100 space-y-2">
            {channels.map((c) => {
              const ch = c.code;
              const url = product.channel_urls[ch];
              return (
                <div
                  key={ch}
                  className="flex items-center gap-2 text-xs"
                >
                  <span
                    className="inline-block w-2 h-2 rounded-full flex-shrink-0"
                    style={{ backgroundColor: channelColor(channels, ch) }}
                  />
                  <span className="text-gray-500 w-12 shrink-0 truncate" title={c.name}>
                    {c.name}
                  </span>
                  {url ? (
                    <a
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-blue-600 hover:underline truncate flex-1"
                      title={url}
                    >
                      {url}
                    </a>
                  ) : (
                    <InlineUrlEditor
                      productId={product.id}
                      productName={product.name}
                      channel={ch}
                      channelName={c.name}
                      onSaved={onUrlSaved}
                    />
                  )}
                </div>
              );
            })}
            <div className="pt-2 flex gap-2">
              <button
                onClick={onEdit}
                className="flex-1 min-h-9 px-3 py-1.5 text-xs border border-gray-300 rounded text-gray-700 hover:bg-gray-50"
              >
                ✏ 수정
              </button>
              <button
                onClick={onToggleActive}
                className="flex-1 min-h-9 px-3 py-1.5 text-xs border border-gray-300 rounded text-gray-700 hover:bg-gray-50"
              >
                {product.is_active ? '🚫 비활성화' : '✅ 활성화'}
              </button>
              <button
                onClick={onDelete}
                className="flex-1 min-h-9 px-3 py-1.5 text-xs bg-red-50 border border-red-200 rounded text-red-600 hover:bg-red-100"
              >
                🗑 삭제
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
