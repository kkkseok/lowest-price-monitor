import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ChannelPrice, PriceWithChange } from '@/types/database';
import { computeFilterCounts, matchesFilter, shownPrice, vsBaseline } from './price-utils';

const cp = (channel: string, price: number, status: ChannelPrice['status'] = 'on_sale', extra: Partial<ChannelPrice> = {}): ChannelPrice => ({
  channel,
  price,
  store_name: null,
  change: null,
  status,
  ...extra,
});
const item = (prices: ChannelPrice[]): PriceWithChange =>
  ({ product_id: 'p', product_name: 'x', urls: {}, prices }) as unknown as PriceWithChange;

test('쿠팡보다 싼 곳: 판매중 채널만, 품절·지난 가격은 세지 않는다', () => {
  assert.equal(matchesFilter(item([cp('coupang', 10000), cp('a', 9500)]), 'cheaper', 'coupang', 10), true);
  assert.equal(matchesFilter(item([cp('coupang', 10000), cp('a', 9500, 'sold_out')]), 'cheaper', 'coupang', 10), false);
  const stale = cp('a', 0, 'stale', { last_known: { price: 9000, store_name: null, date: '2026-11-20' } });
  assert.equal(matchesFilter(item([cp('coupang', 10000), stale]), 'cheaper', 'coupang', 10), false);
});

test('허용 범위 밖: 허용 %를 "넘게" 비쌀 때만', () => {
  const it = item([cp('coupang', 10000), cp('a', 11000)]);
  assert.equal(matchesFilter(it, 'outOfRange', 'coupang', 10), false);
  assert.equal(matchesFilter(it, 'outOfRange', 'coupang', 5), true);
});

test('쿠팡 가격이 없으면 싼 곳·범위 밖은 판단하지 않고 "쿠팡 가격 없음"', () => {
  const it = item([cp('coupang', 0, 'no_url'), cp('a', 9000)]);
  assert.equal(matchesFilter(it, 'cheaper', 'coupang', 10), false);
  assert.equal(matchesFilter(it, 'noBaseline', 'coupang', 10), true);
});

test('개수는 필터마다 따로 센다', () => {
  const counts = computeFilterCounts(
    [item([cp('coupang', 10000), cp('a', 9000), cp('b', 13000)]), item([cp('coupang', 10000), cp('a', 0, 'failed')])],
    'coupang',
    10
  );
  assert.deepEqual(counts, { all: 2, cheaper: 1, outOfRange: 1, soldOut: 0, failed: 1, noBaseline: 0 });
});

test('최근 수집이 실패했는데 남은 가격은 지난 가격 — 날짜를 붙이고 쿠팡 대비 차액도 흐리게', () => {
  const failedBase = cp('coupang', 6390, 'failed', { collected_at: '2026-12-02T22:15:00Z' });
  assert.deepEqual(shownPrice(failedBase), { price: 6390, stale: true, date: '2026-12-03' });
  assert.deepEqual(shownPrice(cp('coupang', 6390)), { price: 6390, stale: false });
  const cmp = vsBaseline(cp('w', 15210), shownPrice(failedBase));
  assert.equal(cmp?.stale, true);
});
