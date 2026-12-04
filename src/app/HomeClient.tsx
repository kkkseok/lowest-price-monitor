'use client';

import { useSearchParams } from 'next/navigation';
import Link from 'next/link';

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useDashboard } from '@/hooks/useDashboard';
import { useBrands } from '@/hooks/useBrands';
import {
  useUrlState,
  stringCodec,
  stringSetCodec,
  enumCodec,
} from '@/hooks/useUrlState';
import ComparisonTable from '@/components/ComparisonTable';
import ComparisonCardList from '@/components/ComparisonCardList';
import type { CompareMode } from '@/components/CompactPriceCell';
import DashboardFilterCards from '@/components/DashboardFilterCards';
import ActiveFilterChips from '@/components/ActiveFilterChips';
import SearchInput from '@/components/SearchInput';
import BrandFilter, { UNCATEGORIZED_BRAND_ID } from '@/components/BrandFilter';
import SortSelect, { BASE_SORTS, sortLabels } from '@/components/SortSelect';
import Pagination from '@/components/Pagination';
import { saveDashboardContext } from '@/lib/dashboard-nav';
import { exportSnapshotToExcel } from '@/lib/export';
import { dateKeyKST } from '@/lib/date-utils';
import { DashboardSkeleton } from '@/components/Skeleton';
import { useToast } from '@/components/Toast';
import {
  DASHBOARD_FILTER_KEYS,
  type DashboardFilterKey,
  type DashboardResponse,
  type DashboardSortKey,
} from '@/types/database';
import { buildDashboardParams } from '@/hooks/useDashboard';
import { useCompany } from '@/components/RoleProvider';

// useUrlState용 안정 codec 참조 — 모듈 레벨로 빼두면 useEffect deps가 흔들리지 않음
const FILTER_CODEC = enumCodec<DashboardFilterKey>(DASHBOARD_FILTER_KEYS, 'all');
const SORT_CODEC = enumCodec<DashboardSortKey>(
  ['default', 'spread', 'drop', 'rise', 'price_asc', 'price_desc', 'name'],
  'default'
);
const COMPARE_CODEC = enumCodec<CompareMode>(['diff', 'pct'], 'diff');
/** JKM 데스크톱 보기 — 상품마다 등록 채널이 한두 곳이라 넓은 표 대신 상품 목록(카드)이 기본 */
const LAYOUT_CODEC = enumCodec<'list' | 'table'>(['list', 'table'], 'list');
const TOL_OPTIONS = ['5', '10', '20'] as const;
const TOL_CODEC = enumCodec<(typeof TOL_OPTIONS)[number]>(TOL_OPTIONS, '10');
const PAGE_CODEC = {
  parse: (raw: string | null) => {
    const n = raw ? parseInt(raw, 10) : 1;
    return Number.isFinite(n) && n >= 1 ? n : 1;
  },
  format: (v: number) => (v <= 1 ? null : String(v)),
};

const PAGE_SIZES = ['50', '100'] as const;
const SIZE_CODEC = enumCodec<(typeof PAGE_SIZES)[number]>(PAGE_SIZES, '50');

/** 상대 시간 포맷 — 'N분 전' / 'N시간 전' / 'N일 전' + 절대 시간 보조 */
function formatRelative(iso: string | null): { relative: string; absolute: string } | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  const diff = Date.now() - t;
  const min = Math.floor(diff / 60_000);
  let relative: string;
  if (min < 1) relative = '방금 전';
  else if (min < 60) relative = `${min}분 전`;
  else if (min < 60 * 24) relative = `${Math.floor(min / 60)}시간 전`;
  else relative = `${Math.floor(min / (60 * 24))}일 전`;
  const absolute = new Date(iso).toLocaleString('ko-KR', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  return { relative, absolute };
}

