import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchByUrl, parseSoldoutGrid, planSoldoutProducts } from './soldout-list';

const grid = [
  [null, '품절 확인 목록'],
  [null, '자재코드', '상품명', 'GSshop\n(18%)', '롯데온', '판매가'],
  [null, '214339', '사골곰탕', "'https://with.gsshop.com/prd/prd.gs?prdid=1", 'https://www.lotteon.com/p/product/LO1\nhttps://www.lotteon.com/p/product/LO2', '24900'],
  [null, '214339', '사골곰탕 2', 'https://with.gsshop.com/prd/prd.gs?prdid=1', 'https://www.lotteon.com/p/product/LO3', '23900'],
  [null, null, null, null, null, null],
];

test('양식: 헤더 탐지, 채널명은 첫 줄, 앞 따옴표 제거, 주소 아닌 열·중복 주소는 건너뜀', () => {
  const { rows, skippedCount, dupCount } = parseSoldoutGrid(grid);
  assert.deepEqual(
    rows.map((r) => [r.row, r.matCode, r.channel, r.url, r.order]),
    [
      [0, '214339', 'GSshop', 'https://with.gsshop.com/prd/prd.gs?prdid=1', 0],
      [0, '214339', '롯데온', 'https://www.lotteon.com/p/product/LO1', 0],
      [0, '214339', '롯데온', 'https://www.lotteon.com/p/product/LO2', 1],
      [1, '214339', '롯데온', 'https://www.lotteon.com/p/product/LO3', 0],
    ]
  );
  assert.equal(skippedCount, 0); // '판매가' 열은 주소가 없어 채널 열이 아니다
  assert.equal(dupCount, 1);
  assert.throws(() => parseSoldoutGrid([['상품명']]), /헤더를 찾지 못했어요/);
});

test('상품: 자재코드 행마다 대표 1개, 한 칸의 두 번째 주소부터 별도 상품 — 같은 자재코드 두 행은 따로', () => {
  const planned = planSoldoutProducts(parseSoldoutGrid(grid).rows);
  assert.deepEqual(planned, [
    {
      name: '사골곰탕',
      materialCode: '214339',
      urls: { GSshop: 'https://with.gsshop.com/prd/prd.gs?prdid=1', 롯데온: 'https://www.lotteon.com/p/product/LO1' },
    },
    { name: '사골곰탕 (롯데온 2)', materialCode: '214339', urls: { 롯데온: 'https://www.lotteon.com/p/product/LO2' } },
    { name: '사골곰탕 2', materialCode: '214339', urls: { 롯데온: 'https://www.lotteon.com/p/product/LO3' } },
  ]);
});

test('다시 올리기: URL이 겹치는 기존 상품을 이어 쓰고, 새 것은 등록, URL이 사라진 상품은 비활성화', () => {
  const planned: { urls: Record<string, string> }[] = [
    { urls: { a: 'u1', b: 'u2' } },
    { urls: { a: 'u3' } },
    { urls: { a: 'u9' } },
  ];
  const plan = matchByUrl(planned, [
    { id: 'p1', channel_urls: { a: 'u1', b: 'old' } },
    { id: 'p2', channel_urls: { a: 'u3' } },
    { id: 'p3', channel_urls: { a: 'gone' } },
  ]);
  assert.deepEqual(plan.update.map((u) => [u.id, u.product.urls.a]), [['p1', 'u1'], ['p2', 'u3']]);
  assert.deepEqual(plan.create.map((p) => p.urls.a), ['u9']);
  assert.deepEqual(plan.deactivate, ['p3']);
});

test('기존 상품 하나는 한 번만 이어 쓴다 — 두 상품이 같은 기존 상품과 겹치면 뒤의 것은 새로 등록', () => {
  const plan = matchByUrl([{ urls: { a: 'u1' } }, { urls: { b: 'u2' } }], [{ id: 'p1', channel_urls: { a: 'u1', b: 'u2' } }]);
  assert.deepEqual(plan.update.map((u) => u.id), ['p1']);
  assert.equal(plan.create.length, 1);
});
