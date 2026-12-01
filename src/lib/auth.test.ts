import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import {
  SESSION_MAX_AGE_SEC,
  checkCredentials,
  createSessionToken,
  isDeveloperOnlyPath,
  safeNextPath,
  verifySessionToken,
} from './auth';

const SECRET = 'x'.repeat(40);
const NOW = Date.UTC(2026, 11, 1);

process.env.ADMIN_USERNAME = 'admin';
process.env.ADMIN_PASSWORD = 'correct horse';
process.env.AUTH_SECRET = SECRET;
delete process.env.OPERATOR_USERNAME;
delete process.env.OPERATOR_PASSWORD;

function withOperator(fn: () => void) {
  process.env.OPERATOR_USERNAME = 'ops';
  process.env.OPERATOR_PASSWORD = 'battery staple';
  try {
    fn();
  } finally {
    delete process.env.OPERATOR_USERNAME;
    delete process.env.OPERATOR_PASSWORD;
  }
}

test('맞는 아이디·비밀번호만 통과하고 역할을 돌려준다 (아이디 앞뒤 공백은 무시)', () => {
  assert.equal(checkCredentials('admin', 'correct horse'), 'developer');
  assert.equal(checkCredentials(' admin ', 'correct horse'), 'developer');
  assert.equal(checkCredentials('admin', 'wrong'), null);
  assert.equal(checkCredentials('root', 'correct horse'), null);
  assert.equal(checkCredentials('', ''), null);
});

test('운영자 계정은 설정했을 때만, 운영자 역할로 들어온다', () => {
  assert.equal(checkCredentials('ops', 'battery staple'), null);
  withOperator(() => {
    assert.equal(checkCredentials('ops', 'battery staple'), 'operator');
    assert.equal(checkCredentials('ops', 'correct horse'), null);
    assert.equal(checkCredentials('admin', 'battery staple'), null);
    assert.equal(checkCredentials('admin', 'correct horse'), 'developer');
  });
});

test('운영자 설정이 반쪽이거나 개발자와 아이디가 같으면 실패를 드러낸다', () => {
  process.env.OPERATOR_USERNAME = 'ops';
  assert.throws(() => checkCredentials('admin', 'correct horse'), /OPERATOR_PASSWORD/);
  process.env.OPERATOR_USERNAME = 'admin';
  process.env.OPERATOR_PASSWORD = 'x';
  assert.throws(() => checkCredentials('admin', 'correct horse'), /달라야/);
  delete process.env.OPERATOR_USERNAME;
  delete process.env.OPERATOR_PASSWORD;
});

test('서명한 토큰은 만료 전까지 유효하고 역할을 담는다', () => {
  const t = createSessionToken('admin', 'developer', NOW, SECRET);
  assert.deepEqual(verifySessionToken(t, NOW + 1000, SECRET), { username: 'admin', role: 'developer' });
  assert.equal(verifySessionToken(t, NOW + SESSION_MAX_AGE_SEC * 1000, SECRET), null);
  const op = createSessionToken('ops', 'operator', NOW, SECRET);
  assert.deepEqual(verifySessionToken(op, NOW + 1000, SECRET), { username: 'ops', role: 'operator' });
});

test('역할 도입 전 토큰은 개발자로 본다 — 그때는 관리자 한 명뿐이었다', () => {
  const payload = Buffer.from(JSON.stringify({ u: 'admin', exp: NOW + 10_000 })).toString('base64url');

  const sig = createHmac('sha256', SECRET).update(payload).digest('base64url');
  assert.deepEqual(verifySessionToken(`${payload}.${sig}`, NOW, SECRET), { username: 'admin', role: 'developer' });
});

test('위조·변조·다른 비밀키 토큰은 거부 — 역할을 operator→developer로 바꿔도', () => {
  const t = createSessionToken('ops', 'operator', NOW, SECRET);
  const [payload, sig] = t.split('.');
  const forged = Buffer.from(JSON.stringify({ u: 'ops', r: 'developer', exp: NOW + 10 ** 12 })).toString('base64url');
  assert.equal(verifySessionToken(`${forged}.${sig}`, NOW, SECRET), null);
  assert.equal(verifySessionToken(`${payload}.${sig.slice(0, -2)}xx`, NOW, SECRET), null);
  assert.equal(verifySessionToken(t, NOW, 'y'.repeat(40)), null);
  assert.equal(verifySessionToken('garbage', NOW, SECRET), null);
  assert.equal(verifySessionToken('.abc', NOW, SECRET), null);
  assert.equal(verifySessionToken(undefined, NOW, SECRET), null);
});

test('개발자 전용 경로', () => {
  assert.equal(isDeveloperOnlyPath('/brightdata'), true);
  assert.equal(isDeveloperOnlyPath('/api/brightdata/balance'), true);
  assert.equal(isDeveloperOnlyPath('/brightdata-x'), false);
  assert.equal(isDeveloperOnlyPath('/products/manage'), false);
  assert.equal(isDeveloperOnlyPath('/'), false);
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
