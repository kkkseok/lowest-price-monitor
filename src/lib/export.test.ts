import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ExportRow } from '@/types/database';
import { pivotByChannel, previewSheet, rawSheet } from './export';

const row = (
  date: string,
  productId: string,
  channel: string,
  price: number | null,
  stockStatus: ExportRow['stockStatus'] = 'in_stock'
): ExportRow => ({
  date,
  productId,
  productName: `상품${productId}`,
  sabangnetCode: `SB${productId}`,
  materialCode: `M${productId}`,
  brandName: '레킷',
  channel,
  price,
  storeName: null,
  stockStatus,
});
const on = (price: number) => ({ price, soldOut: false });

test('날짜·상품당 한 줄, 채널은 정한 순서의 열 — 없는 채널은 빈칸', () => {
  const { header, rows } = pivotByChannel(
    [row('2026-12-01', 'a', '지그재그', 11920), row('2026-12-01', 'a', '쿠팡', 6420), row('2026-12-01', 'b', '쿠팡', 8900)],
    ['쿠팡', '지그재그', '11번가']
  );
  assert.deepEqual(header, ['날짜', '브랜드', '상품명', '사방넷코드', '쿠팡', '지그재그', '11번가']);
  assert.deepEqual(rows, [
    ['2026-12-01', '레킷', '상품a', 'SBa', on(6420), on(11920), ''],
    ['2026-12-01', '레킷', '상품b', 'SBb', on(8900), '', ''],
  ]);
});

test('같은 날 같은 채널이 여러 번이면 가장 낮은 가격과 그 기록의 품절 여부', () => {
  const { rows } = pivotByChannel(
    [row('2026-12-01', 'a', '쿠팡', 7000), row('2026-12-01', 'a', '쿠팡', 6420, 'sold_out')],
    ['쿠팡']
  );
  assert.deepEqual(rows[0].slice(4), [{ price: 6420, soldOut: true }]);
});

test('품절이 아니거나 판매 상태를 모르면 품절로 표시하지 않는다', () => {
  const { rows } = pivotByChannel([row('2026-12-01', 'a', '쿠팡', 1, null)], ['쿠팡']);
  assert.deepEqual(rows[0].slice(4), [on(1)]);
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
  assert.deepEqual(rows[0].slice(4), ['', on(9000)]);
});

test('미리보기: 페이지가 꽉 찼으면 잘렸을 수 있는 마지막 날짜·상품 묶음은 뺀다', () => {
  const page = [row('2026-12-01', 'a', '쿠팡', 1), row('2026-12-01', 'b', '쿠팡', 2)];
  assert.equal(previewSheet(page, 'daily', ['쿠팡'], true, 20).rows.length, 1);
  assert.equal(previewSheet(page, 'daily', ['쿠팡'], false, 20).rows.length, 2);
});

test('미리보기: 원본 기록은 파일과 같은 열, 줄 수 상한', () => {
  const page = [row('2026-12-01', 'a', '쿠팡', 1, 'sold_out'), row('2026-12-01', 'b', '쿠팡', 2)];
  const { header, rows } = previewSheet(page, 'raw', ['쿠팡'], false, 1);
  assert.deepEqual(header, ['날짜', '브랜드', '상품명', '사방넷코드', '채널', '가격', '판매 상태', '판매처']);
  assert.deepEqual(rows, [['2026-12-01', '레킷', '상품a', 'SBa', '쿠팡', 1, '품절', '']]);
});

test('가격 없는 품절: 그 채널 기록이 그것뿐이면 품절만, 가격 있는 기록이 있으면 가격', () => {
  const { rows } = pivotByChannel(
    [
      row('2026-12-01', 'a', 'CJ온스타일', null, 'sold_out'),
      row('2026-12-01', 'a', '쿠팡', null, 'sold_out'),
      row('2026-12-01', 'a', '쿠팡', 6420, 'in_stock'),
    ],
    ['쿠팡', 'CJ온스타일']
  );
  assert.deepEqual(rows[0].slice(4), [on(6420), { price: null, soldOut: true }]);
  assert.equal(rawSheet([row('2026-12-01', 'a', 'CJ온스타일', null, 'sold_out')]).rows[0][5], '');
});

test('JKM 파일은 상품 열이 자재코드·상품명 (브랜드·사방넷코드 없음)', () => {
  const { header, rows } = pivotByChannel([row('2026-12-01', 'a', '쿠팡', 6420)], ['쿠팡'], 'jkm');
  assert.deepEqual(header, ['날짜', '자재코드', '상품명', '쿠팡']);
  assert.deepEqual(rows[0].slice(0, 3), ['2026-12-01', 'Ma', '상품a']);
  assert.deepEqual(rawSheet([row('2026-12-01', 'a', '쿠팡', 6420)], 'jkm').header.slice(0, 3), ['날짜', '자재코드', '상품명']);
});
