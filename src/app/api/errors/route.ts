import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase';
import { requestCompany } from '@/lib/company';
import type { Channel } from '@/types/database';
import { selectAllRange, selectByIdChunks } from '@/lib/query-chunk';

export interface ErrorGroupRow {
  product_id: string;
  product_name: string;
  brand_name: string | null;
  channel: Channel;
  consecutive_failures: number;
  last_failure_at: string;
  last_failure_message: string;
  last_success_at: string | null;
}

interface RawErrorRow {
  id: string;
  product_id: string;
  channel: string;
  error_message: string;
  created_at: string;
  products: {
    name: string;
    brand: { name: string } | null;
  } | null;
}

interface RawSuccessRow {
  product_id: string;
  channel: string;
  collected_at: string;
}

export async function GET(request: NextRequest) {
  try {
    const supabase = createServiceClient();
    const company = requestCompany(request);
    const { searchParams } = new URL(request.url);

    const limit = parseInt(searchParams.get('limit') || '50', 10);
    const productId = searchParams.get('product_id');
    const groupBy = searchParams.get('group_by') === 'product_channel' ? 'group' : 'flat';

    if (groupBy === 'flat') {
      let query = supabase
        .from('scrape_errors')
        .select('*, products!inner(name, company, brand:brands(name))')
        .eq('products.company', company)
        // 건너뜀은 상품 문제가 아니라 판매처 접속 차단의 결과 — 실패 목록에 섞지 않는다
        .eq('skipped', false)
        .order('created_at', { ascending: false })
        .limit(limit);

      if (productId) {
        query = query.eq('product_id', productId);
      }

      const { data, error } = await query;

      if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 });
      }

      const result = (data || []).map((row) => {
        const r = row as unknown as RawErrorRow;
        return {
          id: r.id,
          product_id: r.product_id,
          product_name: r.products?.name ?? '알 수 없음',
          brand_name: r.products?.brand?.name ?? null,
          channel: r.channel,
          error_message: r.error_message,
          created_at: r.created_at,
        };
      });

      return NextResponse.json(result);
    }

    // group_by=product_channel: 최근 14일 내 에러를 (product, channel) 단위로 묶고
    // 마지막 성공 시각까지 join.
    const since = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();

    // 장애 때 에러가 1,000행(max-rows)을 넘기 쉬운데, 그때 잘리면 가장 필요한 화면이 틀린다
    let errs: RawErrorRow[];
    try {
      errs = await selectAllRange<RawErrorRow>((from, to) => {
        let q = supabase
          .from('scrape_errors')
          .select('id, product_id, channel, error_message, created_at, products!inner(name, company, brand:brands(name))')
          .eq('products.company', company)
          .gte('created_at', since)
          .eq('skipped', false)
          .order('created_at', { ascending: false })
          .order('id', { ascending: true });
        if (productId) q = q.eq('product_id', productId);
        return q.range(from, to);
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : '수집 실패 기록을 불러오지 못했어요';
      return NextResponse.json({ error: message }, { status: 500 });
    }

    const groups = new Map<
      string,
      {
        product_id: string;
        product_name: string;
        brand_name: string | null;
        channel: Channel;
        latest_failure: RawErrorRow | null;
        failure_count: number;
        failure_times: string[];
      }
    >();

    for (const r of errs) {
      const key = `${r.product_id}:${r.channel}`;
      const existing = groups.get(key);
      if (existing) {
        existing.failure_count++;
        existing.failure_times.push(r.created_at);
      } else {
        groups.set(key, {
          product_id: r.product_id,
          product_name: r.products?.name ?? '알 수 없음',
          brand_name: r.products?.brand?.name ?? null,
          channel: r.channel as Channel,
          latest_failure: r,
          failure_count: 1,
          failure_times: [r.created_at],
        });
      }
    }

    if (groups.size === 0) {
      return NextResponse.json([]);
    }

    // 그룹 단위로 마지막 성공 시각 조회 — (product_id, channel) 쌍을 OR 결합
    const productIds = Array.from(new Set([...groups.values()].map((g) => g.product_id)));
    // 14일 창 밖의 성공은 연속 실패 판정에 영향이 없다(그 이전 실패는 애초에 조회 안 함).
    // 기간 제한이 없으면 상품별 전체 이력을 다 읽는다. 창 밖 성공은 last_success_at=null로 보인다
    const successes = await selectByIdChunks<RawSuccessRow>(productIds, (ids, from, to) =>
      supabase
        .from('price_logs')
        .select('product_id, channel, collected_at')
        .in('product_id', ids)
        .gte('collected_at', since)
        .order('collected_at', { ascending: false })
        .order('id', { ascending: true })
        .range(from, to)
    );

    const lastSuccess = new Map<string, string>();
    for (const r of successes) {
      const key = `${r.product_id}:${r.channel}`;
      if (!lastSuccess.has(key)) lastSuccess.set(key, r.collected_at);
    }

    // 마지막 성공 이후의 실패만 카운트 (연속 실패 정의)
    const result: ErrorGroupRow[] = [];
    for (const [key, g] of groups) {
      const lastSuccessAt = lastSuccess.get(key) ?? null;
      const successTime = lastSuccessAt ? new Date(lastSuccessAt).getTime() : 0;
      const consecutive = g.failure_times.filter(
        (t) => new Date(t).getTime() > successTime
      ).length;
      result.push({
        product_id: g.product_id,
        product_name: g.product_name,
        brand_name: g.brand_name,
        channel: g.channel,
        consecutive_failures: consecutive,
        last_failure_at: g.latest_failure?.created_at ?? '',
        last_failure_message: g.latest_failure?.error_message ?? '',
        last_success_at: lastSuccessAt,
      });
    }

    result.sort((a, b) => b.consecutive_failures - a.consecutive_failures);
    return NextResponse.json(result);
  } catch (err) {
    console.error('[api/errors]', err);
    return NextResponse.json({ error: '서버에서 문제가 생겼어요. 잠시 후 다시 시도해 주세요.' }, { status: 500 });
  }
}
