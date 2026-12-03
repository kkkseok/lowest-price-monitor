import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unlockerErrorDetail } from './brightdata';

test('실패 원인 단서: x-brd 헤더와 실패 응답의 짧은 본문을 한 줄로', () => {
  const headers = new Headers({ 'x-brd-error-code': 'resolve_failed', 'x-brd-error': 'Target timed out' });
  assert.equal(
    unlockerErrorDetail(headers, 500, 'Internal\n  error'),
    'resolve_failed / Target timed out / 본문: Internal error'
  );
});

test('정상 페이지 본문은 붙이지 않고, 단서가 없으면 undefined', () => {
  assert.equal(unlockerErrorDetail(new Headers(), 200, 'x'.repeat(5000)), undefined);
  assert.equal(unlockerErrorDetail(new Headers(), 200, ''), undefined);
});
