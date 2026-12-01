import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deriveStatus, type CurrentSource, type LatestError } from './current-prices';

function price(overrides: Partial<CurrentSource> = {}): CurrentSource {
  return {
    price: 10_000,
    store_name: null,
    is_suspicious: false,
    stock_status: 'in_stock',
    collected_at: '2026-11-30T23:00:00.000Z',
    ...overrides,
  };
}

function error(created_at: string, error_message = '가격 추출 실패'): LatestError {
  return { product_id: 'p1', channel: 'coupang', error_message, created_at };
}

test('가격 이후의 실패가 최신이면 수집 실패, 메시지를 함께 돌려준다', () => {
  const r = deriveStatus(price(), error('2026-12-01T00:00:00.000Z', '차단됨 (403)'));
  assert.deepEqual(r, { status: 'failed', failure_message: '차단됨 (403)' });
});

test('최신 실패가 품절 사유면 sold_out', () => {
  const r = deriveStatus(price(), error('2026-12-01T00:00:00.000Z', '품절 상품'));
  assert.deepEqual(r, { status: 'sold_out', failure_message: '품절 상품' });
});

test('실패가 가격보다 오래됐으면 가격 쪽 판매 상태를 따른다', () => {
  const r = deriveStatus(price(), error('2026-11-30T22:00:00.000Z'));
  assert.deepEqual(r, { status: 'on_sale' });
});

test('가격 없이 실패만 있으면 실패 상태', () => {
  const r = deriveStatus(undefined, error('2026-12-01T00:00:00.000Z'));
  assert.deepEqual(r, { status: 'failed', failure_message: '가격 추출 실패' });
});

test('stock_status in_stock → on_sale, sold_out → sold_out, null → unknown', () => {
  assert.deepEqual(deriveStatus(price({ stock_status: 'in_stock' }), undefined), { status: 'on_sale' });
  assert.deepEqual(deriveStatus(price({ stock_status: 'sold_out' }), undefined), { status: 'sold_out' });
  assert.deepEqual(deriveStatus(price({ stock_status: null }), undefined), { status: 'unknown' });
});

test('가격의 collected_at이 없으면 시각 비교가 불가능해 실패를 최신으로 본다', () => {
  const r = deriveStatus(price({ collected_at: null }), error('2026-11-01T00:00:00.000Z'));
  assert.deepEqual(r, { status: 'failed', failure_message: '가격 추출 실패' });
});

test('가격의 collected_at이 없고 실패도 없으면 판매 상태를 따른다', () => {
  assert.deepEqual(deriveStatus(price({ collected_at: null }), undefined), { status: 'on_sale' });
});

test('가격도 실패도 없으면 pending', () => {
  assert.deepEqual(deriveStatus(undefined, undefined), { status: 'pending' });
});

test('건너뜀은 오늘·어제 받은 가격을 가리지 않는다', () => {
  const r = deriveStatus(price(), error('2026-12-01T00:00:00.000Z', '건너뜀 — 같은 판매처 접속이 막혀 이번 수집에서 요청하지 않음'));
  assert.deepEqual(r, { status: 'on_sale' });
});

test('가격 없이 건너뜀만 있으면 실패 상태(화면 문구는 건너뜀)', () => {
  const msg = '건너뜀 — 같은 판매처 접속이 막혀 이번 수집에서 요청하지 않음';
  assert.deepEqual(deriveStatus(undefined, error('2026-12-01T00:00:00.000Z', msg)), { status: 'failed', failure_message: msg });
});
