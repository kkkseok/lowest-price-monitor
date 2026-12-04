'use client';

import type { DashboardFilterCounts, DashboardFilterKey } from '@/types/database';

interface DashboardFilterCardsProps {
  value: DashboardFilterKey;
  onChange: (next: DashboardFilterKey) => void;
  counts: DashboardFilterCounts;
  baseName: string;
  /** 검색·브랜드가 걸려 있으면 "전체"가 아니라 결과 수임을 밝힌다 */
  isScoped: boolean;
  tolPct: number;
  /** false면 쿠팡 비교 카드(쌈·비쌈·가격 없음)를 뺀다 — 쿠팡 가격이 있는 상품이 하나도 없을 때(JKM) */
  compare?: boolean;
}

/**
 * 요약 숫자 = 필터 버튼. 숫자를 보고 바로 눌러 그 상품만 보게 한다 —
 * 예전의 요약 카드·필터 칩·액션 패널 세 줄이 같은 정보를 반복하던 것을 한 줄로 합쳤다.
 */
export default function DashboardFilterCards({
  value,
  onChange,
  counts,
  baseName,
  isScoped,
  tolPct,
  compare = true,
}: DashboardFilterCardsProps) {
  const allCards: Array<{ key: DashboardFilterKey; label: string; hint: string; tone: string; note?: string }> = [
    {
      key: 'all',
      label: isScoped ? '검색 결과' : '전체 상품',
      hint: '등록된 상품 전체예요',
      tone: 'text-gray-900',
    },
    {
      key: 'cheaper',
      label: `${baseName}보다 싼 곳 있음`,
      hint: `판매 중인 채널 가운데 ${baseName}보다 싸게 파는 곳이 있는 상품이에요`,
      tone: 'text-blue-700',
    },
    {
      key: 'outOfRange',
      label: `${baseName}보다 ${tolPct}% 넘게 비싼 곳 있음`,
      hint: `${baseName}보다 ${tolPct}%를 넘게 비싸게 파는 채널이 있는 상품이에요`,
      tone: 'text-red-700',
    },
    {
      key: 'soldOut',
      label: '품절 있음',
      hint: `품절로 표시된 채널이 있는 상품이에요 (${baseName} 포함)`,
      tone: 'text-gray-900',
    },
    {
      key: 'failed',
      label: '수집 안 된 곳 있음',
      hint: '최근 수집에서 가격을 받지 못한 채널이 있는 상품이에요 (접속 막힘·가격 못 읽음·건너뜀 등)',
      tone: 'text-amber-700',
      // 상품 상세의 '수집 실패'는 건너뜀을 빼고 센다 — 이 숫자는 포함이라 기준을 밝혀 둔다
      note: '건너뜀 포함',
    },
    {
      key: 'noBaseline',
      label: `${baseName} 가격 없음`,
      hint: `${baseName} URL이 없거나 아직 수집하지 않아 비교할 수 없는 상품이에요`,
      tone: 'text-gray-500',
    },
  ];

  const COMPARE_KEYS: DashboardFilterKey[] = ['cheaper', 'outOfRange', 'noBaseline'];
  const cards = compare ? allCards : allCards.filter((c) => !COMPARE_KEYS.includes(c.key));
  const activeCard = cards.find((c) => c.key === value && c.key !== 'all');

  return (
    <div className="mb-4">
    <div className={`grid grid-cols-3 gap-2 ${compare ? 'lg:grid-cols-6' : ''}`} role="group" aria-label="상품 필터">
      {cards.map((c) => {
        const active = value === c.key;
        const count = counts[c.key] ?? 0;
        return (
          <button
            key={c.key}
            type="button"
            onClick={() => onChange(active && c.key !== 'all' ? 'all' : c.key)}
            aria-pressed={active}
            title={c.hint}
            className={`rounded-lg border px-3 py-2 text-left transition-colors ${
              active
                ? 'border-blue-500 bg-blue-50 ring-1 ring-blue-500'
                : 'border-gray-200 bg-white hover:border-gray-300'
            } ${count === 0 && !active ? 'opacity-60' : ''}`}
          >
            <div className="text-[11px] leading-tight text-gray-500">{c.label}</div>
            <div className={`mt-0.5 text-xl font-bold tabular-nums ${c.tone}`}>
              {count.toLocaleString('ko-KR')}
            </div>
            {c.note && <div className="text-[10px] leading-tight text-gray-400">{c.note}</div>}
            <span className="sr-only">: {c.hint}</span>
          </button>
        );
      })}
    </div>
    {/* title 툴팁은 터치·키보드로 볼 수 없다 — 고른 필터가 무엇을 뜻하는지 카드 아래에 글로 */}
    {activeCard && (
      <p className="mt-1.5 text-xs text-gray-500" aria-hidden="true">
        <span className="font-medium text-gray-700">{activeCard.label}</span>: {activeCard.hint}
      </p>
    )}
    </div>
  );
}
