import { browserFetch, scraplingFetch } from '../crawler/scrapling-worker';
import { httpGet } from './http';

export type { SiteResponse } from './http';
import type { SiteResponse } from './http';

/**
 * http: Node fetch. 구조화 데이터를 그대로 내려주는 대부분의 사이트.
 * scrapling: 일반 클라이언트를 TLS 지문으로 거르는 사이트(지그재그·옥션 실측) — 로컬 크롤러 PC 전용.
 * browser: 화면을 자바스크립트로 그리거나 접속 대기열을 거치는 사이트(띵샵·홈앤쇼핑) — 일반 headless Chromium,
 *   요청당 4~5초. 로컬 크롤러 PC 전용. 봇 차단을 피하려는 위장(스텔스)에는 쓰지 않는다.
 */
export type Transport = 'http' | 'scrapling' | 'browser';

const NETWORK_RETRY_MS = 2_000;

/**
 * relay: 해외 IP를 막는 사이트를 서울 중계(/api/relay, Vercel icn1)로 받는다. RELAY_URL·RELAY_KEY가 있을 때만 —
 * GitHub Actions(해외 IP)에서 켜고, 국내 IP인 로컬 PC에서는 두지 않아 직접 받는다.
 */
export async function fetchVia(
  transport: Transport,
  url: string,
  waitFor?: string,
  opts?: { relay?: boolean }
): Promise<SiteResponse> {
  if (transport === 'scrapling' || transport === 'browser') {
    const r = await (transport === 'browser' ? browserFetch(url, waitFor) : scraplingFetch(url));
    return { status: r.status, finalUrl: r.finalUrl || url, body: r.html };
  }
  const get = opts?.relay && process.env.RELAY_URL && process.env.RELAY_KEY ? viaRelay : httpGet;
  try {
    return await get(url);
  } catch (e) {
    // 연결 끊김 같은 일시 오류("fetch failed")만 한 번 더 — 504건 실측 중 1건, 재요청하면 정상이었다(2026-12-04)
    if (!(e instanceof TypeError)) throw e;
    await new Promise((r) => setTimeout(r, NETWORK_RETRY_MS));
    return get(url);
  }
}

async function viaRelay(url: string): Promise<SiteResponse> {
  const res = await fetch(`${process.env.RELAY_URL}?url=${encodeURIComponent(url)}`, {
    headers: { 'x-relay-key': process.env.RELAY_KEY! },
    signal: AbortSignal.timeout(40_000),
  });
  // 중계 자체의 거절(키·허용 목록)은 사이트 응답이 아니다 — 차단(403)으로 오인하지 않게 따로 드러낸다
  if (res.headers.get('x-relay') !== 'upstream') {
    throw new Error(`서울 중계 실패 (HTTP ${res.status}): ${(await res.text()).slice(0, 120)}`);
  }
  return { status: res.status, finalUrl: res.headers.get('x-final-url') || url, body: await res.text() };
}
