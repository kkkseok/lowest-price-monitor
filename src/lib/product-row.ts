import type { ChannelUrls, Product } from '@/types/database';

/** products select — 구 URL 컬럼(coupang_url 등)은 022 이후 동기화용이라 읽지 않는다 */
export const PRODUCT_SELECT =
  'id, name, sabangnet_code, brand_id, channel_urls, created_at, is_active, brand:brands(id, name)';

export type ProductRowWithBrand = {
  id: string;
  name: string;
  sabangnet_code: string | null;
  brand_id: string | null;
  channel_urls: ChannelUrls | null;
  created_at: string;
  is_active: boolean;
  brand: { id: string; name: string } | null;
};

export function mapProduct(row: ProductRowWithBrand): Product {
  return {
    id: row.id,
    name: row.name,
    sabangnet_code: row.sabangnet_code,
    brand_id: row.brand_id,
    brand_name: row.brand?.name ?? null,
    channel_urls: row.channel_urls ?? {},
    created_at: row.created_at,
    is_active: row.is_active,
  };
}
