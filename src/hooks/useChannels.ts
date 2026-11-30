import { useState, useEffect, useCallback, useRef } from 'react';
import type { ChannelInfo, ChannelsResponse } from '@/types/database';

const CACHE_TTL_MS = 60_000;

let cache: ChannelInfo[] | null = null;
let cachedAt = 0;
let inflight: Promise<ChannelInfo[]> | null = null;

async function fetchChannels(): Promise<ChannelInfo[]> {
  const res = await fetch('/api/channels');
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || '채널 목록을 불러오지 못했습니다.');
  return (body as ChannelsResponse).channels;
}

function load(force: boolean): Promise<ChannelInfo[]> | null {
  if (!force && cache && Date.now() - cachedAt < CACHE_TTL_MS) return null;
  if (!inflight) {
    inflight = fetchChannels()
      .then((next) => {
        cache = next;
        cachedAt = Date.now();
        return next;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

/** 새 채널 등록 직후 다른 화면이 옛 목록을 쓰지 않게 */
export function primeChannels(next: ChannelInfo[]): void {
  cache = next;
  cachedAt = Date.now();
}

/**
 * 채널 레지스트리 훅 (숨김 포함) — 상품 폼·관리·상세가 같은 목록을 공유하도록 모듈 캐시.
 * 대시보드는 응답에 channels가 들어 있어 이 훅을 쓰지 않는다.
 */
export function useChannels() {
  const [channels, setChannels] = useState<ChannelInfo[] | null>(cache);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  const subscribe = useCallback((p: Promise<ChannelInfo[]> | null) => {
    p?.then(
      (next) => {
        if (!mountedRef.current) return;
        setChannels(next);
        setError(null);
      },
      (err: unknown) => {
        if (!mountedRef.current) return;
        setError(err instanceof Error ? err.message : '알 수 없는 오류');
      }
    );
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    subscribe(load(false));
    return () => {
      mountedRef.current = false;
    };
  }, [subscribe]);

  const refetch = useCallback(() => subscribe(load(true)), [subscribe]);

  return { channels, error, refetch };
}
