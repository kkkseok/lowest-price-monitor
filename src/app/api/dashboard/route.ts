import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase';
import type {
  Channel,
  ChannelInfo,
  ChannelPrice,
  ChannelStatus,
  ChannelUrls,
  DashboardFilterKey,
  DashboardResponse,
  DashboardSortKey,
  PriceLog,
  PriceWithChange,
  ProductIdsResponse,
  StockStatus,
} from '@/types/database';
import {
  dateKeyKST,
  daysAgoKeyKST,
  startOfDayKstISO,
  endOfDayKstISO,
} from '@/lib/date-utils';
import { chunkArray, selectAllRange, selectByIdChunks } from '@/lib/query-chunk';
import { resolveSearchBrandIds, UNCATEGORIZED_BRAND_ID } from '@/lib/products-query';
import { getChannels } from '@/lib/channels';
import { baselineChannel, visibleChannels } from '@/lib/channel-utils';
import { classifyFailure } from '@/lib/failure-cause';
import { computeFilterCounts, matchesFilter, sortItems } from '@/lib/price-utils';

type Supabase = ReturnType<typeof createServiceClient>;

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;
const SORT_KEYS: DashboardSortKey[] = ['default', 'gap', 'drop', 'rise', 'price_asc', 'price_desc', 'name'];
const FILTER_KEYS: DashboardFilterKey[] = ['all', 'cheaper', 'soldOut', 'failed', 'changed', 'noBaseline'];

interface ProductRow {
  id: string;
  name: string;
  sabangnet_code: string | null;
  brand_id: string | null;
  brand?: { id: string; name: string } | null;
  channel_urls: ChannelUrls | null;
}

/**
 * 대시보드 메인 화면용 통합 라우트 (v3 — 비교 기준 채널 중심).
 *
 * 5,000상품 전체의 latest+sparkline을 한 응답에 담으면 수 MB가 되므로:
 *  - 검색(q)·브랜드·필터를 서버에서 적용
 *  - 필터별 카운트·브랜드 카운트는 전체 필터셋 기준으로 계산
 *  - items는 페이지 슬라이스만, sparklines는 페이지 내 상품만 조회
 *  - 현재가는 price_daily(오늘/어제 2일 슬라이스)에서 — product .in() 없이 날짜 인덱스 스캔
 *  - 채널 목록·순서는 channels 레지스트리(노출 채널만) — 응답에 함께 실어 화면이 따로 묻지 않게
 *
 * ?ids_only=true → 필터 결과 전체의 { ids, total } ("필터된 N개 수집"용)
 * ?all=true      → 페이지네이션 없이 전체 items (엑셀 스냅샷용, sparklines 제외)
 */
