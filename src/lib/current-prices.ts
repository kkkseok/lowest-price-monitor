import type { createServiceClient } from '@/lib/supabase';
import type {
  Channel,
  ChannelInfo,
  ChannelPrice,
  ChannelStatus,
  ChannelUrls,
  PriceWithChange,
  StockStatus,
} from '@/types/database';
import { dateKeyKST, daysAgoKeyKST, startOfDayKstISO } from '@/lib/date-utils';
import { chunkArray, selectAllRange, selectAllRangeParallel, selectByIdChunks } from '@/lib/query-chunk';
import { classifyFailure } from '@/lib/failure-cause';

/**
 * 채널별 현재가·판매 상태 조립 — 대시보드 목록과 상품 상세가 같은 값을 보도록 한 곳에 둔다.
 * (상세가 따로 계산하면 같은 상품의 상태가 화면마다 달라진다)
 */

type Supabase = ReturnType<typeof createServiceClient>;

export interface CurrentProductRow {
  id: string;
  name: string;
  sabangnet_code: string | null;
  brand_id: string | null;
  brand?: { id: string; name: string } | null;
  channel_urls: ChannelUrls | null;
  material_code?: string | null;
}

/** 이 개수 이하면 날짜 전체 스캔 대신 상품 id로 좁혀 조회 (상세 화면 등) */
const SCOPED_QUERY_MAX = 200;

interface DailySlice {
  product_id: string;
  channel: Channel;
  date: string;
  /** 가격 없는 품절이면 null (026) */
  latest_price: number | null;
  latest_store_name: string | null;
  latest_is_suspicious: boolean;
  latest_stock_status: StockStatus | null;
  latest_collected_at: string | null;
}

/** 채널 현재가 원천 — price_daily의 그날 latest_* */
export interface CurrentSource {
  price: number;
  store_name: string | null;
  is_suspicious: boolean;
  stock_status: StockStatus | null;
  collected_at: string | null;
}

export interface LatestError {
  product_id: string;
  channel: Channel;
  error_message: string;
  created_at: string;
}

/**
 * 채널 상태 판정. "가격은 항상 보여주고 상태를 따로" — 가격 유무와 상태를 분리한다.
 * 가장 최근 시도가 실패면 그 실패가 상태(품절/수집 실패)이고, 앞서 수집된 가격은 그대로 남긴다.
 */
