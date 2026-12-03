import { callCoupangScraperApi, callWebUnlocker } from '../brightdata';
import type { ScrapeResult } from '../types';

export type { ScrapeResult };

/** 가격 파싱 결과 — 판매 상태는 페이지 전체를 보고 따로 붙인다 */
type PriceOnly = Omit<ScrapeResult, 'stockStatus'>;

/**
 * 쿠팡 가격 수집 — Bright Data 쿠팡 Scraper API를 먼저 쓰고, 실패하면 Web Unlocker로 한 번 더 받는다.
 *
 * Web Unlocker의 쿠팡 성공률이 28%까지 떨어졌고 Bright Data가 일정 없이 보류했다(2026-12-03 지원 답변).
 * 같은 날 Scraper API는 9건 중 8건을 받았고 와우할인가·품절을 필드로 준다.
 * Web Unlocker는 실패가 과금되지 않아 예비 경로로 남긴다.
 */
export async function scrapeCoupang(
  url: string,
  opts?: { maxAttempts?: number }
): Promise<ScrapeResult | null> {
  let apiFailure: string;
  try {
    return parseScraperApiRow(await callCoupangScraperApi(url), url);
  } catch (e) {
    apiFailure = e instanceof Error ? e.message : String(e);
    console.warn(`[coupang] Scraper API 실패 — Web Unlocker로 재시도: ${apiFailure}`);
  }
  try {
    return await scrapeViaUnlocker(url, opts);
  } catch (e) {
    // 두 경로가 다 실패하면 둘의 이유를 함께 남긴다 (품절 등 Web Unlocker 쪽 사유가 앞에 와 분류는 그대로)
    throw new Error(`${e instanceof Error ? e.message : String(e)} / Scraper API: ${apiFailure}`);
  }
}

