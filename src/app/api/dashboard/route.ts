import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase';
import type {
  Channel,
  DashboardFilterKey,
  DashboardResponse,
  DashboardSortKey,
  ProductIdsResponse,
} from '@/types/database';
import { dateKeyKST, daysAgoKeyKST, startOfDayKstISO } from '@/lib/date-utils';
import { selectAllRange, selectByIdChunks } from '@/lib/query-chunk';
import { resolveSearchBrandIds, UNCATEGORIZED_BRAND_ID } from '@/lib/products-query';
import { getChannels } from '@/lib/channels';
import { baselineChannel, visibleChannels } from '@/lib/channel-utils';
import { buildCurrentItems, type CurrentProductRow } from '@/lib/current-prices';
import { computeFilterCounts, matchesFilter, sortItems } from '@/lib/price-utils';

type Supabase = ReturnType<typeof createServiceClient>;

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;
const SORT_KEYS: DashboardSortKey[] = ['default', 'spread', 'drop', 'rise', 'price_asc', 'price_desc', 'name'];
const FILTER_KEYS: DashboardFilterKey[] = ['all', 'soldOut', 'failed', 'changed', 'suspect', 'noBaseline'];

/**
 * 대시보드 메인 화면용 통합 라우트 (v3 — 비교 기준 채널 중심).
 *
 * 5,000상품 전체의 latest+sparkline을 한 응답에 담으면 수 MB가 되므로:
 *  - 검색(q)·브랜드·필터를 서버에서 적용
 *  - 필터별 카운트·브랜드 카운트는 전체 필터셋 기준으로 계산
 *  - items는 페이지 슬라이스만, sparklines는 페이지 내 상품만 조회
 *  - 현재가·판매 상태는 lib/current-prices (상품 상세와 같은 계산)
 *  - 채널 목록·순서는 channels 레지스트리(노출 채널만) — 응답에 함께 실어 화면이 따로 묻지 않게
 *
 * ?ids_only=true → 필터 결과 전체의 { ids, total } ("필터된 N개 수집"용)
 * ?all=true      → 페이지네이션 없이 전체 items (엑셀 스냅샷용, sparklines 제외)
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
    const days = Math.max(2, Math.min(parseInt(searchParams.get('days') || '7', 10), 30));
    const q = (searchParams.get('q') ?? '').trim();
    const brandIds = (searchParams.get('brand_ids') ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const rawFilter = searchParams.get('filter');
    const filter: DashboardFilterKey = FILTER_KEYS.includes(rawFilter as DashboardFilterKey)
      ? (rawFilter as DashboardFilterKey)
      : 'all';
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

    const registry = await getChannels(supabase);
    const channels = visibleChannels(registry);
    const baseline = baselineChannel(channels)?.code ?? null;
    timer.mark('channels');

    // 1) 활성 상품 전체 (검색어만 적용 — brand_counts가 "검색 후" 기준이라 브랜드 필터 전 셋도 필요)
    const searchBrandIds = await resolveSearchBrandIds(supabase, q);
    const searchedProducts = await selectAllRange<CurrentProductRow>((from, to) => {
      let query = supabase
        .from('products')
        .select('id, name, sabangnet_code, brand_id, brand:brands(id, name), channel_urls')
        .eq('is_active', true);
      if (q) {
        const term = q.replace(/[\\%_]/g, (m) => `\\${m}`).replace(/[,()]/g, ' ').trim();
        if (term) {
          const orParts = [`name.ilike.*${term}*`, `sabangnet_code.ilike.*${term}*`];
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
        sparklines: {},
        total: 0,
        page,
        page_size: pageSize,
        counts: computeFilterCounts([], baseline),
        brand_counts: buildBrandCounts(searchedProducts),
        lastCollectedAt: await buildLastCollectedAt(supabase).catch(() => null),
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
    const counts = computeFilterCounts(allItems, baseline);
    const brandCounts = buildBrandCounts(searchedProducts);
    const filteredItems = allItems.filter((item) => matchesFilter(item, filter, baseline));

    if (idsOnly) {
      const body: ProductIdsResponse = {
        ids: filteredItems.map((i) => i.product_id),
        total: filteredItems.length,
      };
      return withTiming(body);
    }

    // 4) 정렬 → 페이지 슬라이스 + 페이지 상품만 sparkline
    const sortedItems = sortItems(filteredItems, sortKey, baseline);
    const pageItems = wantAll
      ? sortedItems
      : sortedItems.slice((page - 1) * pageSize, page * pageSize);
    const sparklines = wantAll
      ? {}
      : await buildSparklines(supabase, pageItems.map((i) => i.product_id), days, baseline);
    timer.mark('sparklines');

    const body: DashboardResponse = {
      channels,
      baseline,
      items: pageItems,
      sparklines,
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
    const msg = err instanceof Error ? err.message : 'Internal server error';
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

/**
 * 페이지 내 상품만의 스파크라인 — 비교 기준 채널의 price_daily.min_price(정상 일 최저).
 * 기준 채널이 없으면 채널 구분 없이 그날 최저. price_daily가 없으면 price_logs 폴백.
 */
