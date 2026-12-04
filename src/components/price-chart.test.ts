import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fillDateGaps } from './PriceChart';

test('fillDateGaps: 빠진 날을 빈 칸으로 채워 선이 끊기게', () => {
  const m = new Map([
    ['2026-11-29', { date: '2026-11-29', coupang: 1000 }],
    ['2026-12-02', { date: '2026-12-02', coupang: 1200 }],
  ]);
  assert.deepEqual(fillDateGaps(m), [
    { date: '2026-11-29', coupang: 1000 },
    { date: '2026-11-30' },
    { date: '2026-12-01' },
    { date: '2026-12-02', coupang: 1200 },
  ]);
});

test('fillDateGaps: 하루뿐이거나 비면 그대로', () => {
  assert.deepEqual(fillDateGaps(new Map([['2026-12-04', { date: '2026-12-04', a: 1 }]])), [{ date: '2026-12-04', a: 1 }]);
  assert.deepEqual(fillDateGaps(new Map()), []);
});
