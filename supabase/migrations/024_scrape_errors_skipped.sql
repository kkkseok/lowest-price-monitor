-- 024: 수집기가 "건너뛴" 기록을 실패와 구분한다.
-- 같은 판매처 접속이 막혀 이번 실행에서 아예 요청하지 않은 상품×채널은 지금까지 아무 기록도 남지 않아
-- 대시보드에 "수집 전"으로 잘못 보였다. 이제 scrape_errors에 skipped=true로 남기되,
-- 상품 문제가 아니므로 연속 실패 백오프(recent_failures_per_channel)에서는 뺀다.
-- 앱 코드(건너뜀 기록·에러 화면 제외)보다 먼저 적용해야 한다 — 없는 컬럼에 쓰면 기록이 실패한다.

BEGIN;

ALTER TABLE scrape_errors ADD COLUMN IF NOT EXISTS skipped boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION recent_failures_per_channel(
  p_since timestamptz,
  p_product_ids uuid[],
  p_per_group int DEFAULT 10
)
RETURNS TABLE(product_id uuid, channel text, created_at timestamptz)
LANGUAGE sql
STABLE
AS $$
  SELECT product_id, channel, created_at FROM (
    SELECT
      product_id,
      channel,
      created_at,
      row_number() OVER (
        PARTITION BY product_id, channel
        ORDER BY created_at DESC
      ) AS rn
    FROM scrape_errors
    WHERE created_at >= p_since
      AND product_id = ANY(p_product_ids)
      AND NOT skipped
  ) t
  WHERE rn <= p_per_group
  ORDER BY product_id, channel, created_at DESC;
$$;

COMMIT;
