import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SESSION_MAX_AGE_SEC,
  checkCredentials,
  createSessionToken,
  safeNextPath,
  verifySessionToken,
} from './auth';

const SECRET = 'x'.repeat(40);
const NOW = Date.UTC(2026, 11, 1);

process.env.ADMIN_USERNAME = 'admin';
process.env.ADMIN_PASSWORD = 'correct horse';
process.env.AUTH_SECRET = SECRET;

test('맞는 아이디·비밀번호만 통과 (아이디 앞뒤 공백은 무시)', () => {
  assert.equal(checkCredentials('admin', 'correct horse'), true);
  assert.equal(checkCredentials(' admin ', 'correct horse'), true);
  assert.equal(checkCredentials('admin', 'wrong'), false);
  assert.equal(checkCredentials('root', 'correct horse'), false);
  assert.equal(checkCredentials('', ''), false);
});

test('서명한 토큰은 만료 전까지 유효', () => {
  const t = createSessionToken('admin', NOW, SECRET);
  assert.deepEqual(verifySessionToken(t, NOW + 1000, SECRET), { username: 'admin' });
  assert.equal(verifySessionToken(t, NOW + SESSION_MAX_AGE_SEC * 1000, SECRET), null);
});

test('위조·변조·다른 비밀키 토큰은 거부', () => {
  const t = createSessionToken('admin', NOW, SECRET);
  const [payload, sig] = t.split('.');
  const forged = Buffer.from(JSON.stringify({ u: 'admin', exp: NOW + 10 ** 12 })).toString('base64url');
  assert.equal(verifySessionToken(`${forged}.${sig}`, NOW, SECRET), null);
  assert.equal(verifySessionToken(`${payload}.${sig.slice(0, -2)}xx`, NOW, SECRET), null);
  assert.equal(verifySessionToken(t, NOW, 'y'.repeat(40)), null);
  assert.equal(verifySessionToken('garbage', NOW, SECRET), null);
  assert.equal(verifySessionToken('.abc', NOW, SECRET), null);
  assert.equal(verifySessionToken(undefined, NOW, SECRET), null);
});

test('환경변수가 없거나 비밀키가 짧으면 실패를 드러낸다', () => {
  const saved = process.env.AUTH_SECRET;
  process.env.AUTH_SECRET = 'short';
  assert.throws(() => checkCredentials('admin', 'correct horse'), /32자/);
  delete process.env.AUTH_SECRET;
  assert.throws(() => checkCredentials('admin', 'correct horse'), /AUTH_SECRET/);
  process.env.AUTH_SECRET = saved;
});

test('로그인 후 이동 경로는 같은 사이트 경로만', () => {
  assert.equal(safeNextPath('/products/manage?q=1'), '/products/manage?q=1');
  assert.equal(safeNextPath('//evil.com'), '/');
  assert.equal(safeNextPath('/\\evil.com'), '/');
  assert.equal(safeNextPath('https://evil.com'), '/');
  assert.equal(safeNextPath('/login?next=/x'), '/');
  assert.equal(safeNextPath(undefined), '/');
});
