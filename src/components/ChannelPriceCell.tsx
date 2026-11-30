'use client';

import type { ChannelPrice } from '@/types/database';
import { CHANNEL_STATUS_LABELS, CHANNEL_STATUS_STYLES } from '@/lib/channel-status';
import { shortFailureLabel } from '@/lib/failure-cause';
import { shortDate, shownPrice, vsBaseline } from '@/lib/price-utils';

/** 상태 배지 — 판매중은 옅게, 품절·실패만 칩으로 */
export function StatusBadge({ cp }: { cp: ChannelPrice }) {
  const label =
    cp.status === 'failed'
      ? shortFailureLabel(cp.failure_message)
      : cp.status === 'stale' && cp.last_known
        ? `${shortDate(cp.last_known.date)} 기준`
        : CHANNEL_STATUS_LABELS[cp.status];
  const title =
    cp.failure_message ??
    (cp.status === 'stale' ? '오늘·어제 수집 기록이 없어 마지막으로 수집된 가격입니다' : undefined);
  const chip = cp.status === 'sold_out' || cp.status === 'failed';
  return (
    <span
      title={title}
      className={`inline-block whitespace-nowrap text-[11px] leading-4 ${
        chip ? 'rounded px-1 font-medium' : ''
      } ${CHANNEL_STATUS_STYLES[cp.status]}`}
    >
      {label}
    </span>
  );
}

/**
 * 기준가 대비 차이. 쿠팡보다 싼 경우만 강조 — 그것이 이 화면에서 찾는 신호다.
 * 비싼 쪽은 참고용이라 회색으로 둔다.
 */
export function BaselineDiff({
  cp,
  base,
  compact = false,
}: {
  cp: ChannelPrice;
  base: { price: number } | null;
  compact?: boolean;
}) {
  const cmp = vsBaseline(cp, base);
  if (!cmp) return null;
  if (cmp.diff === 0) return <span className="text-[11px] text-gray-400">동일</span>;
  const cheaper = cmp.diff < 0;
  const pct = `${cheaper ? '−' : '+'}${Math.abs(cmp.pct).toFixed(1)}%`;
  return (
    <span
      className={`whitespace-nowrap tabular-nums text-[11px] ${
        cheaper ? 'font-semibold text-blue-700' : 'text-gray-400'
      }`}
      title={`쿠팡 대비 ${cmp.diff > 0 ? '+' : '−'}${Math.abs(cmp.diff).toLocaleString('ko-KR')}원`}
    >
      {compact ? pct : `${cheaper ? '−' : '+'}${Math.abs(cmp.diff).toLocaleString('ko-KR')}원 (${pct})`}
    </span>
  );
}

interface ChannelPriceCellProps {
  cp: ChannelPrice | null;
  /** 기준 채널 셀이면 null — 자기 자신과 비교하지 않는다 */
  base: { price: number } | null;
  align?: 'left' | 'right';
}

/** 가격(항상) + 상태 + 기준 대비. URL 미등록이면 옅은 대시 하나 */
export default function ChannelPriceCell({ cp, base, align = 'right' }: ChannelPriceCellProps) {
  const alignCls = align === 'right' ? 'items-end text-right' : 'items-start text-left';
  if (!cp || cp.status === 'no_url') {
    return (
      <div className={`flex flex-col ${alignCls}`}>
        <span className="text-gray-300 text-sm" title="URL 미등록">
          —
        </span>
      </div>
    );
  }
  const shown = shownPrice(cp);
  return (
    <div className={`flex flex-col gap-0.5 ${alignCls}`}>
      {shown ? (
        <span
          className={`tabular-nums text-sm ${
            shown.stale ? 'text-gray-400' : 'font-medium text-gray-900'
          } ${cp.is_suspicious ? 'underline decoration-dotted decoration-amber-500' : ''}`}
          title={cp.is_suspicious ? '평소 가격대에서 크게 벗어난 값입니다' : undefined}
        >
          {shown.price.toLocaleString('ko-KR')}
        </span>
      ) : (
        <span className="text-sm text-gray-300">—</span>
      )}
      <div className={`flex flex-wrap gap-x-1.5 gap-y-0.5 ${align === 'right' ? 'justify-end' : ''}`}>
        <StatusBadge cp={cp} />
        {base && <BaselineDiff cp={cp} base={base} compact />}
      </div>
    </div>
  );
}
