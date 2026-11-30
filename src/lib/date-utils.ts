/**
 * Asia/Seoul (KST, UTC+9) 기준 날짜 키.
 * 수집·표시 모두 한국 시간 도메인이므로 toISOString() 기반 UTC date를 쓰면
 * 자정 전후 9시간 분량이 전날/당일로 잘못 묶인다.
 *
 * 서머타임이 없는 KST는 고정 +540분 오프셋이라 단순 산술로 안전하다.
 */

const KST_OFFSET_MINUTES = 9 * 60;

/** 'YYYY-MM-DD' (KST) */
export function dateKeyKST(input: string | Date = new Date()): string {
  const t = typeof input === 'string' ? Date.parse(input) : input.getTime();
  const shifted = new Date(t + KST_OFFSET_MINUTES * 60_000);
  return shifted.toISOString().split('T')[0];
}

/** N일 전 'YYYY-MM-DD' (KST) */
/** KST 기준 이번 달 1일 'YYYY-MM-DD' */
export function startOfMonthKeyKST(ref: Date = new Date()): string {
  return `${dateKeyKST(ref).slice(0, 7)}-01`;
}

/** KST 기준 N개월 전 같은 날 'YYYY-MM-DD' (말일이 없는 달은 Date 규칙대로 넘어간다) */
export function monthsAgoKeyKST(months: number, ref: Date = new Date()): string {
  const kst = new Date(ref.getTime() + KST_OFFSET_MINUTES * 60_000);
  kst.setUTCMonth(kst.getUTCMonth() - months);
  return kst.toISOString().split('T')[0];
}

/**
 * 시각 표시는 항상 KST로 고정한다. 시간대를 안 주면 서버(UTC)와 브라우저 렌더가 달라
 * hydration 불일치가 나고, 서버 출력은 9시간 틀린 시각이 된다.
 */
const KST_DATETIME = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

export function formatKstDateTime(input: string | Date): string {
  const d = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(d.getTime())) return '';
  return KST_DATETIME.format(d);
}

export function daysAgoKeyKST(days: number, ref: Date = new Date()): string {
  const t = ref.getTime() - days * 24 * 60 * 60_000;
  return dateKeyKST(new Date(t));
}

/** KST 기준 오늘 자정의 UTC ISO. SQL gte 비교용 */
export function startOfDayKstISO(input: string | Date = new Date()): string {
  const key = dateKeyKST(input);
  // key는 KST 자정. UTC로는 전날 15:00:00Z
  return new Date(`${key}T00:00:00+09:00`).toISOString();
}

/** KST 기준 그 날 23:59:59.999의 UTC ISO. SQL lte 비교용 */
export function endOfDayKstISO(input: string | Date = new Date()): string {
  const key = dateKeyKST(input);
  return new Date(`${key}T23:59:59.999+09:00`).toISOString();
}
