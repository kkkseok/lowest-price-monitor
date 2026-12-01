'use client';

interface PriceChangeIndicatorProps {
  change: number | null;
  percent?: number | null;
  size?: 'sm' | 'md';
}

export default function PriceChangeIndicator({
  change,
  percent,
  size = 'sm',
}: PriceChangeIndicatorProps) {
  const textSize = size === 'md' ? 'text-sm' : 'text-xs';

  if (change === null || change === undefined) {
    return <span className={`${textSize} text-gray-400`}>-</span>;
  }

  if (change === 0) {
    return <span className={`${textSize} text-gray-500`}>변동 없음</span>;
  }

  const isUp = change > 0;
  const color = isUp ? 'text-red-600' : 'text-blue-600';
  const arrow = isUp ? '▲' : '▼';
  const abs = Math.abs(change);
  const pctText =
    percent !== null && percent !== undefined && Number.isFinite(percent)
      ? ` (${Math.abs(percent).toFixed(1)}%)`
      : '';

  // 화살표·색만으로는 스크린리더에 방향이 전달되지 않는다 — 글자로 함께
  return (
    <span className={`${textSize} font-medium tabular-nums whitespace-nowrap ${color}`}>
      <span aria-hidden="true">{arrow} </span>
      <span className="sr-only">{isUp ? '전일 대비 상승 ' : '전일 대비 하락 '}</span>
      {abs.toLocaleString('ko-KR')}원{pctText}
    </span>
  );
}
