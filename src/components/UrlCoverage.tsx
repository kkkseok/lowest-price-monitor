'use client';

import type { ChannelInfo, ChannelUrls } from '@/types/database';
import { useCompany } from '@/components/RoleProvider';

/**
 * 채널 URL 등록 현황 한 줄 요약 — 채널이 30개를 넘어 채널별 배지는 행 높이만 키웠다.
 * 할 일은 "어디가 빠졌나"라서 개수와 빠진 채널 이름만 보여 준다.
 * channels는 화면 노출 채널(기준 채널이 앞에 오도록 정렬된 상태)을 받는다.
 */
export default function UrlCoverage({ urls, channels }: { urls: ChannelUrls; channels: ChannelInfo[] }) {
  const company = useCompany();
  const missing = channels.filter((ch) => !urls[ch.code]).map((ch) => ch.name);
  const has = channels.length - missing.length;
  // JKM 상품은 원래 채널 한두 곳에만 주소가 있다 — 빠진 채널 대신 등록된 채널을 경고색 없이
  if (company === 'jkm') {
    const registered = channels.filter((ch) => urls[ch.code]).map((ch) => ch.name);
    return (
      <span className="flex items-baseline gap-2 min-w-0 text-xs">
        {registered.length === 0 ? (
          <span className="text-red-600">주소 없음</span>
        ) : (
          <span className="truncate text-gray-600" title={registered.join(', ')}>
            {registered.join('·')}
          </span>
        )}
      </span>
    );
  }
  return (
    <span className="flex items-baseline gap-2 min-w-0 text-xs">
      <span className={`shrink-0 tabular-nums font-medium ${has === 0 ? 'text-red-600' : 'text-gray-700'}`}>
        {has}/{channels.length}
      </span>
      {missing.length === 0 ? (
        <span className="text-gray-400">전부 등록</span>
      ) : (
        <span className="truncate text-amber-700" title={`URL 없음: ${missing.join(', ')}`}>
          {missing.join('·')} 없음
        </span>
      )}
    </span>
  );
}
