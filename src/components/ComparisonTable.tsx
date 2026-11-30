'use client';

import { Fragment, useState } from 'react';
import Link from 'next/link';
import type { Channel, ChannelInfo, DashboardSortKey, PriceWithChange } from '@/types/database';
import { BaselineDiff, PriceText, StatusBadge } from './ChannelPriceCell';
import ChannelDetailList from './ChannelDetailList';
import PriceChangeIndicator from './PriceChangeIndicator';
import Sparkline from './Sparkline';
import CollectProductButton from './CollectProductButton';
import { channelColor } from '@/lib/channel-utils';
import { baselineShown, changePercent, channelPrice } from '@/lib/price-utils';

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

/** 한 행 = 한 줄. 셀 안에서 줄이 바뀌면 행 높이가 상품마다 달라져 훑어보기 어렵다 */
const CELL = 'px-2.5 py-1.5 whitespace-nowrap align-middle';
/** 채널 묶음의 첫 열 — 채널 경계를 세로선으로 */
const GROUP_START = 'border-l border-gray-200';
/** 하위 헤더 칸 */
const SUB_TH = 'px-2.5 pb-1.5 font-medium whitespace-nowrap';
/**
 * 상품 열은 왼쪽에 고정 — 채널이 늘어 가로 스크롤해도 어떤 상품의 가격인지 보이게.
 * 고정 셀은 배경이 투명하면 뒤로 지나가는 셀이 비치므로 행 상태별 배경을 직접 칠한다.
 */
const STICKY = 'sticky left-0 z-10 shadow-[1px_0_0_0_#e5e7eb]';

