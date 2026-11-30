'use client';

import { Fragment, useState } from 'react';
import Link from 'next/link';
import type { Channel, ChannelInfo, DashboardSortKey, PriceWithChange } from '@/types/database';
import ChannelPriceCell from './ChannelPriceCell';
import ChannelDetailList from './ChannelDetailList';
import PriceChangeIndicator from './PriceChangeIndicator';
import Sparkline from './Sparkline';
import CollectProductButton from './CollectProductButton';
import { channelColor } from '@/lib/channel-utils';
import {
  baselineShown,
  changePercent,
  channelPrice,
  cheaperSummary,
  cheaperThanBaseline,
} from '@/lib/price-utils';
import { splitColumns } from '@/lib/dashboard-columns';

interface ComparisonTableProps {
  data: PriceWithChange[];
  channels: ChannelInfo[];
  baseline: Channel | null;
  sparklineMap?: Record<string, number[]>;
  collectingIds?: Set<string>;
  globalCollecting?: boolean;
  onCollectProduct?: (id: string) => void;
  /** 서버 정렬 상태 — data는 이미 이 순서로 정렬돼 온다 */
  sort: DashboardSortKey;
  onSortChange: (next: DashboardSortKey) => void;
}

/**
 * 비교 기준 채널(쿠팡) 중심 표.
 * 열은 기준가 → 우선 채널(네이버) → 나머지는 "기타" 한 열로 접는다. 채널이 늘어도 열 수가 고정돼
 * 한눈에 읽히고, 전체 채널은 행을 펼쳐서 본다.
 */
