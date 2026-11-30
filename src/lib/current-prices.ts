import type { createServiceClient } from '@/lib/supabase';
import type {
  Channel,
  ChannelInfo,
  ChannelPrice,
  ChannelStatus,
  ChannelUrls,
  PriceLog,
  PriceWithChange,
  StockStatus,
} from '@/types/database';
import { dateKeyKST, daysAgoKeyKST, startOfDayKstISO, endOfDayKstISO } from '@/lib/date-utils';
import { chunkArray, selectAllRange, selectByIdChunks } from '@/lib/query-chunk';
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
}

/** 이 개수 이하면 날짜 전체 스캔 대신 상품 id로 좁혀 조회 (상세 화면 등) */
const SCOPED_QUERY_MAX = 200;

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
 * 상품들의 PriceWithChange 조립 (channels = 화면 노출 채널, 정렬된 상태).
 * 현재가는 price_daily의 latest_*(그날 최신, 정상 우선). 오늘·어제 슬라이스가 모두 비면
 * price_logs 경로로 폴백해 배포 순서 사고를 방지한다.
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

  const dailyIndex = new Map<string, { today?: DailySlice; yesterday?: DailySlice }>();
  let dailyAvailable = false;
  try {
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
            .range(from, to)
        )
      : await selectAllRange<DailySlice>((from, to) =>
          supabase
            .from('price_daily')
            .select(columns)
            .in('date', [todayStr, yesterdayStr])
            .in('channel', codes)
            .order('product_id', { ascending: true })
            .order('channel', { ascending: true })
            .order('date', { ascending: true })
            .range(from, to)
        );
    // 소수 상품 조회에서는 "그 상품에 오늘·어제 값이 없음"과 "요약 테이블 없음"을 구분할 수 없어
    // 폴백을 타지 않는다 — 요약 테이블(015)은 이미 운영 중이다
    if (slice.length > 0 || scoped) {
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
    console.warn('[current-prices] price_daily 조회 실패 — price_logs 폴백:', e);
  }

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
  sinceIso: string,
  scoped: boolean
): Promise<Map<string, LatestError>> {
  let rows: LatestError[];
  try {
    rows = await selectAllRange<LatestError>((from, to) =>
      supabase
        .rpc('latest_scrape_errors_since', {
          p_since: sinceIso,
          p_product_ids: scoped ? productIds : null,
        })
        .range(from, to)
    );
  } catch (e) {
    console.warn('[current-prices] latest_scrape_errors_since RPC 실패 — 원본 조회로 폴백:', e);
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
    console.warn('[current-prices] latest_price_before RPC 실패 — 최근 구간 조회로 폴백:', e);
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
  return selectByIdChunks<LastKnownRow>(productIds, (ids, from, to) =>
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
}
