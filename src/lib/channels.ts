import type { createServiceClient } from '@/lib/supabase';
import type { ChannelInfo } from '@/types/database';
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

export function invalidateChannelCache(): void {
  cache = null;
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
