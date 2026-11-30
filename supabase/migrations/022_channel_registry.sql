-- 채널 레지스트리 + 상품별 채널 URL(jsonb) + 채널별 판매 상태.
--
-- 배경: 채널이 coupang/naver/danawa 3종으로 컬럼·CHECK·RPC에 하드코딩돼 있어, 업로드 양식에
-- 채널 컬럼을 늘려도 저장할 곳이 없었다. 채널을 행(channels)으로 승격하고 상품 URL은
-- products.channel_urls(jsonb: {채널코드: URL})로 옮긴다.
--
-- 하위 호환: 이 마이그레이션은 기존 배포 코드와 같이 돌아가도록 설계했다.
--   - 기존 coupang_url/naver_url/danawa_url 컬럼은 남기고, 트리거로 channel_urls와 양방향 동기화한다.
--   - RPC 시그니처는 바꾸지 않는다 (refresh_price_daily, latest_price_before, products_facets).
-- 구 컬럼·동기화 트리거는 새 코드 배포가 끝난 뒤 별도 마이그레이션에서 제거한다.
--
-- 한 트랜잭션 — 중간에 실패하면 CHECK만 지워지고 FK는 없는 식의 반쯤 적용된 상태가 남지 않게.

BEGIN;

-- ─────────────────────────────────────────────────────────────
-- 1) 채널 레지스트리
-- ─────────────────────────────────────────────────────────────
-- code: 불변 식별자 (price_logs 등이 참조). name: 화면 표시명 = 업로드 엑셀 헤더.
-- is_baseline: 가격 비교 기준 채널 (1개만). is_visible: 화면 노출. is_collected: 수집 대상.
-- collector: brightdata = Web Unlocker 경유(GitHub Actions), crawler = 자체 크롤러(로컬 실행).
CREATE TABLE IF NOT EXISTS channels (
  code text PRIMARY KEY CHECK (code ~ '^[a-z0-9][a-z0-9_]{0,31}$'),
  name text NOT NULL CHECK (btrim(name) <> ''),
  sort_order integer NOT NULL DEFAULT 100,
  is_baseline boolean NOT NULL DEFAULT false,
  is_visible boolean NOT NULL DEFAULT true,
  is_collected boolean NOT NULL DEFAULT true,
  collector text NOT NULL DEFAULT 'crawler' CHECK (collector IN ('brightdata', 'crawler')),
  color text CHECK (color IS NULL OR color ~ '^#[0-9A-Fa-f]{6}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 헤더 매칭이 대소문자를 구분하지 않으므로 이름도 대소문자 무시 유일
CREATE UNIQUE INDEX IF NOT EXISTS uq_channels_name ON channels (lower(btrim(name)));
-- 비교 기준 채널은 최대 1개
CREATE UNIQUE INDEX IF NOT EXISTS uq_channels_single_baseline ON channels ((true)) WHERE is_baseline;

-- 네이버는 자체 크롤러로 옮길 예정이지만, 크롤러가 준비되기 전까지 수집 공백이 없도록
-- 현재 경로(brightdata)로 둔다. 전환: UPDATE channels SET collector = 'crawler' WHERE code = 'naver';
-- 다나와는 모니터링 대상에서 제외 — 이력·URL은 보존하고 화면·수집에서만 뺀다.
INSERT INTO channels (code, name, sort_order, is_baseline, is_visible, is_collected, collector, color) VALUES
  ('coupang', '쿠팡',   1,   true,  true,  true,  'brightdata', '#E44232'),
  ('naver',   '네이버', 2,   false, true,  true,  'brightdata', '#03C75A'),
  ('danawa',  '다나와', 900, false, false, false, 'brightdata', '#0068B7')
ON CONFLICT (code) DO NOTHING;

-- ─────────────────────────────────────────────────────────────
-- 2) 채널 코드 CHECK 제거 → channels FK
-- ─────────────────────────────────────────────────────────────
-- 001/015의 인라인 CHECK 이름은 환경마다 다를 수 있어 정의 내용으로 찾아 지운다.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT conrelid::regclass AS tbl, conname
    FROM pg_constraint
    WHERE contype = 'c'
      AND conrelid IN ('price_logs'::regclass, 'scrape_errors'::regclass, 'price_daily'::regclass)
      AND pg_get_constraintdef(oid) ILIKE '%danawa%'
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.tbl, r.conname);
  END LOOP;
