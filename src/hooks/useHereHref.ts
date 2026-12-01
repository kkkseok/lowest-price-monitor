'use client';

import { usePathname, useSearchParams } from 'next/navigation';

/** 지금 화면의 경로+쿼리 — 가격 상세 링크의 back으로 넘긴다 */
export function useHereHref(): string {
  const pathname = usePathname();
  const query = useSearchParams().toString();
  return query ? `${pathname}?${query}` : pathname;
}
