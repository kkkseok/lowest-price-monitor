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
    return NextResponse.json({ error: '요청을 처리하지 못했어요. 다시 시도해 주세요.' }, { status: 400 });
  }
  const username = typeof body.username === 'string' ? body.username : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!username || !password) {
    return NextResponse.json({ error: '아이디와 비밀번호를 입력해 주세요.' }, { status: 400 });
  }

  let role: ReturnType<typeof checkCredentials>;
  try {
    role = checkCredentials(username, password);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : '로그인 설정에 문제가 있어요.' },
      { status: 500 }
    );
  }
  if (!role) {
    await new Promise((r) => setTimeout(r, FAILURE_DELAY_MS));
    return NextResponse.json({ error: '아이디 또는 비밀번호가 맞지 않아요.' }, { status: 401 });
  }

  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, createSessionToken(username.trim(), role), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_MAX_AGE_SEC,
  });
  return res;
}
