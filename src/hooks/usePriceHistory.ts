import { useEffect, useState } from 'react';
import type { PricePoint } from '@/types/database';

interface UsePriceHistoryOptions {
  startDate?: string;
}

interface Loaded {
  key: string;
  data: PricePoint[];
  error: string | null;
}

/**
 * 상품의 가격 이력을 조회한다. 기간이 바뀌면 다시 불러온다.
 * 로딩 여부는 "마지막으로 받은 응답이 지금 요청의 것인가"로 계산한다 — effect 안에서 바로
 * setState하지 않고, 늦게 온 예전 기간 응답이 새 기간 화면을 덮어쓰지도 않는다.
 */
export function usePriceHistory(productId: string, options: UsePriceHistoryOptions = {}) {
  const params = new URLSearchParams({ product_id: productId });
  if (options.startDate) params.set('start_date', options.startDate);
  const key = params.toString();
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/prices?${key}`, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.error || '가격 기록을 불러오지 못했어요.');
        }
        return (await res.json()) as PricePoint[];
      })
      .then(
        (data) => setLoaded({ key, data, error: null }),
        (err: unknown) => {
          if (controller.signal.aborted) return;
          setLoaded({ key, data: [], error: err instanceof Error ? err.message : '알 수 없는 오류' });
        }
      );
    return () => controller.abort();
  }, [key]);

  const current = loaded?.key === key ? loaded : null;
  return { data: current?.data ?? [], loading: current === null, error: current?.error ?? null };
}
