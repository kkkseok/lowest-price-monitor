'use client';

interface ChipItem {
  /** 화면 표시 라벨 (예: "검색: 락앤락", "브랜드: PB") */
  label: string;
  /** 이 칩의 X 버튼이 호출하는 단일 해제 핸들러 — 미지정이면 X 없이 표시 */
  onRemove?: () => void;
  /** 시각 구분용 톤 */
  tone?: 'search' | 'filter' | 'brand';
}

interface Props {
  items: ChipItem[];
  onClearAll?: () => void;
  /** 매치된 항목 수 (선택). N건 일치 같은 카운트 표기 */
  matchedCount?: number;
  totalCount?: number;
}

const TONE_CLASS: Record<NonNullable<ChipItem['tone']>, string> = {
  search: 'bg-blue-50 border-blue-200 text-blue-800',
  filter: 'bg-amber-50 border-amber-200 text-amber-800',
  brand: 'bg-purple-50 border-purple-200 text-purple-800',
};

/**
 * 현재 적용된 필터를 한눈에 보여주는 칩 바.
 * items가 0개면 렌더하지 않는다(노이즈 방지).
 */
export default function ActiveFilterChips({
  items,
  onClearAll,
  matchedCount,
  totalCount,
}: Props) {
  const countText =
    typeof matchedCount === 'number' && typeof totalCount === 'number'
      ? `${matchedCount.toLocaleString('ko-KR')}/${totalCount.toLocaleString('ko-KR')}건`
      : '';

  // live region은 칩이 0개일 때도 남겨 둔다 — 언마운트됐다 다시 생기면 첫 변경이 읽히지 않는다.
  // 읽어 줄 것은 결과 건수뿐이라 그 문장만 담는다(칩·버튼까지 담으면 매번 길게 읽힌다).
  if (items.length === 0) {
    return <span role="status" className="sr-only" />;
  }

  return (
    <div
      className="flex flex-wrap items-center gap-1.5 px-2 py-1.5 rounded-md bg-gray-50 border border-gray-200 mb-3"
      aria-label="현재 적용된 필터"
      role="group"
    >
      <span className="text-[11px] text-gray-500 font-medium">적용 중:</span>
      {items.map((item, idx) => {
        const tone = TONE_CLASS[item.tone ?? 'filter'];
        return (
          <span
            key={`${item.label}-${idx}`}
            className={`inline-flex items-center gap-0.5 text-[11px] pl-1.5 rounded-full border ${tone}`}
          >
            {item.label}
            {item.onRemove && (
              <button
                type="button"
                onClick={item.onRemove}
                aria-label={`${item.label} 해제`}
                // 보이는 크기는 작게 두되 터치 대상은 24px — 손가락으로 누를 수 있게
                className="text-current/70 hover:text-current focus:outline-none focus-visible:ring-1 focus-visible:ring-current rounded-full w-6 h-6 -my-1 inline-flex items-center justify-center leading-none"
              >
                <span aria-hidden="true">×</span>
              </button>
            )}
          </span>
        );
      })}
      {countText && (
        <span role="status" className="text-[11px] text-gray-500 ml-1 tabular-nums">
          {countText}
        </span>
      )}
      {onClearAll && (
        <button
          type="button"
          onClick={onClearAll}
          className="ml-auto text-[11px] text-blue-600 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
        >
          모두 초기화
        </button>
      )}
    </div>
  );
}
