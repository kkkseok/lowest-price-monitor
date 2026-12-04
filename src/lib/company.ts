import type { Company } from '@/types/database';

/**
 * 지금 보고 있는 회사(JKM/투윙스) — 헤더 토글이 쿠키로 저장하고, API는 이 쿠키로 상품을 거른다.
 * 화면마다 회사 값을 주고받지 않으려는 것. 바꾸면 화면을 새로 읽어 캐시된 목록이 섞이지 않게 한다.
 */
// jkm-dashboard도 'company' 쿠키(같은 값)를 쓴다 — localhost에서 포트가 달라도 쿠키가 섞여 이름을 구분한다
export const COMPANY_COOKIE = 'lpm_company';

/** 쿠키가 없으면 투윙스 — 회사 구분 전부터 쓰던 화면이 그대로 보이게 */
export const DEFAULT_COMPANY: Company = 'twowings';

export const COMPANY_LABELS: Record<Company, string> = { jkm: 'JKM', twowings: '투윙스' };

export function parseCompany(raw: string | null | undefined): Company {
  return raw === 'jkm' || raw === 'twowings' ? raw : DEFAULT_COMPANY;
}

/** API 라우트용 — NextRequest·Request 모두 */
export function requestCompany(request: { headers: Headers }): Company {
  const cookie = request.headers.get('cookie') ?? '';
  const m = cookie.match(new RegExp(`(?:^|;\\s*)${COMPANY_COOKIE}=([^;]*)`));
  return parseCompany(m ? decodeURIComponent(m[1]) : null);
}
