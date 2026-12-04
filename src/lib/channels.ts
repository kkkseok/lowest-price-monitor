import type { createServiceClient } from '@/lib/supabase';
import type { ChannelInfo, Company } from '@/types/database';
import { selectAllRange } from '@/lib/query-chunk';
import { DEFAULT_COMPANY } from '@/lib/company';
import {
  channelDisplayName,
  channelMatchKey,
  deriveChannelCode,
  sortChannels,
} from '@/lib/channel-utils';

type Supabase = ReturnType<typeof createServiceClient>;

const COLUMNS = 'code, name, sort_order, is_baseline, is_visible, is_collected, collector, color';
/** 채널은 거의 바뀌지 않는데 대시보드·수집·상품 API가 매 요청 읽는다 — 짧게 캐시 */
const CACHE_TTL_MS = 30_000;

let cache: { at: number; channels: ChannelInfo[] } | null = null;

/** 채널 레지스트리 전체 (숨김 포함), sort_order 순 */
export async function getChannels(supabase: Supabase, opts?: { fresh?: boolean }): Promise<ChannelInfo[]> {
  if (!opts?.fresh && cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.channels;
  const { data, error } = await supabase.from('channels').select(COLUMNS);
  if (error) {
    // 022 마이그레이션 전이면 여기서 멈춘다 — 빈 채널로 조용히 진행하면 모든 상품이 "URL 없음"이 된다
    throw new Error(`채널 레지스트리 조회 실패 (022 마이그레이션 적용 여부 확인): ${error.message}`);
  }
  const channels = sortChannels((data ?? []) as ChannelInfo[]);
  cache = { at: Date.now(), channels };
  return channels;
}

/**
 * 입력에 쓰인 채널 코드를 검증할 레지스트리. 캐시에 없는 코드가 있으면 한 번 새로 읽는다 —
 * 다른 서버리스 인스턴스에서 방금 등록한 채널이 캐시(30초) 때문에 "미등록"으로 거부되지 않게.
 */
export async function getChannelsCovering(
  supabase: Supabase,
  codes: Iterable<string>
): Promise<ChannelInfo[]> {
  const channels = await getChannels(supabase);
  const known = new Set(channels.map((c) => c.code));
  for (const code of codes) {
    if (!known.has(code)) return getChannels(supabase, { fresh: true });
  }
  return channels;
}

export function invalidateChannelCache(): void {
  cache = null;
  usageCache = null;
}

/** 회사별로 활성 상품이 URL을 가진 채널 코드 → 그 상품 수 — 상품 등록·업로드 뒤엔 invalidateChannelCache() */
type Usage = Map<Company, Map<string, number>>;
let usageCache: { at: number; byCompany: Usage } | null = null;

async function channelUsage(supabase: Supabase): Promise<Usage> {
  if (usageCache && Date.now() - usageCache.at < CACHE_TTL_MS) return usageCache.byCompany;
  const rows = await selectAllRange<{ company: Company; channel_urls: Record<string, string> | null }>((from, to) =>
    supabase
      .from('products')
      .select('company, channel_urls')
      .eq('is_active', true)
      .order('id', { ascending: true })
      .range(from, to)
  );
  const byCompany: Usage = new Map();
  for (const r of rows) {
    const counts = byCompany.get(r.company) ?? new Map<string, number>();
    for (const [code, url] of Object.entries(r.channel_urls ?? {})) if (url) counts.set(code, (counts.get(code) ?? 0) + 1);
    byCompany.set(r.company, counts);
  }
  usageCache = { at: Date.now(), byCompany };
  return byCompany;
}

/**
 * 회사 화면에 보일 채널 — 그 회사 상품이 쓰는 채널과 기준 채널(쿠팡). 어느 상품도 쓰지 않는 채널은
 * 기본 회사(투윙스)에만 — 회사 구분 전부터 있던 투윙스 채널 목록(네이버 등)이라 투윙스 화면이 그대로 보이게.
 * 회사마다 목록 엑셀의 채널 이름이 달라(쇼핑엔티[제휴] 등) 다른 회사 채널이 빈 열로 늘어서지 않게 한다.
 */
export function scopeChannels(
  channels: ChannelInfo[],
  company: Company,
  usage: Usage,
  opts?: { byUsage?: boolean }
): ChannelInfo[] {
  const mine = usage.get(company) ?? new Map<string, number>();
  const anyone = new Set([...usage.values()].flatMap((m) => [...m.keys()]));
  const scoped = channels.filter(
    (c) => c.is_baseline || mine.has(c.code) || (company === DEFAULT_COMPANY && !anyone.has(c.code))
  );
  if (!opts?.byUsage) return scoped;
  // 주소가 많은 채널부터 — 기준 채널은 맨 앞 그대로, 같으면 레지스트리 순서(안정 정렬)
  return [...scoped].sort(
    (a, b) => Number(b.is_baseline) - Number(a.is_baseline) || (mine.get(b.code) ?? 0) - (mine.get(a.code) ?? 0)
  );
}

export async function getCompanyChannels(
  supabase: Supabase,
  company: Company,
  opts?: { byUsage?: boolean }
): Promise<ChannelInfo[]> {
  const [channels, usage] = await Promise.all([getChannels(supabase), channelUsage(supabase)]);
  return scopeChannels(channels, company, usage, opts);
}

/** 새 채널은 기존 노출 채널 뒤에 붙는다 — 쿠팡(1)·네이버(2) 다음 */
const NEW_CHANNEL_SORT_START = 10;

/**
 * 업로드 헤더에서 발견한 채널명들을 등록한다. 이미 있는 이름은 건너뛴다(대소문자·공백 무시).
 * 새 채널은 자체 크롤러 대상(collector='crawler')으로 만든다 — Bright Data는 쿠팡 전용.
 */
export async function ensureChannels(supabase: Supabase, names: string[]): Promise<ChannelInfo[]> {
  const existing = await getChannels(supabase, { fresh: true });
  const existingKeys = new Set(existing.flatMap((c) => [channelMatchKey(c.name), channelMatchKey(c.code)]));
  const taken = new Set(existing.map((c) => c.code));
  let nextOrder = Math.max(
    NEW_CHANNEL_SORT_START - 1,
    ...existing.filter((c) => c.is_visible).map((c) => c.sort_order)
  );

  const rows: Array<Omit<ChannelInfo, 'color'> & { color: null }> = [];
  const seen = new Set<string>();
  for (const raw of names) {
    const name = channelDisplayName(raw);
    const key = channelMatchKey(name);
    if (!key || existingKeys.has(key) || seen.has(key)) continue;
    seen.add(key);
    const code = deriveChannelCode(name, taken);
    taken.add(code);
    rows.push({
      code,
      name,
      sort_order: ++nextOrder,
      is_baseline: false,
      is_visible: true,
      is_collected: true,
      collector: 'crawler',
      color: null,
    });
  }

  if (rows.length > 0) {
    const { error } = await supabase.from('channels').insert(rows);
    if (error) throw new Error(`채널 등록 실패: ${error.message}`);
  }
  invalidateChannelCache();
  return getChannels(supabase, { fresh: true });
}
