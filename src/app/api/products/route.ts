import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase';
import { requestCompany } from '@/lib/company';
import { resolveBrandId } from '@/lib/brands';
import {
  applyProductFilters,
  applyProductSort,
  parseProductListFilters,
  resolveSearchBrandIds,
} from '@/lib/products-query';
import { getChannels, getChannelsCovering } from '@/lib/channels';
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
    const company = requestCompany(request);
    query = applyProductFilters(query, filters, searchBrandIds, channels).eq('company', company);
    query = applyProductSort(query, filters);

    const from = (page - 1) * pageSize;
    const res = await query.range(from, from + pageSize - 1);
    let { data, count } = res;
    const { error } = res;

    // 일괄 삭제·비활성화로 목록이 줄어 지금 쪽이 범위를 벗어나면 PostgREST가 416(PGRST103)을 준다 —
    // 오류 대신 빈 쪽과 전체 건수를 돌려줘 화면이 남은 마지막 쪽으로 옮겨 가게 한다
    if (error?.code === 'PGRST103') {
      const countRes = await applyProductFilters(
        supabase.from('products').select('id', { count: 'exact', head: true }),
        filters,
        searchBrandIds,
        channels
      ).eq('company', company);
      if (countRes.error) return NextResponse.json({ error: countRes.error.message }, { status: 500 });
      data = [];
      count = countRes.count ?? 0;
    } else if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    let facets: ProductFacets | undefined;
    if (includeFacets) {
      const facetsRes = await supabase.rpc('products_facets', { p_company: company });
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
    };
    return NextResponse.json(response);
  } catch (err) {
    console.error('[api/products GET]', err);
    const msg = err instanceof Error ? err.message : '서버에서 문제가 생겼어요. 잠시 후 다시 시도해 주세요.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body: CreateProductInput = await request.json();

    if (!body.name || body.name.trim() === '') {
      return NextResponse.json({ error: '상품명을 입력해 주세요.' }, { status: 400 });
    }

    const supabase = createServiceClient();
    const channels = await getChannelsCovering(supabase, Object.keys(body.channel_urls ?? {}));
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
    const brandId = await resolveBrandId(supabase, body);

    const { data, error } = await supabase
      .from('products')
      .insert({
        name: body.name.trim(),
        sabangnet_code: body.sabangnet_code?.trim() || null,
        material_code: body.material_code?.trim() || null,
        brand_id: brandId,
        channel_urls: cleanChannelUrls(body.channel_urls),
        company: requestCompany(request),
      })
      .select(PRODUCT_SELECT)
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json(mapProduct(data as unknown as ProductRowWithBrand), { status: 201 });
  } catch (err) {
    console.error('[api/products POST]', err);
    const msg = err instanceof Error ? err.message : '서버에서 문제가 생겼어요. 잠시 후 다시 시도해 주세요.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