END $$;

-- NOT VALID로 먼저 걸고(잠금 최소) VALIDATE로 기존 행을 검사한다
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'price_logs_channel_fkey') THEN
    ALTER TABLE price_logs
      ADD CONSTRAINT price_logs_channel_fkey FOREIGN KEY (channel) REFERENCES channels(code) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'scrape_errors_channel_fkey') THEN
    ALTER TABLE scrape_errors
      ADD CONSTRAINT scrape_errors_channel_fkey FOREIGN KEY (channel) REFERENCES channels(code) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'price_daily_channel_fkey') THEN
    ALTER TABLE price_daily
      ADD CONSTRAINT price_daily_channel_fkey FOREIGN KEY (channel) REFERENCES channels(code) NOT VALID;
  END IF;
END $$;
ALTER TABLE price_logs VALIDATE CONSTRAINT price_logs_channel_fkey;
ALTER TABLE scrape_errors VALIDATE CONSTRAINT scrape_errors_channel_fkey;
ALTER TABLE price_daily VALIDATE CONSTRAINT price_daily_channel_fkey;

-- ─────────────────────────────────────────────────────────────
-- 3) 상품별 채널 URL
-- ─────────────────────────────────────────────────────────────
ALTER TABLE products ADD COLUMN IF NOT EXISTS channel_urls jsonb NOT NULL DEFAULT '{}'::jsonb;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'products_channel_urls_object') THEN
    ALTER TABLE products
      ADD CONSTRAINT products_channel_urls_object CHECK (jsonb_typeof(channel_urls) = 'object');
  END IF;
END $$;

-- 중복 URL 검사(channel_urls @> {"coupang": url})용
CREATE INDEX IF NOT EXISTS idx_products_channel_urls ON products USING gin (channel_urls jsonb_path_ops);

-- 백필 — 재실행해도 이미 옮겨진 값(channel_urls 쪽)이 우선한다
UPDATE products
SET channel_urls = jsonb_strip_nulls(jsonb_build_object(
      'coupang', NULLIF(btrim(coupang_url), ''),
      'naver',   NULLIF(btrim(naver_url), ''),
      'danawa',  NULLIF(btrim(danawa_url), '')
    )) || channel_urls;

-- 구 컬럼 ↔ channel_urls 양방향 동기화.
-- 구버전 코드는 구 컬럼만, 새 코드는 channel_urls만 쓴다. 전환 기간에 어느 쪽이 써도
-- 다른 쪽이 같은 값을 보게 한다. 한 UPDATE에서 둘 다 바뀌면 구 컬럼 변경을 우선한다.
CREATE OR REPLACE FUNCTION sync_legacy_channel_urls()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  ch text;
  new_legacy text;
  old_legacy text;
  legacy_changed boolean := false;
