'use client';

import type { DashboardSortKey } from '@/types/database';
import { withGwa } from '@/lib/korean';

/** 가격·변동 정렬은 모두 비교 기준 채널(baseName) 기준 */
export function sortLabels(baseName: string): Record<DashboardSortKey, string> {
  return {
    default: '최근 등록순',
    spread: `${withGwa(baseName)} 가격 차이 큰 순`,
    drop: `${baseName} 많이 내린 순`,
    rise: `${baseName} 많이 오른 순`,
    price_asc: `${baseName}가 낮은 순`,
    price_desc: `${baseName}가 높은 순`,
    name: '이름순',
  };
}

interface SortSelectProps {
  value: DashboardSortKey;
  onChange: (next: DashboardSortKey) => void;
  baseName: string;
  /** false면 쿠팡 기준 정렬(가격·변동·차이)을 뺀다 — 쿠팡 가격이 있는 상품이 없을 때(JKM) */
  compare?: boolean;
}

export const BASE_SORTS: DashboardSortKey[] = ['spread', 'drop', 'rise', 'price_asc', 'price_desc'];

export default function SortSelect({ value, onChange, baseName, compare = true }: SortSelectProps) {
  const labels = sortLabels(baseName);
  const keys = (Object.keys(labels) as DashboardSortKey[]).filter((k) => compare || !BASE_SORTS.includes(k));
  // 쿠팡 정렬이 주소에 남아 있어도 고를 수 없으면 최근 등록순으로 보인다
  const shown = keys.includes(value) ? value : 'default';
  return (
    <label className="inline-flex items-center gap-1.5 text-xs text-gray-600">
      <span className="sr-only sm:not-sr-only">정렬</span>
      <select
        value={shown}
        onChange={(e) => onChange(e.target.value as DashboardSortKey)}
        className="min-h-8 rounded-md border border-gray-300 bg-white px-2 py-1 text-xs text-gray-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        {keys.map((k) => (
          <option key={k} value={k}>
            {labels[k]}
          </option>
        ))}
      </select>
    </label>
  );
}