export default function ComparisonTable({
  data,
  channels,
  baseline,
  sparklineMap,
  collectingIds,
  globalCollecting,
  onCollectProduct,
  sort,
  onSortChange,
}: ComparisonTableProps) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const { base, inline, overflow } = splitColumns(channels, baseline);
  const baseName = base?.name ?? '기준';

  const toggleRow = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  if (data.length === 0) {
    return <div className="p-12 text-center text-gray-400">표시할 상품이 없습니다.</div>;
  }

  // 펼침 행 colSpan: 토글 + 상품 + 기준 + inline + (기타) + 싼 곳 + 추이 + 수집
  const colCount = 3 + inline.length + (overflow.length > 0 ? 1 : 0) + 3;

  return (
    <div className="overflow-x-auto">
      <table className="min-w-full border-collapse text-sm">
        <thead>
          <tr className="bg-gray-50 border-b border-gray-200 text-xs text-gray-600">
            <th className="w-8 px-2 py-2.5" aria-label="펼치기" />
            <SortableHeader
              label="상품"
              active={sort === 'name'}
              dir="asc"
              onClick={() => onSortChange(sort === 'name' ? 'default' : 'name')}
              align="left"
            />
            {base && (
              <SortableHeader
                label={`${baseName} (기준)`}
                dot={channelColor(channels, base.code)}
                active={sort === 'price_asc' || sort === 'price_desc'}
                dir={sort === 'price_desc' ? 'desc' : 'asc'}
                onClick={() => onSortChange(sort === 'price_asc' ? 'price_desc' : 'price_asc')}
                align="right"
              />
            )}
            {inline.map((ch) => (
              <th key={ch.code} scope="col" className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">
                <ChannelLabel name={ch.name} color={channelColor(channels, ch.code)} />
              </th>
            ))}
            {overflow.length > 0 && (
              <th scope="col" className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">
                기타 {overflow.length}곳 최저
              </th>
            )}
            <SortableHeader
              label={`${baseName}보다 싼 곳`}
              active={sort === 'gap'}
              dir="asc"
              onClick={() => onSortChange(sort === 'gap' ? 'default' : 'gap')}
              align="center"
            />
            <th scope="col" className="hidden xl:table-cell px-3 py-2.5 text-center font-semibold whitespace-nowrap">
              {baseName} 7일
            </th>
            <th scope="col" className="px-2 py-2.5 text-center font-semibold w-12">
              수집
            </th>
          </tr>
        </thead>
        <tbody>
          {data.map((item) => {
            const isExpanded = expanded.has(item.product_id);
            const baseCp = channelPrice(item, base?.code ?? null);
            const baseShown = baselineShown(item, base?.code ?? null);
            const cheaper = cheaperThanBaseline(item, base?.code ?? null);
            const overflowBest = overflow
              .map((ch) => channelPrice(item, ch.code))
              .filter((cp): cp is NonNullable<typeof cp> => !!cp && cp.price > 0)
              .sort((a, b) => a.price - b.price)[0];
            const overflowWithUrl = overflow.filter((ch) => !!item.urls[ch.code]).length;

            return (
              <Fragment key={item.product_id}>
                <tr
                  className={`border-b border-gray-100 hover:bg-gray-50 ${
                    isExpanded ? 'bg-gray-50' : ''
                  }`}
                >
                  <td className="px-2 py-2 align-top">
                    <button
                      type="button"
                      onClick={() => toggleRow(item.product_id)}
                      aria-expanded={isExpanded}
                      aria-label={isExpanded ? '채널 목록 접기' : '전체 채널 보기'}
                      className="w-7 h-7 inline-flex items-center justify-center rounded text-gray-400 hover:text-gray-700 hover:bg-gray-100"
                    >
                      <span className={`transition-transform ${isExpanded ? 'rotate-90' : ''}`}>▶</span>
                    </button>
                  </td>
                  <td className="px-3 py-2 align-top min-w-[220px] max-w-[360px]">
                    {item.brand_name && (
                      <div className="text-[11px] font-semibold text-purple-700">{item.brand_name}</div>
                    )}
                    <Link
                      href={`/products/${item.product_id}`}
                      className="text-gray-900 hover:text-blue-600 hover:underline leading-snug"
                    >
                      {item.product_name}
                    </Link>
                  </td>
                  {base && (
                    <td className="px-3 py-2 align-top text-right">
                      <ChannelPriceCell cp={baseCp} base={null} />
                      {baseCp && baseCp.price > 0 && baseCp.change !== null && baseCp.change !== 0 && (
                        <div className="mt-0.5">
                          <PriceChangeIndicator change={baseCp.change} percent={changePercent(baseCp)} />
                        </div>
                      )}
                    </td>
                  )}
                  {inline.map((ch) => (
                    <td key={ch.code} className="px-3 py-2 align-top text-right">
                      <ChannelPriceCell cp={channelPrice(item, ch.code)} base={baseShown} />
                    </td>
                  ))}
                  {overflow.length > 0 && (
                    <td className="px-3 py-2 align-top text-right">
                      {overflowBest ? (
                        <div className="flex flex-col items-end gap-0.5">
                          <span className="text-[11px] text-gray-500">
                            <ChannelLabel
                              name={channels.find((c) => c.code === overflowBest.channel)?.name ?? overflowBest.channel}
                              color={channelColor(channels, overflowBest.channel)}
                            />
                          </span>
                          <ChannelPriceCell cp={overflowBest} base={baseShown} />
                        </div>
                      ) : (
                        <span
                          className="text-xs text-gray-300"
                          title={overflowWithUrl > 0 ? '등록된 채널에 현재가가 없습니다' : '등록된 URL 없음'}
                        >
                          {overflowWithUrl > 0 ? `${overflowWithUrl}곳 가격 없음` : '—'}
                        </span>
                      )}
                    </td>
                  )}
                  <td className="px-3 py-2 align-top text-center">
                    {cheaper.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => toggleRow(item.product_id)}
                        className="inline-flex items-center rounded-full bg-blue-50 border border-blue-200 px-2 py-0.5 text-xs font-semibold text-blue-700 hover:bg-blue-100"
                        title={cheaper
                          .map((cp) => channels.find((c) => c.code === cp.channel)?.name ?? cp.channel)
                          .join(', ')}
                      >
                        {cheaper.length}곳
                      </button>
                    ) : (
                      <CheaperEmpty kind={cheaperSummary(item, base?.code ?? null).kind} baseName={baseName} />
                    )}
                  </td>
                  <td className="hidden xl:table-cell px-3 py-2 align-top">
                    <div className="flex justify-center">
                      <Sparkline values={sparklineMap?.[item.product_id] ?? []} width={70} height={24} />
                    </div>
                  </td>
                  <td className="px-2 py-2 align-top text-center">
                    {onCollectProduct && (
                      <CollectProductButton
                        productId={item.product_id}
                        collecting={collectingIds?.has(item.product_id) ?? false}
                        disabled={globalCollecting ?? false}
                        onClick={onCollectProduct}
                        size="sm"
                      />
                    )}
                  </td>
                </tr>
                {isExpanded && (
                  <tr className="border-b border-gray-200 bg-gray-50">
                    <td />
                    <td colSpan={colCount - 1} className="px-3 pb-3 pt-0">
                      <ChannelDetailList item={item} channels={channels} baseline={base?.code ?? null} />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** 싼 곳 0곳일 때 — "없음"은 현재가끼리 비교한 결과일 때만 쓴다 */
function CheaperEmpty({ kind, baseName }: { kind: string; baseName: string }) {
  if (kind === 'none') return <span className="text-xs text-gray-400">없음</span>;
  const [label, title] =
    kind === 'no_baseline'
      ? ['비교 불가', `${baseName} 가격이 없습니다`]
      : ['현재가 없음', '비교할 채널에 오늘·어제 수집가가 없습니다 (지난 가격끼리는 비교하지 않음)'];
  return (
    <span className="text-xs text-gray-300" title={title}>
      {label}
    </span>
  );
}

function ChannelLabel({ name, color }: { name: string; color: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: color }} aria-hidden />
      {name}
    </span>
  );
}

function SortableHeader({
  label,
  active,
  dir,
  onClick,
  align,
  dot,
}: {
  label: string;
  active: boolean;
  dir: 'asc' | 'desc';
  onClick: () => void;
  align: 'left' | 'right' | 'center';
  dot?: string;
}) {
  const justify = align === 'left' ? 'justify-start' : align === 'right' ? 'justify-end' : 'justify-center';
  return (
    <th
      scope="col"
      aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}
      className="px-3 py-2.5 font-semibold whitespace-nowrap"
    >
      <button
        type="button"
        onClick={onClick}
        className={`inline-flex w-full items-center gap-1 ${justify} hover:text-gray-900 ${
          active ? 'text-blue-700' : ''
        }`}
      >
        {dot ? <ChannelLabel name={label} color={dot} /> : label}
        <span className={`text-xs ${active ? 'opacity-100' : 'opacity-30'}`} aria-hidden>
          {active && dir === 'desc' ? '▼' : '▲'}
        </span>
      </button>
    </th>
  );
}