BEGIN
  FOREACH ch IN ARRAY ARRAY['coupang', 'naver', 'danawa'] LOOP
    new_legacy := NULLIF(btrim(CASE ch
      WHEN 'coupang' THEN NEW.coupang_url
      WHEN 'naver' THEN NEW.naver_url
      ELSE NEW.danawa_url END), '');
    IF TG_OP = 'UPDATE' THEN
      old_legacy := NULLIF(btrim(CASE ch
        WHEN 'coupang' THEN OLD.coupang_url
        WHEN 'naver' THEN OLD.naver_url
        ELSE OLD.danawa_url END), '');
      CONTINUE WHEN new_legacy IS NOT DISTINCT FROM old_legacy;
    ELSE
      CONTINUE WHEN new_legacy IS NULL;
    END IF;
    legacy_changed := true;
    IF new_legacy IS NULL THEN
      NEW.channel_urls := NEW.channel_urls - ch;
    ELSE
      NEW.channel_urls := NEW.channel_urls || jsonb_build_object(ch, new_legacy);
    END IF;
  END LOOP;

  -- 구 컬럼을 건드리지 않은 쓰기(새 코드) → channel_urls를 구 컬럼에 반영
  IF NOT legacy_changed THEN
    NEW.coupang_url := NULLIF(NEW.channel_urls->>'coupang', '');
    NEW.naver_url := NULLIF(NEW.channel_urls->>'naver', '');
    NEW.danawa_url := NULLIF(NEW.channel_urls->>'danawa', '');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_products_sync_legacy_urls ON products;
CREATE TRIGGER trg_products_sync_legacy_urls
  BEFORE INSERT OR UPDATE ON products
  FOR EACH ROW EXECUTE FUNCTION sync_legacy_channel_urls();

-- ─────────────────────────────────────────────────────────────
-- 4) 채널별 판매 상태
-- ─────────────────────────────────────────────────────────────
-- stock_status: 파서가 판정한 판매 상태. NULL = 판정 근거 없음(구 로그 또는 상태 미표기 사이트).
-- 품절이어도 가격을 노출하는 사이트가 있어, 품절은 "가격 없음"이 아니라 별도 상태로 기록한다.
ALTER TABLE price_logs ADD COLUMN IF NOT EXISTS stock_status text;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'price_logs_stock_status_check') THEN
    ALTER TABLE price_logs
      ADD CONSTRAINT price_logs_stock_status_check
      CHECK (stock_status IS NULL OR stock_status IN ('in_stock', 'sold_out'));
  END IF;
END $$;

-- latest_collected_at: 그날 최신 로그 시각 — 대시보드가 "가격 이후에 실패가 있었는지"를 판정
ALTER TABLE price_daily ADD COLUMN IF NOT EXISTS latest_stock_status text;
ALTER TABLE price_daily ADD COLUMN IF NOT EXISTS latest_collected_at timestamptz;

-- 015와 시그니처 동일, latest_stock_status / latest_collected_at 추가
CREATE OR REPLACE FUNCTION refresh_price_daily(
  p_from date,
  p_to date,
  p_product_ids uuid[] DEFAULT NULL
)
RETURNS int
LANGUAGE plpgsql
AS $$
DECLARE
  v_start timestamptz := (p_from::timestamp) AT TIME ZONE 'Asia/Seoul';
  v_end timestamptz := ((p_to + 1)::timestamp) AT TIME ZONE 'Asia/Seoul';
  affected int;
