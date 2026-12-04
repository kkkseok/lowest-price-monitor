import { createQueryCache, useCachedQuery, invalidateQueryCache } from './useCachedQuery';
import { useDebouncedValue } from './useDebouncedValue';
import type { DashboardFilterKey, DashboardResponse, DashboardSortKey } from '@/types/database';

const SEARCH_DEBOUNCE_MS = 300;

export interface DashboardQuery {
  page: number;
  pageSize?: number;
  q?: string;
  brandIds?: string[];
  filter?: DashboardFilterKey;
  sort?: DashboardSortKey;
  /** 허용 범위(%) — '범위 밖' 필터 개수가 이 값에 따라 달라진다 */
  tol?: number;
}

export function buildDashboardParams(query: DashboardQuery, q: string): URLSearchParams {
  const params = new URLSearchParams();
  params.set('page', String(Math.max(1, query.page)));
  if (query.tol) params.set('tol', String(query.tol));
  params.set('page_size', String(query.pageSize ?? 50));
  if (q.trim()) params.set('q', q.trim());
  if (query.brandIds && query.brandIds.length > 0) {
    params.set('brand_ids', query.brandIds.join(','));
  }
  if (query.filter && query.filter !== 'all') params.set('filter', query.filter);
  if (query.sort && query.sort !== 'default') params.set('sort', query.sort);
  return params;
}

async function fetchDashboard(qs: string): Promise<DashboardResponse> {
  const res = await fetch(`/api/dashboard?${qs}`);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || '대시보드 데이터를 불러오지 못했습니다.');
  }
  return (await res.json()) as DashboardResponse;
}

// 쿼리 직렬화 키별 SWR 캐시 — 페이지 재진입 시 stale 캐시 즉시 표시 후 백그라운드 갱신
const dashboardCache = createQueryCache(fetchDashboard);

/** 상품 관리에서 등록·수정·삭제한 뒤 — 대시보드로 돌아오면 30초 캐시 대신 새로 받게 */
export function invalidateDashboard() {
  invalidateQueryCache(dashboardCache);
}

/**
 * 메인 대시보드 훅 (v3 — 비교 기준 채널 중심).
 * 검색·브랜드·필터·페이지가 전부 서버 쿼리 파라미터로 나가고,
 * 응답의 집계(counts/brand_counts)는 전체 필터셋 기준이다.
 */
export function useDashboard(query: DashboardQuery) {
  const debouncedQ = useDebouncedValue(query.q ?? '', SEARCH_DEBOUNCE_MS);
  const key = buildDashboardParams(query, debouncedQ).toString();

  const { data, loading, error, refetch } = useCachedQuery(dashboardCache, key);

  return {
    data,
    items: data?.items ?? [],
    total: data?.total ?? 0,
    channels: data?.channels ?? [],
    baseline: data?.baseline ?? null,
    counts: data?.counts ?? null,
    brandCounts: data?.brand_counts ?? { byId: {}, uncategorized: 0 },
    lastCollectedAt: data?.lastCollectedAt ?? null,
    loading,
    error,
    refetch,
    /** 검색어 입력을 아직 조회에 반영하지 않은 동안(디바운스) true — 화면 데이터는 이전 검색어 것이다 */
    searchPending: debouncedQ !== (query.q ?? ''),
  };
}
