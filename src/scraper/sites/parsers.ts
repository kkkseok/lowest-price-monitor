import type { StockStatus } from '@/types/database';
import type { ScrapeResult } from '../types';
import type { SiteResponse } from './transport';
import { parseLdJson, parseStructured, toPrice, toStockStatus } from './structured';

/**
 * 사이트 전용 판매가 추출기. 판매가 = 화면 대표 가격(즉시할인 반영, 쿠폰·카드·멤버십 혜택 제외).
 * 예외(사용자 결정 2026-12-04): 옥션은 쿠폰적용가, W쇼핑은 앱최종혜택가.
 * 근거 필드는 2026-12-01 브라우저 화면과 대조해 골랐다 — 바꿀 때는 diagnose-sites로 다시 대조할 것.
 * 같은 페이지의 추천 상품 가격을 잘못 집지 않도록, 가능하면 URL의 상품 번호에 붙은 값만 본다.
 */

type Json = Record<string, unknown>;

function at(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Json)[k] : undefined), obj);
}

function json(res: SiteResponse): unknown {
  try {
    return JSON.parse(res.body);
  } catch {
    throw new Error(`JSON이 아닌 응답 (${res.body.length}B) — API 형식 변경 의심`);
  }
}

function result(price: number | null, stockStatus: StockStatus | null): ScrapeResult | null {
  return price === null ? null : { price, storeName: null, stockStatus };
}

/** 상품 번호가 나온 지점 뒤 window 글자 안에서만 찾는다 */
function after(body: string, anchor: string, re: RegExp, window = 1500): RegExpMatchArray | null {
  const i = body.indexOf(anchor);
  return i < 0 ? null : body.slice(i, i + window).match(re);
}

// ── HTML ────────────────────────────────────────────────────────────────

/** 현대몰: 상품 JSON의 sellPrc(화면 판매가), soldout */
export function parseHmall(res: SiteResponse, url: string): ScrapeResult | null {
  const id = new URL(url).searchParams.get('slitmCd');
  const body = res.body;
  const scope = id && body.includes(`"slitmCd":"${id}"`) ? body.slice(body.indexOf(`"slitmCd":"${id}"`)) : body;
  const price = toPrice(scope.match(/"sellPrc"\s*:\s*(\d+)/)?.[1]);
  const sold = scope.match(/"soldout"\s*:\s*(true|false)/)?.[1];
  return result(price, sold === 'true' ? 'sold_out' : sold === 'false' ? 'in_stock' : null);
}

