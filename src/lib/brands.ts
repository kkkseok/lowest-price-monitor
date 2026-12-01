import type { createServiceClient } from './supabase';
import { normalizeBrand } from './brand-utils';
import { selectAllRange } from './query-chunk';
import type { Brand } from '@/types/database';

type Supabase = ReturnType<typeof createServiceClient>;

/**
 * brands 전체. 조회 실패를 빈 목록으로 삼키면 "기존 브랜드 없음"으로 보고 중복 브랜드를 만들므로
 * 실패는 throw. max-rows(1,000)를 넘어도 매칭이 빠지지 않게 range로 전부 읽는다.
 */
export async function listBrands(supabase: Supabase): Promise<Brand[]> {
  return selectAllRange<Brand>((from, to) =>
    supabase.from('brands').select('*').order('id').range(from, to)
  );
}

/**
 * 정규화 키가 같은 기존 브랜드가 있으면 그것을(표기 변경 없음), 없으면 새로 만든다.
 * 상품 등록·수정과 POST /api/brands가 같은 규칙을 쓰도록 한곳에 둔다.
 */
export async function findOrCreateBrand(
  supabase: Supabase,
  rawName: string
): Promise<{ brand: Brand; created: boolean }> {
  const name = rawName.trim();
  const key = normalizeBrand(name);
  const hit = (await listBrands(supabase)).find((b) => normalizeBrand(b.name) === key);
  if (hit) return { brand: hit, created: false };

  const { data, error } = await supabase.from('brands').insert({ name }).select('*').single();
  if (error || !data) throw new Error(error?.message ?? '브랜드를 추가하지 못했어요.');
  return { brand: data as Brand, created: true };
}

/** 상품 입력의 브랜드 → brand_id. brand_id가 오면 그대로, 이름만 오면 매칭/생성, 둘 다 없으면 null */
export async function resolveBrandId(
  supabase: Supabase,
  input: { brand_name?: string | null; brand_id?: string | null }
): Promise<string | null> {
  if (input.brand_id) return input.brand_id;
  const name = input.brand_name?.trim();
  if (!name) return null;
  return (await findOrCreateBrand(supabase, name)).brand.id;
}
