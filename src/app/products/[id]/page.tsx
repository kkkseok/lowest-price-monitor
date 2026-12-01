import { notFound } from 'next/navigation';
import { createServiceClient } from '@/lib/supabase';
import ProductDetailClient from '@/components/ProductDetailClient';
import type { Product } from '@/types/database';

export const metadata = { title: '가격 상세' };

/**
 * 가격 상세 — 서버 컴포넌트. 상품만 미리 불러온다.
 * 이력은 화면에서 접혀 있다가 펼칠 때 불러오므로 여기서 조회하지 않는다.
 */
export default async function ProductDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ back?: string | string[] }>;
}) {
  const { id } = await params;
  const { back } = await searchParams;
  const supabase = createServiceClient();

  const productRes = await supabase
    .from('products')
    .select('*, brand:brands(id, name)')
    .eq('id', id)
    .maybeSingle();

  // 조회 실패를 "없는 상품"으로 바꾸면 장애가 화면에서 사라진다 — error.tsx로 보낸다
  if (productRes.error) {
    throw new Error(`상품 조회 실패: ${productRes.error.message}`);
  }
  if (!productRes.data) {
    notFound();
  }

  const raw = productRes.data as Product & { brand: { id: string; name: string } | null };
  const product: Product = { ...raw, brand_name: raw.brand?.name ?? null };

  return (
    <ProductDetailClient
      productId={id}
      initialProduct={product}
      back={typeof back === 'string' ? back : null}
    />
  );
}
