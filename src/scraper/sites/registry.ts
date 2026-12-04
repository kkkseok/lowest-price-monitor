import type { ScrapeResult } from '../types';
import type { BudgetConfig } from '../crawler/request-budget';
import type { SiteResponse, Transport } from './transport';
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

/**
 * 사이트(도메인) 단위 수집 규칙. 채널 코드가 아니라 URL 호스트로 고른다 —
 * 업로드로 생긴 채널 코드는 이름에서 자동으로 만들어지고, 한 사이트를 여러 채널이 쓰기도 한다(홈앤쇼핑 M·D).
 * parse가 없으면 구조화 데이터(JSON-LD → 메타)로 판매가를 찾는다.
 */
export interface SiteRule {
  /** 로그·요청 예산 키 (CRAWL_<ID>_* 환경변수로 조정) */
  id: string;
  /** 이 도메인 또는 하위 도메인 */
  hosts: string[];
  transport: Transport;
  /** 상품 페이지 대신 부를 주소(화면이 쓰는 내부 API). 없으면 상품 URL 그대로 */
  requestUrl?: (url: string) => string;
  /** browser 전송에서 이 CSS 선택자가 붙으면 바로 HTML을 받는다 (없으면 네트워크가 잠잠해질 때까지, 최대 10초) */
  waitFor?: string;
  /** 판매가(쿠폰·카드·멤버십 혜택 제외, 화면 대표 가격)를 돌려준다. 못 찾으면 null */
  parse?: (res: SiteResponse, url: string) => ScrapeResult | null;
  budget?: Partial<BudgetConfig>;
}

/**
 * 판매가 기준과 수집 방법은 2026-12-01 샘플 실측(docs/product_sample_261201.xlsx, 상품 3개씩)으로 정했다.
 * 구조화 데이터 가격이 화면 판매가와 같은 것을 확인한 사이트만 parse 없이 둔다.
 */
export const SITE_RULES: SiteRule[] = [
  { id: 'lotteon', hosts: ['lotteon.com'], transport: 'http' }, // 화면 "판매가"와 JSON-LD 일치 (쿠폰가 제외)
  { id: 'st11', hosts: ['11st.co.kr'], transport: 'http' },
  { id: 'fashionplus', hosts: ['fashionplus.co.kr'], transport: 'http' },
  { id: 'wshopping', hosts: ['w-shopping.co.kr'], transport: 'http', parse: parseWshopping },
  { id: 'ohouse', hosts: ['ohou.se'], transport: 'http' },
  { id: 'gsshop', hosts: ['gsshop.com'], transport: 'http' },
  { id: 'cashdeal', hosts: ['cashwalk.com'], transport: 'http' },
  { id: 'kakaostore', hosts: ['store.kakao.com'], transport: 'http' },
  // 일반 fetch는 빈 응답(0B), Scrapling은 JSON-LD가 든 정상 HTML
  { id: 'zigzag', hosts: ['zigzag.kr'], transport: 'scrapling' },
  // JSON-LD 가격이 화면 판매가(정가 21,900 → 17,520)와 일치
  { id: 'sstvshop', hosts: ['shinsegaetvshopping.com'], transport: 'http' },

  // HTML 전용 파서
  { id: 'hmall', hosts: ['hmall.com'], transport: 'http', parse: parseHmall },
  { id: 'shoppingnt', hosts: ['shoppingntmall.com'], transport: 'http', parse: parseEnliple },
  { id: 'dongwonmall', hosts: ['dongwonmall.com'], transport: 'http', parse: parseEnliple },
  { id: 'skstoa', hosts: ['skstoa.com'], transport: 'http', parse: parseSkstoa },
  // 롯데아이몰은 연속 요청을 막는다(2초 간격 15건 뒤 403, jkm 실측) → 6초 간격
  { id: 'lotteimall', hosts: ['lotteimall.com'], transport: 'http', parse: parseLotteimall, budget: { gapMs: 6_000 } },
  // 품절 목록(JKM)에서 온 사이트 — 2026-12-04 화면 대조
  { id: 'wapleshop', hosts: ['wapleshop.com'], transport: 'http', parse: parseWapleshop },
  { id: 'wstore', hosts: ['wstore.co.kr'], transport: 'http', parse: parseWstore },
  { id: 'nonghyupmall', hosts: ['nonghyupmall.com'], transport: 'http', parse: parseNonghyupmall },
  // 일반 fetch는 403, Scrapling은 정상
  { id: 'auction', hosts: ['auction.co.kr'], transport: 'scrapling', parse: parseAuction },

  // 화면이 부르는 내부 API — 쿠키 없이 직접 호출 가능 (2026-12-01 실측)
  { id: 'cjonstyle', hosts: ['cjonstyle.com'], transport: 'http', ...cjonstyle },
  { id: 'nsmall', hosts: ['nsmall.com'], transport: 'http', ...nsmall },
  { id: 'kshop', hosts: ['kshop.co.kr'], transport: 'http', ...kshop },
  { id: 'alwayz', hosts: ['ilevit.com'], transport: 'http', ...alwayz },

  // 브라우저 수집 — 요청이 무거워 간격을 넉넉히 둔다
  // 홈앤쇼핑: 상품 페이지 앞 접속 대기열(NetFunnel) — 일반 요청에는 대기열 화면만 온다 (M·D 두 채널이 같은 사이트)
  { id: 'hnsmall', hosts: ['hnsmall.com'], transport: 'browser', parse: parseHnsmall, waitFor: '#sale_price', budget: { gapMs: 2_000 } },
  // 띵샵: Nuxt 클라이언트 렌더링, 가격 요청은 페이지 코드가 암호화해 보낸다
  { id: 'locashop', hosts: ['locashop.lottecard.co.kr'], transport: 'browser', parse: parseLocashop, waitFor: 'span:text-is("판매가")', budget: { gapMs: 2_000 } },
  // 알리익스프레스: 서버 HTML엔 가격이 없고(CSR) 렌더 후 JSON-LD가 생긴다. 그 값은 비로그인에도 적용되는 신규 회원 혜택가(판매가로 채택)
  { id: 'aliexpress', hosts: ['aliexpress.com'], transport: 'browser', budget: { gapMs: 2_000 } },
];

/** 규칙이 없는 사이트도 일반 요청 + 구조화 데이터로 시도한다 (업로드로 새로 생긴 판매처) */
export const DEFAULT_SITE: Omit<SiteRule, 'id' | 'hosts'> = { transport: 'http' };

function isDomainOrSub(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

export function siteFor(url: string): SiteRule {
  const host = new URL(url).hostname.toLowerCase();
  const rule = SITE_RULES.find((r) => r.hosts.some((d) => isDomainOrSub(host, d)));
  if (rule) return rule;
  // 규칙 없는 사이트는 호스트마다 예산을 따로 둔다 — 서로 다른 판매처가 한 줄로 서지 않게
  return { ...DEFAULT_SITE, id: host.replace(/^www\./, '').replace(/[^a-z0-9]/g, '_'), hosts: [host] };
}
