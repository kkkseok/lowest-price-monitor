'use client';

import type { ProductCurrentResponse } from '@/types/database';
import { useCompany } from '@/components/RoleProvider';
import ChannelDetailList from './ChannelDetailList';
import { StatusBadge } from './ChannelPriceCell';
import { classifyFailure } from '@/lib/failure-cause';
import { baselineShown, channelPrice, freshGaps } from '@/lib/price-utils';

interface ProductCurrentPanelProps {
  current: ProductCurrentResponse | null;
  error: string | null;
  onRetry?: () => void;
}

/**
 * 가격 상세 상단 — 쿠팡 기준가와 채널별 현재가·차액·판매 상태를 대시보드와 같은 값으로.
 * "채널마다 가격이 제각각이고 판매 상태를 모른다"는 문제를 상품 한 개 단위로 바로 확인하는 자리다.
 */
export default function ProductCurrentPanel({
  current,
  error,
  onRetry,
}: ProductCurrentPanelProps) {
  const company = useCompany();
  if (error) {
    return (
      <div
        role="alert"
        className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700"
      >
        <span>현재가를 불러오지 못했어요: {error}</span>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="min-h-8 rounded-md border border-red-300 bg-white px-3 py-1 text-red-700 hover:bg-red-100"
          >
            다시 불러오기
          </button>
        )}
      </div>
    );
  }
  if (!current) {
    return (
      <div className="mt-4 rounded-lg border border-gray-200 bg-white p-4 text-sm text-gray-400">
        현재가 불러오는 중…
      </div>
    );
  }

  const { item, channels, baseline } = current;
  const base = channels.find((c) => c.code === baseline) ?? null;
  const baseCp = channelPrice(item, baseline);
  const shown = baselineShown(item, baseline);
  const others = item.prices.filter((p) => p.channel !== baseline && p.status !== 'no_url');
  const soldOut = item.prices.filter((p) => p.status === 'sold_out').length;
  // 건너뜀(수집을 멈춘 사이트·차단으로 요청 안 함)은 손볼 실패가 아니다 — 대시보드 카드와 같은 기준
  const failed = item.prices.filter(
    (p) => p.status === 'failed' && classifyFailure(p.failure_message ?? '') !== 'skipped'
  ).length;
  const cheaper = freshGaps(item, baseline).filter((pct) => pct < 0).length;

  return (
    <div className="mt-4 rounded-lg border border-gray-200 bg-white p-4 space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-xs text-gray-500">{base?.name ?? '기준'} 가격 (비교 기준)</div>
          {baseCp && baseCp.status !== 'no_url' ? (
            <div className="flex flex-wrap items-baseline gap-2">
              <span
                className={`text-2xl sm:text-3xl font-bold tabular-nums ${
                  shown?.stale ? 'text-gray-400' : 'text-gray-900'
                }`}
              >
                {shown ? `${shown.price.toLocaleString('ko-KR')}원` : '—'}
              </span>
              <StatusBadge cp={baseCp} />
            </div>
          ) : (
            <div className="text-sm text-gray-400 mt-1">
              {company === 'jkm'
                ? `${base?.name ?? '기준'} 판매 페이지가 등록되지 않은 상품이에요`
                : `${base?.name ?? '기준'} URL이 없어 비교할 수 없어요. 상품 관리에서 URL을 등록해 주세요.`}
            </div>
          )}
        </div>
        {/* 상태 요약 — 여러 채널 중 손봐야 할 것이 있는지 한 줄로 */}
        <div className="flex flex-wrap gap-1.5 text-xs">
          <span className="rounded-full border border-gray-200 px-2 py-0.5 text-gray-600">
            비교 채널 {others.length}곳
          </span>
          {cheaper > 0 && (
            <span className="rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-blue-700">
              {base?.name ?? '기준'}보다 쌈 {cheaper}
            </span>
          )}
          {soldOut > 0 && (
            <span className="rounded-full border border-orange-200 bg-orange-50 px-2 py-0.5 text-orange-700">
              품절 {soldOut}
            </span>
          )}
          {failed > 0 && (
            <span className="rounded-full border border-purple-200 bg-purple-50 px-2 py-0.5 text-purple-700">
              수집 실패 {failed}
            </span>
          )}
        </div>
      </div>
      <ChannelDetailList item={item} channels={channels} baseline={baseline} />
    </div>
  );
}
