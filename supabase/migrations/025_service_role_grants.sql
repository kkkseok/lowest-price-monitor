-- 025: 서버 키(service_role / secret key)에 public 스키마 권한을 명시적으로 준다.
--
-- 왜: 2026-12 서울 리전 새 프로젝트로 옮기면서, SQL로 만든 테이블에 API 역할 기본 권한이 붙지 않아
-- secret key 요청이 "permission denied for table"로 실패했다(옛 프로젝트는 기본 권한이 있었다).
-- 앱은 서버에서만 DB를 쓰므로 anon·authenticated에는 주지 않는다.

GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;

-- 이후 마이그레이션이 만드는 객체에도 같은 권한
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO service_role;
