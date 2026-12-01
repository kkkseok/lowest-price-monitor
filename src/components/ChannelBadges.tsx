import type { ChannelInfo, ChannelUrls } from '@/types/database';
import { channelColor } from '@/lib/channel-utils';

/** 배지 한 칸에 들어갈 약자 — 한글은 첫 글자, 영숫자로 시작하면 앞 두 글자 ("11번가" → "11") */
function shortName(name: string): string {
  const m = name.match(/^[0-9A-Za-z]{1,2}/);
  return m ? m[0].toUpperCase() : name.slice(0, 1);
}

/**
 * 채널 URL 등록 여부 — 색 점만으로는 어느 점이 어느 채널인지 범례 없이 알 수 없어
 * 채널 약자를 넣고, 미등록은 회색 취소선으로 색 없이도 구분되게 한다.
 * channels는 화면 노출 채널(정렬된 상태)을 받는다.
 */
export default function ChannelBadges({
  urls,
  channels,
}: {
  urls: ChannelUrls;
  channels: ChannelInfo[];
}) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {channels.map((ch) => {
        const has = !!urls[ch.code];
        return (
          <span
            key={ch.code}
            title={`${ch.name} ${has ? 'URL 있음' : 'URL 없음'}`}
            className={`inline-flex items-center justify-center min-w-5 h-5 px-0.5 rounded text-[11px] font-bold ${
              has ? 'text-white' : 'bg-gray-100 text-gray-400 line-through'
            }`}
            style={has ? { backgroundColor: channelColor(channels, ch.code) } : undefined}
          >
            {/* role 없는 span의 aria-label은 무시되기 쉬워 읽을 문장을 sr-only로 둔다 */}
            <span aria-hidden="true">{shortName(ch.name)}</span>
            <span className="sr-only">
              {ch.name} {has ? 'URL 있음' : 'URL 없음'}
            </span>
          </span>
        );
      })}
    </span>
  );
}
