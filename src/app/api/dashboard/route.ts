import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase';
import {
  DASHBOARD_FILTER_KEYS,
  DEFAULT_TOL_PCT,
  type DashboardFilterKey,
  type DashboardResponse,
  type DashboardSortKey,
  type ProductIdsResponse,
} from '@/types/database';
import { selectAllRangeParallel } from '@/lib/query-chunk';
import { escapeIlikeTerm, resolveSearchBrandIds, UNCATEGORIZED_BRAND_ID } from '@/lib/products-query';
import { getCompanyChannels } from '@/lib/channels';
import { requestCompany } from '@/lib/company';
import { baselineChannel } from '@/lib/channel-utils';
import { buildCurrentItems, type CurrentProductRow } from '@/lib/current-prices';
import { computeFilterCounts, matchesFilter, sortItems } from '@/lib/price-utils';

type Supabase = ReturnType<typeof createServiceClient>;

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;
const SORT_KEYS: DashboardSortKey[] = ['default', 'spread', 'drop', 'rise', 'price_asc', 'price_desc', 'name'];

/**
 * 대시보드 메인 화면용 통합 라우트 (v3 — 비교 기준 채널 중심).
 *
 * 5,000상품 전체의 latest+sparkline을 한 응답에 담으면 수 MB가 되므로:
 *  - 검색(q)·브랜드·필터를 서버에서 적용
 *  - 필터별 카운트·브랜드 카운트는 전체 필터셋 기준으로 계산
 *  - items는 페이지 슬라이스만
 *  - 현재가·판매 상태는 lib/current-prices (상품 상세와 같은 계산)
 *  - 채널 목록·순서는 channels 레지스트리(노출 채널만) — 응답에 함께 실어 화면이 따로 묻지 않게
 *
 * ?ids_only=true → 필터 결과 전체의 { ids, total } ("필터된 N개 수집"용)
 * ?all=true      → 페이지네이션 없이 전체 items (엑셀 스냅샷용)
 */
/**
 * 단계별 소요를 Server-Timing 헤더로 — 운영 지연이 DB 왕복(리전)인지 계산인지
 * 브라우저 개발자 도구에서 바로 가를 수 있게. 값은 ms 숫자뿐이라 노출돼도 무해하다.
 */
function createTimer() {
  const start = performance.now();
  let last = start;
  const marks: string[] = [];
  return {
    mark(name: string) {
      const now = performance.now();
      marks.push(`${name};dur=${(now - last).toFixed(0)}`);
      last = now;
    },
    header(): string {
      return [...marks, `total;dur=${(performance.now() - start).toFixed(0)}`].join(', ');
    },
  };
}

