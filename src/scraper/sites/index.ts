import type { ScrapeResult } from '../types';
import { budgetFor, CrawlerHaltedError } from '../crawler/request-budget';
import { siteFor } from './registry';
import { parseStructured } from './structured';
import { fetchVia } from './transport';

const MIN_HTML_BYTES = 1_000;

/**
 * 네이버 실측(40건→10분)은 IP당 횟수 제한이 강한 경우다. 일반 쇼핑몰은 샘플에서 그런 제한이 보이지 않아
 * 간격은 두되 긴 휴식은 드물게 — 막히면 예산이 휴식·중단으로 전환한다.
 */
const SITE_BUDGET_DEFAULTS = { batchSize: 100, restMs: 60_000, gapMs: 1_500, blockLimit: 3 };

function isBlocked(status: number): boolean {
  return status === 403 || status === 418 || status === 429;
}

/** 전용 파서가 없는 채널(쿠팡·네이버 외)의 수집 — URL 도메인으로 사이트 규칙을 고른다 */
export async function scrapeSite(url: string): Promise<ScrapeResult | null> {
  const site = siteFor(url);
  const budget = budgetFor(site.id, { ...SITE_BUDGET_DEFAULTS, ...site.budget });

  const target = site.requestUrl ? site.requestUrl(url) : url;
  const res = await budget.run(() => fetchVia(site.transport, target, site.waitFor));
  if (isBlocked(res.status)) {
    if (budget.reportBlocked()) throw new CrawlerHaltedError(site.id, budget.blockCount);
    throw new Error(`HTTP ${res.status} — ${site.id} 접근 차단`);
  }
  if (res.status === 404) throw new Error('상품 페이지 없음 (404) — 판매 종료 또는 URL 교체 필요');
  if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
  if (res.body.length < MIN_HTML_BYTES) {
    throw new Error(`빈 응답 (${res.body.length}B) — 봇 차단 의심, 사이트 규칙 확인 필요`);
  }

  const result = site.parse ? site.parse(res, url) : parseStructured(res.body);
  if (!result) throw new Error(`가격 추출 실패 (${site.id}) — 구조화 데이터 없음, 전용 파서 필요`);
  return result;
}
