import type { Channel } from '@/types/database';

export interface UrlValidation {
  ok: boolean;
  /** 차단 사유 (등록 막음) */
  error?: string;
  /** 진행은 가능하지만 가격 추출 실패 가능성 안내 */
  warning?: string;
}

/**
 * 등록 단계에서 URL 형식·필수 식별자를 검증한다.
 * - error: 호스트 불일치 / 패턴 미스 → 등록 차단
 * - warning: 등록은 허용하되 옵션 미지정 등으로 가격 추출이 실패할 수 있음을 안내
 * 전용 규칙이 없는 채널(업로드로 추가된 판매처)은 http(s) 형식만 본다.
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
    return { ok: false, error: '올바른 URL 형식이 아닙니다.' };
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') {
    return { ok: false, error: 'http(s) 주소만 등록할 수 있습니다.' };
  }
  const host = u.hostname.toLowerCase();

  if (channel === 'coupang') {
    if (!host.endsWith('coupang.com'))
      return { ok: false, error: '쿠팡 도메인(coupang.com)이 아닙니다.' };
    if (!/\/(?:vp\/)?products\/\d+/.test(u.pathname))
      return {
        ok: false,
        error: '쿠팡 상품 URL 형식이 아닙니다. (/vp/products/{id} 형태)',
      };
    if (!u.searchParams.get('vendorItemId'))
      return {
        ok: true,
        warning:
          'vendorItemId가 없습니다. 옵션이 선택되지 않은 페이지로 인식되어 가격 추출이 실패할 수 있습니다.',
      };
    return { ok: true };
  }

  if (channel === 'naver') {
    if (!host.endsWith('naver.com'))
      return { ok: false, error: '네이버 도메인(naver.com)이 아닙니다.' };
    const isCatalog = /\/catalog\/\d+/.test(u.pathname);
    const isSmartstore = /^smartstore\./.test(host) || /^brand\./.test(host);
    if (!isCatalog && !isSmartstore)
      return {
        ok: true,
        warning:
          '카탈로그(/catalog/...) 또는 스마트스토어/브랜드 URL이 아닐 수 있어 파싱이 실패할 수 있습니다.',
      };
    return { ok: true };
  }

  if (channel === 'danawa') {
    if (!host.endsWith('danawa.com'))
      return { ok: false, error: '다나와 도메인(danawa.com)이 아닙니다.' };
    if (!u.searchParams.get('pcode'))
      return { ok: false, error: '다나와 상품 URL에 pcode 쿼리가 필요합니다.' };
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
