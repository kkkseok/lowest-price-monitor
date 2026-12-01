import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detailHref, parseBack, withPanel } from './back-link';

test('정해진 목록 화면이면 그 주소와 이름을 돌려준다', () => {
  assert.deepEqual(parseBack('/'), { href: '/', label: '대시보드', pathname: '/' });
  assert.equal(parseBack('/products/manage?q=%EB%8D%B0%ED%86%A8&panel=abc')?.label, '상품 관리');
  assert.equal(parseBack('/errors?days=7')?.href, '/errors?days=7');
});

test('외부 주소·다른 화면·빈 값은 쓰지 않는다', () => {
  for (const raw of [
    null,
    '',
    'https://evil.example/',
    '//evil.example/',
    '/\\evil.example/',
    'javascript:alert(1)',
    '/products/123',
    '/export',
  ]) {
    assert.equal(parseBack(raw), null, String(raw));
  }
});

test('같은 주소는 인코딩이 달라도 같은 href로 맞춘다 — 대시보드 맥락 비교용', () => {
  assert.equal(parseBack('/?q=a b')?.href, parseBack('/?q=a+b')?.href);
});

test('상세 링크는 back을 한 번 인코딩하고, 상세에서 그대로 되살린다', () => {
  const back = '/products/manage?q=x&sort=name';
  const href = detailHref('p1', back);
  assert.equal(href, '/products/p1?back=%2Fproducts%2Fmanage%3Fq%3Dx%26sort%3Dname');
  const raw = new URL(href, 'http://x').searchParams.get('back');
  assert.equal(parseBack(raw)?.href, back);
});

test('상품 관리 주소에 패널만 얹고 목록 조건은 남긴다', () => {
  assert.equal(withPanel('/products/manage?q=x&panel=old', 'p2'), '/products/manage?q=x&panel=p2');
});
