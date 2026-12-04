'use client';

import { useEffect, useState } from 'react';

import Link from 'next/link';
import { useHereHref } from '@/hooks/useHereHref';
import { useCompany } from '@/components/RoleProvider';
import { detailHref } from '@/lib/back-link';
import type { Channel, ChannelInfo, PriceWithChange } from '@/types/database';
import { CompactPriceCell, type CompareMode } from './CompactPriceCell';
import { classifyFailure, shortFailureLabel } from '@/lib/failure-cause';
import { baselineShown, channelPrice, failedPriceNote, shortDate } from '@/lib/price-utils';

/** JKM 카드에 처음 보이는 채널 수 */
const CARD_CHANNEL_LIMIT = 3;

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
export const LAST_CARD_KEY = 'dashboard:lastCard';

export default function ComparisonCardList({ data, channels, baseline, compareMode, tolPct, wide }: ComparisonCardListProps) {
  const here = useHereHref();
  const company = useCompany();
  // 가격 상세에서 같은 목록(같은 주소)으로 돌아오면 보던 카드로 — 아래쪽 카드를 매번 다시 찾지 않게
  useEffect(() => {
    if (data.length === 0) return;
    try {
      const saved = JSON.parse(sessionStorage.getItem(LAST_CARD_KEY) ?? 'null');
      if (!saved || saved.q !== location.search) return;
      // 화면 이동 직후 Next가 맨 위로 올리므로 그다음 프레임에 옮긴다(다시 그려져 취소되면 다음 번에)
      const id = requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          // 넓은 화면에는 휴대폰용 카드 목록이 숨은 채 함께 있다 — 보이는 카드로
          const card = [...document.querySelectorAll<HTMLElement>(`[data-card-id="${CSS.escape(saved.id)}"]`)].find(
            (el) => el.offsetParent !== null
          );
          if (!card) return;
          sessionStorage.removeItem(LAST_CARD_KEY);
          card.scrollIntoView({ block: 'center' });
        })
      );
      return () => cancelAnimationFrame(id);
    } catch {}
  }, [data]);
  const base = channels.find((c) => c.code === baseline) ?? null;
  const others = channels.filter((c) => c.code !== baseline);
  // JKM 대표 상품은 채널이 20곳 넘게 있어 카드 하나가 줄 높이를 정한다 — 3곳까지만 보이고 펼친다
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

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
        // 건너뜀(수집을 멈춘 사이트·차단으로 요청 안 함)은 확인할 실패가 아니다
        const isFailed = (code: string) => {
          const cp = channelPrice(item, code);
          return cp?.status === 'failed' && classifyFailure(cp.failure_message ?? '') !== 'skipped';
        };
        const isProblem = (code: string) => channelPrice(item, code)?.status === 'sold_out' || isFailed(code);
        const soldCount = listed.filter((c) => channelPrice(item, c.code)?.status === 'sold_out').length;
        const failCount = listed.filter((c) => isFailed(c.code)).length;
        const collapsible = company === 'jkm' && listed.length > CARD_CHANNEL_LIMIT;
        const open = expanded.has(item.product_id);
        // 접을 때는 품절·실패 채널이 먼저 보이게 — 확인할 것이 접힌 쪽에 숨지 않게
        const shownChannels =
          collapsible && !open
            ? [...listed].sort((a, b) => Number(isProblem(b.code)) - Number(isProblem(a.code))).slice(0, CARD_CHANNEL_LIMIT)
            : listed;
        const baseSub =
          baseCp?.status === 'failed'
            ? failedPriceNote(shortFailureLabel(baseCp.failure_message), baseCp)
            : baseCp?.status === 'sold_out'
              ? '품절'
              : baseShown?.stale && baseShown.date
                ? `${shortDate(baseShown.date)} 가격`
                : '';

        return (
          <div key={item.product_id} data-card-id={item.product_id} className="rounded-lg border border-gray-200 bg-white p-3">
            <Link
              href={detailHref(item.product_id, here)}
              onClick={() => {
                try {
                  sessionStorage.setItem(LAST_CARD_KEY, JSON.stringify({ id: item.product_id, q: location.search }));
                } catch {}
              }}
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

            {collapsible && (soldCount > 0 || failCount > 0) && (
              <p className="mt-1.5 text-xs">
                {soldCount > 0 && <span className="mr-2 text-orange-700">품절 {soldCount}</span>}
                {failCount > 0 && <span className="text-amber-700">수집 실패 {failCount}</span>}
              </p>
            )}
            <ul className="mt-2 grid grid-cols-3 gap-1">
              {shownChannels.map((ch) => (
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
            {collapsible && (
              <button
                type="button"
                onClick={() => toggle(item.product_id)}
                aria-expanded={open}
                className="mt-1.5 w-full min-h-8 rounded text-xs text-blue-700 hover:bg-blue-50"
              >
                {open ? '채널 접기' : `채널 ${listed.length - CARD_CHANNEL_LIMIT}곳 더 보기`}
              </button>
            )}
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
