import type { ScrapeResult } from '../types';
import { budgetFor, CrawlerHaltedError } from '../crawler/request-budget';
import { siteFor, type SiteRule } from './registry';
import { saleStatusReader, type SaleReading } from './sale-status';
import { parseStructured } from './structured';
import { fetchVia, type SiteResponse } from './transport';
import { delay } from '../utils';

const MIN_HTML_BYTES = 1_000;

/**
 * 네이버 실측(40건→10분)은 IP당 횟수 제한이 강한 경우다. 일반 쇼핑몰은 샘플에서 그런 제한이 보이지 않아
 * 간격은 두되 긴 휴식은 드물게 — 막히면 예산이 휴식·중단으로 전환한다.
 */
const SITE_BUDGET_DEFAULTS = { batchSize: 100, restMs: 60_000, gapMs: 1_500, blockLimit: 3 };

function isBlocked(status: number): boolean {
  return status === 403 || status === 418 || status === 429;
}

/** 수집하지 않는 사이트(사이트 규칙 paused) — 수집기는 실패가 아니라 '건너뜀'으로 남긴다 */
export class SitePausedError extends Error {
  constructor(readonly reason: string) {
    super(`수집하지 않는 사이트: ${reason}`);
    this.name = 'SitePausedError';
  }
}

/** 판독 신호가 없을 때 다시 받기 전 대기 — jkm 품절 배치와 같은 값 */
const RECHECK_MS = 5_000;

/** 전용 파서가 없는 채널(쿠팡·네이버 외)의 수집 — URL 도메인으로 사이트 규칙을 고른다 */
export async function scrapeSite(url: string): Promise<ScrapeResult | null> {
  const site = siteFor(url);
  if (site.paused) throw new SitePausedError(site.paused);
  const budget = budgetFor(site.id, { ...SITE_BUDGET_DEFAULTS, ...site.budget });

  const target = site.requestUrl ? site.requestUrl(url) : url;
  const fetchOnce = () =>
    budget.run(() => fetchVia(site.transport, target, site.waitFor, { relay: site.remote === 'relay' }));
  let res = await fetchOnce();

  // 품절 확인 대상 사이트는 HTTP 상태·본문 크기보다 판독을 먼저 본다 — 매진 안내(199B)·"판매하지 않는 상품"
  // 페이지처럼 가격 없는 품절 응답이 아래 검사에 걸려 수집 실패로 빠지면 안 된다
  const read = saleStatusReader(url);
  if (read) {
    let reading = read(res.body);
    if (!reading && !isBlocked(res.status)) {
      // 응답은 왔는데 판독하지 못했다(일시적인 오류 응답 등) — 잠시 뒤 한 번만 다시 받는다
      await delay(RECHECK_MS);
      res = await fetchOnce();
      reading = read(res.body);
    }
    if (reading) return withReading(site, res, url, reading);
  }

  if (isBlocked(res.status)) {
    if (budget.reportBlocked()) throw new CrawlerHaltedError(site.id, budget.blockCount);
    throw new Error(`HTTP ${res.status} — ${site.id} 접근 차단`);
  }
  if (res.status === 404) throw new Error('상품 페이지 없음 (404) — 판매 종료 또는 URL 교체 필요');
  if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
  if (res.body.length < MIN_HTML_BYTES) {
    throw new Error(`빈 응답 (${res.body.length}B) — 봇 차단 의심, 사이트 규칙 확인 필요`);
  }

  const result = parseWith(site, res, url);
  if (!result) throw new Error(`가격 추출 실패 (${site.id}) — 구조화 데이터 없음, 전용 파서 필요`);
  // 품절 확인 대상인데 판매중·품절 신호가 없으면 가격만 남기고 판매 상태는 확인 실패(null)로 둔다
  return read ? { ...result, stockStatus: null } : result;
}

function parseWith(site: SiteRule, res: SiteResponse, url: string): ScrapeResult | null {
  return site.parse ? site.parse(res, url) : parseStructured(res.body);
}

/** 판독 결과가 판매 상태를 정한다. 품절이면 가격이 없어도 품절로 기록하고, 판매중이면 가격이 있어야 한다 */
function withReading(site: SiteRule, res: SiteResponse, url: string, reading: SaleReading): ScrapeResult {
  let parsed: ScrapeResult | null = null;
  let parseError: unknown = null;
  if (res.status === 200) {
    try {
      parsed = parseWith(site, res, url);
    } catch (e) {
      parseError = e;
    }
  }
  if (reading.status === 'sold_out') {
    return { price: parsed?.price ?? null, storeName: parsed?.storeName ?? null, stockStatus: 'sold_out' };
  }
  if (parsed?.price == null) {
    throw parseError ?? new Error(`가격 추출 실패 (${site.id}) — 판매중인데 가격을 찾지 못함 (${reading.evidence})`);
  }
  return { ...parsed, stockStatus: 'in_stock' };
}