BEGIN
  WITH scoped AS (
    SELECT product_id, channel, price, store_name, collected_at, is_suspicious, stock_status,
           (collected_at AT TIME ZONE 'Asia/Seoul')::date AS kst_date
    FROM price_logs
    WHERE collected_at >= v_start
      AND collected_at < v_end
      AND (p_product_ids IS NULL OR product_id = ANY(p_product_ids))
  ),
  agg AS (
    SELECT product_id, channel, kst_date, count(*)::int AS sample_count
    FROM scoped
    GROUP BY product_id, channel, kst_date
  ),
  min_rows AS (
    SELECT DISTINCT ON (product_id, channel, kst_date)
           product_id, channel, kst_date,
           price AS min_price, store_name AS min_store_name
    FROM scoped
    WHERE NOT is_suspicious
    ORDER BY product_id, channel, kst_date, price ASC, collected_at DESC
  ),
  latest_rows AS (
    SELECT DISTINCT ON (product_id, channel, kst_date)
           product_id, channel, kst_date,
           price AS latest_price, store_name AS latest_store_name,
           is_suspicious AS latest_is_suspicious,
           stock_status AS latest_stock_status,
           collected_at AS latest_collected_at
    FROM scoped
    ORDER BY product_id, channel, kst_date, is_suspicious ASC, collected_at DESC
  ),
  upserted AS (
    INSERT INTO price_daily (
      product_id, channel, date, min_price, min_store_name,
      latest_price, latest_store_name, latest_is_suspicious,
      latest_stock_status, latest_collected_at, sample_count, updated_at
    )
    SELECT a.product_id, a.channel, a.kst_date,
           m.min_price, m.min_store_name,
           l.latest_price, l.latest_store_name, l.latest_is_suspicious,
           l.latest_stock_status, l.latest_collected_at,
           a.sample_count, now()
    FROM agg a
    JOIN latest_rows l USING (product_id, channel, kst_date)
    LEFT JOIN min_rows m USING (product_id, channel, kst_date)
    ON CONFLICT (product_id, channel, date) DO UPDATE SET
      min_price = EXCLUDED.min_price,
      min_store_name = EXCLUDED.min_store_name,
      latest_price = EXCLUDED.latest_price,
      latest_store_name = EXCLUDED.latest_store_name,
      latest_is_suspicious = EXCLUDED.latest_is_suspicious,
      latest_stock_status = EXCLUDED.latest_stock_status,
      latest_collected_at = EXCLUDED.latest_collected_at,
      sample_count = EXCLUDED.sample_count,
      updated_at = now()
    RETURNING 1
  ),
  removed AS (
    DELETE FROM price_daily pd
    WHERE pd.date BETWEEN p_from AND p_to
      AND (p_product_ids IS NULL OR pd.product_id = ANY(p_product_ids))
      AND NOT EXISTS (
        SELECT 1 FROM scoped s
        WHERE s.product_id = pd.product_id
          AND s.channel = pd.channel
          AND s.kst_date = pd.date
      )
    RETURNING 1
  )
  SELECT (SELECT count(*) FROM upserted) + (SELECT count(*) FROM removed)
  INTO affected;
  RETURN affected;
END;
$$;

-- 최근 2일 요약에 latest_collected_at을 채운다 (그 이전 일자는 상태 판정에 쓰지 않는다)
SELECT refresh_price_daily(
  ((now() AT TIME ZONE 'Asia/Seoul')::date - 1),
  (now() AT TIME ZONE 'Asia/Seoul')::date
);

-- 구 로그의 판매 상태: 이 변경 전 쿠팡 파서는 품절 페이지에서 가격을 반환하지 않고 실패했고,
-- 네이버 카탈로그 최저가는 판매처가 있을 때만 존재한다 — 성공 로그는 판매중으로 본다.
-- price_logs 전량 갱신은 무겁고 현재 상태 판정에는 요약만 쓰므로 price_daily만 채운다.
UPDATE price_daily
SET latest_stock_status = 'in_stock'
WHERE latest_stock_status IS NULL
  AND channel IN ('coupang', 'naver');

-- ─────────────────────────────────────────────────────────────
-- 5) RPC — 채널 목록을 레지스트리에서
-- ─────────────────────────────────────────────────────────────
-- 021과 시그니처 동일. 고정 VALUES 대신 화면 노출 채널만.
-- 호출측 청크 크기는 (1,000 / 노출 채널 수) 이하로 잡아야 한다.
CREATE OR REPLACE FUNCTION latest_price_before(
  p_product_ids uuid[],
  p_before date
)
RETURNS TABLE(
  product_id uuid,
  channel text,
  date date,
  latest_price integer,
  latest_store_name text,
  latest_is_suspicious boolean
)
LANGUAGE sql
STABLE
AS $$
  SELECT x.product_id, x.channel, x.date, x.latest_price, x.latest_store_name, x.latest_is_suspicious
  FROM unnest(p_product_ids) AS pid
  CROSS JOIN (SELECT code AS ch FROM channels WHERE is_visible) AS c
  CROSS JOIN LATERAL (
    SELECT d.product_id, d.channel, d.date, d.latest_price, d.latest_store_name, d.latest_is_suspicious
    FROM price_daily d
    WHERE d.product_id = pid
      AND d.channel = c.ch
      AND d.date < p_before
      AND d.min_price IS NOT NULL
    ORDER BY d.date DESC
    LIMIT 1
  ) AS x
  ORDER BY x.product_id, x.channel;
