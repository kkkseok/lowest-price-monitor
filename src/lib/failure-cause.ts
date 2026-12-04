/**
 * 수집 실패 사유 분류 — 원인마다 할 일이 다르다(품절: 기다리기 / 페이지 없음: URL 교체 /
 * 접속 막힘·응답 없음: 다음 수집에서 재시도 / 가격 못 읽음: 사이트 규칙 점검).
 * 메시지는 수집기가 남긴 기술 원문이라 키워드로만 묶고, 화면에는 아래 사용자 문구만 보여 준다(원문은 상세 보기용).
 * 대시보드 상태·상세·에러 화면이 같은 기준을 쓰도록 한 곳에 둔다.
 */
export type FailureCause = 'soldout' | 'notfound' | 'blocked' | 'timeout' | 'parse' | 'skipped' | 'other';

/** 칸·배지에 들어가는 짧은 문구 */
export const FAILURE_CAUSE_LABELS: Record<FailureCause, string> = {
  soldout: '품절',
  notfound: '페이지 없음',
  blocked: '접속 막힘',
  timeout: '응답 없음',
  parse: '가격 못 읽음',
  skipped: '건너뜀',
  other: '수집 실패',
};

/** 마우스를 올리거나 상세에서 보여 주는 한 줄 설명 */
export const FAILURE_CAUSE_HINTS: Record<FailureCause, string> = {
  soldout: '채널에서 품절로 표시했어요',
  notfound: '판매가 끝났거나 URL이 바뀌었어요',
  blocked: '채널이 자동 수집을 막았어요',
  timeout: '페이지를 받아 오지 못했어요. 다음 수집에서 다시 시도해요',
  parse: '페이지에서 가격을 찾지 못했어요 (페이지가 바뀌었을 수 있어요)',
  skipped: '이번 수집에서는 요청하지 않았어요 (채널 접속이 막혔거나 수집하지 않는 사이트예요)',
  other: '수집 중 오류가 났어요',
};

/** 수집기가 건너뛴 기록에 붙이는 머리말 — 분류가 이 문구로 '건너뜀'을 알아본다 */
export const SKIPPED_PREFIX = '건너뜀';

export function classifyFailure(message: string): FailureCause {
  // 순서가 중요하다: 404 문구에 "판매 종료"가, 건너뜀 문구에 "막혀"가 들어 있다
  if (message.startsWith(SKIPPED_PREFIX)) return 'skipped';
  if (/\b404\b|페이지 없음|카탈로그 없음/.test(message)) return 'notfound';
  if (/품절|판매\s*종료/.test(message)) return 'soldout';
  if (/차단|blocked|\b40[35]\b|\b41[8]\b|\b429\b|제한|빈 응답|봇/i.test(message)) return 'blocked';
  if (/timeout|시간 초과|abort|페이지를 받지 못함/i.test(message)) return 'timeout';
  if (/가격 추출 실패|파싱|parse|파서|구조화 데이터|JSON이 아닌|상품 번호를 찾지/i.test(message)) return 'parse';
  return 'other';
}

/** 칸에 들어갈 짧은 실패 문구 */
export function shortFailureLabel(message: string | undefined): string {
  return message ? FAILURE_CAUSE_LABELS[classifyFailure(message)] : FAILURE_CAUSE_LABELS.other;
}

/** 사용자에게 보여 줄 한 줄 설명 (원문 대신) */
export function failureHint(message: string | undefined): string {
  return message ? FAILURE_CAUSE_HINTS[classifyFailure(message)] : FAILURE_CAUSE_HINTS.other;
}
