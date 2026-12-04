'use client';

import Link from 'next/link';
import { useHereHref } from '@/hooks/useHereHref';
import { useCompany } from '@/components/RoleProvider';
import { detailHref } from '@/lib/back-link';
import type { Channel, ChannelInfo, PriceWithChange } from '@/types/database';
import { CompactPriceCell, type CompareMode } from './CompactPriceCell';
import { shortFailureLabel } from '@/lib/failure-cause';
import { baselineShown, channelPrice, failedPriceNote, shortDate } from '@/lib/price-utils';

interface ComparisonCardListProps {
  data: PriceWithChange[];
  channels: ChannelInfo[];
  baseline: Channel | null;
  compareMode: CompareMode;
  tolPct: number;
  /** 넓은 화면(데스크톱 JKM 상품 목록)에서 3열 */
  wide?: boolean;
}

/**
 * 모바일 카드 — 표와 같은 칸 규칙(가격 + 쿠팡 대비, 누르면 판매 페이지).
 * 채널은 레지스트리 순서 그대로 3열 격자. URL이 없는 채널은 칸 대신 개수만 적는다(작은 화면이라).
 */
export default function ComparisonCardList({ data, channels, baseline, compareMode, tolPct, wide }: ComparisonCardListProps) {
  const here = useHereHref();
  const company = useCompany();
  const base = channels.find((c) => c.code === baseline) ?? null;
  const others = channels.filter((c) => c.code !== baseline);

  if (data.length === 0) {
    return <div className="p-12 text-center text-gray-400">표시할 상품이 없어요.</div>;
  }

  return (
    <div className={`grid grid-cols-1 items-start gap-3 sm:grid-cols-2 ${wide ? 'lg:grid-cols-3' : ''}`}>
      {data.map((item) => {
        const baseCp = channelPrice(item, baseline);
        const baseShown = baselineShown(item, baseline);
        const baseUrl = base ? item.urls?.[base.code] : undefined;
        const listed = others.filter((c) => {
          const cp = channelPrice(item, c.code);
          return cp && cp.status !== 'no_url';
        });
        const noUrlCount = others.length - listed.length;
        const baseSub =
          baseCp?.status === 'failed'
            ? failedPriceNote(shortFailureLabel(baseCp.failure_message), baseCp)
            : baseCp?.status === 'sold_out'
              ? '품절'
              : baseShown?.stale && baseShown.date
                ? `${shortDate(baseShown.date)} 가격`
                : '';

        return (
          <div key={item.product_id} className="rounded-lg border border-gray-200 bg-white p-3">
            <Link
              href={detailHref(item.product_id, here)}
              className="block text-sm font-medium text-gray-900 hover:text-blue-700 leading-snug"
            >
              {item.brand_name && <span className="text-gray-500">{item.brand_name} </span>}
              {item.product_name}
            </Link>

            {/* JKM은 쿠팡 주소가 없는 상품이 대부분 — 줄째로 빼서 등록 채널이 바로 보이게 */}
            {!((!baseCp || baseCp.status === 'no_url') && company === 'jkm') && (
            <div className="mt-2 flex items-baseline justify-between gap-2 border-b border-gray-100 pb-2">
              <span className="text-xs text-gray-500">{base?.name ?? '기준'}</span>
              {!baseCp || baseCp.status === 'no_url' ? (
                <span className="text-sm font-medium text-red-700">URL 없음 — 비교 불가</span>
              ) : (
                <a
                  href={baseUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-right hover:underline"
                >
                  <span className={`text-lg font-bold tabular-nums ${baseShown?.stale ? 'text-gray-400' : 'text-gray-900'}`}>
                    {baseShown ? `${baseShown.price.toLocaleString('ko-KR')}원` : '—'}
                  </span>
                  {baseSub && <span className="ml-1.5 text-xs text-amber-700">{baseSub}</span>}
                </a>
              )}
            </div>
            )}

            <ul className="mt-2 grid grid-cols-3 gap-1">
              {listed.map((ch) => (
                <li key={ch.code} className="min-w-0">
                  <span className="block truncate text-center text-[11px] text-gray-500">{ch.name}</span>
                  <CompactPriceCell
                    cp={channelPrice(item, ch.code)}
                    base={baseShown}
                    noBaseline={!!baseline && !item.urls?.[baseline]}
                    url={item.urls?.[ch.code]}
                    channelName={ch.name}
                    mode={compareMode}
                    tolPct={tolPct}
                  />
                </li>
              ))}
            </ul>
            {/* JKM 상품은 원래 채널 한두 곳에만 주소가 있다 — 빠진 수는 경고가 아니다 */}
            {noUrlCount > 0 && company !== 'jkm' && (
              <p className="mt-1 text-[11px] text-gray-400">URL 없음 {noUrlCount}곳</p>
            )}
          </div>
        );
      })}
    </div>
  );
}
