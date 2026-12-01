import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decideTier, type TierStat } from './tier';

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-01T00:00:00Z');

function daysAgoIso(days: number): string {
  return new Date(NOW - days * DAY_MS).toISOString();
}

/** 안정 기간 stableDays, 마지막 수집 lastDays일 전인 통계 */
function stat(stableDays: number, lastDays: number, samples = 10): TierStat {
  return {
    product_id: 'p1',
    channel: 'coupang',
    last_collected_at: daysAgoIso(lastDays),
    last_change_at: daysAgoIso(stableDays),
    first_normal_at: daysAgoIso(60),
    normal_samples: samples,
  };
}

test('통계가 없으면 HOT으로 매일 수집', () => {
  assert.deepEqual(decideTier(undefined, NOW), { skip: false, tier: 'hot' });
});

test('정상 표본이 2개 미만이면 안정 기간과 무관하게 HOT', () => {
  assert.deepEqual(decideTier(stat(100, 0.1, 1), NOW), { skip: false, tier: 'hot' });
  assert.equal(decideTier(stat(100, 0.1, 2), NOW).tier, 'cold');
});

test('변동 이력이 없으면 첫 정상 수집 시각을 기준으로 삼는다', () => {
  const s: TierStat = { ...stat(0, 0.1), last_change_at: null, first_normal_at: daysAgoIso(40) };
  assert.equal(decideTier(s, NOW).tier, 'cold');
  const none: TierStat = { ...s, first_normal_at: null };
  assert.deepEqual(decideTier(none, NOW), { skip: false, tier: 'hot' });
});

test('HOT/WARM 경계는 7일', () => {
  assert.equal(decideTier(stat(6.9, 1), NOW).tier, 'hot');
  assert.equal(decideTier(stat(7.0, 1), NOW).tier, 'warm');
});

test('WARM/COLD 경계는 30일', () => {
  assert.equal(decideTier(stat(29.9, 1), NOW).tier, 'warm');
  assert.equal(decideTier(stat(30, 1), NOW).tier, 'cold');
});

test('HOT은 스케일 1에서 게이트가 없다', () => {
  const d = decideTier(stat(1, 0.01), NOW);
  assert.equal(d.skip, false);
  assert.equal(d.daysSinceLast, undefined);
});

test('주기 경계에 0.5일 마진 — WARM(2일)은 1.5일 미만이면 skip', () => {
  assert.equal(decideTier(stat(10, 1.49), NOW).skip, true);
  assert.equal(decideTier(stat(10, 1.5), NOW).skip, false);
});

test('주기 경계에 0.5일 마진 — COLD(7일)는 6.5일 미만이면 skip', () => {
  assert.equal(decideTier(stat(40, 6.49), NOW).skip, true);
  assert.equal(decideTier(stat(40, 6.5), NOW).skip, false);
});

test('intervalScale=2 (degrade)는 주기를 두 배로 — HOT도 2일 주기', () => {
  assert.equal(decideTier(stat(1, 1.0), NOW, 2).skip, true);
  assert.equal(decideTier(stat(1, 1.5), NOW, 2).skip, false);
  // WARM 4일 → 3.5일 미만 skip
  assert.equal(decideTier(stat(10, 3.4), NOW, 2).skip, true);
  assert.equal(decideTier(stat(10, 3.5), NOW, 2).skip, false);
  // COLD 14일 → 13.5일 미만 skip
  assert.equal(decideTier(stat(40, 13.4), NOW, 2).skip, true);
  assert.equal(decideTier(stat(40, 13.5), NOW, 2).skip, false);
});

test('마지막 수집 시각을 모르면 수집한다', () => {
  const s: TierStat = { ...stat(40, 1), last_collected_at: null };
  assert.deepEqual(decideTier(s, NOW), { skip: false, tier: 'cold' });
});
