'use client';

import type { DashboardFilterCounts, DashboardFilterKey } from '@/types/database';
import { withGwa } from '@/lib/korean';

interface DashboardFilterCardsProps {
  value: DashboardFilterKey;
  onChange: (next: DashboardFilterKey) => void;
  counts: DashboardFilterCounts;
  baseName: string;
  /** 검색·브랜드가 걸려 있으면 "전체"가 아니라 결과 수임을 밝힌다 */
  isScoped: boolean;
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
}: DashboardFilterCardsProps) {
  const cards: Array<{ key: DashboardFilterKey; label: string; hint: string; tone: string }> = [
    {
      key: 'all',
      label: isScoped ? '검색 결과' : '전체 상품',
      hint: '활성 상품',
      tone: 'text-gray-900',
    },
    {
      key: 'soldOut',
      label: '품절 채널 있음',
      hint: `가장 최근 수집에서 품절로 확인된 채널이 있음 (${baseName} 포함)`,
      tone: 'text-orange-700',
    },
    {
      key: 'failed',
      label: '수집 실패',
      hint: '가장 최근 수집이 실패한 채널이 있음',
      tone: 'text-purple-700',
    },
    {
      key: 'changed',
      label: '가격 변동',
      hint: '어제 대비 가격이 바뀐 채널이 있음',
      tone: 'text-gray-900',
    },
    {
      key: 'suspect',
      label: 'URL 확인 필요',
      hint: `${withGwa(baseName)} 가격이 ±50% 이상 차이 나는 채널이 있음 — 수량·묶음이 다른 페이지가 등록됐을 가능성`,
      tone: 'text-amber-700',
    },
    {
      key: 'noBaseline',
      label: `${baseName}가 없음`,
      hint: `${baseName} URL이 없거나 수집 이력이 없어 비교 불가`,
      tone: 'text-gray-500',
    },
  ];

  const activeCard = cards.find((c) => c.key === value && c.key !== 'all');

  return (
    <div className="mb-4">
    <div className="grid grid-cols-3 gap-2 lg:grid-cols-6" role="group" aria-label="상품 필터">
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