async function buildSparklines(
  supabase: Supabase,
  productIds: string[],
  days: number,
  baseline: Channel | null
): Promise<Record<string, number[]>> {
  if (productIds.length === 0) return {};
  const sinceKey = daysAgoKeyKST(days - 1);

  // (product → day → min price)
  const grouped = new Map<string, Map<string, number>>();
  let dailyOk = false;
  try {
    const rows = await selectByIdChunks<{
      product_id: string;
      date: string;
      min_price: number | null;
    }>(productIds, (ids, from, to) => {
      let query = supabase
        .from('price_daily')
        .select('product_id, date, min_price')
        .in('product_id', ids)
        .gte('date', sinceKey)
        .not('min_price', 'is', null);
      if (baseline) query = query.eq('channel', baseline);
      return query.order('date', { ascending: true }).range(from, to);
    });
    dailyOk = true;
    for (const row of rows) {
      if (row.min_price === null) continue;
      if (!grouped.has(row.product_id)) grouped.set(row.product_id, new Map());
      const dayMap = grouped.get(row.product_id)!;
      const prev = dayMap.get(row.date);
      if (prev === undefined || row.min_price < prev) dayMap.set(row.date, row.min_price);
    }
  } catch (e) {
    console.warn('[api/dashboard] sparkline price_daily 조회 실패 — price_logs 폴백:', e);
  }

  if (!dailyOk || grouped.size === 0) {
    const logs = await selectByIdChunks<{
      product_id: string;
      price: number;
      collected_at: string;
    }>(productIds, (ids, from, to) => {
      let query = supabase
        .from('price_logs')
        .select('product_id, price, collected_at')
        .in('product_id', ids)
        .eq('is_suspicious', false)
        .gte('collected_at', startOfDayKstISO(sinceKey));
      if (baseline) query = query.eq('channel', baseline);
      return query.range(from, to);
    });
    for (const log of logs) {
      const day = dateKeyKST(log.collected_at);
      if (!grouped.has(log.product_id)) grouped.set(log.product_id, new Map());
      const dayMap = grouped.get(log.product_id)!;
      const prev = dayMap.get(day);
      if (prev === undefined || log.price < prev) dayMap.set(day, log.price);
    }
  }

  const dayKeys: string[] = [];
  for (let i = days - 1; i >= 0; i--) {
    dayKeys.push(daysAgoKeyKST(i));
  }

  const result: Record<string, number[]> = {};
  for (const pid of productIds) {
    const dayMap = grouped.get(pid);
    const arr: number[] = [];
    let lastSeen: number | null = null;
    for (const dayKey of dayKeys) {
      const v = dayMap?.get(dayKey);
      if (v !== undefined) {
        lastSeen = v;
        arr.push(v);
      } else if (lastSeen !== null) {
        arr.push(lastSeen);
      }
    }
    result[pid] = arr.length >= 2 ? arr : [];
  }

  return result;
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
