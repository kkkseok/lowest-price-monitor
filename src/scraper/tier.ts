import type { Channel } from '@/types/database';

// --- 3단계 저빈도 등급제 (collection_tier_stats RPC 기반) ---
// 마지막 가격 변동으로부터의 경과(안정 기간)에 따라 수집 주기를 차등한다.
// 순수 함수만 두는 이유: 수집 오케스트레이터(index.ts)는 import만으로 Supabase·크롤러 모듈을
// 끌어와 테스트에서 그대로 부를 수 없다.

const DAY_MS = 24 * 60 * 60 * 1000;
/** 안정 기간이 이 미만이면 HOT — 매일 수집 */
const HOT_WINDOW_DAYS = 7;
/** 안정 기간이 이 이상이면 COLD — 주 1회 수집. HOT~COLD 사이는 WARM */
const COLD_WINDOW_DAYS = 30;
const WARM_INTERVAL_DAYS = 2;
const COLD_INTERVAL_DAYS = 7;
/** cron 지터로 수집 시각이 흔들려도 주기가 밀리지 않도록 하는 마진(일) */
const INTERVAL_MARGIN_DAYS = 0.5;
/** 등급 판정 이력 조회 기간 = COLD 판정 창(30일) + COLD 주기(7일) 마진 */
export const TIER_LOOKBACK_DAYS = 37;

export type Tier = 'hot' | 'warm' | 'cold';

/** collection_tier_stats RPC의 (상품×채널) 1행 */
export interface TierStat {
  product_id: string;
  channel: Channel;
  last_collected_at: string | null;
  last_change_at: string | null;
  first_normal_at: string | null;
  normal_samples: number;
}

export interface TierDecision {
  skip: boolean;
  tier: Tier;
  daysSinceLast?: number;
}

/**
 * 3단계 등급 판정.
 * 안정 기간 = now − (마지막 가격 변동 시각 ?? 첫 정상 수집 시각).
 *   < 7일  → HOT: 매일 수집
 *   7~30일 → WARM: 2일 1회
 *   ≥ 30일 → COLD: 주 1회
 * 판정 근거가 부족하면(HOT 폴백) 절감보다 신선도 우선.
 * COLD 상품도 주기 수집에서 변동이 잡히면 last_change_at이 갱신돼 다음 실행에서 즉시 HOT 승격.
 *
 * intervalScale: 예산 soft cap 초과 시 주기를 일괄 늘리는 배수 (기본 1).
 */
export function decideTier(
  stat: TierStat | undefined,
  nowMs: number,
  intervalScale: number = 1
): TierDecision {
  if (!stat || stat.normal_samples < 2) return { skip: false, tier: 'hot' };

  const anchorIso = stat.last_change_at ?? stat.first_normal_at;
  if (!anchorIso) return { skip: false, tier: 'hot' };
  const anchorMs = Date.parse(anchorIso);
  if (!Number.isFinite(anchorMs)) return { skip: false, tier: 'hot' };

  const stabilityDays = (nowMs - anchorMs) / DAY_MS;
  let tier: Tier;
  let intervalDays: number;
  if (stabilityDays < HOT_WINDOW_DAYS) {
    tier = 'hot';
    intervalDays = 1;
  } else if (stabilityDays < COLD_WINDOW_DAYS) {
    tier = 'warm';
    intervalDays = WARM_INTERVAL_DAYS;
  } else {
    tier = 'cold';
    intervalDays = COLD_INTERVAL_DAYS;
  }
  intervalDays *= intervalScale;
  // 스케일 1의 HOT은 매일 = 게이트 없음
  if (intervalDays <= 1) return { skip: false, tier };

  const lastMs = stat.last_collected_at ? Date.parse(stat.last_collected_at) : NaN;
  if (!Number.isFinite(lastMs)) return { skip: false, tier };
  const daysSinceLast = (nowMs - lastMs) / DAY_MS;
  return {
    skip: daysSinceLast < intervalDays - INTERVAL_MARGIN_DAYS,
    tier,
    daysSinceLast,
  };
}
