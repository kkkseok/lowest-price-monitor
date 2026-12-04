'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCollectionHealth } from '@/hooks/useCollectionHealth';
import { formatKstDateTime } from '@/lib/date-utils';
import { useIsDeveloper } from '@/components/RoleProvider';
import type { CollectionHealthStatus, Company } from '@/types/database';
import { COMPANY_COOKIE, COMPANY_LABELS } from '@/lib/company';

const NAV_ITEMS: { href: string; label: string; developerOnly?: boolean; company?: Company }[] = [
  { href: '/', label: '대시보드' },
  // JKM은 품절 확인이 주 목적 — 품절·확인 실패 건을 바로 보는 화면
  { href: '/soldout', label: '품절', company: 'jkm' },
  { href: '/products/manage', label: '상품 관리' },
  { href: '/export', label: '이력 내보내기' },
  { href: '/errors', label: '수집 실패' },
  // 비용·접속 키 정보라 개발자 계정에만 (운영자는 proxy가 주소 접근도 막는다)
  { href: '/brightdata', label: 'Bright Data 사용량', developerOnly: true },
];

const HEALTH_BADGE: Record<CollectionHealthStatus, { label: string; cls: string }> = {
  // 최근 수집 기록이 있다는 뜻 — 채널마다 실패가 있어도 정상이라 보이지 않게
  ok: { label: '최근 수집 있음', cls: 'bg-green-50 text-green-700 border-green-200' },
  delayed: { label: '수집 지연', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  stopped: { label: '수집 중단', cls: 'bg-red-50 text-red-700 border-red-200' },
  unknown: { label: '수집 이력 없음', cls: 'bg-gray-50 text-gray-600 border-gray-200' },
};

const MOBILE_MENU_ID = 'mobile-nav-menu';

const COMPANIES: Company[] = ['jkm', 'twowings'];

/** 회사를 바꾸면 쿠키를 저장하고 화면을 새로 읽는다 — 이전 회사의 목록이 캐시에서 섞이지 않게 */
function switchCompany(next: Company, pathname: string) {
  document.cookie = `${COMPANY_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
  // 상세·품절 화면은 다른 회사에서 의미가 없어 대시보드로, 나머지는 같은 화면을 조건 없이 다시 연다
  const stay = ['/products/manage', '/export', '/errors', '/brightdata'].includes(pathname);
  window.location.assign(stay ? pathname : '/');
}

export default function Navigation({ company }: { company: Company }) {
  const pathname = usePathname();
  const router = useRouter();
  const isDeveloper = useIsDeveloper();
  const navItems = NAV_ITEMS.filter(
    (item) => (isDeveloper || !item.developerOnly) && (!item.company || item.company === company)
  );
  const [open, setOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  // 어느 화면에 있든 수집 상태를 한눈에 — 배너는 스크롤하면 사라지지만 내비는 늘 보인다
  const { health } = useCollectionHealth();
  const badge = health ? HEALTH_BADGE[health.status] : null;
  const lastCollected = health?.last_collected_at
    ? formatKstDateTime(health.last_collected_at)
    : null;

  const isActive = (href: string) =>
    href === '/' ? pathname === '/' : pathname.startsWith(href);

  const closeMenu = () => setOpen(false);

  const logout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => null);
    router.replace('/login');
  };

  // 모바일 메뉴: Esc로 닫고 포커스를 토글 버튼으로 돌려준다
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      setOpen(false);
      toggleRef.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <nav aria-label="주 메뉴" className="bg-white border-b border-gray-200 shadow-sm relative z-30">
      <div className="max-w-7xl mx-auto px-4">
        <div className="flex items-center justify-between h-14 gap-4">
          <div className="flex items-center gap-2 min-w-0">
            <Link
              href="/"
              className="text-lg font-bold text-gray-900 whitespace-nowrap hover:text-gray-700"
            >
              최저가 모니터
            </Link>
            <div role="group" aria-label="회사" className="inline-flex rounded-md border border-gray-300 p-0.5 text-xs">
              {COMPANIES.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-pressed={company === c}
                  onClick={() => company !== c && switchCompany(c, pathname)}
                  className={`min-h-7 px-2.5 rounded font-medium whitespace-nowrap ${
                    company === c ? 'bg-gray-900 text-white' : 'text-gray-600 hover:bg-gray-100'
                  }`}
                >
                  {COMPANY_LABELS[c]}
                </button>
              ))}
            </div>
            {badge && (
              <span
                className={`inline-flex items-center gap-1 px-1.5 sm:px-2 py-1 sm:py-0.5 rounded-full border text-[11px] font-medium whitespace-nowrap ${badge.cls}`}
                title={`JKM·투윙스 전체 수집 기준${lastCollected ? ` · 마지막 수집 ${lastCollected}` : ''}`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-current" aria-hidden />
                {/* 두 회사 전체 기준. 휴대폰 폭에서는 메뉴 버튼과 겹치지 않게 색 점만 — 글은 화면 읽기용으로 남긴다 */}
                <span className="sr-only sm:not-sr-only">전체 {badge.label}</span>
                {/* title은 키보드·터치로 볼 수 없어 스크린리더에는 본문으로 준다 */}
                {lastCollected && <span className="sr-only"> (마지막 수집 {lastCollected})</span>}
              </span>
            )}
          </div>

          {/* 데스크톱 메뉴 (≥ md) */}
          <div className="hidden md:flex gap-1">
            {navItems.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isActive(item.href) ? 'page' : undefined}
                className={`px-3 py-2 rounded-md text-sm font-medium transition-colors ${
                  isActive(item.href)
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-gray-600 hover:text-gray-900 hover:bg-gray-50'
                }`}
              >
                {item.label}
              </Link>
            ))}
            <button
              type="button"
              onClick={logout}
              className="px-3 py-2 rounded-md text-sm font-medium text-gray-500 hover:text-gray-900 hover:bg-gray-50"
            >
              로그아웃
            </button>
          </div>

          {/* 모바일 햄버거 (< md) */}
          <button
            ref={toggleRef}
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="md:hidden inline-flex items-center justify-center w-10 h-10 rounded-md text-gray-700 hover:bg-gray-100"
            aria-label={open ? '메뉴 닫기' : '메뉴 열기'}
            aria-expanded={open}
            aria-controls={MOBILE_MENU_ID}
          >
            {open ? (
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path strokeLinecap="round" d="M6 6l12 12M6 18L18 6" />
              </svg>
            ) : (
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path strokeLinecap="round" d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            )}
          </button>
        </div>
      </div>

      {/* 모바일 메뉴 펼침 */}
      {open && (
        <div id={MOBILE_MENU_ID} className="md:hidden border-t border-gray-200 bg-white shadow-md">
          <div className="max-w-7xl mx-auto px-4 py-2 flex flex-col gap-1">
            {/* 휴대폰 헤더는 배지가 색 점뿐이라 상태와 마지막 수집 시각은 여기서 글로 */}
            {badge && (
              <p className="px-3 py-2 text-xs text-gray-600">
                전체 {badge.label}
                {lastCollected ? ` · 마지막 수집 ${lastCollected}` : ''}
              </p>
            )}
            {navItems.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                onClick={closeMenu}
                aria-current={isActive(item.href) ? 'page' : undefined}
                className={`block px-3 py-3 rounded-md text-sm font-medium ${
                  isActive(item.href)
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-gray-700 hover:bg-gray-50'
                }`}
              >
                {item.label}
              </Link>
            ))}
            <button
              type="button"
              onClick={logout}
              className="block text-left px-3 py-3 rounded-md text-sm font-medium text-gray-500 hover:bg-gray-50"
            >
              로그아웃
            </button>
          </div>
        </div>
      )}
    </nav>
  );
}