/** 쇼핑엔티·동원몰: 광고 추적 스크립트(Enliple ENP_VAR)의 dcPrice = 화면 판매가, soldOut Y/N */
export function parseEnliple(res: SiteResponse): ScrapeResult | null {
  const price = toPrice(res.body.match(/ENP_VAR\.collect\.dcPrice\s*=\s*["'](\d+)["']/)?.[1]);
  const sold = res.body.match(/ENP_VAR\.collect\.soldOut\s*=\s*["']([YN])["']/)?.[1];
  return result(price, sold === 'Y' ? 'sold_out' : sold === 'N' ? 'in_stock' : null);
}

/** SK스토아: 주문 금액 계산에 쓰는 goodsSalePrice (화면 "8% 13,710원", 정가 취소선 14,900원) */
export function parseSkstoa(res: SiteResponse): ScrapeResult | null {
  return result(toPrice(res.body.match(/goodsSalePrice\s*=\s*Number\(\s*["']([\d.]+)["']/)?.[1]), null);
}

/** 롯데홈쇼핑: JSON-LD offers.salePrice (offers.price는 정가) */
export function parseLotteimall(res: SiteResponse): ScrapeResult | null {
  for (const m of res.body.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    const data = parseLdJson(m[1]);
    for (const node of [(at(data, '@graph') as unknown) ?? data].flat()) {
      for (const offer of [at(node, 'offers')].flat()) {
        const price = toPrice(at(offer, 'salePrice'));
        if (price !== null) return result(price, toStockStatus(at(offer, 'availability')));
      }
    }
  }
  return null;
}

/** 옥션: 페이지의 상품 목록 JSON에서 이 ItemNo의 CouponAppliedPrice(쿠폰적용가), 쿠폰이 없으면 OriginDiscountPrice(할인가) */
export function parseAuction(res: SiteResponse, url: string): ScrapeResult | null {
  const id = new URL(url).searchParams.get('ItemNo') ?? new URL(url).searchParams.get('itemno');
  if (!id) return null;
  const anchor = `"ItemNo":"${id}"`;
  const i = res.body.indexOf(anchor);
  if (i < 0) return null;
  // 다음 상품 JSON의 값을 집지 않도록 이 상품 객체 구간만 본다
  const next = res.body.indexOf('"ItemNo"', i + anchor.length);
  const item = res.body.slice(i, next < 0 ? i + 1500 : next);
  const coupon = toPrice(item.match(/"CouponAppliedPrice"\s*:\s*(\d+)/)?.[1]);
  return result(coupon ?? toPrice(item.match(/"OriginDiscountPrice"\s*:\s*(\d+)/)?.[1]), null);
}

/** W쇼핑: 화면 "앱최종혜택가"(benefit_price). 판매 상태·대체 가격은 JSON-LD에서 */
export function parseWshopping(res: SiteResponse): ScrapeResult | null {
  const base = parseStructured(res.body);
  const app = toPrice(res.body.match(/txt_price benefit_price">\s*<em>([\d,]+)<\/em>/)?.[1]);
  return app === null ? base : { price: app, storeName: null, stockStatus: base?.stockStatus ?? null };
}

/** 한미양행: 화면 판매가 `<ins class="textContent">`(정가 취소선 옆) = 상품 JSON salePrice (2026-12-04 대조) */
export function parseWapleshop(res: SiteResponse): ScrapeResult | null {
  const shown = res.body.match(/<ins class="textContent">([\d,]+)<\/ins>/)?.[1];
  return result(toPrice(shown ?? res.body.match(/"salePrice":(\d+)/)?.[1]), null);
}

/** 코오롱(고도몰): regularPrice = 화면 판매가 (정가 33,900 취소선 → 24,900 상품에서 24900, 2026-12-04 대조) */
export function parseWstore(res: SiteResponse): ScrapeResult | null {
  return result(toPrice(res.body.match(/regularPrice\s*:\s*([\d.]+)/)?.[1]), null);
}

/** 농협몰: 상단 대표가 data-price */
export function parseNonghyupmall(res: SiteResponse): ScrapeResult | null {
  return result(toPrice(res.body.match(/product-top-info-price[^>]*data-price\s*=\s*"(\d+)"/)?.[1]), null);
}

// ── 브라우저로 그린 HTML ──────────────────────────────────────────────────

/** 홈앤쇼핑: 상품 정보 변수(flarelane_goods)의 이 상품 sale_price, 없으면 판매가 hidden input */
export function parseHnsmall(res: SiteResponse, url: string): ScrapeResult | null {
  const id = new URL(url).searchParams.get('goods_code');
  const byGoods = id ? after(res.body, `"goods_code":"${id}"`, /"sale_price"\s*:\s*([\d.]+)/, 400)?.[1] : undefined;
  const byInput = res.body.match(/name="sale_price"\s+value="([\d.]+)"\s+id="sale_price"/)?.[1];
  return result(toPrice(byGoods ?? byInput), null);
}

/** 띵샵: 화면의 "판매가" 라벨 옆 금액 (최대 혜택가·첫구매 할인가 제외) */
export function parseLocashop(res: SiteResponse): ScrapeResult | null {
  return result(toPrice(res.body.match(/>판매가<\/span>\s*<span[^>]*>\s*([\d,]+)\s*원/)?.[1]), null);
}

// ── 내부 API (상품 페이지 URL → API URL) ─────────────────────────────────

function idFrom(url: string, re: RegExp, site: string): string {
  const id = new URL(url).pathname.match(re)?.[1];
  if (!id) throw new Error(`${site} 상품 URL 형식이 아닙니다 — 상품 번호를 찾지 못함`);
  return id;
}

export const cjonstyle = {
  requestUrl: (url: string) =>
    `https://display.cjonstyle.com/c/rest/item/${idFrom(url, /\/p\/item\/(\d+)/, 'CJ온스타일')}/itemInfo.json` +
    '?channelCode=30002002&isEmployee=false&isMyzone=false&isSimple=false&isSearch=false&inflowCode=&isMobile=false&employeeDiscountRate=0',
  /** clpSlPrc = 화면 "판매가격"(즉시할인 반영), slPrc = 할인전 가격 */
  parse(res: SiteResponse): ScrapeResult | null {
    const d = at(json(res), 'result.detailInfo');
    const sold = at(d, 'isSoldOut');
    return result(toPrice(at(d, 'clpSlPrc')), sold === true ? 'sold_out' : sold === false ? 'in_stock' : null);
  },
};

export const nsmall = {
  requestUrl: (url: string) =>
    `https://mapi.nsmall.com/md/api/v1/product/info/${idFrom(url, /\/goods\/(\d+)/, 'NS홈쇼핑')}?deviceChnId=INT`,
  /**
   * dcPrice(할인 반영 판매가). stockOutFlag는 2026-12-01 화면 대조: 빈 값=판매중, S(판매중 아님)·R=품절,
   * B="방송중 구매가능"(방송 시간에만 구매) → 판정하지 않는다.
   */
  parse(res: SiteResponse): ScrapeResult | null {
    const d = at(json(res), 'data.resultData.detailInfo');
    const flag = at(d, 'stockOutFlag');
    return result(
      toPrice(at(d, 'dcPrice')) ?? toPrice(at(d, 'salePrice')),
      flag === '' ? 'in_stock' : flag === 'S' || flag === 'R' ? 'sold_out' : null
    );
  },
};

export const kshop = {
  requestUrl: (url: string) =>
    `https://www.kshop.co.kr/display/web/emc/product/${idFrom(url, /\/display\/product\/(\d+)/, 'K쇼핑')}?mediaCode=EC01`,
  /**
   * productModel.lowestPrice — 할인 상품 화면 대조(2026-12-01): 정가 59,800 취소선 → "2% 58,800원" = lowestPrice.
   * saleStatus FOR_SALE=판매중, READY_FOR_SALE="판매 준비 상품"(구매 버튼 없음) → 살 수 없으니 품절로 본다.
   */
  parse(res: SiteResponse): ScrapeResult | null {
    const m = at(json(res), 'data.productModel');
    const status = at(m, 'saleStatus');
    return result(
      toPrice(at(m, 'lowestPrice')),
      status === 'FOR_SALE'
        ? 'in_stock'
        : typeof status === 'string' && /READY|SOLD|END|STOP/i.test(status)
          ? 'sold_out'
          : null
    );
  },
};

export const alwayz = {
  requestUrl: (url: string) =>
    `https://alwayzshop.ilevit.com/items/unauth?itemId=${idFrom(url, /\/items\/([0-9a-f]{24})/, '올웨이즈')}`,
  /** 팀구매가 (사용자 결정 2026-12-01 — 혼자 구매가가 아니라 2인 팀구매가를 판매가로) */
  parse(res: SiteResponse): ScrapeResult | null {
    const d = at(json(res), 'data');
    const sold = at(d, 'soldOut') === true || at(d, 'outOfStock') === true;
    return result(toPrice(at(d, 'teamPurchasePrice')), sold ? 'sold_out' : at(d, 'soldOut') === false ? 'in_stock' : null);
  },
};
