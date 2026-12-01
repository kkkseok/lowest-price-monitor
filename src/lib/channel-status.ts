import type { ChannelStatus } from '@/types/database';

/** 채널 상태 문구 — 대시보드 배지·엑셀 상태 칸이 같은 말을 쓰게 */
export const CHANNEL_STATUS_LABELS: Record<ChannelStatus, string> = {
  on_sale: '판매중',
  sold_out: '품절',
  failed: '수집 실패',
  stale: '지난 가격',
  pending: '수집 전',
  unknown: '품절 여부 모름',
  no_url: 'URL 없음',
};

/**
 * 배지 색 — 품절·실패만 눈에 띄게. 판매중은 정상이라 옅게 두어 표가 색으로 시끄럽지 않게 한다.
 * 가격 변동(빨강/파랑)과 겹치지 않도록 상태는 회색·주황·보라 계열만 쓴다.
 */
export const CHANNEL_STATUS_STYLES: Record<ChannelStatus, string> = {
  on_sale: 'text-gray-500',
  sold_out: 'bg-orange-50 text-orange-700 border border-orange-200',
  failed: 'bg-purple-50 text-purple-700 border border-purple-200',
  stale: 'text-amber-700',
  pending: 'text-gray-400',
  unknown: 'text-gray-400',
  no_url: 'text-gray-300',
};
