import type { Channel, ChannelInfo, ChannelUrls, ChannelUrlsInput } from '@/types/database';
import { validateUrl } from '@/lib/url-rules';

/** 레지스트리 정렬 — sort_order, 같으면 이름 */
export function sortChannels(channels: ChannelInfo[]): ChannelInfo[] {
  return [...channels].sort(
    (a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'ko')
  );
}

export function visibleChannels(channels: ChannelInfo[]): ChannelInfo[] {
  return sortChannels(channels.filter((c) => c.is_visible));
}

export function baselineChannel(channels: ChannelInfo[]): ChannelInfo | null {
  return channels.find((c) => c.is_baseline) ?? null;
}

export function channelName(channels: ChannelInfo[], code: Channel): string {
  return channels.find((c) => c.code === code)?.name ?? code;
}

/** 레지스트리에 색이 없는 채널용 — 코드 해시로 고정 배정해 화면마다 색이 바뀌지 않게 */
const FALLBACK_COLORS = ['#7C3AED', '#DB2777', '#EA580C', '#0891B2', '#65A30D', '#4F46E5', '#B45309'];

export function channelColor(channels: ChannelInfo[], code: Channel): string {
  const hit = channels.find((c) => c.code === code)?.color;
  if (hit) return hit;
  let h = 0;
  for (let i = 0; i < code.length; i++) h = (h * 31 + code.charCodeAt(i)) >>> 0;
  return FALLBACK_COLORS[h % FALLBACK_COLORS.length];
}

/**
 * 업로드 헤더·채널명 비교 키. "쿠팡 URL", "쿠팡url", "coupang_url"이 모두 같은 채널을 가리키게
 * 공백·대소문자를 무시하고 URL을 뜻하는 접미사를 떼어낸다.
 */
export function channelMatchKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[_-]?(url|주소|링크|link)$/i, '');
}

/** 헤더 → 채널 표시명 ("11번가 URL" → "11번가") */
export function channelDisplayName(header: string): string {
  return header
    .trim()
    .replace(/\s*[_-]?\s*(url|주소|링크|link)$/i, '')
    .trim();
}

/** 상품 정보 컬럼 헤더 — 이 외의 헤더는 모두 채널로 본다 */
const PRODUCT_FIELD_HEADERS: Record<'name' | 'brand' | 'sabangnet', string[]> = {
  name: ['name', '상품명', 'product', '상품'],
  brand: ['brand', 'brand_name', 'brandname', '브랜드', '브랜드명', '제조사'],
  sabangnet: ['sabangnet_code', 'sabangnet', 'sabangnetcode', '사방넷코드', '사방넷'],
};

export type ProductFieldKind = keyof typeof PRODUCT_FIELD_HEADERS;

export function productFieldOf(header: string): ProductFieldKind | null {
  const key = header.trim().toLowerCase().replace(/\s+/g, '');
  for (const [kind, aliases] of Object.entries(PRODUCT_FIELD_HEADERS)) {
    if (aliases.includes(key)) return kind as ProductFieldKind;
  }
  return null;
}

/** 헤더 → 기존 채널. 이름·코드 어느 쪽으로 적어도 매칭 */
export function matchChannelByHeader(
  channels: ChannelInfo[],
  header: string
): ChannelInfo | null {
  const key = channelMatchKey(header);
  if (!key) return null;
  return (
    channels.find((c) => channelMatchKey(c.name) === key || channelMatchKey(c.code) === key) ??
    null
  );
}

/** 국내 주요 판매처 — 한글 이름이라 슬러그를 만들 수 없는 경우의 코드 */
const KNOWN_CODES: Record<string, string> = {
  쿠팡: 'coupang',
  네이버: 'naver',
  다나와: 'danawa',
  '11번가': 'st11',
  g마켓: 'gmarket',
  지마켓: 'gmarket',
  옥션: 'auction',
  ssg: 'ssg',
  ssg닷컴: 'ssg',
  쓱닷컴: 'ssg',
  롯데온: 'lotteon',
  위메프: 'wemakeprice',
  티몬: 'tmon',
  인터파크: 'interpark',
  오늘의집: 'ohouse',
  컬리: 'kurly',
  마켓컬리: 'kurly',
  무신사: 'musinsa',
  카카오쇼핑: 'kakao',
  올리브영: 'oliveyoung',
  하이마트: 'himart',
  롯데하이마트: 'himart',
  이마트몰: 'emart',
  홈플러스: 'homeplus',
};

function fnvHex(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * 새 채널명 → 불변 코드. DB CHECK(^[a-z0-9][a-z0-9_]{0,31}$)를 만족하고 기존 코드와 겹치지 않게.
 * 한글 이름은 알려진 판매처 표를 먼저 보고, 없으면 이름 해시 기반 코드.
 */
export function deriveChannelCode(name: string, taken: Set<string>): string {
  const key = channelMatchKey(name);
  let base =
    KNOWN_CODES[key] ??
    key
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 24);
  if (!base || !/^[a-z0-9]/.test(base)) base = `ch_${fnvHex(key)}`;

  let code = base;
  let n = 2;
  while (taken.has(code)) code = `${base.slice(0, 28)}_${n++}`;
  return code;
}

/** 입력 맵을 저장 형태로 — 공백·빈 값 제거 */
export function cleanChannelUrls(input: ChannelUrlsInput | undefined): ChannelUrls {
  const out: ChannelUrls = {};
  for (const [code, url] of Object.entries(input ?? {})) {
    const v = url?.trim();
    if (v) out[code] = v;
  }
  return out;
}

/**
 * 저장 전 URL 검증 — 차단 사유가 있는 항목만 "채널명: 사유"로 돌려준다.
 * 빈 값·null은 "URL 제거"라서 검사하지 않는다.
 */
export function channelUrlErrors(
  input: ChannelUrlsInput | undefined,
  channels: ChannelInfo[]
): string[] {
  const errors: string[] = [];
  for (const [code, url] of Object.entries(input ?? {})) {
    if (url !== null && typeof url !== 'string') {
      errors.push(`${channelName(channels, code)}: URL 값이 올바르지 않아요.`);
      continue;
    }
    const v = url?.trim();
    if (!v) continue;
    const check = validateUrl(code, v);
    if (!check.ok) errors.push(`${channelName(channels, code)}: ${check.error}`);
  }
  return errors;
}

/** 레지스트리에 없는 채널 코드 — 저장 전에 막아야 아무 화면에도 안 보이는 URL이 쌓이지 않는다 */
export function unknownChannelCodes(
  input: ChannelUrlsInput | undefined,
  channels: ChannelInfo[]
): string[] {
  const known = new Set(channels.map((c) => c.code));
  return Object.keys(input ?? {}).filter((code) => !known.has(code));
}

/** 등록된 URL 중 화면 노출 채널의 것만 */
export function visibleUrlCount(urls: ChannelUrls, channels: ChannelInfo[]): number {
  return channels.filter((c) => c.is_visible && !!urls[c.code]).length;
}
