'use client';

import { useState } from 'react';
import type { Channel, ChannelInfo, PriceWithChange } from '@/types/database';
import { StatusBadge, BaselineDiff } from './ChannelPriceCell';
import { classifyFailure, failureHint } from '@/lib/failure-cause';
import { useIsDeveloper } from '@/components/RoleProvider';
import { baselineShown, channelPrice, shortDate, shownPrice } from '@/lib/price-utils';

interface ChannelDetailListProps {
  item: PriceWithChange;
  channels: ChannelInfo[];
  baseline: Channel | null;
  /** 이 상태의 채널만 (위 요약의 품절·수집 실패를 눌렀을 때). 실패는 건너뜀 제외 */
  only?: 'sold_out' | 'failed' | null;
}

function formatCollectedAt(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/**
 * 한 상품의 전체 채널 — 가격 상세의 중심 표.
 * 순서: 기준 채널 → 현재가 있는 채널(싼 순 = 쿠팡 대비 차액 작은 순) → 가격 없는 채널 → URL 미등록.
 */
export default function ChannelDetailList({ item, channels, baseline, only }: ChannelDetailListProps) {
  const base = baselineShown(item, baseline);
  const isDeveloper = useIsDeveloper();
  const baseName = channels.find((c) => c.code === baseline)?.name ?? '기준';
  const rank = (code: Channel): [number, number] => {
    const cp = channelPrice(item, code);
    if (code === baseline) return [0, 0];
    if (!cp || cp.status === 'no_url') return [3, 0];
    if (cp.price > 0) return [1, cp.price];
    return [2, 0];
  };
  const sorted = [...channels].sort((a, b) => {
    const [ra, pa] = rank(a.code);
    const [rb, pb] = rank(b.code);
    return ra - rb || pa - pb || a.sort_order - b.sort_order;
  });
  // 주소 없는 채널은 접어 둔다 — 상품마다 등록 채널이 몇 곳뿐이면(JKM) 빈 줄이 표를 덮는다
  const [showNoUrl, setShowNoUrl] = useState(false);
  // 기준 채널(쿠팡)도 주소가 없으면 같이 접는다 — 위 요약에 이미 '등록되지 않은 상품'이라고 나온다
  const isNoUrl = (code: Channel) => {
    const cp = channelPrice(item, code);
    return !cp || cp.status === 'no_url';
  };
  const noUrl = sorted.filter((ch) => isNoUrl(ch.code));
  const matchesOnly = (code: Channel) => {
    const cp = channelPrice(item, code);
    if (only === 'sold_out') return cp?.status === 'sold_out';
    if (only === 'failed') return cp?.status === 'failed' && classifyFailure(cp.failure_message ?? '') !== 'skipped';
    return true;
  };
  const ordered = only
    ? sorted.filter((ch) => matchesOnly(ch.code))
    : showNoUrl
      ? sorted
      : sorted.filter((ch) => !noUrl.includes(ch));
  // 기준가가 없으면 차액 열은 전부 빈칸 — 열째로 뺀다
  const showDiff = !!base;

  return (
    <div className="rounded-md border border-gray-200 bg-white overflow-hidden">
      <table className="min-w-full text-xs">
        <thead className="bg-gray-50 text-gray-500">
          <tr>
            <th className="px-3 py-1.5 text-left font-medium">채널</th>
            <th className="px-3 py-1.5 text-right font-medium">가격</th>
            {showDiff && (
              <th className="px-3 py-1.5 text-right font-medium">
                {baseName} 대비{base?.stale ? ' (지난 가격)' : ''}
              </th>
            )}
            <th className="px-3 py-1.5 text-left font-medium">상태</th>
            <th className="px-3 py-1.5 text-left font-medium hidden sm:table-cell">수집</th>
          </tr>
        </thead>
        <tbody>
          {ordered.map((ch) => {
            const cp = channelPrice(item, ch.code);
            const url = item.urls[ch.code];
            const shown = shownPrice(cp);
            const isBase = ch.code === baseline;
            // 지난 가격이면 그 가격의 날짜
            const when = shown?.stale ? shown.date && shortDate(shown.date) : formatCollectedAt(cp?.collected_at);
            return (
              <tr key={ch.code} className="border-t border-gray-100">
                <td className="px-3 py-1.5 whitespace-nowrap">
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
                  {isBase && <span className="ml-1 text-[11px] text-blue-600">기준</span>}
                </td>
                <td
                  className={`px-3 py-1.5 text-right tabular-nums ${
                    shown?.stale ? 'text-gray-400' : 'text-gray-900 font-medium'
                  }`}
                >
                  {shown ? `${shown.price.toLocaleString('ko-KR')}원` : '—'}
                </td>
                {showDiff && (
                  <td className="px-3 py-1.5 text-right">
                    {!isBase && cp ? <BaselineDiff cp={cp} base={base} baseName={baseName} /> : null}
                  </td>
                )}
                <td className="px-3 py-1.5">
                  {cp ? <StatusBadge cp={cp} /> : null}
                  {/* 사용자 말로 된 이유를 글로 — 수집기 원문은 개발용이라 마우스를 올렸을 때만 */}
                  {/* 건너뜀은 배지와 마우스 설명으로 충분하다 — 같은 긴 설명이 줄마다 반복되지 않게 */}
                  {(cp?.status === 'failed' || cp?.status === 'sold_out') &&
                    cp.failure_message &&
                    classifyFailure(cp.failure_message) !== 'skipped' && (
                    <p
                      className="mt-0.5 max-w-[280px] text-[11px] leading-snug text-gray-600 break-words"
                      title={isDeveloper ? `수집 기록: ${cp.failure_message}` : undefined}
                    >
                      {failureHint(cp.failure_message)}
                    </p>
                  )}
                </td>
                <td className="px-3 py-1.5 text-gray-400 hidden sm:table-cell whitespace-nowrap tabular-nums">
                  {when ?? ''}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {noUrl.length > 0 && !only && (
        <button
          type="button"
          onClick={() => setShowNoUrl((v) => !v)}
          aria-expanded={showNoUrl}
          className="w-full border-t border-gray-100 px-3 py-2 text-left text-xs text-gray-600 hover:bg-gray-50"
        >
          {showNoUrl ? '주소 없는 채널 접기' : `주소 없는 채널 ${noUrl.length}곳 보기`}
        </button>
      )}
    </div>
  );
}
