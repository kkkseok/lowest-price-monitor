import { test } from 'node:test';
import assert from 'node:assert/strict';
import { siteFor } from './registry';
import { parseStructured } from './structured';

test('도메인·하위 도메인으로 사이트 규칙을 고른다', () => {
  assert.equal(siteFor('https://www.lotteon.com/p/product/LO1').id, 'lotteon');
  assert.equal(siteFor('https://store.ohou.se/goods/3039742').id, 'ohouse');
  assert.equal(siteFor('https://zigzag.kr/catalog/products/1').transport, 'scrapling');
  assert.equal(siteFor('https://www.11st.co.kr/products/1').id, 'st11');
});

test('비슷한 이름의 다른 도메인은 규칙에 걸리지 않는다', () => {
  const s = siteFor('https://evil11st.co.kr/products/1');
  assert.notEqual(s.id, 'st11');
  assert.equal(s.transport, 'http');
});

test('규칙 없는 사이트는 호스트별 예산 키를 따로 갖는다', () => {
  assert.equal(siteFor('https://www.example-shop.co.kr/a').id, 'example_shop_co_kr');
  assert.notEqual(siteFor('https://a.shop.com/x').id, siteFor('https://b.shop.com/x').id);
});

test('JSON-LD Product offers에서 판매가·판매 상태', () => {
  const html = `<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product",
    "offers":{"@type":"Offer","price":"19060","availability":"https://schema.org/InStock"}}</script>`;
  assert.deepEqual(parseStructured(html), { price: 19060, storeName: null, stockStatus: 'in_stock' });
});

test('@graph·여러 offer면 최저가, 품절 판정', () => {
  const html = `<script type="application/ld+json">{"@graph":[{"@type":"WebPage"},{"@type":["Product"],
    "offers":[{"price":15000,"availability":"OutOfStock","seller":{"name":"A몰"}},{"price":"14,900","availability":"OutOfStock"}]}]}</script>`;
  assert.deepEqual(parseStructured(html), { price: 14900, storeName: null, stockStatus: 'sold_out' });
});

test('JSON-LD가 없으면 가격 메타 태그, 둘 다 없으면 null', () => {
  assert.equal(parseStructured('<meta property="product:price:amount" content="16900">')?.price, 16900);
  assert.equal(parseStructured('<html><body>가격 14,900원</body></html>'), null);
  assert.equal(parseStructured('<script type="application/ld+json">{깨진 JSON</script>'), null);
});

test('수집 멈춤 사이트: 요청하지 않고 SitePausedError — 하위 도메인 포함', async () => {
  const { scrapeSite, SitePausedError } = await import('./index');
  for (const url of [
    'https://m.simsale.co.kr/product/13247352',
    'https://ez1.ezwel.com/pc/product/detail/1012005701860?previewYn=Y',
    'https://smartstore.naver.com/x/products/1',
    'https://mobile.a-bly.com/goods/1',
  ]) {
    await assert.rejects(scrapeSite(url), (e) => e instanceof SitePausedError, url);
  }
});
