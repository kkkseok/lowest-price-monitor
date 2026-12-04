import type { ChannelPrice } from '@/types/database';

/**
 * JKM 품절 화면의 판정 — 품절 확인 대상 사이트(sale-status 판독이 있는 주소)만 센다.
 * 확인 실패는 품절과 섞지 않고 따로 보여 준다(판정 원칙).
 */
export type SoldoutState = 'sold_out' | 'failed' | 'on_sale' | 'pending';

/** 채널 현재 상태 → 품절 화면 상태. 수집 실패·판매 상태 모름·최근 확인 없음(지난 가격)은 확인 실패 */
export function soldoutState(cp: ChannelPrice): SoldoutState {
  if (cp.status === 'sold_out') return 'sold_out';
  if (cp.status === 'on_sale') return 'on_sale';
  if (cp.status === 'pending') return 'pending';
  return 'failed';
}

/**
 * 품절 확인일 — 지금 품절 상태가 시작된 날. 최근 날부터 거꾸로 보며 품절이 이어지는 동안 거슬러 가고,
 * 판매중인 날을 만나면 멈춘다. 기록이 없는 날(수집을 못 한 날)은 건너뛴다 — 상태가 바뀌었다는 근거가 아니다.
 * open: 조회 기간 첫날까지 품절이 이어져 실제 시작일은 그보다 이를 수 있다.
 */
export function soldoutSince(
  days: { date: string; stock: string | null }[]
): { since: string | null; open: boolean } {
  const sorted = [...days].sort((a, b) => b.date.localeCompare(a.date));
  let since: string | null = null;
  for (const d of sorted) {
    if (d.stock === 'sold_out') since = d.date;
    else if (d.stock === 'in_stock') return { since, open: false };
  }
  return { since, open: since !== null };
}
