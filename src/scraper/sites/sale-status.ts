import type { StockStatus } from '@/types/database';

/**
 * 품절 확인 대상 사이트의 판매 상태 판독 — jkm-dashboard `src/lib/soldout/read.ts`(2026-12-04)를 옮긴 것.
 *
 * 원칙(사용자 확정, 바꾸지 말 것): **판매중 신호가 확인될 때만 판매중**, 품절 신호나 모르는 값은 품절,
 * 신호 자체를 못 찾으면 null(= 확인 실패: 차단 페이지·구조 변경 등). 품절 예시를 못 본 채널도
 * 놓치지 않게 하려는 것으로, 틀리면 과하게 잡히는 쪽이다.
 * 신호는 jkm이 2026-12-03 18곳 564개 페이지 전수 수집에서 확인한 값이고, 이 저장소의 요청 방식(CJ·KT알파는
 * 내부 API)으로 받은 응답에서도 14곳 모두 같은 판독이 나오는 것을 2026-12-04 확인했다.
 * 이 목록의 사이트는 파서가 내는 판매 상태보다 여기 판독이 우선한다.
 */

export interface SaleReading {
  status: StockStatus;
  evidence: string;
}
type Reader = (body: string) => SaleReading | null;

const onSale = (evidence: string): SaleReading => ({ status: 'in_stock', evidence });
const soldout = (evidence: string): SaleReading => ({ status: 'sold_out', evidence });

const value = (body: string, re: RegExp): string | null => body.match(re)?.[1] ?? null;

/** 웹 표준 재고 표기(schema.org availability). 구매 가능한 값만 판매중 */
const ON_SALE_AVAILABILITY = new Set(['InStock', 'LimitedAvailability', 'OnlineOnly']);
const readAvailability: Reader = (body) => {
  const v = value(body, /availability"?\s*[:=]\s*"(?:https?:\/\/schema\.org\/)?(\w+)"/);
  if (v === null) return null;
  return ON_SALE_AVAILABILITY.has(v) ? onSale(`availability=${v}`) : soldout(`availability=${v}`);
};

/** 판매중 값이 정해진 단일 필드 */
const field =
  (name: string, re: RegExp, onSaleValue: string): Reader =>
  (body) => {
    const v = value(body, re);
    if (v === null) return null;
    return v === onSaleValue ? onSale(`${name}=${v}`) : soldout(`${name}=${v}`);
  };

const NOT_SOLD = '판매하지 않는 상품';
const notSoldPage: Reader = (body) => (body.includes(NOT_SOLD) ? soldout(NOT_SOLD) : null);

/** 상품 대신 알림창(popupMsg)만 띄우고 메인으로 보내는 페이지. 문구가 \uXXXX 로 들어 있다 */
const popupPage: Reader = (body) => {
  const raw = value(body, /popupMsg\s*=\s*"((?:[^"\\]|\\.)+)"/);
  if (raw === null) return null;
  let msg: string;
  try {
    msg = JSON.parse(`"${raw}"`) as string;
  } catch {
    return null;
  }
  return msg.includes(NOT_SOLD) ? soldout(NOT_SOLD) : null;
};

const firstOf =
  (...readers: Reader[]): Reader =>
  (body) => {
    for (const r of readers) {
      const res = r(body);
      if (res) return res;
    }
    return null;
  };

/** 코오롱(고도몰): 재고 관리 안 함(n)이면 판매중, 관리하면 재고 수량 > 0 일 때만 판매중 */
const readGodomallStock: Reader = (body) => {
  const fl = value(body, /'setStockFl'\s*:\s*'(\w)'/);
  if (fl === null) return null;
  if (fl !== 'y') return onSale(`setStockFl=${fl}`);
  const cnt = value(body, /'setStockCnt'\s*:\s*'(\d+)'/);
  if (cnt === null) return null;
  return Number(cnt) > 0 ? onSale(`setStockCnt=${cnt}`) : soldout(`setStockCnt=${cnt}`);
};

/** CJ온스타일(상품 정보 API): 판매 구분 A 이고 품절이 아닐 때만 판매중. 매진·없는 상품번호는 같은 매진 안내 */
const readCjOnstyle: Reader = (body) => {
  const slCls = value(body, /"slCls":"(\w+)"/);
  if (slCls === null) return body.includes('매진된 상품') ? soldout('매진된 상품') : null;
  const isSoldOut = value(body, /"isSoldOut":(\w+)/);
  return slCls === 'A' && isSoldOut === 'false'
    ? onSale(`slCls=${slCls}`)
    : soldout(`slCls=${slCls}, isSoldOut=${isSoldOut}`);
};

/** 도메인(끝부분 일치) → 판독. 여기 없는 사이트는 품절 확인 대상이 아니다 */
const READERS: [domain: string, read: Reader][] = [
  ['cjonstyle.com', readCjOnstyle],
  // KT알파: FOR_SALE 만 구매 가능(FOR_SALE_BUT_OFF_AIR 는 방송 중에만 구매). 없는 상품은 resultCode 404
  [
    'kshop.co.kr',
    firstOf(field('saleStatus', /"saleStatus":"(\w+)"/, 'FOR_SALE'), (b) =>
      /"resultCode":"404"/.test(b) ? soldout('상품정보 없음') : null
    ),
  ],
  // GS: 없는 상품은 상품 대신 "서비스안내" 페이지
  ['gsshop.com', firstOf(readAvailability, (h) => (/<title>\s*서비스안내/.test(h) ? soldout('서비스안내 페이지') : null))],
  ['lotteimall.com', firstOf(readAvailability, notSoldPage)],
  ['hmall.com', field('sellGbcd', /"sellGbcd":"(\w+)"/, '00')],
  ['shoppingntmall.com', firstOf(field('soldOut', /soldOut\s*=\s*'(\w)'/, 'N'), popupPage)],
  ['w-shopping.co.kr', firstOf(readAvailability, popupPage)],
  ['skstoa.com', field('soldoutYn', /soldoutYn":\s*"(\w+)"/, '0')],
  ['lotteon.com', readAvailability],
  ['dongwonmall.com', field('soldOut', /soldOut\s*=\s*'(\w)'/, 'N')],
  ['cashwalk.com', readAvailability],
  ['wapleshop.com', field('saleStatus', /"saleStatus":"(\w+)"/, 'SALE')],
  ['wstore.co.kr', readGodomallStock],
  ['nonghyupmall.com', field('ofstkYn', /ofstkYn\s*:\s*"(\w)"/, 'N')],
];

/** 이 URL의 판매 상태 판독기. 품절 확인 대상 사이트가 아니면 null */
export function saleStatusReader(url: string): Reader | null {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  return READERS.find(([d]) => host === d || host.endsWith(`.${d}`))?.[1] ?? null;
}
