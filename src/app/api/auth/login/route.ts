import { NextResponse } from 'next/server';
import {
  SESSION_COOKIE,
  SESSION_MAX_AGE_SEC,
  checkCredentials,
  createSessionToken,
} from '@/lib/auth';

// 실패 응답을 늦춰 비밀번호 무차별 대입 속도를 떨어뜨린다
const FAILURE_DELAY_MS = 800;

export async function POST(request: Request) {
  let body: { username?: unknown; password?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: '잘못된 요청입니다.' }, { status: 400 });
  }
  const username = typeof body.username === 'string' ? body.username : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!username || !password) {
    return NextResponse.json({ error: '아이디와 비밀번호를 입력하세요.' }, { status: 400 });
  }

  let ok: boolean;
  try {
    ok = checkCredentials(username, password);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : '인증 설정 오류' },
      { status: 500 }
    );
  }
  if (!ok) {
    await new Promise((r) => setTimeout(r, FAILURE_DELAY_MS));
    return NextResponse.json({ error: '아이디 또는 비밀번호가 올바르지 않습니다.' }, { status: 401 });
  }

  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, createSessionToken(username.trim()), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_MAX_AGE_SEC,
  });
  return res;
}
