'use client';

import { usePathname } from 'next/navigation';

// 로그인 화면에서는 내비·수집 배너를 마운트하지 않는다 — 둘 다 로그인 전에는 401인 API를 부른다
export default function HideOnLogin({ children }: { children: React.ReactNode }) {
  return usePathname() === '/login' ? null : children;
}
