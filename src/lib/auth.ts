import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

// 계정 두 개(실무자·개발자)용 단순 로그인. 세션은 서버 저장소 없이 HMAC 서명 쿠키로만 판정한다.
export const SESSION_COOKIE = 'lpm_session';
export const SESSION_MAX_AGE_SEC = 30 * 24 * 60 * 60;

/** operator = ADMIN_* 계정(담당 실무자, 개발자 전용 화면 제외), developer = DEV_* 계정(전부) */
export type Role = 'developer' | 'operator';

/** 운영자에게는 서버에서 막는 경로 — 비용·키 같은 개발자 정보 */
const DEVELOPER_ONLY_PREFIXES = ['/brightdata', '/api/brightdata'];

export function isDeveloperOnlyPath(pathname: string): boolean {
  return DEVELOPER_ONLY_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

interface Account {
  username: string;
  password: string;
}

interface AuthEnv extends Account {
  secret: string;
  /** 개발자 계정은 선택 — 두 값이 다 있을 때만 로그인할 수 있다 */
  developer: Account | null;
}

function readAuthEnv(): AuthEnv {
  const username = process.env.ADMIN_USERNAME?.trim();
  const password = process.env.ADMIN_PASSWORD;
  const secret = process.env.AUTH_SECRET;
  const missing = [
    !username && 'ADMIN_USERNAME',
    !password && 'ADMIN_PASSWORD',
    !secret && 'AUTH_SECRET',
  ].filter(Boolean);
  if (missing.length) {
    throw new Error(`[auth] 환경변수 ${missing.join(', ')}이(가) 비어 있습니다. (.env.local 또는 Vercel 환경변수 점검)`);
  }
  // 짧은 비밀키는 서명을 무차별 대입으로 위조할 수 있다
  if (secret!.length < 32) {
    throw new Error('[auth] AUTH_SECRET은 32자 이상이어야 합니다.');
  }
  const devUser = process.env.DEV_USERNAME?.trim();
  const devPass = process.env.DEV_PASSWORD;
  // 한쪽만 있으면 설정 실수 — 조용히 개발자 로그인이 안 되는 대신 드러낸다
  if (!!devUser !== !!devPass) {
    throw new Error('[auth] DEV_USERNAME과 DEV_PASSWORD는 둘 다 넣거나 둘 다 비워야 합니다.');
  }
  if (devUser && devUser === username) {
    throw new Error('[auth] DEV_USERNAME은 ADMIN_USERNAME과 달라야 합니다.');
  }
  return {
    username: username!,
    password: password!,
    secret: secret!,
    developer: devUser && devPass ? { username: devUser, password: devPass } : null,
  };
}

// 길이가 달라도 비교 시간이 같도록 해시 후 비교
function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

function sign(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}

function matches(account: Account, username: string, password: string): boolean {
  // 둘 다 비교해 어느 쪽이 틀렸는지 시간으로 드러나지 않게 한다
  const userOk = safeEqual(username.trim(), account.username);
  const passOk = safeEqual(password, account.password);
  return userOk && passOk;
}

/** 맞으면 그 계정의 역할, 틀리면 null */
export function checkCredentials(username: string, password: string): Role | null {
  const env = readAuthEnv();
  const op = matches(env, username, password);
  const dev = env.developer ? matches(env.developer, username, password) : false;
  return dev ? 'developer' : op ? 'operator' : null;
}

export function createSessionToken(
  username: string,
  role: Role,
  now = Date.now(),
  secret = readAuthEnv().secret
): string {
  const payload = Buffer.from(
    JSON.stringify({ u: username, r: role, exp: now + SESSION_MAX_AGE_SEC * 1000 })
  ).toString('base64url');
  return `${payload}.${sign(payload, secret)}`;
}

export function verifySessionToken(
  token: string | undefined,
  now = Date.now(),
  secret = readAuthEnv().secret
): { username: string; role: Role } | null {
  if (!token) return null;
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!safeEqual(sig, sign(payload, secret))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      u?: unknown;
      r?: unknown;
      exp?: unknown;
    };
    if (typeof data.u !== 'string' || typeof data.exp !== 'number' || data.exp <= now) return null;
    // 역할 도입 전 토큰은 ADMIN 계정(이제 실무자용) 것이라 운영자로 — 권한은 적은 쪽이 안전하다
    return { username: data.u, role: data.r === 'developer' ? 'developer' : 'operator' };
  } catch {
    return null;
  }
}

/** 화면·API가 세션 쿠키로 역할을 읽을 때 — 설정 누락·위조·만료면 null (차단은 proxy가 이미 했다) */
export function sessionRole(token: string | undefined): Role | null {
  try {
    return verifySessionToken(token)?.role ?? null;
  } catch {
    return null;
  }
}

// 로그인 후 돌아갈 경로 — 외부 주소(//evil.com, /\evil.com)로 튕기지 않게 같은 사이트 경로만 허용
export function safeNextPath(next: string | null | undefined): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return '/';
  if (next.startsWith('/login')) return '/';
  return next;
}
