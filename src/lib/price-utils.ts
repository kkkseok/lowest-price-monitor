import { dateKeyKST } from '@/lib/date-utils';
import {
  DASHBOARD_FILTER_KEYS,
  type Channel,
  type ChannelPrice,
  type DashboardFilterCounts,
  type DashboardFilterKey,
  type DashboardSortKey,
  type PriceWithChange,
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
  // 최근 수집이 실패했는데 남아 있는 가격(어제 값 등)은 현재가처럼 비교하지 않는다 — 날짜를 붙여 흐리게
  if (cp.price > 0 && cp.status === 'failed') {
    return { price: cp.price, stale: true, date: cp.collected_at ? dateKeyKST(cp.collected_at) : undefined };
  }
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

/** 이 비율 이상 쿠팡과 차이 나면 화면에서 굵게 — 훑어볼 때 눈에 걸리도록 */
export const GAP_ALERT_PCT = 10;

/**
 * 쿠팡과 가장 크게 벌어진 채널의 차이(%, 절댓값). 같은 날짜끼리의 비교를 우선하고,
 * 현재가 비교가 하나도 없을 때만 지난 가격 차이를 쓴다. 비교할 채널이 없으면 null.
 */
export function maxBaselineGapPct(item: PriceWithChange, baseline: Channel | null): number | null {
  const base = baselineShown(item, baseline);
  if (!base) return null;
  let fresh: number | null = null;
  let stale: number | null = null;
  for (const p of item.prices) {
    if (p.channel === baseline) continue;
    const cmp = vsBaseline(p, base);
    if (!cmp) continue;
    const abs = Math.abs(cmp.pct);
    if (cmp.stale) stale = stale === null ? abs : Math.max(stale, abs);
    else fresh = fresh === null ? abs : Math.max(fresh, abs);
  }
  return fresh ?? stale;
}

export function hasAnyUrl(item: PriceWithChange): boolean {
  return Object.values(item.urls).some(Boolean);
}

/**
 * 판매중 채널의 현재가 대비 쿠팡 % 목록 — 품절·수집 안 됨·지난 가격은 지금 살 수 있는 가격이 아니라 뺀다.
 * 화면 칸 색(파랑·빨강)과 같은 기준이어야 필터 개수와 표가 맞는다.
 */
export function freshGaps(item: PriceWithChange, baseline: Channel | null): number[] {
  const base = baselineShown(item, baseline);
  if (!base || base.stale) return [];
  const out: number[] = [];
  for (const p of item.prices) {
    if (p.channel === baseline || (p.status !== 'on_sale' && p.status !== 'unknown')) continue;
    const cmp = vsBaseline(p, base);
    if (cmp && !cmp.stale) out.push(cmp.pct);
  }
  return out;
}

export function matchesFilter(
  item: PriceWithChange,
  filter: DashboardFilterKey,
  baseline: Channel | null,
  tolPct: number
): boolean {
  switch (filter) {
    case 'cheaper':
      return freshGaps(item, baseline).some((pct) => pct < 0);
    case 'outOfRange':
      return freshGaps(item, baseline).some((pct) => pct > tolPct);
    case 'soldOut':
      return item.prices.some((p) => p.status === 'sold_out');
    case 'failed':
      return item.prices.some((p) => p.status === 'failed');
    case 'noBaseline':
      return baselineShown(item, baseline) === null;
    default:
      return true;
  }
}

export function computeFilterCounts(
  items: PriceWithChange[],
  baseline: Channel | null,
  tolPct: number
): DashboardFilterCounts {
  const counts = Object.fromEntries(DASHBOARD_FILTER_KEYS.map((k) => [k, 0])) as DashboardFilterCounts;
  for (const item of items) {
    for (const k of DASHBOARD_FILTER_KEYS) if (matchesFilter(item, k, baseline, tolPct)) counts[k]++;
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
    if (key === 'spread') return maxBaselineGapPct(item, baseline);
    if (key === 'price_asc' || key === 'price_desc') return baselineShown(item, baseline)?.price ?? null;
    const cp = channelPrice(item, baseline);
    return cp ? changePercent(cp) : null;
  };
  const desc = key === 'price_desc' || key === 'rise' || key === 'spread';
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

/**
 * 실패·품절 칸의 짧은 상태 — 최근 수집이 실패했는데 남은 가격이 있으면 그 날짜를 붙인다('접속 막힘 · 12/3 가격').
 * 대시보드 표·카드·상세·현재가 엑셀이 같은 문구를 쓰도록 한 곳에.
 */
export function failedPriceNote(failureLabel: string, cp: ChannelPrice | null): string {
  const shown = shownPrice(cp);
  return shown?.stale && shown.date ? `${failureLabel} · ${shortDate(shown.date)} 가격` : failureLabel;
}