export default function Home() {
  const [search, setSearchRaw] = useUrlState('q', '', stringCodec);
  const [filter, setFilterRaw] = useUrlState<DashboardFilterKey>(
    'filter',
    'all',
    FILTER_CODEC
  );
  const [brandSelection, setBrandSelectionRaw] = useUrlState(
    'brand',
    new Set<string>(),
    stringSetCodec
  );
  const [page, setPage] = useUrlState('page', 1, PAGE_CODEC);
  const [sizeRaw, setSizeRaw] = useUrlState('size', '50', SIZE_CODEC);
  const pageSize = Number(sizeRaw);
  // 표시 방식은 URL에 두어 같은 보기를 링크로 공유할 수 있게
  const [compareMode, setCompareMode] = useUrlState<CompareMode>('cmp', 'diff', COMPARE_CODEC);
  const [tol, setTolRaw] = useUrlState('tol', '10', TOL_CODEC);
  // 기준이 바뀌면 '비싼 곳 있음' 결과 수가 달라져 지금 쪽이 범위를 벗어날 수 있다
  const setTol = useCallback(
    (next: typeof tol) => {
      setTolRaw(next);
      setPage(1);
    },
    [setTolRaw, setPage]
  );
  const [sort, setSortRaw] = useUrlState<DashboardSortKey>('sort', 'default', SORT_CODEC);
  const setSort = useCallback(
    (next: DashboardSortKey) => {
      setSortRaw(next);
      setPage(1);
    },
    [setSortRaw, setPage]
  );

  // 필터가 바뀌면 1페이지로 리셋
  const setSearch = useCallback(
    (next: string) => {
      setSearchRaw(next);
      setPage(1);
    },
    [setSearchRaw, setPage]
  );
  const setFilter = useCallback(
    (next: DashboardFilterKey) => {
      setFilterRaw(next);
      setPage(1);
    },
    [setFilterRaw, setPage]
  );
  const setBrandSelection = useCallback(
    (next: Set<string> | ((prev: Set<string>) => Set<string>)) => {
      setBrandSelectionRaw(next);
      setPage(1);
    },
    [setBrandSelectionRaw, setPage]
  );

  const brandIdsArr = useMemo(() => [...brandSelection].sort(), [brandSelection]);
  const {
    items,
    total,
    channels,
    baseline,
    counts: filterCounts,
    brandCounts,
    lastCollectedAt,
    loading,
    error,
    refetch,
    searchPending,
  } = useDashboard({
    page,
    pageSize,
    q: search,
    brandIds: brandIdsArr,
    filter,
    sort,
    tol: Number(tol),
  });

  const brands = useBrands();
  const isJkm = useCompany() === 'jkm';
  const [layout, setLayout] = useUrlState<'list' | 'table'>('view', 'list', LAYOUT_CODEC);
  const jkmList = isJkm && layout === 'list';

  const toast = useToast();

  // 상세에서 같은 조건의 목록으로 돌아오고, 이 페이지 순서대로 이전/다음 상품을 열 수 있게 남긴다
  // 목록이 그대로여도 주소(차액·%·기준 등)가 바뀌면 다시 남긴다 — 상세는 주소가 맞을 때만 이전/다음을 보인다
  const urlSearch = useSearchParams().toString();
  useEffect(() => {
    if (typeof window === 'undefined' || items.length === 0) return;
    saveDashboardContext(
      `${window.location.pathname}${window.location.search}`,
      items.map((i) => ({ id: i.product_id, name: i.product_name }))
    );
  }, [items, urlSearch]);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const listTopRef = useRef<HTMLDivElement>(null);
  const baseName = channels.find((c) => c.code === baseline)?.name ?? '기준';

  // 검색/변동필터/브랜드 중 하나라도 적용돼 부분집합을 보고 있는지
  const isFiltered =
    search.trim() !== '' || filter !== 'all' || brandSelection.size > 0;

  // 필터 카운트 — 서버가 검색+브랜드 적용 후 전체 기준으로 계산
  const counts = filterCounts ?? {
    all: 0,
    cheaper: 0,
    outOfRange: 0,
    soldOut: 0,
    failed: 0,
    noBaseline: 0,
  };
  // JKM은 쿠팡 주소가 일부 상품에만 있다 — 쿠팡 가격이 있는 상품이 하나도 없으면 비교 화면 요소를 걷어 낸다
  // 첫 응답 전(건수 0/0)에는 판단하지 않는다 — 쿠팡 정렬 링크가 응답도 오기 전에 초기화되지 않게
  const comparable = !isJkm || !filterCounts || counts.noBaseline < counts.all;
  // 쿠팡 정렬이 주소에 남아 있어도 비교할 가격이 없으면 최근 등록순으로 — 정렬 메뉴와 실제 순서를 맞춘다
  useEffect(() => {
    if (!loading && !error && filterCounts && !comparable && BASE_SORTS.includes(sort)) setSort('default');
  }, [loading, error, filterCounts, comparable, sort, setSort]);

  // 엑셀 스냅샷 — 필터 결과 전체를 별도 요청 (페이지 슬라이스가 아닌 전량)
  const [exporting, setExporting] = useState(false);
  const handleExportSnapshot = useCallback(async () => {
    if (total === 0) {
      toast.show('내보낼 상품이 없어요.', 'info');
      return;
    }
    setExporting(true);
    try {
      // 화면과 같은 순서로 내보내도록 정렬도 함께 넘긴다
      const params = buildDashboardParams(
        { page: 1, q: search, brandIds: brandIdsArr, filter, sort, tol: Number(tol) },
        search
      );
      params.set('all', 'true');
      const res = await fetch(`/api/dashboard?${params.toString()}`);
      if (!res.ok) {
        toast.error('내보낼 데이터를 불러오지 못했어요.');
        return;
      }
      const body = (await res.json()) as DashboardResponse;
      // toISOString()은 UTC 날짜라 KST 00~09시에 내려받으면 파일명이 전날로 찍힌다
      const today = dateKeyKST();
      await exportSnapshotToExcel(body.items, body.channels, body.baseline, `가격비교_${today}`, isJkm ? 'jkm' : 'twowings');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '내려받지 못했어요.');
    } finally {
      setExporting(false);
    }
  }, [total, search, brandIdsArr, filter, sort, tol, toast, isJkm]);

  // 적용된 필터 칩 — 사용자가 무엇이 활성인지 즉시 인지하도록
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
    if (filter !== 'all') {
      const labels: Record<DashboardFilterKey, string> = {
        all: '전체',
        cheaper: `${baseName}보다 싼 곳 있음`,
        outOfRange: `${baseName}보다 ${tol}% 넘게 비싼 곳 있음`,
        soldOut: '품절 있음',
        failed: '수집 안 된 곳 있음',
        noBaseline: `${baseName} 가격 없음`,
      };
      items.push({
        label: labels[filter],
        tone: 'filter',
        onRemove: () => setFilter('all'),
      });
    }
    if (sort !== 'default') {
      items.push({
        label: `정렬: ${sortLabels(baseName)[sort]}`,
        tone: 'filter',
        onRemove: () => setSort('default'),
      });
    }
    if (brandSelection.size > 0) {
      const idToName = new Map(brands.map((b) => [b.id, b.name]));
      for (const id of brandSelection) {
        const name = id === UNCATEGORIZED_BRAND_ID ? '미분류' : idToName.get(id) ?? '브랜드';
        items.push({
          label: `브랜드: ${name}`,
          tone: 'brand',
          onRemove: () => {
            setBrandSelection((prev) => {
              const next = new Set(prev);
              next.delete(id);
              return next;
            });
          },
        });
      }
    }
    return items;
  }, [
    search,
    filter,
    sort,
    tol,
    baseName,
    brandSelection,
    brands,
    setSearch,
    setFilter,
    setSort,
    setBrandSelection,
  ]);

  const clearAllFilters = useCallback(() => {
    setSearch('');
    setFilter('all');
    setSort('default');
    setBrandSelection(new Set());
  }, [setSearch, setFilter, setSort, setBrandSelection]);

  return (
    <div>
      <div className="flex items-center justify-between mb-4 sm:mb-6 flex-wrap gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl sm:text-2xl font-bold text-gray-900">
            {comparable ? (
              <>
                가격 비교 <span className="text-base font-medium text-gray-500">· {baseName} 기준</span>
              </>
            ) : (
              '상품별 판매 상태'
            )}
          </h1>
          {(() => {
            const fmt = formatRelative(lastCollectedAt);
            return fmt ? (
              <span
                className="text-xs text-gray-500"
                title={`마지막 수집: ${fmt.absolute}`}
              >
                두 회사 전체 마지막 수집: {fmt.relative} · {fmt.absolute}
              </span>
            ) : null;
          })()}
        </div>
        <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto">
          {/* JKM은 품절 확인이 주 목적 — 대시보드에서도 품절 목록으로 바로 */}
          {isJkm && (
            <Link
              href="/soldout"
              className="flex-1 sm:flex-none min-h-9 inline-flex items-center justify-center px-3 py-2 border border-gray-300 rounded-md bg-white text-sm text-gray-700 hover:bg-gray-50 whitespace-nowrap"
            >
              품절 목록 보기
            </Link>
          )}
          <button
            onClick={handleExportSnapshot}
            // 조건을 바꿔 다시 불러오는 동안에는 잠근다 — 화면(이전 결과)과 파일(새 조건)이 달라지지 않게
            disabled={exporting || total === 0 || loading || searchPending || !!error}
            title="지금 화면의 검색·필터·정렬 결과를 현재가로 내려받아요. 기간별 이력은 '이력 내보내기' 메뉴에서 받을 수 있어요."
            className="flex-1 sm:flex-none min-h-9 px-3 py-2 bg-green-600 text-white rounded-md hover:bg-green-700 disabled:opacity-50 text-sm"
          >
            {exporting ? '내려받는 중…' : '현재가 엑셀 내려받기'}
          </button>
        </div>
      </div>

      {/* 처음 불러올 때만 뼈대 — 검색·필터를 바꿔 다시 불러올 때는 검색창을 그대로 두고 목록만 흐리게(입력이 끊기지 않게) */}
      {loading && !filterCounts && <DashboardSkeleton />}

      {error && (
        <div role="alert" className="mx-auto max-w-md py-12 text-center">
          <p className="text-red-600">대시보드를 불러오지 못했어요: {error}</p>
          <button
            type="button"
            onClick={() => refetch()}
            className="mt-3 min-h-9 rounded-md border border-gray-300 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50"
          >
            다시 불러오기
          </button>
        </div>
      )}

      {!loading && !searchPending && !error && !isFiltered && total === 0 && (
        <div className="text-center py-12 text-gray-400">
          등록된 상품이 없어요. 상품 관리에서 상품을 추가해 주세요.
        </div>
      )}

      {/* 다시 불러오는 중·검색어 입력 대기 중에는 직전 0건으로 '상품 없음'을 판단하지 않는다 — 검색어를 지울 때 검색창이 사라지지 않게 */}
      {!error && filterCounts && (isFiltered || total > 0 || loading || searchPending) && (
        <>
          {!baseline && (
            <div className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
              비교 기준 채널이 정해지지 않았어요. 기준 채널을 하나 정해야 채널별 가격 차이가
              보여요.
            </div>
          )}

          <DashboardFilterCards
            value={filter}
            onChange={setFilter}
            counts={counts}
            baseName={baseName}
            tolPct={Number(tol)}
            isScoped={search.trim() !== '' || brandSelection.size > 0}
            compare={comparable}
          />

          <div className="mb-4 flex flex-wrap items-center gap-3 justify-between">
            <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[280px]">
              <SearchInput
                value={search}
                onChange={setSearch}
                placeholder={isJkm ? '상품명·자재코드 검색…' : undefined}
              />
              {/* JKM 상품은 브랜드가 없다 */}
              {!isJkm && (
                <BrandFilter
                  brands={brands}
                  selected={brandSelection}
                  onChange={setBrandSelection}
                  counts={brandCounts.byId}
                  uncategorizedCount={brandCounts.uncategorized}
                />
              )}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {isJkm && (
                <span className="hidden md:inline-flex">
                  <Segmented
                    label="보기"
                    value={layout}
                    onChange={setLayout}
                    options={[
                      { value: 'list', label: '상품 목록' },
                      { value: 'table', label: '채널별 표' },
                    ]}
                  />
                </span>
              )}
              {comparable && (
              <>
              <Segmented
                label={`${baseName} 대비`}
                value={compareMode}
                onChange={setCompareMode}
                options={[
                  { value: 'diff', label: '차액' },
                  { value: 'pct', label: '%' },
                ]}
              />
              <Segmented
                label="비쌈 기준"
                title={`${baseName}보다 이 비율을 넘게 비싸면 빨갛게 표시해요`}
                value={tol}
                onChange={setTol}
                options={TOL_OPTIONS.map((v) => ({ value: v, label: `${v}%` }))}
              />
              </>
              )}
              <SortSelect value={sort} onChange={setSort} baseName={baseName} compare={comparable} />
            </div>
          </div>

          <ActiveFilterChips
            items={activeChips}
            onClearAll={activeChips.length > 0 ? clearAllFilters : undefined}
            matchedCount={total}
            totalCount={counts.all}
          />

          <div ref={listTopRef} className="scroll-mt-4" />
          <div aria-busy={loading} className={loading ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
          {items.length === 0 ? (
            <div className="bg-white rounded-lg shadow-sm border p-12 text-center text-gray-400">
              조건에 맞는 상품이 없어요.
            </div>
          ) : (
            <>
              {/* 모바일은 카드, 데스크톱은 표(JKM은 상품 목록이 기본, 채널별 표로 바꿀 수 있다) */}
              <div className="md:hidden">
                {totalPages > 1 && (
                  <div className="mb-3">
                    <Pagination page={page} totalPages={totalPages} totalItems={total} onChange={setPage} compact />
                  </div>
                )}
                <ComparisonCardList
                  data={items}
                  channels={channels}
                  baseline={baseline}
                  compareMode={compareMode}
                  tolPct={Number(tol)}
                />
              </div>
              <div className={`hidden md:block ${jkmList ? '' : 'bg-white rounded-lg shadow-sm border border-gray-200'}`}>
                {jkmList ? (
                  <>
                    <div className="mb-3 bg-white rounded-lg shadow-sm border border-gray-200">
                <Pagination
                  page={page}
                  totalPages={totalPages}
                  totalItems={total}
                  onChange={setPage}
                  bar={{
                    pageSize,
                    extra: (
                      <label className="inline-flex items-center gap-1.5 text-gray-600">
                        <span className="sr-only">한 쪽에 보일 상품 수</span>
                        <select
                          value={sizeRaw}
                          onChange={(e) => {
                            setSizeRaw(e.target.value as (typeof PAGE_SIZES)[number]);
                            setPage(1);
                          }}
                          className="min-h-8 px-2 py-1 border border-gray-300 rounded bg-white text-sm"
                        >
                          {PAGE_SIZES.map((s) => (
                            <option key={s} value={s}>
                              {s}개씩
                            </option>
                          ))}
                        </select>
                      </label>
                    ),
                  }}
                />
                    </div>
                    <ComparisonCardList
                      data={items}
                      channels={channels}
                      baseline={baseline}
                      compareMode={compareMode}
                      tolPct={Number(tol)}
                      wide
                    />
                  </>
                ) : (
                  <>
                <Pagination
                  page={page}
                  totalPages={totalPages}
                  totalItems={total}
                  onChange={setPage}
                  bar={{
                    pageSize,
                    extra: (
                      <label className="inline-flex items-center gap-1.5 text-gray-600">
                        <span className="sr-only">한 쪽에 보일 상품 수</span>
                        <select
                          value={sizeRaw}
                          onChange={(e) => {
                            setSizeRaw(e.target.value as (typeof PAGE_SIZES)[number]);
                            setPage(1);
                          }}
                          className="min-h-8 px-2 py-1 border border-gray-300 rounded bg-white text-sm"
                        >
                          {PAGE_SIZES.map((s) => (
                            <option key={s} value={s}>
                              {s}개씩
                            </option>
                          ))}
                        </select>
                      </label>
                    ),
                  }}
                />
                {/* 쪽을 넘겨도 다시 만들지 않는다 — 세로는 표가 첫 행으로 올리고, 보던 채널 열(가로 위치)은 유지 */}
                <ComparisonTable
                  data={items}
                  channels={channels}
                  baseline={baseline}
                  sort={sort}
                  onSortChange={setSort}
                  baseSortable={comparable}
                  compareMode={compareMode}
                  tolPct={Number(tol)}
                />
                  </>
                )}
              </div>

              {/* 카드 아래쪽 페이지 이동(모바일, JKM 상품 목록) — 표는 표 위 막대만 */}
              <div className={`mt-4 ${jkmList ? '' : 'md:hidden'}`}>
                <Pagination
                  page={page}
                  totalPages={totalPages}
                  totalItems={total}
                  onChange={(p) => {
                    setPage(p);
                    // 아래쪽 컨트롤로 넘기면 새 페이지의 첫 항목이 보이도록 목록 위로 올린다
                    listTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                />
              </div>
            </>
          )}
          </div>
        </>
      )}
    </div>
  );
}

/** 두세 개 중 하나를 고르는 버튼 묶음 — 대시보드 표시 방식 조절 */
function Segmented<T extends string>({
  label,
  title,
  value,
  onChange,
  options,
}: {
  label: string;
  title?: string;
  value: T;
  onChange: (next: T) => void;
  options: { value: T; label: string }[];
}) {
  return (
    <div className="inline-flex items-center gap-2" title={title}>
      <span className="text-xs text-gray-500">{label}</span>
      <div role="group" aria-label={label} className="inline-flex rounded-md border border-gray-300 overflow-hidden">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            aria-pressed={o.value === value}
            onClick={() => onChange(o.value)}
            className={`px-2.5 py-1.5 text-xs ${
              o.value === value ? 'bg-gray-900 text-white' : 'bg-white text-gray-700 hover:bg-gray-50'
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}