export async function GET(request: NextRequest) {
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

    // 1) 활성 상품 전체 (검색어만 적용 — brand_counts가 "검색 후" 기준이라 브랜드 필터 전 셋도 필요)
    const searchBrandIds = await resolveSearchBrandIds(supabase, q);
    const searchedProducts = await selectAllRange<ProductRow>((from, to) => {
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
        return NextResponse.json(empty);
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
      return NextResponse.json(empty);
    }

    const productIds = products.map((p) => p.id);

    // 2) 전체 필터셋의 현재가·상태 조립 (price_daily 2일 슬라이스, 폴백: price_logs)
    const [allItems, lastCollectedAt] = await Promise.all([
      buildItems(supabase, products, productIds, channels),
      buildLastCollectedAt(supabase),
    ]);

    // 3) 전체 기준 집계 + 필터
    const counts = computeFilterCounts(allItems, baseline);
    const brandCounts = buildBrandCounts(searchedProducts);
    const filteredItems = allItems.filter((item) => matchesFilter(item, filter, baseline));

    if (idsOnly) {
      const body: ProductIdsResponse = {
        ids: filteredItems.map((i) => i.product_id),
        total: filteredItems.length,
      };
      return NextResponse.json(body);
    }

    // 5) 정렬 → 페이지 슬라이스 + 페이지 상품만 sparkline
    const sortedItems = sortItems(filteredItems, sortKey, baseline);
    const pageItems = wantAll
      ? sortedItems
      : sortedItems.slice((page - 1) * pageSize, page * pageSize);
    const sparklines = wantAll
      ? {}
      : await buildSparklines(supabase, pageItems.map((i) => i.product_id), days, baseline);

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
    return NextResponse.json(body);
  } catch (err) {
    console.error('[api/dashboard]', err);
    const msg = err instanceof Error ? err.message : 'Internal server error';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

function buildBrandCounts(products: ProductRow[]): DashboardResponse['brand_counts'] {
  const byId: Record<string, number> = {};
  let uncategorized = 0;
  for (const p of products) {
    if (p.brand_id) byId[p.brand_id] = (byId[p.brand_id] ?? 0) + 1;
    else uncategorized++;
  }
  return { byId, uncategorized };
}

interface DailySlice {
  product_id: string;
  channel: Channel;
  date: string;
  latest_price: number;
  latest_store_name: string | null;
  latest_is_suspicious: boolean;
  latest_stock_status: StockStatus | null;
  latest_collected_at: string | null;
}

/** 채널 현재가 원천 — price_daily 행 또는 폴백 price_logs 행을 같은 모양으로 */
interface CurrentSource {
  price: number;
  store_name: string | null;
  is_suspicious: boolean;
  stock_status: StockStatus | null;
  collected_at: string | null;
}

interface LatestError {
  product_id: string;
  channel: Channel;
  error_message: string;
  created_at: string;
}

/**
 * 채널 상태 판정. "가격은 항상 보여주고 상태를 따로" — 가격 유무와 상태를 분리한다.
 * 가장 최근 시도가 실패면 그 실패가 상태(품절/수집 실패)이고, 앞서 수집된 가격은 그대로 남긴다.
 */
function deriveStatus(
  current: CurrentSource | undefined,
  latestError: LatestError | undefined
): { status: ChannelStatus; failure_message?: string } {
  const currentAt = current?.collected_at ? Date.parse(current.collected_at) : NaN;
  const errorAt = latestError ? Date.parse(latestError.created_at) : NaN;
  const errorIsLatest =
    !!latestError && (!current || !Number.isFinite(currentAt) || errorAt > currentAt);

  if (errorIsLatest && latestError) {
    const soldOut = classifyFailure(latestError.error_message) === 'soldout';
    return { status: soldOut ? 'sold_out' : 'failed', failure_message: latestError.error_message };
  }
  if (current) {
    if (current.stock_status === 'sold_out') return { status: 'sold_out' };
    if (current.stock_status === 'in_stock') return { status: 'on_sale' };
    return { status: 'unknown' };
  }
  // 오늘·어제 시도가 없다 — 과거 이력 유무는 attachLastKnown이 stale/pending으로 가른다
  return { status: 'pending' };
}

/**
 * 전체 필터셋의 PriceWithChange 조립.
 * 현재가는 price_daily의 latest_*(그날 최신, 정상 우선) — 기존 price_logs 직접 조회의
 * findFor(normal-first) 로직과 의미 동일. 오늘·어제 슬라이스가 모두 비면(백필 전 배포 등)
 * 기존 price_logs 경로로 폴백해 배포 순서 사고를 방지한다.
 */
async function buildItems(
  supabase: Supabase,
  products: ProductRow[],
  productIds: string[],
  channels: ChannelInfo[]
): Promise<PriceWithChange[]> {
  const todayStr = dateKeyKST();
  const yesterdayStr = daysAgoKeyKST(1);
  const codes = channels.map((c) => c.code);

  // (product:channel) → { today?: DailySlice; yesterday?: DailySlice }
  const dailyIndex = new Map<string, { today?: DailySlice; yesterday?: DailySlice }>();
  let dailyAvailable = false;
  try {
    // product .in() 불필요 — 날짜 인덱스 단일 스캔 (5,000상품 × 노출 채널 × 2일)
    const slice = await selectAllRange<DailySlice>((from, to) =>
      supabase
        .from('price_daily')
        .select(
          'product_id, channel, date, latest_price, latest_store_name, latest_is_suspicious, latest_stock_status, latest_collected_at'
        )
        .in('date', [todayStr, yesterdayStr])
        .in('channel', codes)
        .order('product_id', { ascending: true })
        .order('channel', { ascending: true })
        .order('date', { ascending: true })
        .range(from, to)
    );
    if (slice.length > 0) {
      dailyAvailable = true;
      const idSet = new Set(productIds);
      for (const row of slice) {
        if (!idSet.has(row.product_id)) continue;
        const key = `${row.product_id}:${row.channel}`;
        let entry = dailyIndex.get(key);
        if (!entry) {
          entry = {};
          dailyIndex.set(key, entry);
        }
        if (row.date === todayStr) entry.today = row;
        else if (row.date === yesterdayStr) entry.yesterday = row;
      }
    }
  } catch (e) {
    console.warn('[api/dashboard] price_daily 조회 실패 — price_logs 폴백:', e);
  }

  // 폴백: price_daily 미적용/백필 전 환경 — 기존 2일 로그 청크 조회
  const logIndex = new Map<string, PriceLog[]>();
  if (!dailyAvailable) {
    const logs = await selectByIdChunks<PriceLog>(productIds, (ids, from, to) =>
      supabase
        .from('price_logs')
        .select('*')
        .in('product_id', ids)
        .gte('collected_at', startOfDayKstISO(yesterdayStr))
        .lte('collected_at', endOfDayKstISO(todayStr))
        .order('collected_at', { ascending: false })
        .range(from, to)
    );
    for (const log of logs) {
      const key = `${log.product_id}:${log.channel}`;
      const arr = logIndex.get(key);
      if (arr) arr.push(log);
      else logIndex.set(key, [log]);
    }
  }

  const errorIndex = await buildLatestErrors(supabase, productIds, startOfDayKstISO(yesterdayStr));

  const items = products.map((product): PriceWithChange => {
    const urls: ChannelUrls = product.channel_urls ?? {};
    const prices: ChannelPrice[] = codes.map((channel) => {
      const key = `${product.id}:${channel}`;
      if (!urls[channel]) {
        // URL을 지운 채널의 과거 가격은 보이지 않는다 — 사용자가 일부러 뺀 채널일 수 있다
        return { channel, price: 0, store_name: null, change: null, status: 'no_url' };
      }

      let current: CurrentSource | undefined;
      let change: number | null = null;
      if (dailyAvailable) {
        const entry = dailyIndex.get(key);
        const today = entry?.today;
        const yesterday = entry?.yesterday;
        const source = today ?? yesterday;
        change = today && yesterday ? today.latest_price - yesterday.latest_price : null;
        if (source) {
          current = {
            price: source.latest_price,
            store_name: source.latest_store_name,
            is_suspicious: source.latest_is_suspicious,
            stock_status: source.latest_stock_status,
            collected_at: source.latest_collected_at ?? `${source.date}T00:00:00+09:00`,
          };
        }
      } else {
        // 폴백 경로 — 기존 findFor(정상 우선) 로직 그대로
        const channelLogs = logIndex.get(key) ?? [];
        const normal = channelLogs.filter((l) => !l.is_suspicious);
        const findFor = (arr: PriceLog[], dayKey: string): PriceLog | undefined =>
          arr.find((l) => dateKeyKST(l.collected_at) === dayKey);
        const todayLog = findFor(normal, todayStr) ?? findFor(channelLogs, todayStr);
        const yesterdayLog = findFor(normal, yesterdayStr) ?? findFor(channelLogs, yesterdayStr);
        const sourceLog = todayLog ?? yesterdayLog;
        change = todayLog && yesterdayLog ? todayLog.price - yesterdayLog.price : null;
        if (sourceLog) {
          current = {
            price: sourceLog.price,
            store_name: sourceLog.store_name,
            is_suspicious: sourceLog.is_suspicious,
            stock_status: sourceLog.stock_status ?? null,
            collected_at: sourceLog.collected_at,
          };
        }
      }

      const { status, failure_message } = deriveStatus(current, errorIndex.get(key));
      return {
        channel,
        price: current?.price ?? 0,
        store_name: current?.store_name ?? null,
        change,
        is_suspicious: current?.is_suspicious === true ? true : undefined,
        status,
        stock_status: current?.stock_status ?? null,
        failure_message,
        collected_at: current?.collected_at ?? null,
      };
    });

    return {
      product_id: product.id,
      product_name: product.name,
      sabangnet_code: product.sabangnet_code ?? null,
      brand_id: product.brand_id ?? null,
      brand_name: product.brand?.name ?? null,
      urls,
      prices,
    };
  });

  await attachLastKnown(supabase, items, yesterdayStr, codes.length);
  return items;
}

/**
 * (상품×채널)별 가장 최근 실패 1건 (since 이후). 상태 판정은 "가격 이후에 실패가 있었는가"만 보므로
 * 최신 1건이면 충분하다. RPC(022) 미적용이면 원본을 훑어 같은 결과를 만든다.
 */
async function buildLatestErrors(
  supabase: Supabase,
  productIds: string[],
  sinceIso: string
): Promise<Map<string, LatestError>> {
  let rows: LatestError[];
  try {
    rows = await selectAllRange<LatestError>((from, to) =>
      supabase
        .rpc('latest_scrape_errors_since', { p_since: sinceIso })
        .range(from, to)
    );
  } catch (e) {
    console.warn('[api/dashboard] latest_scrape_errors_since RPC 실패 — 원본 조회로 폴백:', e);
    rows = await selectByIdChunks<LatestError>(productIds, (ids, from, to) =>
      supabase
        .from('scrape_errors')
        .select('product_id, channel, error_message, created_at')
        .in('product_id', ids)
        .gte('created_at', sinceIso)
        .order('created_at', { ascending: false })
        .range(from, to)
    );
  }
  const index = new Map<string, LatestError>();
  for (const row of rows) {
    const key = `${row.product_id}:${row.channel}`;
    const prev = index.get(key);
    if (!prev || Date.parse(row.created_at) > Date.parse(prev.created_at)) index.set(key, row);
  }
  return index;
}

/** PostgREST 1,000행 상한 — RPC 1회 결과(상품 × 노출 채널)가 이 아래로 들어오게 청크를 정한다 */
const RPC_ROW_BUDGET = 900;
/** RPC 미적용 환경 폴백의 조회 창 — price_daily 최신 일자로부터 이 일수만 거슬러 본다 */
const LAST_KNOWN_FALLBACK_DAYS = 14;

type LastKnownRow = {
  product_id: string;
  channel: Channel;
  date: string;
  latest_price: number;
  latest_store_name: string | null;
};

/**
 * 오늘/어제 값이 없는(price=0) 채널에 마지막 수집값을 붙인다 (표시 전용, items를 제자리 수정).
 * URL이 등록된 채널만 대상 — URL 없는 채널의 과거값은 사용자가 지운 채널일 수 있어 보이지 않는다.
 */
async function attachLastKnown(
  supabase: Supabase,
  items: PriceWithChange[],
  beforeKey: string,
  channelCount: number
): Promise<void> {
  const needIds = items
    .filter((item) => item.prices.some((p) => p.price <= 0 && !!item.urls[p.channel]))
    .map((item) => item.product_id);
  if (needIds.length === 0) return;
  const chunkSize = Math.max(1, Math.floor(RPC_ROW_BUDGET / Math.max(1, channelCount)));

  let rows: LastKnownRow[];
  try {
    rows = (
      await Promise.all(
        chunkArray(needIds, chunkSize).map(async (chunk) => {
          const { data, error } = await supabase.rpc('latest_price_before', {
            p_product_ids: chunk,
            p_before: beforeKey,
          });
          if (error) throw new Error(error.message);
          return (data ?? []) as LastKnownRow[];
        })
      )
    ).flat();
  } catch (e) {
    console.warn('[api/dashboard] latest_price_before RPC 실패 — 최근 구간 조회로 폴백:', e);
    rows = await lastKnownFallback(supabase, needIds, beforeKey);
  }

  const index = new Map<string, LastKnownRow>();
  for (const row of rows) index.set(`${row.product_id}:${row.channel}`, row);

  for (const item of items) {
    for (const p of item.prices) {
      if (p.price > 0 || !item.urls[p.channel]) continue;
      const row = index.get(`${item.product_id}:${p.channel}`);
      if (row && row.latest_price > 0) {
        p.last_known = {
          price: row.latest_price,
          store_name: row.latest_store_name,
          date: row.date,
        };
        // 오늘·어제 시도가 없었을 뿐 이력은 있다 — "수집 전"이 아니라 "M/D 기준"
        if (p.status === 'pending') p.status = 'stale';
      }
    }
  }
}

/**
 * 021 마이그레이션 적용 전 폴백. 이력 전체를 훑지 않도록 price_daily 최신 일자 기준
 * LAST_KNOWN_FALLBACK_DAYS 창만 본다 — 전역 수집 중단 시 마지막 값들은 이 창에 몰려 있다.
 */
async function lastKnownFallback(
  supabase: Supabase,
  productIds: string[],
  beforeKey: string
): Promise<LastKnownRow[]> {
  const { data: newest, error } = await supabase
    .from('price_daily')
    .select('date')
    .lt('date', beforeKey)
    .order('date', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!newest?.date) return [];

  const anchor = new Date(`${newest.date}T00:00:00+09:00`);
  const sinceKey = daysAgoKeyKST(LAST_KNOWN_FALLBACK_DAYS - 1, anchor);
  const rows = await selectByIdChunks<LastKnownRow>(productIds, (ids, from, to) =>
    supabase
      .from('price_daily')
      .select('product_id, channel, date, latest_price, latest_store_name')
      .in('product_id', ids)
      .gte('date', sinceKey)
      .lt('date', beforeKey)
      // RPC와 같은 기준 — 정상 로그가 있던 날만
      .not('min_price', 'is', null)
      .order('date', { ascending: true })
      .range(from, to)
  );
  // 날짜 오름차순이라 같은 키는 뒤에 오는 행(최신)이 덮어쓴다 — 호출측 Map이 그대로 처리
  return rows;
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
