'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useHereHref } from '@/hooks/useHereHref';
import { useCompany } from '@/components/RoleProvider';
import { detailHref } from '@/lib/back-link';
import type { Channel, ChannelInfo, DashboardSortKey, PriceWithChange } from '@/types/database';
import { CHANNEL_COL, CompactPriceCell, FitText, type CompareMode } from './CompactPriceCell';
import { failureHint, shortFailureLabel } from '@/lib/failure-cause';
import { baselineShown, channelPrice, failedPriceNote, shortDate, shownPrice } from '@/lib/price-utils';

interface ComparisonTableProps {
  data: PriceWithChange[];
  channels: ChannelInfo[];
  baseline: Channel | null;
  /** 서버 정렬 상태 — data는 이미 이 순서로 정렬돼 온다 */
  sort: DashboardSortKey;
  onSortChange: (next: DashboardSortKey) => void;
  compareMode: CompareMode;
  /** 이 %를 넘게 쿠팡보다 비싸면 강조 */
  tolPct: number;
  /** false면 쿠팡 열 머리글을 정렬 버튼 없이 이름만 (비교할 쿠팡 가격이 없을 때) */
  baseSortable?: boolean;
}

/**
 * 고정 셀은 배경이 투명하면 뒤로 지나가는 셀이 비치므로 배경을 직접 칠한다.
 * 상품명(240px, 두 줄까지 — 용량·수량이 이름 끝에 있어 한 줄로 자르면 상품이 구분되지 않는다)과 쿠팡(88px) 두 열을 왼쪽에 고정 — 채널이 31개라 가로 스크롤해도 무엇과 비교 중인지 보이게.
 */
const STICKY_NAME = 'sticky left-0 z-10 w-[300px] min-w-[300px] max-w-[300px] bg-white';
const STICKY_BASE = 'sticky left-[300px] z-10 w-[88px] min-w-[88px] bg-white shadow-[1px_0_0_0_#e5e7eb]';
/** 머리글은 표 상자 안에서 위에 붙는다. 왼쪽 고정 열의 머리글은 위·왼쪽 모두 고정이라 가장 위 층 */
const HEAD = 'sticky top-0 z-20';


/**
 * 채널 위치는 모든 상품에서 고정(레지스트리 sort_order), 채널당 한 열.
 * 칸 = 가격 + (쿠팡 대비 차액|%), 누르면 그 채널 판매 페이지. 상품명은 상세(가격 추이)로.
 */
/**
 * 표 상자 높이 = 페이지 맨 위에서 볼 때 상자 위치부터 화면 아래까지. 그래야 처음 열었을 때 가로 스크롤바가
 * 화면 안에 있다. 위쪽 필터가 길어 공간이 모자라면 최소 높이를 지키고 페이지를 조금 내리게 둔다.
 */
const BOX_MIN_PX = 420;
const BOX_GAP_PX = 16;
function useFitToViewport() {
  const boxRef = useRef<HTMLDivElement>(null);
  const [boxMax, setBoxMax] = useState<number | undefined>(undefined);
  useLayoutEffect(() => {
    const update = () => {
      const el = boxRef.current;
      if (!el) return;
      const docTop = el.getBoundingClientRect().top + window.scrollY;
      setBoxMax(Math.max(BOX_MIN_PX, window.innerHeight - docTop - BOX_GAP_PX));
    };
    update();
    window.addEventListener('resize', update);
    // 필터 칩 등 위쪽 영역이 커져 상자가 밀려도 다시 맞춘다 — 같은 값이면 React가 다시 그리지 않아 반복되지 않는다
    const ro = new ResizeObserver(update);
    ro.observe(document.body);
    return () => {
      window.removeEventListener('resize', update);
      ro.disconnect();
    };
  }, []);
  return { boxRef, boxMax };
}

/**
 * 가격 상세에 갔다 돌아오면 표 안의 위치(세로·가로)를 되살린다 — 같은 주소(검색·필터·쪽)일 때만.
 * 상자는 높이가 정해진 뒤에야 스크롤되므로 boxMax가 생긴 다음 한 번 맞춘다.
 */
