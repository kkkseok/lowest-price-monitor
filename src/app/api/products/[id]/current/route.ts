import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase';
import { getCompanyChannels } from '@/lib/channels';
import { baselineChannel } from '@/lib/channel-utils';
import { buildCurrentItems, type CurrentProductRow } from '@/lib/current-prices';
import type { ProductCurrentResponse } from '@/types/database';

/**
 * 상품 하나의 채널별 현재가·판매 상태. 대시보드 목록과 같은 모듈로 계산해
 * 상세 화면의 상태가 목록과 달라지지 않게 한다. 비활성 상품도 조회된다.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const supabase = createServiceClient();
    const productRes = await supabase
      .from('products')
      .select('id, name, sabangnet_code, brand_id, brand:brands(id, name), channel_urls, company')
      .eq('id', id)
      .maybeSingle();
    if (productRes.error) {
      return NextResponse.json({ error: productRes.error.message }, { status: 500 });
    }
    if (!productRes.data) {
      return NextResponse.json({ error: '상품을 찾을 수 없어요.' }, { status: 404 });
    }

    // 그 상품 회사의 채널만 — 다른 회사 목록의 채널이 '주소 없는 채널'로 잔뜩 붙지 않게.
    // getChannels가 레지스트리 순으로 정렬해 두므로 다시 정렬하지 않는다
    const registry = await getCompanyChannels(supabase, productRes.data.company);
    const channels = registry.filter((c) => c.is_visible);
    const [item] = await buildCurrentItems(
      supabase,
      [productRes.data as unknown as CurrentProductRow],
      channels
    );
    const body: ProductCurrentResponse = {
      channels,
      baseline: baselineChannel(channels)?.code ?? null,
      item,
    };
    return NextResponse.json(body);
  } catch (err) {
    console.error('[api/products/:id/current GET]', err);
    const msg = err instanceof Error ? err.message : '서버에서 문제가 생겼어요. 잠시 후 다시 시도해 주세요.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