/**
 * 쿠팡(기준) + 채널마다 [가격 | 차이 | 상태] 열 묶음.
 * 열 순서는 레지스트리 sort_order — 쿠팡, 네이버, 그다음 업로드로 추가된 채널.
 * 채널이 많아지면 표가 가로로 스크롤된다.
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
  const base = channels.find((c) => c.code === baseline) ?? null;
  const others = channels.filter((c) => c.code !== baseline);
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

  // 펼침 행 colSpan: 상품(펼침 버튼 포함) + 기준 3열 + 다른 채널 3열씩 + 추이 + 수집
  const colCount = 1 + (base ? 3 : 0) + others.length * 3 + 2;
  const priceSortActive = sort === 'price_asc' || sort === 'price_desc';

  return (
    <div className="overflow-x-auto">
      <table className="min-w-full border-collapse text-sm">
        <thead className="text-xs text-gray-600">
          <tr className="bg-gray-50">
            <th
              rowSpan={2}
              scope="col"
              className={`${STICKY} bg-gray-50 pl-11 pr-2.5 py-2 text-left font-semibold border-b border-gray-200`}
            >
              <SortButton
                label="상품"
                active={sort === 'name'}
                dir="asc"
                onClick={() => onSortChange(sort === 'name' ? 'default' : 'name')}
              />
            </th>
            {base && (
              <th colSpan={3} scope="colgroup" className={`px-2.5 pt-2 pb-1 text-center font-semibold ${GROUP_START}`}>
                <ChannelLabel name={`${baseName} (기준)`} color={channelColor(channels, base.code)} />
              </th>
            )}
            {others.map((ch) => (
              <th key={ch.code} colSpan={3} scope="colgroup" className={`px-2.5 pt-2 pb-1 text-center font-semibold ${GROUP_START}`}>
                <ChannelLabel name={ch.name} color={channelColor(channels, ch.code)} />
              </th>
            ))}
            <th rowSpan={2} scope="col" className={`hidden xl:table-cell px-2.5 py-2 text-center font-semibold border-b border-gray-200 ${GROUP_START}`}>
              {baseName} 7일
            </th>
            <th rowSpan={2} scope="col" className="px-2 py-2 text-center font-semibold w-12 border-b border-gray-200">
              수집
            </th>
          </tr>
          <tr className="bg-gray-50 border-b border-gray-200 text-[11px] text-gray-500">
            {base && (
              <>
                <th scope="col" className={`${SUB_TH} text-right ${GROUP_START}`}>
                  <SortButton
                    label="가격"
                    active={priceSortActive}
                    dir={sort === 'price_desc' ? 'desc' : 'asc'}
                    onClick={() => onSortChange(sort === 'price_asc' ? 'price_desc' : 'price_asc')}
                    align="right"
                  />
                </th>
                <th scope="col" className={`${SUB_TH} text-left`}>상태</th>
                <th scope="col" className={`${SUB_TH} text-right`}>전일 대비</th>
              </>
            )}
            {others.map((ch) => (
              <Fragment key={ch.code}>
                <th scope="col" className={`${SUB_TH} text-right ${GROUP_START}`}>가격</th>
                <th scope="col" className={`${SUB_TH} text-right`}>
                  <SortButton
                    label={`${baseName} 대비`}
                    active={sort === 'spread'}
                    dir="desc"
                    onClick={() => onSortChange(sort === 'spread' ? 'default' : 'spread')}
                    align="right"
                  />
                </th>
                <th scope="col" className={`${SUB_TH} text-left`}>상태</th>
              </Fragment>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.map((item) => {
            const isExpanded = expanded.has(item.product_id);
            const baseCp = channelPrice(item, base?.code ?? null);
            const baseShown = baselineShown(item, base?.code ?? null);
            const title = item.brand_name
              ? `${item.brand_name} - ${item.product_name}`
              : item.product_name;

            return (
              <Fragment key={item.product_id}>
                <tr
                  className={`group border-b border-gray-100 hover:bg-gray-50 ${
                    isExpanded ? 'bg-gray-50' : ''
                  }`}
                >
                  <td
                    className={`${STICKY} px-2 py-1 align-middle max-w-[340px] group-hover:bg-gray-50 ${
                      isExpanded ? 'bg-gray-50' : 'bg-white'
                    }`}
                  >
                    <div className="flex items-center gap-1 min-w-0">
                      <button
                        type="button"
                        onClick={() => toggleRow(item.product_id)}
                        aria-expanded={isExpanded}
                        aria-label={`${title} 채널 상세 ${isExpanded ? '접기' : '보기'}`}
                        className="shrink-0 w-7 h-7 inline-flex items-center justify-center rounded text-gray-400 hover:text-gray-700 hover:bg-gray-100"
                      >
                        <span
                          className={`text-xs transition-transform ${isExpanded ? 'rotate-90' : ''}`}
                          aria-hidden="true"
                        >
                          ▶
                        </span>
                      </button>
                      <Link
                        href={`/products/${item.product_id}`}
                        title={title}
                        className="min-w-0 truncate text-gray-900 hover:text-blue-600 hover:underline"
                      >
                        {item.brand_name && (
                          <span className="text-purple-700 font-medium" translate="no">
                            {item.brand_name} -{' '}
                          </span>
                        )}
                        {item.product_name}
                      </Link>
                    </div>
                  </td>
                  {base && (
                    <>
                      <td className={`${CELL} text-right ${GROUP_START}`}>
                        <PriceText cp={baseCp} />
                      </td>
                      <td className={`${CELL} text-left`}>
                        {baseCp && baseCp.status !== 'no_url' ? <StatusBadge cp={baseCp} /> : null}
                      </td>
                      <td className={`${CELL} text-right`}>
                        {baseCp && baseCp.price > 0 && baseCp.change !== null ? (
                          <PriceChangeIndicator change={baseCp.change} percent={changePercent(baseCp)} />
                        ) : (
                          <span className="text-xs text-gray-300">—</span>
                        )}
                      </td>
                    </>
                  )}
                  {others.map((ch) => {
                    const cp = channelPrice(item, ch.code);
                    const noUrl = !cp || cp.status === 'no_url';
                    return (
                      <Fragment key={ch.code}>
                        <td className={`${CELL} text-right ${GROUP_START}`}>
                          <PriceText cp={cp} />
                        </td>
                        <td className={`${CELL} text-right`}>
                          {!noUrl && base ? (
                            <BaselineDiff cp={cp} base={baseShown} baseName={baseName} />
                          ) : null}
                        </td>
                        <td className={`${CELL} text-left`}>
                          {!noUrl && cp ? <StatusBadge cp={cp} /> : null}
                        </td>
                      </Fragment>
                    );
                  })}
                  <td className={`hidden xl:table-cell px-2.5 py-1 align-middle ${GROUP_START}`}>
                    <div className="flex justify-center">
                      <Sparkline
                        values={sparklineMap?.[item.product_id] ?? []}
                        width={64}
                        height={20}
                        label={`${baseName} 7일 가격`}
                      />
                    </div>
                  </td>
                  <td className="px-2 py-1 align-middle text-center">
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
                    <td colSpan={colCount} className="pl-11 pr-3 pb-3 pt-0">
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

function ChannelLabel({ name, color }: { name: string; color: string }) {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: color }} aria-hidden />
      {name}
    </span>
  );
}

function SortButton({
  label,
  active,
  dir,
  onClick,
  align = 'left',
}: {
  label: string;
  active: boolean;
  dir: 'asc' | 'desc';
  onClick: () => void;
  align?: 'left' | 'right';
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`inline-flex w-full items-center gap-1 whitespace-nowrap hover:text-gray-900 ${
        align === 'right' ? 'justify-end' : 'justify-start'
      } ${active ? 'text-blue-700' : ''}`}
    >
      {label}
      <span className={`text-xs ${active ? 'opacity-100' : 'opacity-30'}`} aria-hidden>
        {active && dir === 'desc' ? '▼' : '▲'}
      </span>
    </button>
  );
}
