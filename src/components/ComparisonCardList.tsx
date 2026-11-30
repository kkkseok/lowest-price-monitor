'use client';

import { useState } from 'react';
import Link from 'next/link';
import type { Channel, ChannelInfo, PriceWithChange } from '@/types/database';
import ChannelDetailList from './ChannelDetailList';
import { StatusBadge, BaselineDiff } from './ChannelPriceCell';
import PriceChangeIndicator from './PriceChangeIndicator';
import CollectProductButton from './CollectProductButton';
import { channelColor } from '@/lib/channel-utils';
import {
  baselineShown,
  changePercent,
  channelPrice,
  cheaperThanBaseline,
  shownPrice,
} from '@/lib/price-utils';

interface ComparisonCardListProps {
  data: PriceWithChange[];
  channels: ChannelInfo[];
  baseline: Channel | null;
  collectingIds?: Set<string>;
  globalCollecting?: boolean;
  onCollectProduct?: (id: string) => void;
}

/** 카드에 바로 보이는 비교 채널 수 — 나머지는 펼쳐서 */
const CARD_COMPARE_ROWS = 2;

/**
 * 모바일 카드. 맨 위에 기준가(쿠팡)와 상태, 아래에 비교 채널을 "기준보다 싼 순"으로 몇 줄만.
 * 채널이 많아도 카드 높이가 일정하도록 나머지는 "전체 채널" 펼침으로 보낸다.
 */
export default function ComparisonCardList({
  data,
  channels,
  baseline,
  collectingIds,
  globalCollecting,
  onCollectProduct,
}: ComparisonCardListProps) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const base = channels.find((c) => c.code === baseline) ?? null;

  if (data.length === 0) {
    return <div className="p-12 text-center text-gray-400">표시할 상품이 없습니다.</div>;
  }

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {data.map((item) => {
        const baseCp = channelPrice(item, baseline);
        const baseShownPrice = baselineShown(item, baseline);
        const cheaper = cheaperThanBaseline(item, baseline);
        const isExpanded = expanded.has(item.product_id);
        // 비교 줄: 현재가 있는 채널을 싼 순으로, 그다음 레지스트리 순서
        const compareRows = channels
          .filter((c) => c.code !== baseline && !!item.urls[c.code])
          .map((c) => ({ ch: c, cp: channelPrice(item, c.code) }))
          .sort((a, b) => {
            const pa = a.cp && a.cp.price > 0 ? a.cp.price : Infinity;
            const pb = b.cp && b.cp.price > 0 ? b.cp.price : Infinity;
            return pa - pb || a.ch.sort_order - b.ch.sort_order;
          });
        const hidden = Math.max(0, compareRows.length - CARD_COMPARE_ROWS);

        return (
          <div key={item.product_id} className="rounded-lg border border-gray-200 bg-white p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                {item.brand_name && (
                  <div className="text-[11px] font-semibold text-purple-700">{item.brand_name}</div>
                )}
                <Link
                  href={`/products/${item.product_id}`}
                  className="text-sm font-medium text-gray-900 hover:text-blue-600 leading-snug"
                >
                  {item.product_name}
                </Link>
              </div>
              {onCollectProduct && (
                <CollectProductButton
                  productId={item.product_id}
                  collecting={collectingIds?.has(item.product_id) ?? false}
                  disabled={globalCollecting ?? false}
                  onClick={onCollectProduct}
                  size="sm"
                />
              )}
            </div>

            {/* 기준가 */}
            <div className="mt-2 flex items-end justify-between gap-2 rounded-md bg-gray-50 px-2.5 py-2">
              <div>
                <div className="text-[11px] text-gray-500">{base?.name ?? '기준'} (기준)</div>
                {baseCp && baseCp.status !== 'no_url' ? (
                  <div className="flex items-baseline gap-1.5">
                    <span
                      className={`text-lg font-bold tabular-nums ${
                        baseShownPrice?.stale ? 'text-gray-400' : 'text-gray-900'
                      }`}
                    >
                      {baseShownPrice ? `${baseShownPrice.price.toLocaleString('ko-KR')}원` : '—'}
                    </span>
                    <StatusBadge cp={baseCp} />
                  </div>
                ) : (
                  <span className="text-sm text-gray-400">URL 없음</span>
                )}
              </div>
              <div className="text-right">
                {baseCp && baseCp.price > 0 && baseCp.change !== null && baseCp.change !== 0 && (
                  <PriceChangeIndicator change={baseCp.change} percent={changePercent(baseCp)} />
                )}
                {cheaper.length > 0 && (
                  <div className="mt-0.5 text-xs font-semibold text-blue-700">
                    더 싼 곳 {cheaper.length}
                  </div>
                )}
              </div>
            </div>

            {/* 비교 채널 */}
            {compareRows.length > 0 && (
              <ul className="mt-2 divide-y divide-gray-100">
                {compareRows.slice(0, CARD_COMPARE_ROWS).map(({ ch, cp }) => {
                  const shown = shownPrice(cp);
                  return (
                    <li key={ch.code} className="flex items-center justify-between gap-2 py-1.5 text-sm">
                      <span className="inline-flex items-center gap-1.5 text-gray-700 min-w-0">
                        <span
                          className="w-1.5 h-1.5 rounded-full shrink-0"
                          style={{ backgroundColor: channelColor(channels, ch.code) }}
                          aria-hidden
                        />
                        <span className="truncate">{ch.name}</span>
                      </span>
                      <span className="flex items-center gap-1.5 shrink-0">
                        {cp && <StatusBadge cp={cp} />}
                        <span
                          className={`tabular-nums ${shown?.stale ? 'text-gray-400' : 'text-gray-900'}`}
                        >
                          {shown ? shown.price.toLocaleString('ko-KR') : '—'}
                        </span>
                        {cp && <BaselineDiff cp={cp} base={baseShownPrice} compact />}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}

            <button
              type="button"
              onClick={() =>
                setExpanded((prev) => {
                  const next = new Set(prev);
                  if (next.has(item.product_id)) next.delete(item.product_id);
                  else next.add(item.product_id);
                  return next;
                })
              }
              aria-expanded={isExpanded}
              className="mt-1 w-full min-h-8 text-xs text-gray-500 hover:text-gray-800"
            >
              {isExpanded ? '접기 ▲' : hidden > 0 ? `채널 ${hidden}곳 더 · 상세 ▼` : '전체 채널 상세 ▼'}
            </button>
            {isExpanded && (
              <div className="mt-1">
                <ChannelDetailList item={item} channels={channels} baseline={baseline} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
