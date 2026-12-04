import { useCallback, useEffect, useRef, useState } from 'react';

const DEFAULT_TTL_MS = 30_000;

interface CacheEntry<T> {
  data: T | null;
  cachedAt: number;
  inflight: Promise<T> | null;
}

export interface QueryCache<T> {
  entries: Map<string, CacheEntry<T>>;
  fetcher: (key: string) => Promise<T>;
  ttlMs: number;
}

/**
 * 쿼리 직렬화 키별 SWR 캐시. 모듈 단위로 하나씩 만들어 화면 재진입 시
 * stale 결과를 즉시 보이고 백그라운드에서 갱신한다.
 */
export function createQueryCache<T>(
  fetcher: (key: string) => Promise<T>,
  ttlMs = DEFAULT_TTL_MS
): QueryCache<T> {
  return { entries: new Map(), fetcher, ttlMs };
}

function getEntry<T>(cache: QueryCache<T>, key: string): CacheEntry<T> {
  let entry = cache.entries.get(key);
  if (!entry) {
    entry = { data: null, cachedAt: 0, inflight: null };
    cache.entries.set(key, entry);
  }
  return entry;
}

/**
 * 새 요청을 시작해 entry의 대표 요청으로 삼는다. 더 늦게 시작한 요청이 있으면
 * 먼저 시작한 요청의 응답은 캐시에 쓰지 않는다 — 뮤테이션 전 응답이 뒤늦게 덮어쓰는 것 방지.
 */
function startFetch<T>(cache: QueryCache<T>, key: string): Promise<T> {
  const entry = getEntry(cache, key);
  const request: Promise<T> = cache
    .fetcher(key)
    .then((next) => {
      if (entry.inflight === request) {
        entry.data = next;
        entry.cachedAt = Date.now();
      }
      return next;
    })
    .finally(() => {
      if (entry.inflight === request) entry.inflight = null;
    });
  entry.inflight = request;
  return request;
}

/**
 * 키 기반 캐시 조회 훅.
 * 마지막으로 시작한 조회의 응답만 화면에 반영한다. 키가 바뀐 뒤 도착한 이전 키의 응답
 * (느린 검색 결과가 검색어를 지운 뒤 도착하는 경우 등)은 버린다.
 */
/** 다른 화면에서 데이터를 바꾼 뒤 — 이 캐시의 모든 키를 오래된 것으로 표시해 다음 진입 때 새로 받게 한다 */
export function invalidateQueryCache<T>(cache: QueryCache<T>) {
  for (const entry of cache.entries.values()) entry.cachedAt = 0;
}

export function useCachedQuery<T>(cache: QueryCache<T>, key: string) {
  const initialEntry = getEntry(cache, key);
  const [data, setData] = useState<T | null>(initialEntry.data);
  const [loading, setLoading] = useState(initialEntry.cachedAt === 0);
  const [error, setError] = useState<string | null>(null);

  // 키가 바뀌면 그 키의 캐시를 즉시 보인다 — effect가 아닌 렌더 중 보정 패턴
  const [shownKey, setShownKey] = useState(key);
  if (shownKey !== key) {
    setShownKey(key);
    const entry = getEntry(cache, key);
    if (entry.cachedAt > 0 && entry.data) {
      setData(entry.data);
      setLoading(false);
    } else {
      setLoading(true);
    }
  }

  // 조회마다 증가하는 토큰 — 응답 시점에 최신 토큰이 아니면 버린다. 언마운트·키 변경 시에도 증가
  const tokenRef = useRef({ latest: 0 });

  const revalidate = useCallback(
    (force: boolean): Promise<void> => {
      const tokens = tokenRef.current;
      const token = ++tokens.latest;
      const entry = getEntry(cache, key);
      if (!force && entry.cachedAt > 0 && Date.now() - entry.cachedAt < cache.ttlMs) {
        return Promise.resolve();
      }
      // 강제 조회는 진행 중인 요청을 재사용하지 않는다 — 뮤테이션 전에 시작된 요청일 수 있다
      const request = !force && entry.inflight ? entry.inflight : startFetch(cache, key);
      return request.then(
        (next) => {
          if (token !== tokens.latest) return;
          setData(next);
          setError(null);
          setLoading(false);
        },
        (err: unknown) => {
          if (token !== tokens.latest) return;
          setError(err instanceof Error ? err.message : '알 수 없는 오류');
          setLoading(false);
        }
      );
    },
    [cache, key]
  );

  useEffect(() => {
    const tokens = tokenRef.current;
    revalidate(false);
    return () => {
      tokens.latest++;
    };
  }, [revalidate]);

  // 뮤테이션 후 — 모든 키 캐시를 무효화해 다른 페이지·필터 조합도 다음 진입 시 갱신하고, 현재 키는 새로 받는다
  const refetch = useCallback(() => {
    for (const entry of cache.entries.values()) entry.cachedAt = 0;
    setLoading(getEntry(cache, key).data === null);
    return revalidate(true);
  }, [cache, key, revalidate]);

  return { data, loading, error, refetch };
}
