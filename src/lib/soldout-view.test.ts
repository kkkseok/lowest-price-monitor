import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ChannelPrice } from '@/types/database';
import { soldoutSince, soldoutState } from './soldout-view';

const cp = (status: ChannelPrice['status']): ChannelPrice => ({ channel: 'cj', price: 0, store_name: null, change: null, status });

test('품절 화면 상태: 품절·판매중·확인 전, 그 외(수집 실패·판매 상태 모름·지난 가격)는 확인 실패', () => {
  assert.equal(soldoutState(cp('sold_out')), 'sold_out');
  assert.equal(soldoutState(cp('on_sale')), 'on_sale');
  assert.equal(soldoutState(cp('pending')), 'pending');
  for (const s of ['failed', 'unknown', 'stale'] as const) assert.equal(soldoutState(cp(s)), 'failed', s);
});

test('품절 확인일: 판매중 다음 날부터 이어진 품절의 첫날, 기록 없는 날·판정 없는 날은 건너뜀', () => {
  assert.deepEqual(
    soldoutSince([
      { date: '2026-12-01', stock: 'in_stock' },
      { date: '2026-12-02', stock: 'sold_out' },
      { date: '2026-12-04', stock: null },
      { date: '2026-12-05', stock: 'sold_out' },
    ]),
    { since: '2026-12-02', open: false }
  );
  // 다시 판매됐다가 품절이면 마지막 품절 구간의 시작
  assert.deepEqual(
    soldoutSince([
      { date: '2026-12-01', stock: 'sold_out' },
      { date: '2026-12-02', stock: 'in_stock' },
      { date: '2026-12-03', stock: 'sold_out' },
    ]),
    { since: '2026-12-03', open: false }
  );
});

test('품절 확인일: 조회 기간 첫날까지 품절이면 open, 기록이 없으면 모름', () => {
  assert.deepEqual(soldoutSince([{ date: '2026-12-03', stock: 'sold_out' }]), { since: '2026-12-03', open: true });
  assert.deepEqual(soldoutSince([]), { since: null, open: false });
});
