import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase';
import { resolveBrandId } from '@/lib/brands';
import { getChannelsCovering } from '@/lib/channels';
import { channelUrlErrors, unknownChannelCodes } from '@/lib/channel-utils';
import { PRODUCT_SELECT, mapProduct, type ProductRowWithBrand } from '@/lib/product-row';
import type { ChannelUrls, UpdateProductInput } from '@/types/database';

/** 단일 상품 조회 — 상세 페이지 헤더에서 사용 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const supabase = createServiceClient();

    const { data, error } = await supabase
      .from('products')
      .select(PRODUCT_SELECT)
      .eq('id', id)
      .maybeSingle();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    if (!data) {
      return NextResponse.json({ error: '상품을 찾을 수 없어요.' }, { status: 404 });
    }

    return NextResponse.json(mapProduct(data as unknown as ProductRowWithBrand));
  } catch (err) {
    console.error('[api/products/:id GET]', err);
    return NextResponse.json({ error: '서버에서 문제가 생겼어요. 잠시 후 다시 시도해 주세요.' }, { status: 500 });
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const body: UpdateProductInput = await request.json();

    const supabase = createServiceClient();
    const updateData: Record<string, unknown> = {};
    if (body.name !== undefined) updateData.name = body.name;
    if (body.sabangnet_code !== undefined)
      updateData.sabangnet_code = body.sabangnet_code?.trim() || null;
    if (body.material_code !== undefined)
      updateData.material_code = body.material_code?.trim() || null;
    if (body.is_active !== undefined) updateData.is_active = body.is_active;

    // 채널 URL은 부분 패치 — 보낸 채널만 바꾸고 나머지는 보존 (인라인 편집이 한 채널만 보낸다)
    if (body.channel_urls !== undefined) {
      const channels = await getChannelsCovering(supabase, Object.keys(body.channel_urls));
      const unknown = unknownChannelCodes(body.channel_urls, channels);
      if (unknown.length > 0) {
        return NextResponse.json(
          { error: `등록되지 않은 채널이에요: ${unknown.join(', ')}` },
          { status: 400 }
        );
      }
      const urlErrors = channelUrlErrors(body.channel_urls, channels);
      if (urlErrors.length > 0) {
        return NextResponse.json(
          { error: `URL을 저장할 수 없어요 — ${urlErrors.join(' / ')}` },
          { status: 400 }
        );
      }
      const { data: current, error: readErr } = await supabase
        .from('products')
        .select('channel_urls')
        .eq('id', id)
        .maybeSingle();
      if (readErr) {
        return NextResponse.json({ error: readErr.message }, { status: 500 });
      }
      if (!current) {
        return NextResponse.json({ error: '상품을 찾을 수 없어요.' }, { status: 404 });
      }
      const merged: ChannelUrls = { ...((current.channel_urls as ChannelUrls | null) ?? {}) };
      for (const [code, url] of Object.entries(body.channel_urls)) {
        const v = url?.trim();
        if (v) merged[code] = v;
        else delete merged[code];
      }
      updateData.channel_urls = merged;
    }

    // brand_id 직접 지정 우선, 그 다음 brand_name으로 매칭/생성, null이면 해제
    if (body.brand_id !== undefined) {
      updateData.brand_id = body.brand_id;
    } else if (body.brand_name !== undefined) {
      updateData.brand_id = await resolveBrandId(supabase, { brand_name: body.brand_name });
    }

    const { data, error } = await supabase
      .from('products')
      .update(updateData)
      .eq('id', id)
      .select(PRODUCT_SELECT)
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    if (!data) {
      return NextResponse.json({ error: '상품을 찾을 수 없어요.' }, { status: 404 });
    }

    return NextResponse.json(mapProduct(data as unknown as ProductRowWithBrand));
  } catch (err) {
    console.error('[api/products/:id PUT]', err);
    const msg = err instanceof Error ? err.message : '서버에서 문제가 생겼어요. 잠시 후 다시 시도해 주세요.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

/**
 * 상품 영구 삭제 (hard delete).
 * price_logs / scrape_errors는 ON DELETE CASCADE로 함께 삭제됨.
 */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const supabase = createServiceClient();

    const { error } = await supabase.from('products').delete().eq('id', id);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('[api/products/:id DELETE]', err);
    return NextResponse.json({ error: '서버에서 문제가 생겼어요. 잠시 후 다시 시도해 주세요.' }, { status: 500 });
  }
}
