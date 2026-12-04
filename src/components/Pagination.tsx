'use client';

import { useState } from 'react';

interface PaginationProps {
  page: number;
  totalPages: number;
  totalItems: number;
  onChange: (page: number) => void;
  /** 상단 배치용 — 총 개수 문구를 생략해 한 줄로 */
  compact?: boolean;
  /** 표 위 막대용 — 왼쪽에 'N개 중 a–b', 오른쪽에 이동 버튼. 숫자가 바뀌어도 버튼이 움직이지 않게 */
  bar?: { pageSize: number; extra?: React.ReactNode };
}

/**
 * 이전/다음 + 쪽 번호 직접 입력. 30쪽이 넘는 목록에서 이전/다음만으로는 원하는 쪽까지 갈 수 없다.
 */
export default function Pagination({
  page,
  totalPages,
  totalItems,
  onChange,
  compact = false,
  bar,
}: PaginationProps) {
  const [draft, setDraft] = useState<string | null>(null);
  if (bar) {
    const from = totalItems === 0 ? 0 : (page - 1) * bar.pageSize + 1;
    const to = Math.min(totalItems, page * bar.pageSize);
    return (
      <div className="flex items-center justify-between gap-3 px-3 py-2 border-b border-gray-200 text-sm text-gray-600">
        <span className="tabular-nums">
          {totalItems.toLocaleString('ko-KR')}개 중 {from.toLocaleString('ko-KR')}–{to.toLocaleString('ko-KR')}
        </span>
        <div className="flex items-center gap-3">
          {bar.extra}
          {totalPages > 1 && <Pagination page={page} totalPages={totalPages} totalItems={totalItems} onChange={onChange} compact />}
        </div>
      </div>
    );
  }
  if (totalPages <= 1) return null;

  const go = (p: number) => onChange(Math.min(totalPages, Math.max(1, p)));
  const commitDraft = () => {
    if (draft === null) return;
    const n = parseInt(draft, 10);
    setDraft(null);
    if (Number.isFinite(n)) go(n);
  };

  const btn =
    'min-h-8 px-3 py-1 border border-gray-300 rounded bg-white text-gray-700 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed';

  return (
    <nav
      aria-label="페이지 이동"
      className="flex items-center justify-center gap-2 text-sm text-gray-600"
    >
      <button type="button" className={btn} onClick={() => go(page - 1)} disabled={page <= 1}>
        ← 이전
      </button>
      <span className="inline-flex items-center gap-1 tabular-nums">
        <input
          type="number"
          min={1}
          max={totalPages}
          value={draft ?? String(page)}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitDraft}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitDraft();
          }}
          aria-label="쪽 번호"
          className="w-14 min-h-8 px-1.5 py-1 text-center border border-gray-300 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        />
        <span className="inline-block min-w-[4.5ch]">/ {totalPages}쪽</span>
        {!compact && (
          <span className="ml-1 text-gray-400">(총 {totalItems.toLocaleString('ko-KR')}개)</span>
        )}
      </span>
      <button
        type="button"
        className={btn}
        onClick={() => go(page + 1)}
        disabled={page >= totalPages}
      >
        다음 →
      </button>
    </nav>
  );
}
