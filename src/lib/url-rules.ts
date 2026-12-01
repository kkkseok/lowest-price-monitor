import type { Channel } from '@/types/database';

export interface UrlValidation {
  ok: boolean;
  /** 차단 사유 (등록 막음) */
  error?: string;
  /** 진행은 가능하지만 가격 추출 실패 가능성 안내 */
  warning?: string;
}

/** 정확히 그 도메인이거나 하위 도메인 — endsWith만 보면 evilcoupang.com도 통과한다 */
function isDomainOrSub(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

/**
 * 수집기가 서버에서 이 URL을 그대로 fetch하므로(리다이렉트 포함) 내부망·메타데이터 주소를
 * 저장하지 못하게 막는다. 공개 도메인만 허용 — IP 리터럴은 판매처 URL일 이유가 없어 전부 거부.
 */
export function unsafeHostReason(hostname: string): string | null {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (!host) return 'URL에 도메인이 없어요.';
  // WHATWG URL은 10진·16진 IPv4 표기도 점 표기로 정규화하므로 이 패턴으로 다 잡힌다
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[')) {
    return 'IP 주소로 된 URL은 등록할 수 없어요. 도메인으로 된 URL을 넣어 주세요.';
  }
  if (
    host === 'localhost' ||
    !host.includes('.') ||
    /\.(localhost|local|internal|intranet|lan|home|corp|localdomain|home\.arpa)$/.test(host)
  ) {
    return '내부망 URL은 등록할 수 없어요.';
  }
  return null;
}

/**
 * 등록 단계에서 URL 형식·필수 식별자를 검증한다.
 * - error: 호스트 불일치 / 패턴 미스 → 등록 차단
 * - warning: 등록은 허용하되 옵션 미지정 등으로 가격 추출이 실패할 수 있음을 안내
 * 전용 규칙이 없는 채널(업로드로 추가된 판매처)은 http(s) 형식과 공개 도메인 여부만 본다.
 * 서버 저장 경로(api/products*)도 같은 함수로 다시 검사한다 — 클라이언트 검증은 우회될 수 있다.
 *
 * 페이지 살아있는지(404·단종)는 여기서 알 수 없고, 등록 후 백그라운드 가격 검증이 보완한다.
 */
export function validateUrl(channel: Channel, raw: string): UrlValidation {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true }; // 비워두는 건 허용 (선택 입력)

  let u: URL;
  try {
    u = new URL(trimmed);
  } catch {
    return { ok: false, error: 'URL 형식이 아니에요. https://로 시작하는지 확인해 주세요.' };
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') {
    return { ok: false, error: 'http:// 또는 https://로 시작하는 URL만 등록할 수 있어요.' };
  }
  if (u.username || u.password) {
    return { ok: false, error: '아이디·비밀번호가 들어 있는 URL은 등록할 수 없어요.' };
  }
  const unsafe = unsafeHostReason(u.hostname);
  if (unsafe) return { ok: false, error: unsafe };
  const host = u.hostname.toLowerCase().replace(/\.$/, '');

  if (channel === 'coupang') {
    if (!isDomainOrSub(host, 'coupang.com'))
      return { ok: false, error: '쿠팡(coupang.com) URL이 아니에요.' };
    if (!/\/(?:vp\/)?products\/\d+/.test(u.pathname))
      return {
        ok: false,
        error: '쿠팡 상품 페이지 URL이 아니에요. 상품 페이지(/vp/products/…)에서 URL을 복사해 주세요.',
      };
    if (!u.searchParams.get('vendorItemId'))
      return {
        ok: true,
        warning:
          '옵션을 고르지 않은 URL이에요(vendorItemId 없음). 가격을 못 읽을 수 있으니 옵션을 한 번 누른 뒤 URL을 다시 복사해 주세요.',
      };
    return { ok: true };
  }

  if (channel === 'naver') {
    if (!isDomainOrSub(host, 'naver.com'))
      return { ok: false, error: '네이버(naver.com) URL이 아니에요.' };
    const isCatalog = /\/catalog\/\d+/.test(u.pathname);
    const isSmartstore = /^smartstore\./.test(host) || /^brand\./.test(host);
    if (!isCatalog && !isSmartstore)
      return {
        ok: true,
        warning:
          '네이버 가격비교(/catalog/…)나 스마트스토어·브랜드스토어 URL이 아니면 가격을 못 읽을 수 있어요.',
      };
    return { ok: true };
  }

  if (channel === 'danawa') {
    if (!isDomainOrSub(host, 'danawa.com'))
      return { ok: false, error: '다나와(danawa.com) URL이 아니에요.' };
    if (!u.searchParams.get('pcode'))
      return { ok: false, error: '다나와 상품 페이지 URL이 아니에요. pcode=가 들어 있는 상품 페이지 URL을 넣어 주세요.' };
    return { ok: true };
  }

  return { ok: true };
}

/**
 * 채널별로 "동일 상품 페이지"로 해석되는 최소 파라미터만 남겨 DB·중복검사 키를 안정화한다.
 * 전용 규칙이 없는 채널은 어떤 파라미터가 상품을 식별하는지 모르므로 손대지 않는다(앞뒤 공백만).
 */
export function normalizeUrl(channel: Channel, raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return trimmed;
  let u: URL;
  try {
    u = new URL(trimmed);
  } catch {
    return trimmed;
  }
  const host = u.hostname.toLowerCase();

  if (channel === 'danawa') {
    if (!host.endsWith('danawa.com')) return trimmed;
    const pcode = u.searchParams.get('pcode');
    if (!pcode) return trimmed;
    return `${u.origin}${u.pathname}?pcode=${pcode}`;
  }

  if (channel === 'coupang') {
    if (!host.endsWith('coupang.com')) return trimmed;
    // itemId/vendorItemId는 옵션·판매자 단위를 결정하므로 보존
    const keep = ['itemId', 'vendorItemId'];
    const params = new URLSearchParams();
    for (const k of keep) {
      const v = u.searchParams.get(k);
      if (v) params.set(k, v);
    }
    const qs = params.toString();
    return `${u.origin}${u.pathname}${qs ? `?${qs}` : ''}`;
  }

  if (channel === 'naver') {
    if (!host.endsWith('naver.com')) return trimmed;
    // 카탈로그/스마트스토어 모두 path가 식별자, 쿼리는 전부 검색·추적 컨텍스트
    return `${u.origin}${u.pathname}`;
  }

  return trimmed;
}

/** 입력란 placeholder — 전용 규칙이 있는 채널만 예시 도메인 */
export function urlPlaceholder(channel: Channel): string {
  if (channel === 'coupang') return 'https://www.coupang.com/vp/products/...';
  if (channel === 'naver') return 'https://search.shopping.naver.com/catalog/...';
  if (channel === 'danawa') return 'https://prod.danawa.com/info/?pcode=...';
  return 'https://...';
}