export async function GET(request: NextRequest) {
  const timer = createTimer();
  const withTiming = (body: unknown) =>
    NextResponse.json(body, { headers: { 'Server-Timing': timer.header() } });
  try {
    const { searchParams } = new URL(request.url);
    const q = (searchParams.get('q') ?? '').trim();
    const brandIds = (searchParams.get('brand_ids') ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const rawFilter = searchParams.get('filter');
    const filter: DashboardFilterKey = DASHBOARD_FILTER_KEYS.includes(rawFilter as DashboardFilterKey)
      ? (rawFilter as DashboardFilterKey)
      : 'all';
    // 허용 범위(%) — '범위 밖' 필터 판정에 쓴다. 화면 버튼과 같은 값만 받는다
    const rawTol = Number(searchParams.get('tol'));
    const tolPct = [5, 10, 20].includes(rawTol) ? rawTol : DEFAULT_TOL_PCT;
    const page = Math.max(1, parseInt(searchParams.get('page') ?? '1', 10) || 1);
    const pageSize = Math.min(
      MAX_PAGE_SIZE,
      Math.max(1, parseInt(searchParams.get('page_size') ?? String(DEFAULT_PAGE_SIZE), 10) || DEFAULT_PAGE_SIZE)
    );
    const rawSort = searchParams.get('sort');
    const sortKey: DashboardSortKey = SORT_KEYS.includes(rawSort as DashboardSortKey)
      ? (rawSort as DashboardSortKey)
      : 'default';
    const idsOnly = searchParams.get('ids_only') === 'true';
    const wantAll = searchParams.get('all') === 'true';

    const supabase = createServiceClient();

    const company = requestCompany(request);
    // JKM은 상품마다 주소가 있는 채널이 적어 빈 칸이 많다 — 주소가 많은 채널부터. 투윙스는 기존 순서 그대로
    const registry = await getCompanyChannels(supabase, company, { byUsage: company === 'jkm' });
    // getChannels가 이미 레지스트리 순으로 정렬해 둔다 — 다시 정렬하면 JKM의 주소 많은 순이 풀린다
    const channels = registry.filter((c) => c.is_visible);
    const baseline = baselineChannel(channels)?.code ?? null;
    timer.mark('channels');

    // 1) 활성 상품 전체 (검색어만 적용 — brand_counts가 "검색 후" 기준이라 브랜드 필터 전 셋도 필요)
    const searchBrandIds = await resolveSearchBrandIds(supabase, q);
    const searchedProducts = await selectAllRangeParallel<CurrentProductRow>((from, to, withCount) => {
      let query = supabase
        .from('products')
        .select(
          'id, name, sabangnet_code, material_code, brand_id, brand:brands(id, name), channel_urls',
          withCount ? { count: 'exact' } : undefined
        )
        .eq('is_active', true)
        .eq('company', company);
      if (q) {
        const term = escapeIlikeTerm(q);
        if (term) {
          const orParts = [`name.ilike.*${term}*`, `sabangnet_code.ilike.*${term}*`, `material_code.ilike.*${term}*`];
          if (searchBrandIds.length > 0) {
            orParts.push(`brand_id.in.(${searchBrandIds.join(',')})`);
          }
          query = query.or(orParts.join(','));
        }
      }
      return query
        .order('created_at', { ascending: false })
        .order('id', { ascending: true })
        .range(from, to);
    });

    timer.mark('products');

    // 브랜드 필터 적용 셋 — counts·목록의 기준
    const products =
      brandIds.length === 0
        ? searchedProducts
        : searchedProducts.filter((p) => {
            if (p.brand_id) return brandIds.includes(p.brand_id);
            return brandIds.includes(UNCATEGORIZED_BRAND_ID);
          });

    if (products.length === 0) {
      if (idsOnly) {
        const empty: ProductIdsResponse = { ids: [], total: 0 };
        return withTiming(empty);
      }
      const empty: DashboardResponse = {
        channels,
        baseline,
        items: [],
        total: 0,
        page,
        page_size: pageSize,
        counts: computeFilterCounts([], baseline, tolPct),
        brand_counts: buildBrandCounts(searchedProducts),
        lastCollectedAt: await buildLastCollectedAt(supabase),
      };
      return withTiming(empty);
    }

    // 2) 전체 필터셋의 현재가·상태 조립
    const [allItems, lastCollectedAt] = await Promise.all([
      buildCurrentItems(supabase, products, channels),
      buildLastCollectedAt(supabase),
    ]);
    timer.mark('current');

    // 3) 전체 기준 집계 + 필터
    const counts = computeFilterCounts(allItems, baseline, tolPct);
    const brandCounts = buildBrandCounts(searchedProducts);
    const filteredItems = allItems.filter((item) => matchesFilter(item, filter, baseline, tolPct));

    if (idsOnly) {
      const body: ProductIdsResponse = {
        ids: filteredItems.map((i) => i.product_id),
        total: filteredItems.length,
      };
      return withTiming(body);
    }

    // 4) 정렬 → 페이지 슬라이스
    const sortedItems = sortItems(filteredItems, sortKey, baseline);
    const pageItems = wantAll
      ? sortedItems
      : sortedItems.slice((page - 1) * pageSize, page * pageSize);

    const body: DashboardResponse = {
      channels,
      baseline,
      items: pageItems,
      total: filteredItems.length,
      page: wantAll ? 1 : page,
      page_size: wantAll ? filteredItems.length : pageSize,
      counts,
      brand_counts: brandCounts,
      lastCollectedAt,
    };
    return withTiming(body);
  } catch (err) {
    console.error('[api/dashboard]', err);
    const msg = err instanceof Error ? err.message : '서버에서 문제가 생겼어요. 잠시 후 다시 시도해 주세요.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

function buildBrandCounts(products: CurrentProductRow[]): DashboardResponse['brand_counts'] {
  const byId: Record<string, number> = {};
  let uncategorized = 0;
  for (const p of products) {
    if (p.brand_id) byId[p.brand_id] = (byId[p.brand_id] ?? 0) + 1;
    else uncategorized++;
  }
  return { byId, uncategorized };
}

async function buildLastCollectedAt(supabase: Supabase): Promise<string | null> {
  const { data, error } = await supabase
    .from('price_logs')
    .select('collected_at')
    .order('collected_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return data?.collected_at ?? null;
}
