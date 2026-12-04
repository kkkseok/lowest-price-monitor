import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_COOKIE, isDeveloperOnlyPath, safeNextPath, verifySessionToken } from '@/lib/auth';

// /api/relay는 세션 대신 공유 키로 연다 — Actions 수집이 로그인 없이 부르고, 키·허용 목록 검사는 라우트가 한다
const PUBLIC_PATHS = new Set(['/login', '/api/auth/login', '/api/relay']);

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (PUBLIC_PATHS.has(pathname)) return NextResponse.next();

  let session: ReturnType<typeof verifySessionToken>;
  try {
    session = verifySessionToken(request.cookies.get(SESSION_COOKIE)?.value);
  } catch (e) {
    // 인증 환경변수가 없으면 전부 막는다 — 설정 누락이 '로그인 없이 열림'이 되면 안 된다
    const message = e instanceof Error ? e.message : '인증 설정 오류';
    return NextResponse.json({ error: message }, { status: 500 });
  }
  if (session) {
    if (session.role !== 'developer' && isDeveloperOnlyPath(pathname)) {
      if (pathname.startsWith('/api/')) {
        return NextResponse.json({ error: '개발자 계정만 볼 수 있어요.' }, { status: 403 });
      }
      return NextResponse.redirect(new URL('/', request.url));
    }
    return NextResponse.next();
  }

  if (pathname.startsWith('/api/')) {
    return NextResponse.json({ error: '로그인이 필요합니다.' }, { status: 401 });
  }
  const login = new URL('/login', request.url);
  const next = safeNextPath(pathname + search);
  if (next !== '/') login.searchParams.set('next', next);
  return NextResponse.redirect(login);
}

export const config = {
  // API 포함 전부 — 정적 파일만 제외
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.svg$).*)'],
};
