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

/**
 * 상태 배지 (한 줄) — 판매중은 옅게, 품절·실패만 칩으로.
 * 품절·실패인데 보이는 가격이 지난 값이면 그 날짜를 칩 옆에 붙인다 — 칩이 날짜를 대신 못 하므로.
 */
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
  const shown = shownPrice(cp);
  const staleDate = shown?.stale && shown.date && cp.status !== 'stale' ? shortDate(shown.date) : null;
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap" title={title}>
      <span
        className={`inline-block text-[11px] leading-4 ${chip ? 'rounded px-1 font-medium' : ''} ${
          CHANNEL_STATUS_STYLES[cp.status]
        }`}
      >
        {label}
      </span>
      {staleDate && (
        <span className="text-[11px] text-amber-700" title="보이는 가격의 수집일">
          {staleDate} 가격
        </span>
      )}
    </span>
  );
}

/**
 * 기준가(쿠팡) 대비 차액 (한 줄). 싸면 파랑(−), 비싸면 빨강(+) — 가격 변동 색과 같은 방향 규칙.
 * 어느 한쪽이 지난 가격이면 날짜가 다른 값끼리의 차이라 회색으로 흐린다.
 * ±50% 이상이면 가격 차이보다 다른 구성(수량·묶음) 페이지일 가능성이 커 "⚠" 표시.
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
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <span
        className={`tabular-nums text-xs ${weight} ${tone}`}
        title={`${baseName} 대비 ${amount} (${sign}${Math.abs(cmp.pct).toFixed(1)}%)${
          cmp.stale ? ' · 수집 날짜가 다른 가격끼리의 차이' : ''
        }`}
      >
        {amount}
      </span>
      {suspect && (
        <span
          className="rounded bg-amber-50 border border-amber-200 px-1 text-[11px] leading-4 text-amber-700"
          title={`${withGwa(baseName)} ${Math.abs(cmp.pct).toFixed(0)}% 차이 — 수량·묶음 구성이 다른 상품 페이지일 수 있습니다. 상품 관리에서 URL을 확인하세요.`}
        >
          ⚠ URL
        </span>
      )}
    </span>
  );
}

/** 가격 (한 줄). 지난 가격은 회색, URL 미등록은 옅은 대시 */
export function PriceText({ cp }: { cp: ChannelPrice | null }) {
  if (!cp || cp.status === 'no_url') {
    return (
      <span className="text-gray-300" title="URL 미등록">
        —
      </span>
    );
  }
  const shown = shownPrice(cp);
  if (!shown) return <span className="text-gray-300">—</span>;
  return (
    <span
      className={`whitespace-nowrap tabular-nums ${
        shown.stale ? 'text-gray-400' : 'font-medium text-gray-900'
      } ${cp.is_suspicious ? 'underline decoration-dotted decoration-amber-500' : ''}`}
      title={cp.is_suspicious ? '평소 가격대에서 크게 벗어난 값입니다' : undefined}
    >
      {shown.price.toLocaleString('ko-KR')}
    </span>
  );
}
