'use client';

import { useLayoutEffect, useRef } from 'react';
import type { ChannelPrice } from '@/types/database';
import { failureHint, shortFailureLabel } from '@/lib/failure-cause';
import { failedPriceNote, shortDate, shownPrice, vsBaseline } from '@/lib/price-utils';

/** 쿠팡 대비 둘째 줄 표시 — 차액(원) 또는 % */
export type CompareMode = 'diff' | 'pct';

/** 채널 열 고정 폭 — 이름이 길면 글자를 줄여 맞춘다(FitText) */
export const CHANNEL_COL = 'w-20 min-w-20 max-w-20';

const won = (n: number) => n.toLocaleString('ko-KR');
const sign = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '±');

function compareText(diff: number, pct: number, mode: CompareMode): string {
  return mode === 'diff' ? `(${sign(diff)}${won(Math.abs(diff))})` : `(${sign(pct)}${Math.abs(Math.round(pct))}%)`;
}

function formatAt(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

interface Look {
  line1: string;
  line2: string;
  /** cheap: 쿠팡보다 쌈 / over: 허용 범위 초과 / near: 범위 안 / mute: 비교 안 함 / warn: 수집 안 됨 */
  tone: 'cheap' | 'over' | 'near' | 'mute' | 'warn' | 'staleWarn';
  note?: string;
}

/**
 * 채널 칸 한 개의 내용. 가격은 항상 첫 줄, 둘째 줄은 쿠팡 대비 (차액|%).
 * 색은 "쿠팡보다 쌈"과 "허용 범위 초과"에만 — 범위 안·지난 가격·품절은 회색.
 */
export function lookOf(
  cp: ChannelPrice | null,
  base: { price: number; stale: boolean } | null,
  mode: CompareMode,
  tolPct: number,
  /** 상품에 쿠팡 주소 자체가 없다 — 비교할 대상이 없으니 '쿠팡 없음'도 쓰지 않고 가격만 (JKM 품절 목록 상품) */
  noBaseline = false
): Look | null {
  if (!cp || cp.status === 'no_url') return null;
  if (cp.status === 'failed') {
    const last = shownPrice(cp);
    // 남은 가격이 있으면 흐린 가격 + 실패 사유 — 가격을 숨기면 마지막으로 얼마였는지 상세까지 가야 안다
    if (last) {
      return {
        line1: won(last.price),
        line2: failedPriceNote(shortFailureLabel(cp.failure_message), cp),
        tone: 'staleWarn',
        note: failureHint(cp.failure_message),
      };
    }
    return { line1: shortFailureLabel(cp.failure_message), line2: '', tone: 'warn', note: failureHint(cp.failure_message) };
  }
  if (cp.status === 'pending') {
    return { line1: '수집 전', line2: '', tone: 'mute', note: '아직 한 번도 수집하지 않았어요' };
  }
  const shown = shownPrice(cp);
  const cmp = vsBaseline(cp, base);
  if (cp.status === 'sold_out') {
    return {
      line1: '품절',
      line2: cmp ? compareText(cmp.diff, cmp.pct, mode) : '',
      tone: 'mute',
      note: shown ? `채널에서 품절로 표시했어요 · 마지막 가격 ${won(shown.price)}원` : '채널에서 품절로 표시했어요',
    };
  }
  if (!shown) return { line1: '—', line2: '', tone: 'mute' };
  if (shown.stale) {
    return {
      line1: won(shown.price),
      line2: shown.date ? `${shortDate(shown.date)} 가격` : '지난 가격',
      tone: 'mute',
      note: '최근 수집이 없어 마지막으로 받은 가격이에요',
    };
  }
  if (!base && noBaseline) return { line1: won(shown.price), line2: '', tone: 'near' };
  if (!base) return { line1: won(shown.price), line2: '쿠팡 없음', tone: 'mute', note: '쿠팡 가격이 없어 비교할 수 없어요' };
  if (!cmp) return { line1: won(shown.price), line2: '', tone: 'mute' };
  const line2 = compareText(cmp.diff, cmp.pct, mode);
  if (cmp.stale) return { line1: won(shown.price), line2, tone: 'mute', note: '쿠팡 가격이 지난 가격이라 날짜가 다른 가격끼리 비교했어요' };
  const tone = cmp.diff < 0 ? 'cheap' : cmp.pct > tolPct ? 'over' : 'near';
  return { line1: won(shown.price), line2, tone };
}

const TONE: Record<Look['tone'], { box: string; l1: string; l2: string }> = {
  cheap: { box: 'bg-blue-600 hover:bg-blue-700', l1: 'text-white font-semibold', l2: 'text-blue-50' },
  over: { box: 'bg-red-50 hover:bg-red-100', l1: 'text-gray-900 font-medium', l2: 'text-red-700 font-medium' },
  near: { box: 'hover:bg-gray-100', l1: 'text-gray-900 font-medium', l2: 'text-gray-500' },
  mute: { box: 'hover:bg-gray-100', l1: 'text-gray-500', l2: 'text-gray-400' },
  warn: { box: 'hover:bg-gray-100', l1: 'text-amber-700 text-xs', l2: '' },
  staleWarn: { box: 'hover:bg-gray-100', l1: 'text-gray-400', l2: 'text-amber-700' },
};

/** 한 칸 — 누르면 그 채널 판매 페이지를 새 탭으로 연다. URL 미등록은 점만 */
export function CompactPriceCell({
  cp,
  base,
  url,
  channelName,
  mode,
  tolPct,
  noBaseline,
}: {
  cp: ChannelPrice | null;
  base: { price: number; stale: boolean } | null;
  url: string | undefined;
  channelName: string;
  mode: CompareMode;
  tolPct: number;
  noBaseline?: boolean;
}) {
  const look = lookOf(cp, base, mode, tolPct, noBaseline);
  if (!look) {
    return (
      <span className="block text-center text-gray-300" title={`${channelName} — 이 채널에는 URL이 등록되지 않았어요`}>
        ·
      </span>
    );
  }
  const t = TONE[look.tone];
  const at = formatAt(cp?.collected_at);
  const title = [channelName, look.note, at && `${at} 수집`, url && '누르면 판매 페이지가 새 탭으로 열려요']
    .filter(Boolean)
    .join(' · ');
  const body = (
    <>
      <span
        className={`block text-[13px] leading-4 tabular-nums ${t.l1} ${
          cp?.is_suspicious ? 'underline decoration-dotted decoration-amber-500' : ''
        }`}
      >
        {look.line1}
      </span>
      <span className={`block text-[10px] leading-3 mt-0.5 tabular-nums ${t.l2}`}>{look.line2 || ' '}</span>
    </>
  );
  const box = `block rounded px-1 py-1 text-center ${t.box}`;
  return url ? (
    <a href={url} target="_blank" rel="noopener noreferrer" title={title} className={`${box} focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500`}>
      {body}
    </a>
  ) : (
    <span title={title} className={box}>
      {body}
    </span>
  );
}

/**
 * 열 폭은 고정하고, 칸에 안 들어가는 채널명만 글자를 줄인다(최소 10px). 그래도 넘치면 말줄임 + title.
 * 열 폭이 제각각이면 채널 위치를 눈으로 따라가기 어렵다.
 */
export function FitText({ text, max = 12, min = 10 }: { text: string; max?: number; min?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      el.style.fontSize = `${max}px`;
      // block + overflow:hidden이라 clientWidth = 칸 안쪽 폭, scrollWidth = 글자 실제 폭
      const avail = el.clientWidth;
      const need = el.scrollWidth;
      if (need > avail && avail > 0) el.style.fontSize = `${Math.max(min, Math.floor(((max * avail) / need) * 10) / 10)}px`;
    };
    fit();
    // 웹폰트가 늦게 오면 폭이 바뀐다
    document.fonts?.ready.then(fit).catch(() => undefined);
  }, [text, max, min]);
  return (
    <span ref={ref} className="block overflow-hidden text-ellipsis whitespace-nowrap" title={text}>
      {text}
    </span>
  );
}