const SCROLL_KEY = 'dashboard:tableScroll';
function useRestoreBoxScroll(boxRef: React.RefObject<HTMLDivElement | null>, ready: boolean) {
  const pos = useRef<{ top: number; left: number } | null>(null);
  // 저장할 주소는 마지막으로 그린 때의 것 — 스크롤 없이 쪽만 넘긴 뒤 상세로 가도 그 쪽 주소로 남게
  const shownSearch = useRef('');
  useLayoutEffect(() => {
    shownSearch.current = location.search;
  });
  const restored = useRef(false);
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!ready || restored.current || !box) return;
    restored.current = true;
    try {
      const saved = JSON.parse(sessionStorage.getItem(SCROLL_KEY) ?? 'null');
      if (saved && saved.q === location.search) {
        box.scrollTop = saved.top;
        box.scrollLeft = saved.left;
      }
    } catch {}
  }, [boxRef, ready]);
  useLayoutEffect(
    () => () => {
      try {
        if (pos.current) sessionStorage.setItem(SCROLL_KEY, JSON.stringify({ q: shownSearch.current, ...pos.current }));
      } catch {}
    },
    []
  );
  return (e: React.UIEvent<HTMLDivElement>) => {
    pos.current = { top: e.currentTarget.scrollTop, left: e.currentTarget.scrollLeft };
  };
}

