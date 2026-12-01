import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  excelRowNumber,
  markInFileDuplicates,
  parseRow,
  parseSheetRows,
  planHeaders,
  type ParsedRow,
} from './csv-import';
import type { ChannelInfo } from '@/types/database';

function channel(code: string, name: string, sort_order: number): ChannelInfo {
  return {
    code,
    name,
    sort_order,
    is_baseline: code === 'coupang',
    is_visible: true,
    is_collected: true,
    collector: 'brightdata',
    color: null,
  } as ChannelInfo;
}

const REGISTRY: ChannelInfo[] = [channel('coupang', '쿠팡', 1), channel('naver', '네이버', 2)];

const COUPANG_A = 'https://www.coupang.com/vp/products/111?itemId=1&vendorItemId=2';
const COUPANG_B = 'https://www.coupang.com/vp/products/222?itemId=3&vendorItemId=4';

/** SheetJS가 행 객체에 붙이는 비열거 __rowNum__(0-based 시트 행)을 흉내 낸다 */
function sheetRow(rowNum: number, values: Record<string, unknown>): Record<string, unknown> {
  const row = { ...values };
  Object.defineProperty(row, '__rowNum__', { value: rowNum, enumerable: false });
  return row;
}

test('planHeaders: 한글 헤더 별칭을 상품 정보 열로 인식한다', () => {
  const plan = planHeaders(['상품명', '브랜드', '사방넷코드', '쿠팡'], REGISTRY);
  assert.equal(plan.nameHeader, '상품명');
  assert.equal(plan.brandHeader, '브랜드');
  assert.equal(plan.sabangnetHeader, '사방넷코드');
  assert.deepEqual(
    plan.channels.map((c) => c.existing?.code),
    ['coupang']
  );
});

test('planHeaders: 빈 헤더와 __EMPTY 열은 무시한다', () => {
  const plan = planHeaders(['상품명', '', '__EMPTY', '__EMPTY_1', '쿠팡'], REGISTRY);
  assert.deepEqual(
    plan.channels.map((c) => c.header),
    ['쿠팡']
  );
});

test('planHeaders: 같은 채널을 가리키는 헤더가 둘이면 첫 열만 쓴다', () => {
  const plan = planHeaders(['상품명', '쿠팡', '쿠팡 URL', 'coupang_url'], REGISTRY);
  assert.equal(plan.channels.length, 1);
  assert.equal(plan.channels[0].header, '쿠팡');
});

test('planHeaders: 레지스트리에 없는 헤더는 새 채널로 표시한다', () => {
  const plan = planHeaders(['상품명', '11번가 URL'], REGISTRY);
  assert.equal(plan.channels.length, 1);
  assert.equal(plan.channels[0].name, '11번가');
  assert.equal(plan.channels[0].isNew, true);
  assert.equal(plan.channels[0].existing, null);
});

test('parseRow: 기존 채널 URL은 검증 후 정규화한다', () => {
  const plan = planHeaders(['상품명', '쿠팡'], REGISTRY);
  const row = parseRow(
    {
      상품명: ' 상품 A ',
      쿠팡: 'https://www.coupang.com/vp/products/111?itemId=1&vendorItemId=2&src=abc&q=x',
    },
    2,
    plan
  );
  assert.equal(row.error, undefined);
  assert.equal(row.name, '상품 A');
  assert.equal(row.urlsByHeader['쿠팡'], COUPANG_A);
});

test('parseRow: 채널 규칙에 어긋난 URL은 오류로 표시하고 저장하지 않는다', () => {
  const plan = planHeaders(['상품명', '쿠팡'], REGISTRY);
  const row = parseRow({ 상품명: 'A', 쿠팡: 'https://example.com/x' }, 2, plan);
  assert.match(row.error ?? '', /^쿠팡: /);
  assert.equal(row.urlsByHeader['쿠팡'], undefined);
});

test('parseRow: URL 형식이 아니면 새 채널도 오류', () => {
  const plan = planHeaders(['상품명', '11번가'], REGISTRY);
  const row = parseRow({ 상품명: 'A', '11번가': 'not a url' }, 2, plan);
  assert.ok(row.error);
});

