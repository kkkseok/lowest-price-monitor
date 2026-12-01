import { useEffect, useState } from 'react';
import type { Brand } from '@/types/database';

/**
 * 브랜드 전체 목록 (필터 칩 라벨·BrandFilter 목록용) — 화면 목록이 페이지 단위라 별도로 받는다.
 * 실패하면 빈 목록 그대로 둔다: 칩 라벨이 '브랜드'로 보일 뿐 목록·필터 동작에는 영향이 없다.
 */
export function useBrands(): Brand[] {
  const [brands, setBrands] = useState<Brand[]>([]);
  useEffect(() => {
    let cancelled = false;
    fetch('/api/brands')
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled && Array.isArray(data)) setBrands(data as Brand[]);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  return brands;
}