$$;

-- 018과 같은 키를 유지하고 missing_by_channel을 추가 (구버전 코드는 추가 키를 무시).
-- URL 개수는 화면 노출 채널만 센다 — 숨긴 채널(다나와)의 URL로 "일부 누락"이 가려지지 않게.
CREATE OR REPLACE FUNCTION products_facets()
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  WITH vis AS (
    SELECT COALESCE(array_agg(code), '{}') AS codes, count(*)::int AS n
    FROM channels
    WHERE is_visible
  ),
  base AS (
    SELECT
      p.is_active,
      p.brand_id,
      p.channel_urls,
      (SELECT count(*) FROM unnest(vis.codes) AS c(code)
        WHERE NULLIF(p.channel_urls->>c.code, '') IS NOT NULL)::int AS url_count
    FROM products p, vis
  ),
  brand_counts AS (
    SELECT COALESCE(jsonb_object_agg(brand_id::text, cnt), '{}'::jsonb) AS by_brand
    FROM (
      SELECT brand_id, count(*) AS cnt
      FROM base
      WHERE brand_id IS NOT NULL
      GROUP BY brand_id
    ) t
  ),
  missing AS (
    SELECT COALESCE(jsonb_object_agg(t.code, t.cnt), '{}'::jsonb) AS by_channel
    FROM (
      SELECT ch.code,
             (SELECT count(*) FROM base b WHERE NULLIF(b.channel_urls->>ch.code, '') IS NULL) AS cnt
      FROM channels ch
      WHERE ch.is_visible
    ) t
  )
  SELECT jsonb_build_object(
    'status', jsonb_build_object(
      'all', (SELECT count(*) FROM base),
      'active', (SELECT count(*) FROM base WHERE is_active),
      'inactive', (SELECT count(*) FROM base WHERE NOT is_active)
    ),
    'ops', jsonb_build_object(
      'noUrl', (SELECT count(*) FROM base WHERE url_count = 0),
      'partialUrl', (SELECT count(*) FROM base, vis WHERE url_count > 0 AND url_count < vis.n),
      'noBrand', (SELECT count(*) FROM base WHERE brand_id IS NULL)
    ),
    'brands', (SELECT by_brand FROM brand_counts),
    'uncategorized', (SELECT count(*) FROM base WHERE brand_id IS NULL),
    'missing_by_channel', (SELECT by_channel FROM missing)
  );
$$;

-- (상품×채널)별 최근 실패 1건 — 대시보드 채널 상태(품절/수집 실패 원인) 판정용.
-- 결과가 1,000행을 넘을 수 있어 호출측이 range로 나눠 받는다.
CREATE OR REPLACE FUNCTION latest_scrape_errors_since(
  p_since timestamptz,
  p_product_ids uuid[] DEFAULT NULL
)
RETURNS TABLE(
  product_id uuid,
  channel text,
  error_message text,
  created_at timestamptz
)
LANGUAGE sql
STABLE
AS $$
  SELECT DISTINCT ON (e.product_id, e.channel)
         e.product_id, e.channel, e.error_message, e.created_at
  FROM scrape_errors e
  WHERE e.created_at >= p_since
    AND (p_product_ids IS NULL OR e.product_id = ANY(p_product_ids))
  ORDER BY e.product_id, e.channel, e.created_at DESC;
$$;

COMMIT;
