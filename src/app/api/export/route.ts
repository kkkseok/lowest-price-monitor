import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase';
import { chunkArray, selectRangeWindow } from '@/lib/query-chunk';
import { dateKeyKST, endOfDayKstISO, monthsAgoKeyKST, startOfDayKstISO } from '@/lib/date-utils';
import { getChannels } from '@/lib/channels';
import { channelName, visibleChannels } from '@/lib/channel-utils';
import {
  EXPORT_IDS_PER_REQUEST,
  EXPORT_PAGE_MAX,
  type ExportRequest,
  type ExportRow,
} from '@/types/database';

// 5,000상품 × 장기간 조회는 오래 걸릴 수 있다 (Vercel Pro 이상에서 실효)
export const maxDuration = 300;

/** price_logs 원본 보존 개월 수 — purge_old_data(019)의 기본값과 일치해야 한다 */
const RAW_RETENTION_MONTHS = 6;

function isDateKey(s: unknown): s is string {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

function isNonNegativeInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

type ProductJoin = {
  name: string;
  sabangnet_code: string | null;
  brand: { name: string } | null;
} | null;

type LogRow = {
  channel: string;
  price: number;
  store_name: string | null;
  collected_at: string;
  product: ProductJoin;
};

type DailyRow = {
  date: string;
  channel: string;
  min_price: number | null;
  min_store_name: string | null;
  product: ProductJoin;
};

type Supabase = ReturnType<typeof createServiceClient>;

/**
 * Export 데이터 조회.
 *
 * GET → POST 전환 이유: product_ids 수천 개를 쿼리스트링에 직렬화하면 URL 길이
 * 한도(PostgREST 이전에 브라우저/프록시에서)로 깨진다. body로 받는다.
 *
 * - mode 'daily': price_daily 요약 조회 — 원본 보존 기간과 무관하게 전 기간 지원
 * - mode 'raw'  : price_logs 원본 — 보존 기간(6개월) 이내만. 그 이전은 daily 모드 안내
 *
 * 데이터 요청은 offset/limit 페이지로만 받는다. Vercel은 스트리밍이 아닌 응답을 4.5MB에서
 * 끊어(413) 5,000상품 × 일주일 원본(≈7만 행, ≈17MB)도 한 번에 못 내린다.
 * 응답이 limit보다 짧으면 마지막 페이지. 정렬은 페이지 경계가 안정적이도록 DB 키 순서이고,
 * 화면용 정렬은 클라이언트가 전부 받은 뒤 한다.
 * product_ids는 데이터 요청당 EXPORT_IDS_PER_REQUEST개까지 — 클라이언트가 묶음으로 나눠 부른다
 * (서버에서 id 청크로 쪼개면 청크 간 전역 순서가 없어 offset이 성립하지 않는다).
 * count_only는 개수 제한 없이 서버가 청크로 센다.
 */
export async function POST(request: NextRequest) {
  try {
    let body: ExportRequest;
    try {
      body = (await request.json()) as ExportRequest;
    } catch {
      return NextResponse.json({ error: '잘못된 요청 본문입니다.' }, { status: 400 });
    }

    const { start_date: startDate, end_date: endDate } = body;
    if (!isDateKey(startDate) || !isDateKey(endDate)) {
      return NextResponse.json(
        { error: 'start_date와 end_date는 YYYY-MM-DD 형식으로 필수입니다.' },
        { status: 400 }
      );
    }
    const mode = body.mode === 'daily' ? 'daily' : 'raw';
    const includeSuspicious = body.include_suspicious === true;
    const countOnly = body.count_only === true;

    const targetIds: string[] | null = body.product_ids?.length
      ? Array.from(new Set(body.product_ids.filter((x) => typeof x === 'string' && x)))
      : null;

    const offset = body.offset ?? 0;
    const limit = body.limit ?? EXPORT_PAGE_MAX;
    if (!countOnly) {
      if (!isNonNegativeInt(offset) || !isNonNegativeInt(limit) || limit === 0 || limit > EXPORT_PAGE_MAX) {
        return NextResponse.json(
          { error: `offset은 0 이상, limit은 1~${EXPORT_PAGE_MAX} 사이 정수여야 합니다.` },
          { status: 400 }
        );
      }
      if (targetIds && targetIds.length > EXPORT_IDS_PER_REQUEST) {
        return NextResponse.json(
          { error: `product_ids는 요청당 ${EXPORT_IDS_PER_REQUEST}개까지입니다. 나눠서 요청하세요.` },
          { status: 400 }
        );
      }
    }

    const supabase = createServiceClient();
    // 숨긴 채널(다나와)은 내보내기에서도 뺀다 — 화면과 엑셀이 다른 채널을 보여주지 않게
    const shown = visibleChannels(await getChannels(supabase));
    const codes = shown.map((c) => c.code);
    const nameOf = (code: string) => channelName(shown, code);

    if (mode === 'daily') {
      return await handleDaily(supabase, { startDate, endDate, targetIds, countOnly, codes, nameOf, offset, limit });
    }

    // raw 모드: 보존 기간 밖 요청 차단
    const cutoff = monthsAgoKeyKST(RAW_RETENTION_MONTHS);
    if (startDate < cutoff) {
      return NextResponse.json(
        {
          error:
            `원본 수집 로그는 최근 ${RAW_RETENTION_MONTHS}개월(${cutoff} 이후)만 보관됩니다. ` +
            `그 이전 기간은 "일별 최저가 요약" 모드를 사용하세요.`,
        },
        { status: 400 }
      );
    }

    // 날짜 키는 KST 일자다. UTC 자정으로 비교하면 08:00 KST 수집(전날 23:00Z)이 하루씩 밀린다
    const fromIso = startOfDayKstISO(startDate);
    const toIso = endOfDayKstISO(endDate);

    if (countOnly) {
      let count = 0;
      for (const chunk of targetIds ? chunkArray(targetIds, 100) : [null]) {
        let q = supabase
          .from('price_logs')
          .select('id', { count: 'exact', head: true })
          .in('channel', codes)
          .gte('collected_at', fromIso)
          .lte('collected_at', toIso);
        if (chunk) q = q.in('product_id', chunk);
        if (!includeSuspicious) q = q.eq('is_suspicious', false);
        const { count: c, error } = await q;
        if (error) return NextResponse.json({ error: error.message }, { status: 500 });
        count += c ?? 0;
      }
      return NextResponse.json({ rawCount: count, mode });
    }

    let data: LogRow[];
    try {
      data = await selectRangeWindow<LogRow>(offset, limit, (from, to) => {
        let q = supabase
          .from('price_logs')
          .select(
            'channel, price, store_name, collected_at, product:products(name, sabangnet_code, brand:brands(name))'
          )
          .in('channel', codes)
          .gte('collected_at', fromIso)
          .lte('collected_at', toIso)
          .order('collected_at', { ascending: true })
          .order('id', { ascending: true });
        if (targetIds) q = q.in('product_id', targetIds);
        if (!includeSuspicious) q = q.eq('is_suspicious', false);
        return q.range(from, to);
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : '가격 이력 조회 실패';
      return NextResponse.json({ error: message }, { status: 500 });
    }

    const rows: ExportRow[] = data.map((row) => ({
      date: dateKeyKST(row.collected_at),
      productName: row.product?.name || '',
      sabangnetCode: row.product?.sabangnet_code ?? null,
      brandName: row.product?.brand?.name ?? null,
      channel: nameOf(row.channel),
      price: row.price,
      storeName: row.store_name || null,
    }));

    return NextResponse.json(rows);
  } catch (err) {
    console.error('[api/export]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

/** daily 모드 — price_daily 요약 조회 (기간 무제한, 정상 로그의 일 최저가) */
async function handleDaily(
  supabase: Supabase,
  opts: {
    startDate: string;
    endDate: string;
    targetIds: string[] | null;
    countOnly: boolean;
    codes: string[];
    nameOf: (code: string) => string;
    offset: number;
    limit: number;
  }
) {
  const { startDate, endDate, targetIds, countOnly, codes, nameOf, offset, limit } = opts;

  if (countOnly) {
    // count는 정확·저렴 (요약 테이블이라 행 수 자체가 작다)
    let count = 0;
    for (const chunk of targetIds ? chunkArray(targetIds, 100) : [null]) {
      let q = supabase
        .from('price_daily')
        .select('product_id', { count: 'exact', head: true })
        .in('channel', codes)
        .gte('date', startDate)
        .lte('date', endDate)
        .not('min_price', 'is', null);
      if (chunk) q = q.in('product_id', chunk);
      const { count: c, error } = await q;
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      count += c ?? 0;
    }
    return NextResponse.json({ rawCount: count, mode: 'daily' });
  }

  let dailyRows: DailyRow[];
  try {
    dailyRows = await selectRangeWindow<DailyRow>(offset, limit, (from, to) => {
      let q = supabase
        .from('price_daily')
        .select('date, channel, min_price, min_store_name, product:products(name, sabangnet_code, brand:brands(name))')
        .in('channel', codes)
        .gte('date', startDate)
        .lte('date', endDate)
        .not('min_price', 'is', null)
        .order('date', { ascending: true })
        .order('product_id', { ascending: true })
        .order('channel', { ascending: true });
      if (targetIds) q = q.in('product_id', targetIds);
      return q.range(from, to);
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : '일별 요약 조회 실패';
    return NextResponse.json({ error: message }, { status: 500 });
  }

  const rows: ExportRow[] = dailyRows.map((r) => ({
    date: r.date,
    productName: r.product?.name || '',
    sabangnetCode: r.product?.sabangnet_code ?? null,
    brandName: r.product?.brand?.name ?? null,
    channel: nameOf(r.channel),
    price: r.min_price as number,
    storeName: r.min_store_name,
  }));

  return NextResponse.json(rows);
}
