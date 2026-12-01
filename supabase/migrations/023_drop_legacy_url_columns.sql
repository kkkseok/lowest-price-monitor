-- 023: 구 URL 컬럼(coupang_url/naver_url/danawa_url)과 022의 양방향 동기화 트리거 삭제.
-- 채널 URL은 products.channel_urls(022)가 단일 소스다. 앱 코드는 이 마이그레이션 전에
-- 이미 구 컬럼을 읽거나 쓰지 않도록 배포돼 있어야 한다.
-- 안전장치: 값이 어긋난 상품이 있거나, 구 컬럼을 참조하는 다른 DB 함수가 있으면
-- 아무것도 지우지 않고 실패한다. 뷰가 참조하면 DROP COLUMN(CASCADE 없음) 자체가 실패한다.

BEGIN;

DO $$
DECLARE
  mismatched int;
  deps text;
BEGIN
  SELECT count(*) INTO mismatched
  FROM products
  WHERE NULLIF(btrim(coupang_url), '') IS DISTINCT FROM NULLIF(btrim(channel_urls->>'coupang'), '')
     OR NULLIF(btrim(naver_url), '')   IS DISTINCT FROM NULLIF(btrim(channel_urls->>'naver'), '')
     OR NULLIF(btrim(danawa_url), '')  IS DISTINCT FROM NULLIF(btrim(channel_urls->>'danawa'), '');
  IF mismatched > 0 THEN
    RAISE EXCEPTION '구 URL 컬럼과 channel_urls 값이 다른 상품 %개 — 맞춘 뒤 다시 실행하세요', mismatched;
  END IF;

  -- plpgsql 함수 본문은 컬럼 의존성으로 잡히지 않아 직접 찾는다
  SELECT string_agg(p.oid::regprocedure::text, ', ') INTO deps
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname <> 'sync_legacy_channel_urls'
    AND p.prosrc ~ '(coupang|naver|danawa)_url';
  IF deps IS NOT NULL THEN
    RAISE EXCEPTION '구 URL 컬럼을 참조하는 함수가 남아 있습니다: %', deps;
  END IF;
END $$;

DROP TRIGGER IF EXISTS trg_products_sync_legacy_urls ON products;
DROP FUNCTION IF EXISTS sync_legacy_channel_urls();

ALTER TABLE products
  DROP COLUMN IF EXISTS coupang_url,
  DROP COLUMN IF EXISTS naver_url,
  DROP COLUMN IF EXISTS danawa_url;

COMMIT;
