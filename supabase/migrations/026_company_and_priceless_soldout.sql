-- 026: 품절 관리 이관(jkm-dashboard → 가격 모니터) 기반
--
-- 1) 상품의 회사 — JKM / 투윙스를 헤더 토글로 나눠 본다. 이관 전 상품은 전부 투윙스(사용자 확인 2026-12-04)
-- 2) 자재코드 — 품절 목록 엑셀의 자재코드(화면 표시용). 목록 안에서 중복될 수 있어 키로 쓰지 않는다
-- 3) 가격 없는 품절 기록 — "판매하지 않는 상품"·서비스안내·매진 안내처럼 가격이 없는 품절 페이지를
--    수집 실패가 아니라 품절로 남긴다. 가격이 비는 것은 품절일 때만 허용한다.

ALTER TABLE products ADD COLUMN IF NOT EXISTS company text NOT NULL DEFAULT 'twowings';
ALTER TABLE products DROP CONSTRAINT IF EXISTS products_company_check;
ALTER TABLE products ADD CONSTRAINT products_company_check CHECK (company IN ('jkm', 'twowings'));
CREATE INDEX IF NOT EXISTS idx_products_company ON products (company);

ALTER TABLE products ADD COLUMN IF NOT EXISTS material_code text;

ALTER TABLE price_logs ALTER COLUMN price DROP NOT NULL;
ALTER TABLE price_logs DROP CONSTRAINT IF EXISTS price_logs_price_or_soldout;
ALTER TABLE price_logs ADD CONSTRAINT price_logs_price_or_soldout
  CHECK (price IS NOT NULL OR stock_status = 'sold_out');

-- 그날 최신 로그가 가격 없는 품절이면 latest_price도 비어야 한다.
-- refresh_price_daily는 그대로 둔다: min_price는 `ORDER BY price ASC`(NULL은 뒤로)라 가격 있는 로그가
-- 있으면 그 최저가, 가격 없는 품절만 있는 날은 NULL이 된다(정상 로그 없는 날과 같은 의미).
ALTER TABLE price_daily ALTER COLUMN latest_price DROP NOT NULL;
