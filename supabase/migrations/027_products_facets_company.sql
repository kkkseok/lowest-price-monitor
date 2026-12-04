-- 027: 상품 관리 화면 집계(products_facets)를 회사별로 — 헤더의 JKM/투윙스 토글 (026)
-- 022와 같은 결과에 회사 조건만 더한다. 인자 없는 옛 함수를 지우고 기본값 NULL(전체)로 다시 만든다 —
-- 둘 다 두면 인자 없이 부를 때 어느 함수인지 모호해진다. 옛 코드(인자 없이 호출)도 그대로 동작한다.

DROP FUNCTION IF EXISTS products_facets();

CREATE FUNCTION products_facets(p_company text DEFAULT NULL)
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
    WHERE p_company IS NULL OR p.company = p_company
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
