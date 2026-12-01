'use client';

import type { Channel, ChannelInfo, PriceWithChange } from '@/types/database';
import { StatusBadge, BaselineDiff } from './ChannelPriceCell';
import { channelColor } from '@/lib/channel-utils';
import { failureHint } from '@/lib/failure-cause';
import { baselineShown, channelPrice, shortDate, shownPrice } from '@/lib/price-utils';

interface ChannelDetailListProps {
  item: PriceWithChange;
  channels: ChannelInfo[];
  baseline: Channel | null;
}

function formatCollectedAt(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/**
 * 한 상품의 전체 채널 — 표 펼침·모바일 카드 펼침 공용.
 * 순서: 기준 채널 → 현재가 있는 채널(싼 순) → 가격 없는 채널 → URL 미등록.
 */
export default function ChannelDetailList({ item, channels, baseline }: ChannelDetailListProps) {
  const base = baselineShown(item, baseline);
  const rank = (code: Channel): [number, number] => {
    const cp = channelPrice(item, code);
    if (code === baseline) return [0, 0];
    if (!cp || cp.status === 'no_url') return [3, 0];
    if (cp.price > 0) return [1, cp.price];
    return [2, 0];
  };
  const ordered = [...channels].sort((a, b) => {
    const [ra, pa] = rank(a.code);
    const [rb, pb] = rank(b.code);
    return ra - rb || pa - pb || a.sort_order - b.sort_order;
  });

  return (
    <div className="rounded-md border border-gray-200 bg-white overflow-hidden">
      <table className="min-w-full text-xs">
        <thead className="bg-gray-50 text-gray-500">
          <tr>
            <th className="px-3 py-1.5 text-left font-medium">채널</th>
            <th className="px-3 py-1.5 text-right font-medium">가격</th>
            <th className="px-3 py-1.5 text-right font-medium">기준 대비</th>
            <th className="px-3 py-1.5 text-left font-medium">상태</th>
            <th className="px-3 py-1.5 text-left font-medium hidden sm:table-cell">판매처</th>
            <th className="px-3 py-1.5 text-left font-medium hidden sm:table-cell">수집</th>
          </tr>
        </thead>
        <tbody>
          {ordered.map((ch) => {
            const cp = channelPrice(item, ch.code);
            const url = item.urls[ch.code];
            const shown = shownPrice(cp);
            const isBase = ch.code === baseline;
            return (
              <tr key={ch.code} className="border-t border-gray-100">
                <td className="px-3 py-1.5 whitespace-nowrap">
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="w-1.5 h-1.5 rounded-full"
                      style={{ backgroundColor: channelColor(channels, ch.code) }}
                      aria-hidden
                    />
                    {url ? (
                      <a
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-gray-800 hover:text-blue-600 hover:underline"
                        title={`${ch.name} 페이지 열기`}
                      >
                        {ch.name} <span aria-hidden="true">↗</span>
                        <span className="sr-only">(새 탭)</span>
                      </a>
                    ) : (
                      <span className="text-gray-400">{ch.name}</span>
                    )}
                    {isBase && <span className="text-[11px] text-gray-400">기준</span>}
                  </span>
                </td>
                <td
                  className={`px-3 py-1.5 text-right tabular-nums ${
                    shown?.stale ? 'text-gray-400' : 'text-gray-900 font-medium'
                  }`}
                >
                  {shown ? `${shown.price.toLocaleString('ko-KR')}원` : '—'}
                </td>
                <td className="px-3 py-1.5 text-right">
                  {!isBase && cp ? <BaselineDiff cp={cp} base={base} /> : null}
                </td>
                <td className="px-3 py-1.5">
                  {cp ? <StatusBadge cp={cp} /> : null}
                  {/* 사용자 말로 된 이유를 글로 — 수집기 원문은 개발용이라 마우스를 올렸을 때만 */}
                  {(cp?.status === 'failed' || cp?.status === 'sold_out') && cp.failure_message && (
                    <p
                      className="mt-0.5 max-w-[280px] text-[11px] leading-snug text-gray-600 break-words"
                      title={`수집 기록: ${cp.failure_message}`}
                    >
                      {failureHint(cp.failure_message)}
                    </p>
                  )}
                </td>
                {/* 지난 가격이면 그 가격을 판 판매처·날짜 — 가격과 판매처가 엇갈리지 않게 같은 출처에서 */}
                {(() => {
                  const store = shown?.stale ? cp?.last_known?.store_name : cp?.store_name;
                  const when = shown?.stale
                    ? cp?.last_known && shortDate(cp.last_known.date)
                    : formatCollectedAt(cp?.collected_at);
                  return (
                    <>
                      <td className="px-3 py-1.5 text-gray-600 hidden sm:table-cell max-w-[160px] truncate" title={store ?? undefined}>
                        {store ?? ''}
                      </td>
                      <td className="px-3 py-1.5 text-gray-400 hidden sm:table-cell whitespace-nowrap tabular-nums">
                        {when ?? ''}
                      </td>
                    </>
                  );
                })()}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
