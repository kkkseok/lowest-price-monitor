import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase';
import { normalizeBrand } from '@/lib/brand-utils';
import { getChannels } from '@/lib/channels';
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
      return NextResponse.json({ error: '상품을 찾을 수 없습니다.' }, { status: 404 });
    }

    return NextResponse.json(mapProduct(data as unknown as ProductRowWithBrand));
  } catch (err) {
    console.error('[api/products/:id GET]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

async function resolveBrandId(
  supabase: ReturnType<typeof createServiceClient>,
  brandName: string | null
): Promise<string | null> {
  if (!brandName) return null;
  const key = normalizeBrand(brandName);
  const { data: existing } = await supabase.from('brands').select('id, name');
  const hit = (existing ?? []).find((b) => normalizeBrand(b.name as string) === key);
  if (hit) return hit.id as string;
  const { data: created, error } = await supabase
    .from('brands')
    .insert({ name: brandName })
    .select('id')
    .single();
  if (error || !created) throw new Error(error?.message ?? '브랜드 생성 실패');
  return created.id as string;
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
    if (body.is_active !== undefined) updateData.is_active = body.is_active;

    // 채널 URL은 부분 패치 — 보낸 채널만 바꾸고 나머지는 보존 (인라인 편집이 한 채널만 보낸다)
    if (body.channel_urls !== undefined) {
      const channels = await getChannels(supabase);
      const unknown = unknownChannelCodes(body.channel_urls, channels);
      if (unknown.length > 0) {
        return NextResponse.json(
          { error: `등록되지 않은 채널입니다: ${unknown.join(', ')}` },
          { status: 400 }
        );
      }
      const urlErrors = channelUrlErrors(body.channel_urls, channels);
      if (urlErrors.length > 0) {
        return NextResponse.json(
          { error: `URL을 저장할 수 없습니다 — ${urlErrors.join(' / ')}` },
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
        return NextResponse.json({ error: '상품을 찾을 수 없습니다.' }, { status: 404 });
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
      updateData.brand_id = body.brand_name
        ? await resolveBrandId(supabase, body.brand_name.trim())
        : null;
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
      return NextResponse.json({ error: '상품을 찾을 수 없습니다.' }, { status: 404 });
    }

    return NextResponse.json(mapProduct(data as unknown as ProductRowWithBrand));
  } catch (err) {
    console.error('[api/products/:id PUT]', err);
    const msg = err instanceof Error ? err.message : 'Internal server error';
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
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
