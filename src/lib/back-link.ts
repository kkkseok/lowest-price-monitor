/**
 * 가격 상세의 "돌아가기" — 출발 화면이 자기 주소(경로+쿼리)를 `back`으로 넘기고, 상세는 그 주소로 돌아간다.
 * 출발지마다 복원 로직을 따로 두지 않으려는 것. 주소는 사용자가 고칠 수 있는 값이라
 * 같은 사이트의 정해진 목록 화면일 때만 쓰고, 아니면 대시보드로 보낸다.
 */
const BACK_TARGETS: Record<string, string> = {
  '/': '대시보드',
  '/products/manage': '상품 관리',
  '/errors': '수집 실패',
  '/soldout': '품절',
};
// 상대 경로 해석용 가짜 출처 — 결과의 출처가 이것과 다르면 외부 주소다
const BASE = 'http://same-origin.invalid';

export interface BackLink {
  /** 정규화된 경로+쿼리 */
  href: string;
  /** 돌아갈 화면 이름 */
  label: string;
  pathname: string;
}

export const DEFAULT_BACK: BackLink = { href: '/', label: '대시보드', pathname: '/' };

export function parseBack(raw: string | null | undefined): BackLink | null {
  if (!raw || !raw.startsWith('/')) return null;
  let url: URL;
  try {
    url = new URL(raw, BASE);
  } catch {
    return null;
  }
  // '//evil.com', '/\evil.com' 같은 주소는 다른 출처로 해석된다
  if (url.origin !== BASE) return null;
  const label = BACK_TARGETS[url.pathname];
  if (!label) return null;
  const query = url.searchParams.toString();
  return { href: query ? `${url.pathname}?${query}` : url.pathname, label, pathname: url.pathname };
}

export function detailHref(productId: string, back: string): string {
  return `/products/${productId}?back=${encodeURIComponent(back)}`;
}

/** 상품 관리 주소에 그 상품 패널을 연 상태를 얹는다 (목록 조건은 그대로) */
export function withPanel(manageHref: string, productId: string): string {
  const url = new URL(manageHref, BASE);
  url.searchParams.set('panel', productId);
  return `${url.pathname}?${url.searchParams.toString()}`;
}
