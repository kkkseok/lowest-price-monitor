/**
 * 수집 실패 사유 분류 — 원인마다 할 일이 다르다(품절: 기다리거나 비활성화 / 차단·시간초과: 재시도 /
 * 가격 추출 실패: URL·파서 점검). 메시지는 스크래퍼가 남긴 문자열이라 키워드로만 묶는다.
 * 대시보드 채널 상태(품절 vs 수집 실패)와 에러 로그 필터가 같은 기준을 쓰도록 한 곳에 둔다.
 */
export type FailureCause = 'soldout' | 'blocked' | 'timeout' | 'parse' | 'other';

export const FAILURE_CAUSE_LABELS: Record<FailureCause, string> = {
  soldout: '품절',
  blocked: '차단',
  timeout: '시간 초과',
  parse: '가격 추출 실패',
  other: '기타',
};

export function classifyFailure(message: string): FailureCause {
  if (/품절|판매\s*종료/.test(message)) return 'soldout';
  if (/차단|blocked|403|제한/i.test(message)) return 'blocked';
  if (/timeout|시간|초과|abort/i.test(message)) return 'timeout';
  if (/가격 추출 실패|파싱|parse|파서/i.test(message)) return 'parse';
  return 'other';
}

/** 셀에 들어갈 짧은 실패 문구 — 원문은 title로 */
export function shortFailureLabel(message: string | undefined): string {
  if (!message) return '수집 실패';
  const cause = classifyFailure(message);
  if (cause === 'parse' && /전용 파서/.test(message)) return '파서 필요';
  return cause === 'other' ? '수집 실패' : FAILURE_CAUSE_LABELS[cause];
}
