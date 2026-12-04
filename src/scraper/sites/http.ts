/** 사이트 응답 공통 형태 — 전송 방식(http·scrapling)과 무관하게 파서가 같은 값을 받는다 */
export interface SiteResponse {
  status: number;
  finalUrl: string;
  body: string;
}

export const FETCH_TIMEOUT_MS = 20_000;

export const BROWSER_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7',
};

export async function httpGet(url: string): Promise<SiteResponse> {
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

