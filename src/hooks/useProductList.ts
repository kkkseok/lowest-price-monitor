import { useState } from 'react';
import { createQueryCache, useCachedQuery } from './useCachedQuery';
import { useDebouncedValue } from './useDebouncedValue';
import type {
  ProductFacets,
  ProductListResponse,
  ProductMissingByChannel,
  ProductOpsFilter,
  ProductSortKey,
  ProductStatusFilter,
  SortDirection,
} from '@/types/database';

const SEARCH_DEBOUNCE_MS = 300;

export interface ProductListQuery {
  page: number;
  pageSize?: number;
  q?: string;
  status?: ProductStatusFilter;
  brandIds?: string[];
  ops?: ProductOpsFilter;
  sort?: ProductSortKey;
  dir?: SortDirection;
  /** 관리 화면처럼 절대값 카운트(필터 칩)가 필요한 곳만 true */
  includeFacets?: boolean;
}

function buildSearchParams(query: ProductListQuery, q: string): string {
  const params = new URLSearchParams();
  params.set('page', String(Math.max(1, query.page)));
  params.set('page_size', String(query.pageSize ?? 50));
  if (q.trim()) params.set('q', q.trim());
  if (query.status && query.status !== 'all') params.set('status', query.status);
  if (query.brandIds && query.brandIds.length > 0) {
    params.set('brand_ids', query.brandIds.join(','));
  }
  if (query.ops && query.ops !== 'none') params.set('ops', query.ops);
  if (query.sort && query.sort !== 'created') params.set('sort', query.sort);
  if (query.dir) params.set('dir', query.dir);
  if (query.includeFacets) params.set('include_facets', 'true');
  return params.toString();
}

async function fetchProductList(qs: string): Promise<ProductListResponse> {
  const res = await fetch(`/api/products?${qs}`);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || '상품 목록을 불러오지 못했습니다.');
  }
  return (await res.json()) as ProductListResponse;
}

// 쿼리 직렬화 키별 캐시. 페이지 재진입 시 즉시 stale 결과 노출 후 백그라운드 갱신.
const productListCache = createQueryCache(fetchProductList);

/**
 * 서버 페이지네이션 상품 목록 훅.
 * 이전 useProducts(전체 로드 후 클라이언트 필터)를 대체 — 상품 5,000개 규모에서
 * 전체 로드는 payload 수 MB + 1,000행 절단 문제가 있어 서버 필터/페이지로 전환.
 */
export function useProductList(query: ProductListQuery) {
  const debouncedQ = useDebouncedValue(query.q ?? '', SEARCH_DEBOUNCE_MS);
  const key = buildSearchParams(query, debouncedQ);

  const { data, loading, error, refetch } = useCachedQuery(productListCache, key);
  // 페이지/필터가 바뀌어도 마지막 facets를 유지해 칩 깜빡임 방지 — 렌더 중 보정 패턴으로
  // 새 응답에 값이 있을 때만 갱신하고, 값이 없는 응답이면 이전 값을 그대로 둔다
  const [facets, setFacets] = useState<ProductFacets | null>(data?.facets ?? null);
  if (data?.facets && data.facets !== facets) setFacets(data.facets);
  const [missingByChannel, setMissingByChannel] = useState<ProductMissingByChannel | null>(
    data?.missing_by_channel ?? null
  );
  if (data?.missing_by_channel && data.missing_by_channel !== missingByChannel) {
    setMissingByChannel(data.missing_by_channel);
  }

  return {
    items: data?.items ?? [],
    total: data?.total ?? 0,
    page: data?.page ?? query.page,
    pageSize: data?.page_size ?? query.pageSize ?? 50,
    facets,
    missingByChannel,
    loading,
    error,
    refetch,
  };
}
