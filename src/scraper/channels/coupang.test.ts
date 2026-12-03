import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseScraperApiRow } from './coupang';

const URL_X3 = 'https://www.coupang.com/vp/products/195242950?itemId=560731797&vendorItemId=3000332866';

test('Scraper API 행: 와우할인가를 가격으로, 재고 여부를 판매 상태로', () => {
  assert.deepEqual(
    parseScraperApiRow({ final_price: '₩10,800', wow_member_price: '₩8,960', is_in_stock: true, variant_id: 560731797 }, URL_X3),
    { price: 8960, storeName: null, stockStatus: 'in_stock' }
  );
});

test('Scraper API 행: 품절이어도 가격을 기록하고, 와우가가 없으면 판매가', () => {
  assert.deepEqual(parseScraperApiRow({ final_price: '₩50,850', is_in_stock: false }, URL_X3), {
    price: 50850,
    storeName: null,
    stockStatus: 'sold_out',
  });
});

test('Scraper API 행: 오류·다른 옵션·가격 없음은 throw', () => {
  assert.throws(() => parseScraperApiRow({ error: 'Prod not found' }, URL_X3), /Prod not found/);
  assert.throws(() => parseScraperApiRow({ wow_member_price: '₩2,800', variant_id: 560472387 }, URL_X3), /다른 옵션/);
  assert.throws(() => parseScraperApiRow({ is_in_stock: true }, URL_X3), /가격 필드 없음/);
});