export default function ComparisonTable({
  data,
  channels,
  baseline,
  sort,
  onSortChange,
  compareMode,
  tolPct,
  baseSortable,
}: ComparisonTableProps) {
  const here = useHereHref();
  const company = useCompany();
  const { boxRef, boxMax } = useFitToViewport();
  const onBoxScroll = useRestoreBoxScroll(boxRef, data.length > 0 && boxMax !== undefined);
  // 정렬·쪽이 바뀌어 새 목록이 오면 표를 첫 행부터 — 처음 그릴 때(돌아오기 복원)는 건드리지 않는다
  const listKey = `${sort}|${data[0]?.product_id ?? ''}`;
  const lastListKey = useRef(listKey);
  useLayoutEffect(() => {
    if (lastListKey.current === listKey) return;
    lastListKey.current = listKey;
    if (boxRef.current) boxRef.current.scrollTop = 0;
  }, [listKey, boxRef]);
  const base = channels.find((c) => c.code === baseline) ?? null;
  const others = channels.filter((c) => c.code !== baseline);
  const baseName = base?.name ?? '기준';
  const priceSortActive = sort === 'price_asc' || sort === 'price_desc';

  if (data.length === 0) {
    return <div className="p-12 text-center text-gray-400">표시할 상품이 없어요.</div>;
  }

  return (
    // 표 상자가 화면 안에서 위아래·좌우로 스크롤한다 — 가로 스크롤바가 늘 화면 안에 보이고
    // 머리글(채널명)·상품명 열이 고정돼 50행 맨 아래까지 내려가지 않아도 옆 채널로 넘길 수 있다
    <div ref={boxRef} onScroll={onBoxScroll} className="overflow-auto" style={{ maxHeight: boxMax }}>
      <table className="border-separate border-spacing-0 text-sm">
        <thead className="text-xs text-gray-600">
          <tr className="bg-gray-50">
            <th scope="col" className={`${STICKY_NAME.replace('z-10', 'top-0 z-30')} bg-gray-50 px-3 py-2.5 text-left font-semibold border-b border-gray-200`}>
              <SortButton
                label="상품"
                active={sort === 'name'}
                dir="asc"
                onClick={() => onSortChange(sort === 'name' ? 'default' : 'name')}
              />
            </th>
            <th scope="col" className={`${STICKY_BASE.replace('z-10', 'top-0 z-30')} bg-gray-50 px-2 py-2.5 text-right font-semibold text-gray-900 border-b border-gray-200`}>
              {base && baseSortable === false ? (
                baseName
              ) : base ? (
                <SortButton
                  label={baseName}
                  active={priceSortActive}
                  dir={sort === 'price_desc' ? 'desc' : 'asc'}
                  onClick={() => onSortChange(sort === 'price_asc' ? 'price_desc' : 'price_asc')}
                  align="right"
                />
              ) : (
                '기준 없음'
              )}
            </th>
            {others.map((ch) => (
              <th key={ch.code} scope="col" className={`${CHANNEL_COL} ${HEAD} bg-gray-50 px-1 py-2.5 text-center font-medium border-b border-gray-200`}>
                <FitText text={ch.name} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.map((item) => {
            const baseCp = channelPrice(item, base?.code ?? null);
            const baseShown = baselineShown(item, base?.code ?? null);
            const title = item.brand_name ? `${item.brand_name} - ${item.product_name}` : item.product_name;
            return (
              <tr key={item.product_id} className="group">
                <td className={`${STICKY_NAME} px-3 py-1 border-b border-gray-100 group-hover:bg-gray-50`}>
                  <Link
                    href={detailHref(item.product_id, here)}
                    title={`${title} — 누르면 가격 상세로 가요`}
                    className="block truncate text-[13px] leading-5 text-gray-900 hover:text-blue-700 hover:underline"
                  >
                    {item.brand_name && (
                      <span className="text-gray-500" translate="no">
                        {item.brand_name}{' '}
                      </span>
                    )}
                    {item.product_name}
                  </Link>
                </td>
                <td className={`${STICKY_BASE} px-2 py-1 text-right border-b border-gray-100 group-hover:bg-gray-50`}>
                  <BaseCell cp={baseCp} shown={baseShown} url={base ? item.urls?.[base.code] : undefined} noUrlIsNormal={company === 'jkm'} />
                </td>
                {others.map((ch) => (
                  <td key={ch.code} className={`${CHANNEL_COL} p-0.5 border-b border-gray-100`}>
                    <CompactPriceCell
                      cp={channelPrice(item, ch.code)}
                      base={baseShown}
                      noBaseline={!!baseline && !item.urls?.[baseline]}
                      url={item.urls?.[ch.code]}
                      channelName={ch.name}
                      mode={compareMode}
                      tolPct={tolPct}
                    />
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** 쿠팡 칸 — 기준가. URL이 없으면 다른 채널과 비교할 수 없다는 것이 보이도록 빨간 글씨 */
function BaseCell({
  cp,
  shown,
  url,
  noUrlIsNormal,
}: {
  cp: ReturnType<typeof channelPrice>;
  shown: ReturnType<typeof shownPrice>;
  url: string | undefined;
  noUrlIsNormal?: boolean;
}) {
  if (!cp || cp.status === 'no_url') {
    // JKM 품절 목록 상품은 쿠팡 주소가 없는 게 보통이다 — 경고 대신 다른 빈 칸처럼
    if (noUrlIsNormal) return <span className="block text-center text-gray-300" title="쿠팡 URL이 없는 상품이에요">·</span>;
    return (
      <span className="text-xs font-medium text-red-700" title="쿠팡 URL이 없어 다른 채널과 비교할 수 없어요. 상품 관리에서 URL을 등록해 주세요">
        URL 없음
      </span>
    );
  }
  const sub =
    cp.status === 'failed'
      ? failedPriceNote(shortFailureLabel(cp.failure_message), cp)
      : cp.status === 'sold_out'
        ? '품절'
        : shown?.stale && shown.date
          ? `${shortDate(shown.date)} 가격`
          : '';
  const body = (
    <>
      <span className={`block tabular-nums font-semibold ${shown?.stale ? 'text-gray-400' : 'text-gray-900'}`}>
        {shown ? shown.price.toLocaleString('ko-KR') : '—'}
      </span>
      <span className="block text-[10px] leading-3 text-amber-700">{sub || ' '}</span>
    </>
  );
  return url ? (
    <a href={url} target="_blank" rel="noopener noreferrer" className="block hover:underline" title={cp.failure_message ? failureHint(cp.failure_message) : '누르면 쿠팡 판매 페이지가 새 탭으로 열려요'}>
      {body}
    </a>
  ) : (
    body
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
