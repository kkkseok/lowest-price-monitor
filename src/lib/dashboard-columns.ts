import type { Channel, ChannelInfo } from '@/types/database';

/** 표에 채널별 열로 펼쳐 둘 최대 채널 수(기준 포함). 넘으면 우선 채널만 남기고 나머지는 "기타" 한 열 */
export const MAX_INLINE_CHANNELS = 3;
/** 기타로 접을 때 기준 외에 남기는 우선 채널 수 (네이버) */
const PRIORITY_CHANNELS = 1;

/**
 * 대시보드 열 구성. 기준 채널은 항상 첫 열, 나머지는 레지스트리 순서(sort_order).
 * 채널 3개 이하면 전부 열로, 그보다 많으면 [기준, 우선 1개, 기타]로 고정해 표 폭이 늘지 않게 한다.
 */
export function splitColumns(
  channels: ChannelInfo[],
  baseline: Channel | null
): { base: ChannelInfo | null; inline: ChannelInfo[]; overflow: ChannelInfo[] } {
  const base = channels.find((c) => c.code === baseline) ?? null;
  const rest = channels.filter((c) => c.code !== baseline);
  const capacity = MAX_INLINE_CHANNELS - (base ? 1 : 0);
  if (rest.length <= capacity) return { base, inline: rest, overflow: [] };
  return { base, inline: rest.slice(0, PRIORITY_CHANNELS), overflow: rest.slice(PRIORITY_CHANNELS) };
}
