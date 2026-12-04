import { createHash, timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { BROWSER_HEADERS, FETCH_TIMEOUT_MS } from '@/scraper/sites/http';
import { isRelayHost } from '@/scraper/sites/registry';

// 판매처 응답이 느리면 20초까지 기다린다 — 함수 기본 한도보다 넉넉히
export const maxDuration = 30;

const MAX_REDIRECTS = 5;

/**
 * 서울 중계 — GitHub Actions(해외 IP)에서 막히는 판매처 페이지를 이 서버(Vercel icn1, 국내 IP)가 대신 받는다.
 * 로그인 세션 대신 공유 키(RELAY_KEY)로만 열리고(proxy가 세션 검사에서 뺀다), 사이트 규칙에서
 * remote: 'relay'로 표시한 판매처 주소만 받는다. 리디렉트도 매 단계 같은 허용 목록으로 다시 확인한다.
 * 응답: 판매처의 HTTP 상태·본문 그대로 + x-relay: upstream (중계 자체의 거절과 구분), x-final-url.
 */
export async function GET(request: NextRequest) {
  const expected = process.env.RELAY_KEY;
  if (!expected) return deny(503, '중계 키가 설정되지 않았어요');
  if (!sameKey(request.headers.get('x-relay-key') ?? '', expected)) return deny(401, '중계 키가 맞지 않아요');

  let url: URL;
  try {
    url = new URL(request.nextUrl.searchParams.get('url') ?? '');
  } catch {
    return deny(400, '주소가 올바르지 않아요');
  }

  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (url.protocol !== 'https:' || url.username || url.password || !isRelayHost(url.hostname)) {
        return deny(400, `중계하지 않는 주소예요: ${url.hostname}`);
      }
      const res = await fetch(url, {
        headers: BROWSER_HEADERS,
        redirect: 'manual',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      const location = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && location) {
        url = new URL(location, url);
        continue;
      }
      return new NextResponse(await res.text(), {
        status: res.status,
        headers: { 'content-type': 'text/plain; charset=utf-8', 'x-relay': 'upstream', 'x-final-url': url.toString() },
      });
    }
    return deny(508, '리디렉트가 너무 많아요');
  } catch (e) {
    return deny(502, e instanceof Error ? e.message : '판매처 페이지를 받지 못했어요');
  }
}

function deny(status: number, message: string) {
  return NextResponse.json({ error: message }, { status });
}

/** 길이가 달라도 시간 차이로 키가 새지 않게 해시끼리 비교 */
function sameKey(given: string, expected: string): boolean {
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}
