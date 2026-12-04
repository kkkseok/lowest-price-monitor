import type { StockStatus } from '@/types/database';

/**
 * 채널 파서 공통 결과. 가격을 못 찾으면 null 또는 throw(사유) — 0원·이전 값으로 대체 금지.
 * stockStatus: 품절이어도 가격을 노출하는 사이트가 있어 가격과 별도로 판정한다.
 * 판정 근거가 없으면 null (판매중으로 단정하지 않는다).
 */
export interface ScrapeResult {
  /** 가격 없는 품절 페이지만 null — stockStatus='sold_out'과 함께 (price_logs 026 제약) */
  price: number | null;
  storeName: string | null;
  stockStatus: StockStatus | null;
}
