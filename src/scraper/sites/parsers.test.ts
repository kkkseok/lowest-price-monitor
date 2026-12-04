import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SiteResponse } from './transport';
import {
  alwayz,
  cjonstyle,
  kshop,
  nsmall,
  parseAuction,
  parseEnliple,
  parseHmall,
  parseHnsmall,
  parseLocashop,
  parseLotteimall,
  parseSkstoa,
  parseWshopping,
  parseWapleshop,
  parseWstore,
  parseNonghyupmall,
} from './parsers';
import { parseStructured } from './structured';

const res = (body: string): SiteResponse => ({ status: 200, finalUrl: '', body });

test('현대몰: URL 상품 번호의 sellPrc·soldout', () => {
  const body = `{"slitmCd":"111","sellPrc":9900,"soldout":false}{"slitmCd":"2113566345","sellPrc":14900,"bbprc":14900,"soldout":true}`;
  assert.deepEqual(parseHmall(res(body), 'https://www.hmall.com/md/pda/itemPtc?slitmCd=2113566345'), {
    price: 14900, storeName: null, stockStatus: 'sold_out',
  });
});

test('쇼핑엔티·동원몰: Enliple dcPrice가 판매가 (price는 정가)', () => {
  const body = `ENP_VAR.collect.price = '23000'; ENP_VAR.collect.dcPrice = '15900'; ENP_VAR.collect.soldOut = 'N';`;
  assert.deepEqual(parseEnliple(res(body)), { price: 15900, storeName: null, stockStatus: 'in_stock' });
  assert.equal(parseEnliple(res(`ENP_VAR.collect.price = "16900";`)), null);
});

test('SK스토아: goodsSalePrice', () => {
  assert.equal(parseSkstoa(res(`var goodsSalePrice = Number("13710.0");`))?.price, 13710);
});

test('롯데홈쇼핑: @graph 안 Product의 offers.salePrice (끝 쉼표가 있는 비표준 JSON-LD)', () => {
  const body = `<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Product",
    "offers":{"price":"16900","salePrice":"15040","availability":"https://schema.org/InStock",},},]}</script>`;
  assert.deepEqual(parseLotteimall(res(body)), { price: 15040, storeName: null, stockStatus: 'in_stock' });
});

test('끝 쉼표 JSON-LD는 공통 추출기도 읽는다', () => {
  const body = `<script type="application/ld+json">{"@type":"Product","offers":{"price":"17520",},}</script>`;
  assert.equal(parseStructured(body)?.price, 17520);
});

test('옥션: 이 ItemNo의 쿠폰적용가, 없으면 할인가 (추천 상품 제외)', () => {
  const body = `{"ItemNo":"B1","OriginDiscountPrice":9000}{"ItemNo":"B772408529","OriginPrice":14900,"OriginDiscountPrice":14150,"CouponAppliedPrice":13440.0}`;
  assert.equal(parseAuction(res(body), 'https://itempage3.auction.co.kr/DetailView.aspx?ItemNo=B772408529')?.price, 13440);
  assert.equal(parseAuction(res(body), 'https://itempage3.auction.co.kr/DetailView.aspx?ItemNo=B999'), null);
  // 쿠폰이 없으면 할인가 — 뒤 상품의 쿠폰가를 집으면 안 된다
  const noCoupon = `{"ItemNo":"B1","OriginDiscountPrice":9000,"CouponAppliedPrice":null},{"ItemNo":"B2","CouponAppliedPrice":5000.0}`;
  assert.equal(parseAuction(res(noCoupon), 'https://itempage3.auction.co.kr/DetailView.aspx?ItemNo=B1')?.price, 9000);
});

test('W쇼핑: 앱최종혜택가, 없으면 JSON-LD 판매가', () => {
  const ld = `<script type="application/ld+json">{"@type":"Product","offers":{"@type":"Offer","price":16900,"availability":"https://schema.org/InStock"}}</script>`;
  const app = `<span class="txt_price benefit_price">
    <em>15,210</em>원`;
  assert.deepEqual(parseWshopping(res(ld + app)), { price: 15210, storeName: null, stockStatus: 'in_stock' });
  assert.equal(parseWshopping(res(ld))?.price, 16900);
});

test('홈앤쇼핑: 이 goods_code의 sale_price, 없으면 판매가 hidden input', () => {
  const url = 'https://www.hnsmall.com/display/goods.do?goods_code=18905705';
  const withVar = `{"goods_code":"1","sale_price":9900}var flarelane_goods = {"goods_code":"18905705","goods_name":"x","sale_price":14900,"entp_code":"1"}`;
  assert.equal(parseHnsmall(res(withVar), url)?.price, 14900);
  const onlyInput = `<input type="hidden" name="sale_price" value="18900.0" id="sale_price">`;
  assert.equal(parseHnsmall(res(onlyInput), url)?.price, 18900);
  assert.equal(parseHnsmall(res('<div>NetFunnel 대기열</div>'), url), null);
});