export function deriveStatus(
  current: CurrentSource | undefined,
  latestError: LatestError | undefined
): { status: ChannelStatus; failure_message?: string } {
  const currentAt = current?.collected_at ? Date.parse(current.collected_at) : NaN;
  const errorAt = latestError ? Date.parse(latestError.created_at) : NaN;
  // 건너뜀은 이번에 요청하지 않았다는 뜻일 뿐 — 오늘·어제 받은 가격이 있으면 그 가격이 현재 상태다
  const skipped = !!latestError && classifyFailure(latestError.error_message) === 'skipped';
  const errorIsLatest =
    !!latestError &&
    !(skipped && current) &&
    (!current || !Number.isFinite(currentAt) || errorAt > currentAt);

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
 * 상품들의 PriceWithChange 조립 (channels = 화면 노출 채널, 정렬된 상태).
 * 현재가는 price_daily의 latest_*(그날 최신, 정상 우선).
 * 마이그레이션 미적용 대비 price_logs·원본 폴백은 두지 않는다 — 015/021/022는 운영에 적용돼 있고,
 * 폴백은 목록(전체 스캔)과 상세(id 조회)가 서로 다른 경로를 타 상태가 어긋나게 했으며
 * 수집이 멈춰 오늘·어제가 비면 빈 쿼리 수십 개를 매번 날렸다. 실패는 그대로 에러로 올린다.
 */
export async function buildCurrentItems(
  supabase: Supabase,
  products: CurrentProductRow[],
  channels: ChannelInfo[]
): Promise<PriceWithChange[]> {
  const todayStr = dateKeyKST();
  const yesterdayStr = daysAgoKeyKST(1);
  const codes = channels.map((c) => c.code);
  const productIds = products.map((p) => p.id);
  const scoped = productIds.length <= SCOPED_QUERY_MAX;

  const columns =
    'product_id, channel, date, latest_price, latest_store_name, latest_is_suspicious, latest_stock_status, latest_collected_at';
  // 전체 목록은 날짜 인덱스 단일 스캔(product .in() 없이), 소수 상품은 id로 좁힌다
  const slice = scoped
    ? await selectByIdChunks<DailySlice>(productIds, (ids, from, to) =>
        supabase
          .from('price_daily')
          .select(columns)
          .in('product_id', ids)
          .in('date', [todayStr, yesterdayStr])
          .in('channel', codes)
          .order('product_id', { ascending: true })
          .order('channel', { ascending: true })
          .order('date', { ascending: true })
          .range(from, to)
      )
    : await selectAllRangeParallel<DailySlice>((from, to, withCount) =>
        supabase
          .from('price_daily')
          .select(columns, withCount ? { count: 'exact' } : undefined)
          .in('date', [todayStr, yesterdayStr])
          .in('channel', codes)
          .order('product_id', { ascending: true })
          .order('channel', { ascending: true })
          .order('date', { ascending: true })
          .range(from, to)
      );

  const dailyIndex = new Map<string, { today?: DailySlice; yesterday?: DailySlice }>();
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

  const errorIndex = await buildLatestErrors(
    supabase,
    productIds,
    startOfDayKstISO(yesterdayStr),
    scoped
  );

  const items = products.map((product): PriceWithChange => {
    const urls: ChannelUrls = product.channel_urls ?? {};
    const prices: ChannelPrice[] = codes.map((channel) => {
      const key = `${product.id}:${channel}`;
      if (!urls[channel]) {
        // URL을 지운 채널의 과거 가격은 보이지 않는다 — 사용자가 일부러 뺀 채널일 수 있다
        return { channel, price: 0, store_name: null, change: null, status: 'no_url' };
      }

      const entry = dailyIndex.get(key);
      const today = entry?.today;
      const yesterday = entry?.yesterday;
      const source = today ?? yesterday;
      const change =
        today?.latest_price != null && yesterday?.latest_price != null
          ? today.latest_price - yesterday.latest_price
          : null;
      const current: CurrentSource | undefined = source
        ? {
            // 가격 없는 품절은 "지금 가격 없음"(0) — 화면은 마지막 가격을 지난 가격으로 보여 준다
            price: source.latest_price ?? 0,
            store_name: source.latest_store_name,
            is_suspicious: source.latest_is_suspicious,
            stock_status: source.latest_stock_status,
            collected_at: source.latest_collected_at ?? `${source.date}T00:00:00+09:00`,
          }
        : undefined;

      const { status, failure_message } = deriveStatus(current, errorIndex.get(key));
      // 오늘 가격 없는 품절인데 어제 가격이 있으면 그 값이 마지막 가격 (attachLastKnown은 어제 이전만 본다)
      const lastKnown =
        source === today && today?.latest_price == null && yesterday?.latest_price != null
          ? { price: yesterday.latest_price, store_name: yesterday.latest_store_name, date: yesterday.date }
          : undefined;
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
        ...(lastKnown ? { last_known: lastKnown } : {}),
      };
    });

    return {
      product_id: product.id,
      product_name: product.name,
      sabangnet_code: product.sabangnet_code ?? null,
      material_code: product.material_code ?? null,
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
 * 최신 1건이면 충분하다 (RPC latest_scrape_errors_since, 022).
 */
async function buildLatestErrors(
  supabase: Supabase,
  productIds: string[],
  sinceIso: string,
  scoped: boolean
): Promise<Map<string, LatestError>> {
  const rows = await selectAllRange<LatestError>((from, to) =>
    supabase
      .rpc('latest_scrape_errors_since', {
        p_since: sinceIso,
        p_product_ids: scoped ? productIds : null,
      })
      .order('product_id', { ascending: true })
      .order('channel', { ascending: true })
      .range(from, to)
  );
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

type LastKnownRow = {
  product_id: string;
  channel: Channel;
  date: string;
  latest_price: number | null;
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
    .filter((item) => item.prices.some((p) => p.price <= 0 && !p.last_known && !!item.urls[p.channel]))
    .map((item) => item.product_id);
  if (needIds.length === 0) return;
  const chunkSize = Math.max(1, Math.floor(RPC_ROW_BUDGET / Math.max(1, channelCount)));

  const rows = (
    await Promise.all(
      chunkArray(needIds, chunkSize).map(async (chunk) => {
        const { data, error } = await supabase.rpc('latest_price_before', {
          p_product_ids: chunk,
          p_before: beforeKey,
        });
        if (error) throw new Error(`latest_price_before 조회 실패: ${error.message}`);
        return (data ?? []) as LastKnownRow[];
      })
    )
  ).flat();

  const index = new Map<string, LastKnownRow>();
  for (const row of rows) index.set(`${row.product_id}:${row.channel}`, row);

  for (const item of items) {
    for (const p of item.prices) {
      if (p.price > 0 || p.last_known || !item.urls[p.channel]) continue;
      const row = index.get(`${item.product_id}:${p.channel}`);
      if (row && row.latest_price !== null && row.latest_price > 0) {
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
