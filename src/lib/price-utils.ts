import type {
  Channel,
  ChannelPrice,
  DashboardFilterCounts,
  DashboardFilterKey,
  DashboardSortKey,
  PriceWithChange,
} from '@/types/database';

/**
 * 변동률 계산 — 어제 가격이 없거나 0이면 null.
 * change 필드는 (오늘가 - 어제가) 절대값이므로 어제가는 todayPrice - change로 역산.
 */
export function changePercent(price: ChannelPrice): number | null {
  if (price.change === null || price.change === undefined) return null;
  if (price.price <= 0) return null;
  const yesterday = price.price - price.change;
  if (yesterday <= 0) return null;
  return (price.change / yesterday) * 100;
}

/** 'YYYY-MM-DD' → 'M/D' */
export function shortDate(dateKey: string): string {
  const [, m, d] = dateKey.split('-');
  return m && d ? `${Number(m)}/${Number(d)}` : dateKey;
}

export function channelPrice(item: PriceWithChange, channel: Channel | null): ChannelPrice | null {
  if (!channel) return null;
  return item.prices.find((p) => p.channel === channel) ?? null;
}

/**
 * 셀에 보여줄 가격 — "가격은 항상 보여준다". 오늘·어제 값이 없으면 마지막 수집가(날짜 표시 대상).
 * stale=true면 화면에서 날짜를 함께 표시해야 한다.
 */
export function shownPrice(cp: ChannelPrice | null): { price: number; stale: boolean; date?: string } | null {
  if (!cp) return null;
  if (cp.price > 0) return { price: cp.price, stale: false };
  if (cp.last_known) return { price: cp.last_known.price, stale: true, date: cp.last_known.date };
  return null;
}

/** 비교 기준가 — 기준 채널(쿠팡)의 보이는 가격. 품절·실패여도 마지막 가격이 있으면 기준으로 쓴다 */
export function baselineShown(item: PriceWithChange, baseline: Channel | null) {
  return shownPrice(channelPrice(item, baseline));
}

/**
 * 화면에 보이는 두 가격의 차이 (채널 − 기준). diff < 0 이면 기준(쿠팡)보다 싸다.
 * 어느 한쪽이라도 지난 가격이면 stale=true — 날짜가 다른 가격끼리의 차이라 화면에서 흐리게 표시한다.
 */
export function vsBaseline(
  cp: ChannelPrice | null,
  base: { price: number; stale: boolean } | null
): { diff: number; pct: number; stale: boolean } | null {
  const own = shownPrice(cp);
  if (!own || !base || base.price <= 0) return null;
  const diff = own.price - base.price;
  return { diff, pct: (diff / base.price) * 100, stale: own.stale || base.stale };
}

export function hasAnyChange(item: PriceWithChange): boolean {
  return item.prices.some((p) => p.change !== null && p.change !== 0);
}

export function hasAnyUrl(item: PriceWithChange): boolean {
  return Object.values(item.urls).some(Boolean);
}

export function matchesFilter(
  item: PriceWithChange,
  filter: DashboardFilterKey,
  baseline: Channel | null
): boolean {
  switch (filter) {
    case 'soldOut':
      return channelPrice(item, baseline)?.status === 'sold_out';
    case 'failed':
      return item.prices.some((p) => p.status === 'failed');
    case 'changed':
      return hasAnyChange(item);
    case 'noBaseline':
      return baselineShown(item, baseline) === null;
    default:
      return true;
  }
}

const FILTER_KEYS: DashboardFilterKey[] = ['all', 'soldOut', 'failed', 'changed', 'noBaseline'];

export function computeFilterCounts(
  items: PriceWithChange[],
  baseline: Channel | null
): DashboardFilterCounts {
  const counts = Object.fromEntries(FILTER_KEYS.map((k) => [k, 0])) as DashboardFilterCounts;
  for (const item of items) {
    for (const k of FILTER_KEYS) if (matchesFilter(item, k, baseline)) counts[k]++;
  }
  return counts;
}

/**
 * 목록 정렬 (새 배열 반환). 값이 없는 상품은 방향과 무관하게 항상 뒤로.
 * 'default'는 입력 순서(서버의 등록 최신순)를 그대로 둔다. 가격·변동은 모두 기준 채널 기준.
 */
export function sortItems(
  items: PriceWithChange[],
  key: DashboardSortKey,
  baseline: Channel | null
): PriceWithChange[] {
  if (key === 'default') return items;
  const value = (item: PriceWithChange): number | string | null => {
    if (key === 'name') return item.product_name;
    if (key === 'price_asc' || key === 'price_desc') return baselineShown(item, baseline)?.price ?? null;
    const cp = channelPrice(item, baseline);
    return cp ? changePercent(cp) : null;
  };
  const desc = key === 'price_desc' || key === 'rise';
  return [...items].sort((a, b) => {
    const va = value(a);
    const vb = value(b);
    if (va === null && vb === null) return 0;
    if (va === null) return 1;
    if (vb === null) return -1;
    if (typeof va === 'string' && typeof vb === 'string') return va.localeCompare(vb, 'ko');
    const diff = (va as number) - (vb as number);
    return desc ? -diff : diff;
  });
}
