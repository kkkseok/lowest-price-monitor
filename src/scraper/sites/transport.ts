import { browserFetch, scraplingFetch } from '../crawler/scrapling-worker';

/** 사이트 응답 공통 형태 — 전송 방식(http·scrapling)과 무관하게 파서가 같은 값을 받는다 */
export interface SiteResponse {
  status: number;
  finalUrl: string;
  body: string;
}

/**
 * http: Node fetch. 구조화 데이터를 그대로 내려주는 대부분의 사이트.
 * scrapling: 일반 클라이언트를 TLS 지문으로 거르는 사이트(지그재그·옥션 실측) — 로컬 크롤러 PC 전용.
 * browser: 화면을 자바스크립트로 그리거나 접속 대기열을 거치는 사이트(띵샵·홈앤쇼핑) — 일반 headless Chromium,
 *   요청당 4~5초. 로컬 크롤러 PC 전용. 봇 차단을 피하려는 위장(스텔스)에는 쓰지 않는다.
 */
export type Transport = 'http' | 'scrapling' | 'browser';

const FETCH_TIMEOUT_MS = 20_000;

const BROWSER_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7',
};

async function httpGet(url: string): Promise<SiteResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers: BROWSER_HEADERS, redirect: 'follow', signal: controller.signal });
    return { status: res.status, finalUrl: res.url || url, body: await res.text() };
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') {
      throw new Error(`시간 초과 (${FETCH_TIMEOUT_MS / 1000}초)`);
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

const NETWORK_RETRY_MS = 2_000;

export async function fetchVia(transport: Transport, url: string, waitFor?: string): Promise<SiteResponse> {
  if (transport === 'scrapling' || transport === 'browser') {
    const r = await (transport === 'browser' ? browserFetch(url, waitFor) : scraplingFetch(url));
    return { status: r.status, finalUrl: r.finalUrl || url, body: r.html };
  }
  try {
    return await httpGet(url);
  } catch (e) {
    // 연결 끊김 같은 일시 오류("fetch failed")만 한 번 더 — 504건 실측 중 1건, 재요청하면 정상이었다(2026-12-04)
    if (!(e instanceof TypeError)) throw e;
    await new Promise((r) => setTimeout(r, NETWORK_RETRY_MS));
    return httpGet(url);
  }
}
