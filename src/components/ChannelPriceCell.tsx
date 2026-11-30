'use client';

import type { ChannelPrice } from '@/types/database';
import { CHANNEL_STATUS_LABELS, CHANNEL_STATUS_STYLES } from '@/lib/channel-status';
import { shortFailureLabel } from '@/lib/failure-cause';
import { withGwa } from '@/lib/korean';
import {
  GAP_ALERT_PCT,
  GAP_SUSPECT_PCT,
  shortDate,
  shownPrice,
  vsBaseline,
} from '@/lib/price-utils';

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
 * 기준가(쿠팡) 대비 차액. 싸면 파랑(−), 비싸면 빨강(+) — 가격 변동 색과 같은 방향 규칙.
 * 어느 한쪽이 지난 가격이면 날짜가 다른 값끼리의 차이라 회색으로 흐린다.
 */
export function BaselineDiff({
  cp,
  base,
  baseName = '쿠팡',
}: {
  cp: ChannelPrice | null;
  base: { price: number; stale: boolean } | null;
  baseName?: string;
}) {
  const cmp = vsBaseline(cp, base);
  if (!cmp) return null;
  const sign = cmp.diff < 0 ? '−' : cmp.diff > 0 ? '+' : '±';
  const amount = `${sign}${Math.abs(cmp.diff).toLocaleString('ko-KR')}원`;
  const tone = cmp.stale
    ? 'text-gray-400'
    : cmp.diff < 0
      ? 'text-blue-700'
      : cmp.diff > 0
        ? 'text-red-600'
        : 'text-gray-500';
  // 차이가 큰 채널은 굵게 — 표를 훑을 때 가격이 크게 어긋난 곳이 먼저 보이게
  const weight = Math.abs(cmp.pct) >= GAP_ALERT_PCT ? 'font-bold' : 'font-medium';
  const suspect = Math.abs(cmp.pct) >= GAP_SUSPECT_PCT;
  return (
    <span className="inline-flex flex-col items-end">
      <span
        className={`whitespace-nowrap tabular-nums text-xs ${weight} ${tone}`}
        title={`${baseName} 대비 ${amount} (${sign}${Math.abs(cmp.pct).toFixed(1)}%)${
          cmp.stale ? ' · 수집 날짜가 다른 가격끼리의 차이' : ''
        }`}
      >
        {amount}
      </span>
      {suspect && (
        <span
          className="whitespace-nowrap text-[11px] text-amber-700"
          title={`${withGwa(baseName)} ${Math.abs(cmp.pct).toFixed(0)}% 차이 — 수량·묶음 구성이 다른 상품 페이지일 수 있습니다. 상품 관리에서 URL을 확인하세요.`}
        >
          ⚠ URL 확인
        </span>
      )}
    </span>
  );
}

interface ChannelPriceCellProps {
  cp: ChannelPrice | null;
  /** 기준 채널 셀이면 null — 자기 자신과 비교하지 않는다 */
  base: { price: number; stale: boolean } | null;
  align?: 'left' | 'right';
}

/** 가격(항상) + 기준 대비 차액 + 상태. URL 미등록이면 옅은 대시 하나 */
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
      {/* 품절·실패 상태인데 가격이 지난 값이면 상태 칩이 날짜를 대신 못 한다 — 날짜를 따로 */}
      {shown?.stale && shown.date && cp.status !== 'stale' && (
        <span className="text-[11px] text-amber-700">{shortDate(shown.date)} 가격</span>
      )}
      {base && <BaselineDiff cp={cp} base={base} />}
      <StatusBadge cp={cp} />
    </div>
  );
}