test('띵샵: "판매가" 라벨 옆 금액만 (최대 혜택가 제외)', () => {
  const body = `<span>최대 혜택가</span><span>12,510원</span><div><span data-v-2fcb45c3="" class="font-medium">판매가</span><span data-v-2fcb45c3="">13,900원</span></div>`;
  assert.equal(parseLocashop(res(body))?.price, 13900);
  assert.equal(parseLocashop(res('<span>판매가 없음</span>')), null);
});

test('API 주소: 상품 URL에서 번호를 뽑고, 형식이 다르면 실패를 드러낸다', () => {
  assert.match(cjonstyle.requestUrl('https://display.cjonstyle.com/p/item/2050770425'), /\/c\/rest\/item\/2050770425\/itemInfo\.json/);
  assert.equal(nsmall.requestUrl('https://m.nsmall.com/goods/31737449'), 'https://mapi.nsmall.com/md/api/v1/product/info/31737449?deviceChnId=INT');
  assert.match(kshop.requestUrl('https://www.kshop.co.kr/display/product/777318'), /emc\/product\/777318\?mediaCode=EC01$/);
  assert.match(alwayz.requestUrl('https://alwayzweb.ilevit.com/items/65432fc1bdfd965659432582'), /itemId=65432fc1bdfd965659432582$/);
  assert.throws(() => nsmall.requestUrl('https://www.nsmall.com/event/1'), /상품 번호/);
});

test('API 응답: 판매가 필드·판매 상태', () => {
  assert.deepEqual(cjonstyle.parse(res(JSON.stringify({ result: { detailInfo: { slPrc: 14900, clpSlPrc: 14460, isSoldOut: false } } }))),
    { price: 14460, storeName: null, stockStatus: 'in_stock' });
  const ns = (stockOutFlag: string) =>
    nsmall.parse(res(JSON.stringify({ data: { resultData: { detailInfo: { salePrice: 14900, dcPrice: 13900, stockOutFlag } } } })))?.stockStatus;
  assert.equal(nsmall.parse(res(JSON.stringify({ data: { resultData: { detailInfo: { salePrice: 14900, dcPrice: 13900, stockOutFlag: '' } } } })))?.price, 13900);
  assert.equal(ns(''), 'in_stock');
  assert.equal(ns('S'), 'sold_out');
  assert.equal(ns('R'), 'sold_out');
  assert.equal(ns('B'), null);
  assert.deepEqual(kshop.parse(res(JSON.stringify({ data: { productModel: { lowestPrice: 14900, saleStatus: 'FOR_SALE' } } }))),
    { price: 14900, storeName: null, stockStatus: 'in_stock' });
  assert.equal(kshop.parse(res(JSON.stringify({ data: { productModel: { originalPrice: 59800, lowestPrice: 58800, saleStatus: 'READY_FOR_SALE' } } })))?.stockStatus, 'sold_out');
  assert.equal(kshop.parse(res(JSON.stringify({ data: { productModel: { originalPrice: 59800, lowestPrice: 58800 } } })))?.price, 58800);
  assert.deepEqual(alwayz.parse(res(JSON.stringify({ data: { teamPurchasePrice: 13900, individualPurchasePrice: 15900, soldOut: false } }))),
    { price: 13900, storeName: null, stockStatus: 'in_stock' });
  assert.throws(() => cjonstyle.parse(res('<html>점검중</html>')), /JSON이 아닌 응답/);
  assert.equal(kshop.parse(res(JSON.stringify({ data: {} }))), null);
});

test('한미양행·코오롱·농협몰: 화면 판매가 (2026-12-04 실제 페이지에서 옮김)', () => {
  const waple = `"salePrice":23900,"supplyPrice":21510 <del>45,900</del> <ins class="textContent">23,900</ins>원 <ins class="textContent">{=formattedSalePrice}</ins>`;
  assert.equal(parseWapleshop(res(waple))?.price, 23900);
  assert.equal(parseWapleshop(res(`"salePrice":24900`))?.price, 24900);
  assert.equal(parseWstore(res(`goodsPriceSum: 24900.00,
 regularPrice: 24900,`))?.price, 24900);
  assert.equal(parseNonghyupmall(res(`<p class="product-top-info-price is-rel" data-price = "24900">`))?.price, 24900);
  assert.equal(parseNonghyupmall(res('<html></html>')), null);
});
