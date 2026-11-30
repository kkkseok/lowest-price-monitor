'use client';

interface SparklineProps {
  values: number[];
  width?: number;
  height?: number;
  /** 스크린리더용 이름 — 무엇의 추이인지 (예: "쿠팡 7일 가격", "최근 14일 호출 수") */
  label?: string;
  /** 값 단위 (예: "원", "건") */
  unit?: string;
}

/**
 * 작은 추이선. 화면에서는 선 모양만 보이므로 스크린리더에는 처음·끝 값과 방향을 문장으로 준다
 * ("N개 지점"만으로는 추이를 알 수 없다).
 */
export default function Sparkline({
  values,
  width = 80,
  height = 24,
  label = '가격 추이',
  unit = '원',
}: SparklineProps) {
  if (!values || values.length < 2) {
    return (
      <div
        role="img"
        aria-label={`${label}: 데이터 없음`}
        className="text-[10px] text-gray-300"
        style={{ width, height, lineHeight: `${height}px`, textAlign: 'center' }}
      >
        <span aria-hidden="true">─</span>
      </div>
    );
  }

  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;

  const stepX = values.length > 1 ? width / (values.length - 1) : width;

  const points = values
    .map((v, i) => {
      const x = i * stepX;
      const y = height - ((v - min) / range) * height;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const first = values[0];
  const last = values[values.length - 1];
  const stroke = last < first ? '#2563eb' : last > first ? '#dc2626' : '#9ca3af';
  const trend = last < first ? '하락' : last > first ? '상승' : '보합';
  const fmt = (v: number) => `${v.toLocaleString('ko-KR')}${unit}`;

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="overflow-visible"
      role="img"
      aria-label={`${label}: ${fmt(first)}에서 ${fmt(last)}로 ${trend}`}
    >
      <polyline
        points={points}
        fill="none"
        stroke={stroke}
        strokeWidth={1.5}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}
