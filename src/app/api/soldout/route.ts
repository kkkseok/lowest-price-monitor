import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase';
import { getCompanyChannels } from '@/lib/channels';
import { visibleChannels } from '@/lib/channel-utils';
import { requestCompany } from '@/lib/company';
import { buildCurrentItems, type CurrentProductRow } from '@/lib/current-prices';
import { daysAgoKeyKST } from '@/lib/date-utils';
import { shortFailureLabel } from '@/lib/failure-cause';
import { shownPrice } from '@/lib/price-utils';
import { selectAllRange, selectByIdChunks } from '@/lib/query-chunk';
import { soldoutSince, soldoutState, type SoldoutState } from '@/lib/soldout-view';
import { saleStatusReader } from '@/scraper/sites/sale-status';
import type { SoldoutResponse, SoldoutRow } from '@/types/database';

/** 품절 확인일을 찾아보는 기간 — 이보다 오래 품절이면 "이전부터"로 보인다 */
const SINCE_WINDOW_DAYS = 90;

const ORDER: Record<SoldoutState, number> = { sold_out: 0, failed: 1, on_sale: 2, pending: 3 };

/**
 * 품절 화면(JKM) — 지금 회사 활성 상품의 품절 확인 대상 주소(판매 상태 판독이 있는 사이트)를
 * 품절·확인 실패·판매중·확인 전으로 나눈다. 현재 상태는 대시보드와 같은 계산(lib/current-prices)을 쓴다.
 */
export async function GET(request: NextRequest) {
  try {
    const supabase = createServiceClient();
    const company = requestCompany(request);
    const channels = visibleChannels(await getCompanyChannels(supabase, company));
    const nameOf = new Map(channels.map((c) => [c.code, c.name]));
    const channelOrder = new Map(channels.map((c, i) => [c.code, i]));

    const products = await selectAllRange<CurrentProductRow & { material_code: string | null }>((from, to) =>
      supabase
        .from('products')
        .select('id, name, sabangnet_code, brand_id, channel_urls, material_code')
        .eq('is_active', true)
        .eq('company', company)
        .order('id', { ascending: true })
        .range(from, to)
    );
    const items = products.length > 0 ? await buildCurrentItems(supabase, products, channels) : [];
    const productOf = new Map(products.map((p) => [p.id, p]));

    const counts: SoldoutResponse['counts'] = { sold_out: 0, failed: 0, on_sale: 0, pending: 0 };
    const rows: SoldoutRow[] = [];
    for (const item of items) {
      for (const cp of item.prices) {
        const url = item.urls[cp.channel];
        if (!url || !saleStatusReader(url)) continue;
        const state = soldoutState(cp);
        counts[state]++;
        if (state !== 'sold_out' && state !== 'failed') continue;
        rows.push({
          product_id: item.product_id,
          product_name: item.product_name,
          material_code: productOf.get(item.product_id)?.material_code ?? null,
          channel: cp.channel,
          channel_name: nameOf.get(cp.channel) ?? cp.channel,
          url,
          state,
          since: null,
          since_open: false,
          price: shownPrice(cp)?.price ?? null,
          reason: state === 'failed' ? (cp.status === 'failed' ? shortFailureLabel(cp.failure_message) : '판매 상태를 읽지 못함') : null,
          checked_at: cp.collected_at ?? null,
        });
      }
    }

    // 품절 확인일: 품절인 (상품, 채널)의 일별 마지막 판매 상태로 품절이 시작된 날을 찾는다
    const soldIds = [...new Set(rows.filter((r) => r.state === 'sold_out').map((r) => r.product_id))];
    if (soldIds.length > 0) {
      const fromKey = daysAgoKeyKST(SINCE_WINDOW_DAYS);
      const daily = await selectByIdChunks<{ product_id: string; channel: string; date: string; latest_stock_status: string | null }>(
        soldIds,
        (ids, from, to) =>
          supabase
            .from('price_daily')
            .select('product_id, channel, date, latest_stock_status')
            .in('product_id', ids)
            .gte('date', fromKey)
            .order('product_id', { ascending: true })
            .order('channel', { ascending: true })
            .order('date', { ascending: true })
            .range(from, to)
      );
      const byKey = new Map<string, { date: string; stock: string | null }[]>();
      for (const d of daily) {
        const key = `${d.product_id}:${d.channel}`;
        byKey.set(key, [...(byKey.get(key) ?? []), { date: d.date, stock: d.latest_stock_status }]);
      }
      for (const r of rows) {
        if (r.state !== 'sold_out') continue;
        const { since, open } = soldoutSince(byKey.get(`${r.product_id}:${r.channel}`) ?? []);
        r.since = since;
        r.since_open = open && since === fromKey;
      }
    }

    rows.sort(
      (a, b) =>
        ORDER[a.state] - ORDER[b.state] ||
        a.product_name.localeCompare(b.product_name, 'ko') ||
        (channelOrder.get(a.channel) ?? 0) - (channelOrder.get(b.channel) ?? 0)
    );
    const body: SoldoutResponse = { counts, rows, since_window_days: SINCE_WINDOW_DAYS };
    return NextResponse.json(body);
  } catch (err) {
    console.error('[api/soldout]', err);
    const msg = err instanceof Error ? err.message : '서버에서 문제가 생겼어요. 잠시 후 다시 시도해 주세요.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
