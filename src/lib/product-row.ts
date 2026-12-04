import type { ChannelUrls, Company, Product } from '@/types/database';

/** products select — 채널 URL은 channel_urls 하나뿐 (구 컬럼은 023에서 삭제) */
export const PRODUCT_SELECT =
  'id, name, sabangnet_code, brand_id, channel_urls, created_at, is_active, company, material_code, brand:brands(id, name)';

export type ProductRowWithBrand = {
  id: string;
  name: string;
  sabangnet_code: string | null;
  brand_id: string | null;
  channel_urls: ChannelUrls | null;
  created_at: string;
  is_active: boolean;
  company: Company;
  material_code: string | null;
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
    company: row.company,
    material_code: row.material_code,
  };
}