/** "₩8,960" → 8960. 숫자가 없으면 null */
function won(v: unknown): number | null {
  const n = Number(String(v ?? '').replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

/**
 * Scraper API 결과 행 → 수집 결과. 가격은 와우할인가(wow_member_price) — 와우 할인이 없는 상품은 판매가와 같은 값이 온다.
 * 요청한 옵션(itemId)과 다른 옵션이 오면 버린다 — 다른 옵션 가격을 조용히 기록하지 않게.
 */
export function parseScraperApiRow(row: Record<string, unknown>, url: string): ScrapeResult {
  if (row.error) throw new Error(String(row.error));
  const itemId = new URL(url).searchParams.get('itemId');
  if (itemId && row.variant_id != null && String(row.variant_id) !== itemId) {
    throw new Error(`다른 옵션이 옴 (요청 ${itemId}, 응답 ${row.variant_id})`);
  }
  const price = won(row.wow_member_price) ?? won(row.final_price);
  if (price === null) throw new Error('가격 필드 없음');
  const stockStatus = row.is_in_stock === false ? 'sold_out' : row.is_in_stock === true ? 'in_stock' : null;
  return { price, storeName: null, stockStatus };
}

/**
 * 쿠팡 상품 페이지에서 최저가를 수집한다 (예비 경로).
 * Bright Data Web Unlocker 경유 → HTML → Schema.org Product JSON-LD → offers.price.
 *
 * 이전에는 쿠팡 파트너스 API를 썼으나, 파트너스 API 가격이 웹사이트 실제 판매가와
 * 달라(와우·쿠폰 할인 미반영) 정확도 문제가 있어 Web Unlocker 방식으로 전환.
 *
 * Web Unlocker가 쿠팡에 대해 200 OK + 빈/짧은 본문이나 타임아웃을 자주 돌려준다
 * (실측: 호출의 ~35%가 빈 응답 또는 60초 타임아웃). 빈 응답은 보통 빨리 돌아오고,
 * 재요청 시 Bright Data가 다른 우회 경로를 잡아 성공하는 경우가 많다.
 *
 * 그래서 "고정 횟수 재시도" 대신 "총 시간 예산" 방식으로 재시도한다:
 *   - 빈 응답(빠름)이 반복되면 예산 안에서 여러 번 더 시도 → 성공 확률↑
 *   - 60초 타임아웃이 예산을 빠르게 소진하면 일찍 포기 → 워커가 한 상품에 과도하게 묶이지 않음
 * 동시에 도는 다른 쿠팡 호출과 재시도 박자가 겹쳐 zone 큐에 몰리지 않도록 지터 백오프를 둔다.
 */
/**
 * 재시도 상한. Bright Data의 쿠팡 성공률이 28%까지 떨어진 적이 있고(2026-12-03 실측),
 * 우회 실패 응답은 과금되지 않아(billed=false) 시도를 늘려도 비용은 그대로다 — 시간만 TOTAL_FETCH_BUDGET_MS로 묶는다.
 */
const DEFAULT_MAX_FETCH_ATTEMPTS = 5;
/** 한 상품의 쿠팡 수집에 쓸 수 있는 총 시간(재시도 포함). 초과 시 더는 시도하지 않는다. */
const TOTAL_FETCH_BUDGET_MS = 150_000;
/** 한 번의 Web Unlocker 호출 상한 (정상 응답이 ~53초까지도 걸려 60초 유지). */
const ATTEMPT_TIMEOUT_MS = 60_000;
const RETRY_BACKOFF_BASE_MS = 1_000;
const RETRY_BACKOFF_MAX_MS = 4_000;
const MIN_HTML_BYTES = 5_000;

async function scrapeViaUnlocker(
  url: string,
  opts?: { maxAttempts?: number }
): Promise<ScrapeResult | null> {
  const maxAttempts = Math.max(1, opts?.maxAttempts ?? DEFAULT_MAX_FETCH_ATTEMPTS);
  let html = '';
  const startedAt = Date.now();
  let attempt = 0; // 실제 callWebUnlocker 호출 횟수
  // 시도마다 무엇을 받았는지 — HTML을 못 받은 실패를 '가격 추출 실패'(페이지 변경)와 구분해 남긴다
  const outcomes: string[] = [];

  while (attempt < maxAttempts) {
    // 남은 예산이 한 번의 의미 있는 시도에도 못 미치면 중단.
    // (백오프보다 먼저 확인 — 어차피 호출하지 못할 시도의 백오프로 워커를 묶지 않도록)
    if (TOTAL_FETCH_BUDGET_MS - (Date.now() - startedAt) < 5_000) {
      console.warn(`[coupang] 재시도 예산 소진 (${attempt}회 시도)`);
      break;
    }
    if (attempt > 0) {
      // 지터 섞은 백오프 — 동시 실행되는 쿠팡 호출들의 재시도가 한 박자로 몰리는 것을 분산
      const backoff = Math.min(RETRY_BACKOFF_BASE_MS * (attempt + 1), RETRY_BACKOFF_MAX_MS);
      const jitter = Math.floor(Math.random() * RETRY_BACKOFF_BASE_MS);
      await new Promise((r) => setTimeout(r, backoff + jitter));
    }

    // 백오프로 시간이 더 흘렀을 수 있어 timeout은 현재 남은 예산 기준으로 다시 계산
    const timeoutMs = Math.min(
      ATTEMPT_TIMEOUT_MS,
      Math.max(5_000, TOTAL_FETCH_BUDGET_MS - (Date.now() - startedAt))
    );
    attempt++;

    const res = await callWebUnlocker({ channel: 'coupang', url, timeoutMs });
    const detail = res.error ? ` [${res.error}]` : '';
    if (!res.ok) {
      console.warn(`[coupang] Web Unlocker ${res.status} (attempt ${attempt})${detail}`);
      outcomes.push((res.status ? `HTTP ${res.status}` : '응답 없음') + detail);
      continue;
    }
    const body = res.text ?? '';
    if (body.includes('차단된 접근입니다')) {
      console.warn(`[coupang] 차단 페이지 (attempt ${attempt})`);
      outcomes.push('차단 페이지');
      continue;
    }
    if (body.length < MIN_HTML_BYTES) {
      console.warn(
        `[coupang] 빈/짧은 응답 ${body.length}B (attempt ${attempt})${detail}`
      );
      outcomes.push(`본문 ${body.length}B${detail}`);
      continue;
    }
    html = body;
    break;
  }

  if (!html) {
    console.warn(`[coupang] ${attempt}회 시도 모두 유효 HTML 확보 실패`);
    throw new Error(`페이지를 받지 못함 (Bright Data ${attempt}회: ${outcomes.join(', ') || '시도 전 예산 소진'})`);
  }

  const soldOut = isSoldOut(html);
  // 구매 버튼이 품절을 렌더하지 않으면 판매중 — 버튼 앵커 판정이라 i18n 사전 오탐이 없다
  const stockStatus = soldOut ? 'sold_out' : 'in_stock';

  // 1순위: JSON-LD Schema.org Product
  const ldResult = parseFromJsonLd(html);
  if (ldResult) return { ...ldResult, stockStatus };

  // 2순위: 렌더된 DOM의 최종 가격 요소
  console.warn('[coupang] JSON-LD 파싱 실패 — DOM 폴백 시도');
  const domResult = parseFromDom(html);
  if (domResult) return { ...domResult, stockStatus };

  // 가격을 못 찾은 경우, 품절이면 구체 사유로 throw 한다 (상위 collectAll이 error_message로 기록).
  // 품절 페이지는 JSON-LD Product도 final-price 요소도 없어 여기까지 떨어진다.
  // 대시보드는 이 사유를 "품절" 상태로 읽고 마지막 수집가를 함께 보여준다.
  if (soldOut) {
    throw new Error('쿠팡 품절');
  }

  return null;
}

/**
 * 쿠팡 품절 여부. 구매 버튼이 "품절"/"일시품절"/"판매 종료"를 렌더하는 경우만 인정한다.
 * 페이지 i18n 사전(`...":"일시품절"`)에 해당 문자열이 항상 포함돼 전역 검색은 오탐이므로,
 * 구매 버튼 클래스(find-known__buy__button)에 앵커링한다. (클래스 해시 접미사는 없음)
 */
function isSoldOut(html: string): boolean {
  return /find-known__buy__button[^>]*>\s*(?:일시품절|품절|판매\s*종료)/.test(html);
}

/**
 * HTML 내 `<script type="application/ld+json">` 태그에서 Product 스키마를 찾아
 * offers.price를 실제 판매가로 사용한다. 취소선(strikethrough) 원가는 무시.
 */
function parseFromJsonLd(html: string): PriceOnly | null {
  const scriptRegex =
    /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g;

  for (const match of html.matchAll(scriptRegex)) {
    try {
      const data = JSON.parse(match[1]);
      if (data['@type'] !== 'Product') continue;

      const raw = data?.offers?.price;
      // parseInt는 "29,900"을 첫 쉼표에서 끊어 29로 읽는다 — 천 단위 구분자를 지우고 변환.
      // price_logs.price가 integer라 소수("29900.00")는 반올림해 insert 실패를 막는다
      const price = Math.round(Number(String(raw).replace(/,/g, '')));
      if (!Number.isFinite(price) || price <= 0) continue;

      return { price, storeName: null };
    } catch {
      continue;
    }
  }

  console.warn('[coupang] JSON-LD에서 Product offers.price 찾지 못함');
  return null;
}

/**
 * DOM 폴백: `.price-amount.final-price-amount` 요소의 텍스트에서 가격 추출.
 * JSON-LD가 없거나 offers.price 필드 누락 시 사용.
 */
function parseFromDom(html: string): PriceOnly | null {
  const match = html.match(
    /class="[^"]*\bfinal-price-amount\b[^"]*"[^>]*>([^<]+)</
  );
  if (!match) return null;

  const digits = match[1].replace(/[^0-9]/g, '');
  if (!digits) return null;

  const price = parseInt(digits, 10);
  if (!Number.isFinite(price) || price <= 0) return null;

  return { price, storeName: null };
}
