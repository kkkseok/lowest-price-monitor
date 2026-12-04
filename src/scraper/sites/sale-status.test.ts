import { test } from 'node:test';
import assert from 'node:assert/strict';
import { saleStatusReader } from './sale-status';

// jkm-dashboard src/lib/soldout/__tests__/read.test.ts 를 옮긴 것 — fixture는 실제 페이지에서 판독에 쓰는 부분
const status = (url: string, body: string) => saleStatusReader(url)?.(body)?.status ?? null;

test('품절 확인 대상: 도메인으로 고르고 하위 도메인도 포함, 그 외 사이트·잘못된 주소는 대상 아님', () => {
  assert.ok(saleStatusReader('https://with.gsshop.com/prd/prd.gs?prdid=1137828345'));
  assert.ok(saleStatusReader('https://www.hmall.com/md/pda/itemPtc?slitmCd=1'));
  assert.equal(saleStatusReader('https://www.coupang.com/vp/products/1'), null);
  assert.equal(saleStatusReader('https://www.shinsegaetvshopping.com/display/detail/1008323448'), null);
  assert.equal(saleStatusReader('https://notgsshop.com/x'), null);
  assert.equal(saleStatusReader('853987767'), null);
});

test('schema.org availability: InStock만 판매중, OutOfStock·모르는 값은 품절, 신호 없으면 확인 실패', () => {
  const url = 'https://cashwalk.com/shop/product/262828101';
  assert.equal(status(url, '"availability": "https://schema.org/InStock",'), 'in_stock');
  assert.equal(status('https://www.lotteon.com/p/product/LO1', '"availability":"https://schema.org/InStock"'), 'in_stock');
  assert.deepEqual(saleStatusReader(url)?.('"availability": "https://schema.org/OutOfStock",'), {
    status: 'sold_out',
    evidence: 'availability=OutOfStock',
  });
  assert.equal(status(url, '"availability": "https://schema.org/Discontinued"'), 'sold_out');
  assert.equal(status(url, '<html><title>Access Denied</title></html>'), null);
});

test('안내 페이지: GS 서비스안내, 롯데아이몰 판매하지 않는 상품, W쇼핑 \\u 알림창', () => {
  assert.equal(status('https://with.gsshop.com/prd/prd.gs?prdid=1066689183', '<title>서비스안내 | GS SHOP</title>'), 'sold_out');
  assert.equal(
    status('https://www.lotteimall.com/goods/viewGoodsDetail.lotte?goods_no=1', '고객님, 죄송합니다. 아쉽게도 판매하지 않는 상품입니다.'),
    'sold_out'
  );
  const url = 'https://www.w-shopping.co.kr/display/goods/17180170';
  const popup = (msg: string) => `<script>\n    var popupMsg \t= "${msg}";\n    var closeYn\t\t= null;`;
  // "현재 판매하지 않는 상품입니다."
  assert.equal(status(url, popup('\\uD604\\uC7AC \\uD310\\uB9E4\\uD558\\uC9C0 \\uC54A\\uB294 \\uC0C1\\uD488\\uC785\\uB2C8\\uB2E4.')), 'sold_out');
  assert.equal(status(url, popup('\\uB85C\\uADF8\\uC778')), null); // "로그인"
});

test('CJ온스타일 API: 판매 구분 A + 품절 아님만 판매중, 매진 안내는 품절', () => {
  const cj = 'https://display.cjonstyle.com/p/item/2095344179';
  assert.equal(status(cj, '"slCls":"A","salePrice":21500,"isSoldOut":false,"etvItemStatus":"M"'), 'in_stock');
  assert.equal(status(cj, '"slCls":"A","isSoldOut":true'), 'sold_out');
  assert.equal(status(cj, '"slCls":"D","isSoldOut":false'), 'sold_out');
  assert.equal(status(cj, '{"code":1,"result":{"exceptionMsg":"죄송합니다. 현재 매진된 상품입니다.[01]","exceptionCode":"02"}}'), 'sold_out');
  assert.equal(status(cj, '<html>화면 틀만 있는 상품 페이지</html>'), null);
});

test('KT알파: FOR_SALE만 판매중, 방송 중 구매·품절·없는 상품은 품절, 빈 값은 확인 실패', () => {
  const kt = 'https://www.kshop.co.kr/display/product/12991687';
  assert.equal(status(kt, '"sellable":true,"saleStatus":"FOR_SALE","saleStatusDescription":"바로구매"'), 'in_stock');
  assert.equal(status(kt, '"saleStatus":"FOR_SALE_BUT_OFF_AIR"'), 'sold_out');
  assert.equal(status(kt, '"saleStatus":"SOLD_OUT"'), 'sold_out');
  assert.equal(status(kt, '{"resultCode":"404","resultMessage":"상품정보가 존재하지 않습니다."}'), 'sold_out');
  assert.equal(status(kt, '"saleStatus":null,"redirectInfo":null'), null);
});

test('채널별 상태 필드: 판매중 값만 판매중, 그 외 품절, 없으면 확인 실패', () => {
  const cases: [string, string, string][] = [
    ['https://www.hmall.com/md/pda/itemPtc?slitmCd=1', '"sellGbcd":"00"', '"sellGbcd":"11"'],
    ['https://www.shoppingntmall.com/display/goods/1', "soldOut     = 'N';", "soldOut     = 'Y';"],
    ['https://www.skstoa.com/display/goods/1', '"soldoutYn": "0"', '"soldoutYn": "1"'],
    ['https://www.dongwonmall.com/product/detail.do?productId=1', "soldOut = 'N'", "soldOut = 'Y'"],
    ['https://www.wapleshop.com/product/preview/1.hm', '"saleStatus":"SALE"', '"saleStatus":"STOP"'],
    ['https://www.nonghyupmall.com/BC14010R/viewDetail.nh?wrsC=1', 'ofstkYn            : "N"', 'ofstkYn            : "Y"'],
  ];
  for (const [url, on, off] of cases) {
    assert.equal(status(url, on), 'in_stock', url);
    assert.equal(status(url, off), 'sold_out', url);
    assert.equal(status(url, '<html></html>'), null, url);
  }
});

test('코오롱(고도몰): 재고 관리 안 하면 판매중, 관리하면 재고 0일 때 품절', () => {
  const url = 'https://www.wstore.co.kr/goods/goods_view.php?goodsNo=1';
  assert.equal(status(url, "'setStockCnt' : '998',\n'setStockFl'\t: 'y',"), 'in_stock');
  assert.equal(status(url, "'setStockCnt' : '0',\n'setStockFl'\t: 'y',"), 'sold_out');
  assert.equal(status(url, "'setStockCnt' : '0',\n'setStockFl'\t: 'n',"), 'in_stock');
  assert.equal(status(url, "'setStockFl'\t: 'y',"), null);
});
