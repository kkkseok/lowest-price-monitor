import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyFailure, failureHint, shortFailureLabel } from './failure-cause';

test('수집기 원문을 사용자 문구로 분류한다', () => {
  const cases: Array<[string, string]> = [
    ['HTTP 403 — item_gmarket_co_kr 접근 차단', '접속 막힘'],
    ['빈 응답 (0B) — 봇 차단 의심, 사이트 규칙 확인 필요', '접속 막힘'],
    ['가격 추출 실패 (ko_aliexpress_com) — 구조화 데이터 없음, 전용 파서 필요', '가격 못 읽음'],
    ['JSON이 아닌 응답 (120B) — API 형식 변경 의심', '가격 못 읽음'],
    ['시간 초과 (20초)', '응답 없음'],
    ['쿠팡 품절', '품절'],
    ['HTTP 500', '수집 실패'],
  ];
  for (const [msg, label] of cases) assert.equal(shortFailureLabel(msg), label, msg);
});

test('404 문구의 "판매 종료"는 품절이 아니라 페이지 없음', () => {
  assert.equal(classifyFailure('상품 페이지 없음 (404) — 판매 종료 또는 URL 교체 필요'), 'notfound');
  assert.equal(classifyFailure('네이버 카탈로그 없음 (404) — 삭제된 카탈로그, URL 교체 필요'), 'notfound');
});

test('건너뜀은 "막혀"가 들어 있어도 접속 막힘이 아니라 건너뜀', () => {
  const msg = '건너뜀 — 같은 판매처 접속이 막혀 이번 수집에서 요청하지 않음';
  assert.equal(classifyFailure(msg), 'skipped');
  assert.equal(failureHint(msg), '이번 수집에서는 요청하지 않았어요 (채널 접속이 막혔거나 수집하지 않는 사이트예요)');
  // 수집하지 않는 사이트(사이트 규칙 paused)도 '페이지에 가격이 없음' 같은 사유와 무관하게 건너뜀
  assert.equal(classifyFailure('건너뜀 — 수집하지 않는 사이트: 페이지에 가격이 없음(화면이 따로 불러옴)'), 'skipped');
});

test('메시지가 없으면 수집 실패', () => {
  assert.equal(shortFailureLabel(undefined), '수집 실패');
});

test('쿠팡이 페이지를 못 받은 실패는 가격 못 읽음이 아니라 응답 없음, 차단 페이지가 섞이면 접속 막힘', () => {
  assert.equal(classifyFailure('페이지를 받지 못함 (Bright Data 3회: HTTP 500, 본문 0B, HTTP 500)'), 'timeout');
  assert.equal(classifyFailure('페이지를 받지 못함 (Bright Data 2회: 응답 없음, 차단 페이지)'), 'blocked');
  assert.equal(classifyFailure('가격 추출 실패'), 'parse');
});