test('parseRow: 상품명이 비면 오류', () => {
  const plan = planHeaders(['상품명', '쿠팡'], REGISTRY);
  const row = parseRow({ 상품명: '  ', 쿠팡: COUPANG_A }, 2, plan);
  assert.equal(row.error, '상품명이 비어 있어요');
});

test('excelRowNumber: __rowNum__이 있으면 Excel 행 번호(1-based)로 바꾼다', () => {
  assert.equal(excelRowNumber(sheetRow(4, {}), 0), 5);
  // 없을 때는 헤더 행을 감안한 순번
  assert.equal(excelRowNumber({}, 0), 2);
});

function parsed(rowIndex: number, urls: Record<string, string>, sabangnet: string | null = null): ParsedRow {
  return { rowIndex, name: `상품 ${rowIndex}`, sabangnet_code: sabangnet, brand_name: null, urlsByHeader: urls };
}

test('markInFileDuplicates: 같은 URL이 다른 채널 열에 있어도 뒤 행을 중복으로 표시한다', () => {
  const rows = markInFileDuplicates([
    parsed(2, { 쿠팡: COUPANG_A }),
    parsed(3, { 쿠팡: COUPANG_B }),
    parsed(4, { '11번가': COUPANG_A }),
  ]);
  assert.equal(rows[0].error, undefined);
  assert.equal(rows[1].error, undefined);
  assert.equal(rows[2].error, '파일 안 2행과 URL이나 사방넷코드가 겹쳐요');
});

test('markInFileDuplicates: 사방넷코드가 같으면 뒤 행을 중복으로 표시한다', () => {
  const rows = markInFileDuplicates([
    parsed(2, { 쿠팡: COUPANG_A }, 'SB-1'),
    parsed(5, { 쿠팡: COUPANG_B }, ' SB-1 '),
  ]);
  assert.equal(rows[1].error, '파일 안 2행과 URL이나 사방넷코드가 겹쳐요');
});

test('markInFileDuplicates: 오류 행은 기준이 되지 않는다', () => {
  const rows = markInFileDuplicates([
    { ...parsed(2, { 쿠팡: COUPANG_A }), error: '상품명이 비어 있어요' },
    parsed(3, { 쿠팡: COUPANG_A }),
  ]);
  assert.equal(rows[1].error, undefined);
});

test('parseSheetRows: 정규화 후 같은 URL인 행을 중복으로 잡고 실제 행 번호를 쓴다', () => {
  const plan = planHeaders(['상품명', '쿠팡'], REGISTRY);
  const { rows } = parseSheetRows(
    [
      sheetRow(1, { 상품명: 'A', 쿠팡: COUPANG_A }),
      // 빈 행(시트 2번 인덱스)을 SheetJS가 건너뛴 상황
      sheetRow(3, { 상품명: 'B', 쿠팡: `${COUPANG_A}&src=other` }),
    ],
    plan
  );
  assert.deepEqual(
    rows.map((r) => r.rowIndex),
    [2, 4]
  );
  assert.equal(rows[1].error, '파일 안 2행과 URL이나 사방넷코드가 겹쳐요');
});

test('parseSheetRows: 양식의 예시 행은 건너뛴다', () => {
  const plan = planHeaders(['상품명', '쿠팡'], REGISTRY);
  const { rows, skippedExamples } = parseSheetRows(
    [
      sheetRow(1, { 상품명: '예시 상품 (이 행은 삭제하고 사용하세요)', 쿠팡: COUPANG_A }),
      sheetRow(2, { 상품명: '진짜 상품', 쿠팡: COUPANG_A }),
    ],
    plan
  );
  assert.equal(skippedExamples, 1);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name, '진짜 상품');
  assert.equal(rows[0].rowIndex, 3);
  // 예시 행과 URL이 같아도 예시 행은 빠졌으므로 중복이 아니다
  assert.equal(rows[0].error, undefined);
});
