import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ExportRow } from '@/types/database';
import { pivotByChannel } from './export';

const row = (date: string, productId: string, channel: string, price: number): ExportRow => ({
  date,
  productId,
  productName: `상품${productId}`,
  sabangnetCode: `SB${productId}`,
  brandName: '레킷',
  channel,
  price,
  storeName: null,
});

test('날짜·상품당 한 줄, 채널은 정한 순서의 열 — 없는 채널은 빈칸', () => {
  const { header, rows } = pivotByChannel(
    [row('2026-12-01', 'a', '지그재그', 11920), row('2026-12-01', 'a', '쿠팡', 6420), row('2026-12-01', 'b', '쿠팡', 8900)],
    ['쿠팡', '지그재그', '11번가']
  );
  assert.deepEqual(header, ['날짜', '브랜드', '상품명', '사방넷코드', '쿠팡', '지그재그', '11번가']);
  assert.deepEqual(rows, [
    ['2026-12-01', '레킷', '상품a', 'SBa', 6420, 11920, ''],
    ['2026-12-01', '레킷', '상품b', 'SBb', 8900, '', ''],
  ]);
});

test('같은 날 같은 채널이 여러 번이면 가장 낮은 가격', () => {
  const { rows } = pivotByChannel([row('2026-12-01', 'a', '쿠팡', 7000), row('2026-12-01', 'a', '쿠팡', 6420)], ['쿠팡']);
  assert.deepEqual(rows, [['2026-12-01', '레킷', '상품a', 'SBa', 6420]]);
});

test('날짜가 다르면 다른 줄, 이름이 같아도 상품 id가 다르면 다른 줄', () => {
  const a1 = row('2026-12-01', 'a', '쿠팡', 1);
  const a2 = row('2026-12-02', 'a', '쿠팡', 2);
  const twin = { ...row('2026-12-01', 'z', '쿠팡', 3), productName: '상품a' };
  assert.equal(pivotByChannel([a1, a2, twin], ['쿠팡']).rows.length, 3);
});

test('목록에 없는 채널 이름도 버리지 않고 뒤에 붙인다', () => {
  const { header, rows } = pivotByChannel([row('2026-12-01', 'a', '다나와', 9000)], ['쿠팡']);
  assert.deepEqual(header.slice(4), ['쿠팡', '다나와']);
  assert.deepEqual(rows[0].slice(4), ['', 9000]);
});
