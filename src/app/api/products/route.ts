import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase';
import { normalizeBrand } from '@/lib/brand-utils';
import {
  applyProductFilters,
  applyProductSort,
  parseProductListFilters,
  resolveSearchBrandIds,
} from '@/lib/products-query';
import { getChannels } from '@/lib/channels';
import { channelUrlErrors, cleanChannelUrls, unknownChannelCodes } from '@/lib/channel-utils';
import { PRODUCT_SELECT, mapProduct, type ProductRowWithBrand } from '@/lib/product-row';
import type {
  ProductFacets,
  ProductListResponse,
  CreateProductInput,
} from '@/types/database';

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;

/**
 * 상품 목록 — 서버 페이지네이션 + 서버 검색/필터/정렬.
 *
 * 이전 버전은 전체 select라 Supabase 기본 행 상한(1,000)에서 조용히 잘려
 * 상품 1,000개 초과 시 오래된 상품이 목록에서 "사라지는" 문제가 있었다.
 *
 * Query: page(1-base) / page_size(≤100) / q / status / brand_ids(__none__ 지원) /
 *        ops(none|noUrl|partialUrl|noBrand|missing:<채널코드>) / sort / dir / include_facets
 * 응답: ProductListResponse (src/types/database.ts)
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const filters = parseProductListFilters(searchParams);
    const page = Math.max(1, parseInt(searchParams.get('page') ?? '1', 10) || 1);
    const pageSize = Math.min(
      MAX_PAGE_SIZE,
      Math.max(1, parseInt(searchParams.get('page_size') ?? String(DEFAULT_PAGE_SIZE), 10) || DEFAULT_PAGE_SIZE)
    );
    const includeFacets = searchParams.get('include_facets') === 'true';

    const supabase = createServiceClient();
    const [searchBrandIds, channels] = await Promise.all([
      resolveSearchBrandIds(supabase, filters.q),
      getChannels(supabase),
    ]);

    let query = supabase.from('products').select(PRODUCT_SELECT, { count: 'exact' });
    query = applyProductFilters(query, filters, searchBrandIds, channels);
    query = applyProductSort(query, filters);

    const from = (page - 1) * pageSize;
    const { data, count, error } = await query.range(from, from + pageSize - 1);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    let facets: ProductFacets | undefined;
    if (includeFacets) {
      const facetsRes = await supabase.rpc('products_facets');
      if (facetsRes.error) {
        console.warn(`[api/products GET] facets 조회 실패 (생략): ${facetsRes.error.message}`);
      } else if (facetsRes.data) {
        facets = facetsRes.data as ProductFacets;
      }
    }

    const rows = (data ?? []) as unknown as ProductRowWithBrand[];
    const response: ProductListResponse = {
      items: rows.map(mapProduct),
      total: count ?? rows.length,
      page,
      page_size: pageSize,
      ...(facets ? { facets } : {}),
      ...(facets?.missing_by_channel ? { missing_by_channel: facets.missing_by_channel } : {}),
    };
    return NextResponse.json(response);
  } catch (err) {
    console.error('[api/products GET]', err);
    const msg = err instanceof Error ? err.message : 'Internal server error';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

/**
 * brand_name이 들어오면 정규화 키로 기존 brand를 매칭하고,
 * 없으면 새로 만든 뒤 brand_id를 채워 저장한다.
 * brand_id가 직접 들어오면 그대로 사용 (UI selector에서 기존 항목 선택 시).
 */
async function resolveBrandId(
  supabase: ReturnType<typeof createServiceClient>,
  input: { brand_name?: string | null; brand_id?: string | null }
): Promise<string | null> {
  if (input.brand_id) return input.brand_id;
  const name = input.brand_name?.trim();
  if (!name) return null;

  const key = normalizeBrand(name);
  const { data: existing } = await supabase.from('brands').select('id, name');
  const hit = (existing ?? []).find((b) => normalizeBrand(b.name as string) === key);
  if (hit) return hit.id as string;

  const { data: created, error } = await supabase
    .from('brands')
    .insert({ name })
    .select('id')
    .single();
  if (error || !created) throw new Error(error?.message ?? '브랜드 생성 실패');
  return created.id as string;
}

export async function POST(request: NextRequest) {
  try {
    const body: CreateProductInput = await request.json();

    if (!body.name || body.name.trim() === '') {
      return NextResponse.json({ error: '상품명은 필수입니다.' }, { status: 400 });
    }

    const supabase = createServiceClient();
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
    const brandId = await resolveBrandId(supabase, body);

    const { data, error } = await supabase
      .from('products')
      .insert({
        name: body.name.trim(),
        sabangnet_code: body.sabangnet_code?.trim() || null,
        brand_id: brandId,
        channel_urls: cleanChannelUrls(body.channel_urls),
      })
      .select(PRODUCT_SELECT)
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json(mapProduct(data as unknown as ProductRowWithBrand), { status: 201 });
  } catch (err) {
    console.error('[api/products POST]', err);
    const msg = err instanceof Error ? err.message : 'Internal server error';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
