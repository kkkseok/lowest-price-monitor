'use client';

import { useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { usePriceHistory } from '@/hooks/usePriceHistory';
import { StatusBadge } from '@/components/ChannelPriceCell';
import { ChartSkeleton } from '@/components/Skeleton';
import { dateKeyKST, daysAgoKeyKST, formatKstDateTime } from '@/lib/date-utils';
import type { Channel, ChannelInfo } from '@/types/database';

// recharts는 무거워 펼칠 때만 불러온다
const PriceChart = dynamic(() => import('@/components/PriceChart'), {
  ssr: false,
  loading: () => <ChartSkeleton height={320} />,
});

type Period = '7d' | '30d' | '90d' | 'all';
const PERIOD_LABELS: Record<Period, string> = { '7d': '7일', '30d': '30일', '90d': '90일', all: '전체' };
const PAGE_SIZE = 25;
/** 쿠팡 선 외에 함께 그릴 수 있는 채널 수 — 넘으면 선이 다시 엉킨다 */
const MAX_PICKED = 3;
const BASE_COLOR = '#111827';
const PICK_COLORS = ['#2563eb', '#ea580c', '#0d9488'];

function startDateOf(period: Period): string | undefined {
  if (period === 'all') return undefined;
  // 오늘을 포함해 N일 — 이력 내보내기 기간 버튼과 같은 기준
  return daysAgoKeyKST(period === '7d' ? 6 : period === '30d' ? 29 : 89);
}

interface Props {
  productId: string;
  channels: ChannelInfo[];
  baseline: Channel | null;
}

/**
 * 가격 상세의 이력 영역 — 매일 보는 건 위 현재가 표라 기본은 접어 둔다.
 * 처음 펼칠 때 불러오고, 다시 접어도 받은 기록은 유지한다.
 */
export default function PriceHistorySection({ productId, channels, baseline }: Props) {
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(false);
  return (
    <section className="bg-white rounded-lg shadow-sm border border-gray-200">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          setOpened(true);
        }}
        className="w-full flex items-center justify-between gap-2 p-4 text-left hover:bg-gray-50 rounded-lg"
      >
        <span className="text-base font-semibold text-gray-800">가격 추이·수집 기록</span>
        <span className="text-xs text-gray-500">{open ? '접기 ▴' : '펼치기 ▾'}</span>
      </button>
      {opened && (
        <div hidden={!open} className="border-t border-gray-100">
          <HistoryBody productId={productId} channels={channels} baseline={baseline} />
        </div>
      )}
    </section>
  );
}

function HistoryBody({ productId, channels, baseline }: Props) {
  const [period, setPeriod] = useState<Period>('30d');
  const [pickedRaw, setPickedRaw] = useState<Channel[]>([]);
  // 사용자가 채널을 고르거나 지웠으면 자동 선택을 다시 하지 않는다
  const [touched, setTouched] = useState(false);
  const setPicked = (next: Channel[]) => {
    setTouched(true);
    setPickedRaw(next);
  };
  const [logChannel, setLogChannel] = useState<Channel | 'all'>('all');
  const [page, setPage] = useState(1);

  const startDate = useMemo(() => startDateOf(period), [period]);
  const { data: raw, loading, error } = usePriceHistory(productId, { startDate });
  // 숨긴 채널(다나와)의 과거 기록은 섞지 않는다
  const data = useMemo(() => {
    const shown = new Set(channels.map((c) => c.code));
    return raw.filter((l) => shown.has(l.channel));
  }, [raw, channels]);

  const name = (code: Channel) => channels.find((c) => c.code === code)?.name ?? code;
  // 가격이 있는 기록만 — 가격 없는 품절 기록뿐인 채널은 선을 그릴 수 없어 범례·자동 선택에서 뺀다
  const withData = useMemo(
    () => new Set(data.filter((l) => l.price !== null && l.price > 0).map((l) => l.channel)),
    [data]
  );
  // 기준 채널(쿠팡) 기록이 없으면 기록이 있는 첫 채널을 바로 그린다 — 등록 채널이 한 곳뿐인 상품(JKM)은
  // 펼치자마자 빈 그래프만 보이던 것
  const autoPick =
    !touched && pickedRaw.length === 0 && !(baseline && withData.has(baseline))
      ? channels.find((c) => c.code !== baseline && withData.has(c.code))?.code
      : undefined;
  // 기간을 줄여 가격이 없어진 선택은 범례·선·3개 한도에서 뺀다(고른 상태는 남겨 기간을 늘리면 다시 보인다)
  const picked = autoPick ? [autoPick] : pickedRaw.filter((c) => withData.has(c)).slice(0, MAX_PICKED);
  // 자동으로 보이는 채널(기준가가 없을 때)도 이미 그래프에 있으니 추가 목록에서 뺀다
  const pickable = channels.filter(
    (c) => c.code !== baseline && c.code !== autoPick && !pickedRaw.includes(c.code) && withData.has(c.code)
  );
  // 기록 없는 기준 채널은 범례·선에서 뺀다 — 빈 범례가 그 채널도 그려진 것처럼 보이게 한다
  const lines = [...(baseline && withData.has(baseline) ? [baseline] : []), ...picked];
  const colorOf = (code: Channel) =>
    code === baseline ? BASE_COLOR : PICK_COLORS[picked.indexOf(code)] ?? '#9ca3af';

  // 차트는 그림이라 스크린리더가 읽을 수 없다 — 그린 채널의 최저·최고를 문장으로
  const chartSummary = lines
    .map((code) => {
      const prices = data.flatMap((l) => (l.channel === code && l.price !== null && l.price > 0 ? [l.price] : []));
      if (prices.length === 0) return null;
      const won = (v: number) => `${v.toLocaleString('ko-KR')}원`;
      return `${name(code)}: 최저 ${won(Math.min(...prices))}, 최고 ${won(Math.max(...prices))}`;
    })
    .filter(Boolean)
    .join('. ');

  // 수집 기록은 가격 없는 품절 기록도 보여 준다 — 그래프 기준(가격 있는 채널)과 따로
  const withAnyRecord = useMemo(() => new Set(data.map((l) => l.channel)), [data]);
  const logFilter: Channel | 'all' = logChannel !== 'all' && withAnyRecord.has(logChannel) ? logChannel : 'all';
  // 조회가 끝났는데 고른 채널의 기록이 없으면 선택도 '전체'로 — 기간을 넓혔을 때 예전 필터가 되살아나지 않게
  // (렌더 중 상태 맞추기 — 조건이 한 번 풀리면 다시 들어오지 않는다)
  if (!loading && !error && logChannel !== 'all' && !withAnyRecord.has(logChannel)) setLogChannel('all');
  const logs = useMemo(
    () =>
      data
        .filter((l) => logFilter === 'all' || l.channel === logFilter)
        .sort((a, b) => b.collected_at.localeCompare(a.collected_at)),
    [data, logFilter]
  );
  const totalPages = Math.max(1, Math.ceil(logs.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedLogs = logs.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  return (
    <div className="p-4 space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-md border border-gray-300 overflow-hidden text-xs" role="group" aria-label="기간">
          {(Object.keys(PERIOD_LABELS) as Period[]).map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={period === p}
              onClick={() => {
                setPeriod(p);
                setPage(1);
              }}
              className={`px-3 py-1.5 ${period === p ? 'bg-blue-600 text-white' : 'bg-white text-gray-700 hover:bg-gray-50'} ${
                p !== '7d' ? 'border-l border-gray-300' : ''
              }`}
            >
              {PERIOD_LABELS[p]}
            </button>
          ))}
        </div>
        {baseline && withData.has(baseline) && (
          <span className="ml-2 inline-flex items-center gap-1.5 text-xs text-gray-700">
            <span className="inline-block w-4 h-0.5" style={{ backgroundColor: BASE_COLOR }} aria-hidden="true" />
            {name(baseline)}
          </span>
        )}
        {picked.map((code) => (
          <button
            key={code}
            type="button"
            onClick={() => setPicked(pickedRaw.filter((c) => c !== code))}
            aria-label={`${name(code)} 선 빼기`}
            className="inline-flex items-center gap-1.5 rounded border border-gray-300 px-2 py-0.5 text-xs text-gray-700 hover:bg-gray-50"
          >
            <span className="inline-block w-4 h-0.5" style={{ backgroundColor: colorOf(code) }} aria-hidden="true" />
            {name(code)} <span aria-hidden="true">✕</span>
          </button>
        ))}
        {picked.length < MAX_PICKED && pickable.length > 0 && (
          <select
            value=""
            onChange={(e) => e.target.value && setPicked([...(autoPick ? [autoPick] : []), ...pickedRaw, e.target.value])}
            aria-label="비교할 채널 추가"
            className="rounded border border-gray-300 bg-white px-2 py-1 text-xs text-gray-700"
          >
            <option value="">+ 채널 비교 (최대 {MAX_PICKED}개)</option>
            {pickable.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {data.some((l) => l.source === 'daily') && (
        <p className="text-[11px] text-gray-500">
          6개월이 지난 구간은 하루 최저가만 남아 있어요. 모든 수집 기록은 최근 6개월치만 보관해요.
        </p>
      )}

      {error ? (
        <div className="text-center py-8 text-sm text-red-600">가격 기록을 불러오지 못했어요: {error}</div>
      ) : loading ? (
        <ChartSkeleton height={320} />
      ) : data.length === 0 ? (
        <div className="text-center py-8 text-sm text-gray-400">
          최근 {PERIOD_LABELS[period]} 동안 수집한 가격이 없어요. 기간을 넓혀 보세요.
        </div>
      ) : (
        <>
          <figure>
            <PriceChart data={data} channels={channels} visibleChannels={lines} colorOf={colorOf} height={320} />
            <figcaption className="sr-only">
              {PERIOD_LABELS[period]} 가격 추이. {chartSummary || '그린 채널에 가격 기록이 없어요'}.
            </figcaption>
          </figure>

          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-gray-800">
                수집 기록 <span className="ml-1 text-xs font-normal text-gray-500">{logs.length.toLocaleString('ko-KR')}건</span>
              </h3>
              <select
                value={logFilter}
                onChange={(e) => {
                  setLogChannel(e.target.value);
                  setPage(1);
                }}
                aria-label="수집 기록 채널"
                className="rounded border border-gray-300 bg-white px-2 py-1 text-xs text-gray-700"
              >
                <option value="all">전체 채널</option>
                {channels
                  .filter((c) => withAnyRecord.has(c.code))
                  .map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </div>
            <div className="overflow-x-auto rounded-md border border-gray-200">
              <table className="min-w-full text-xs">
                <thead className="bg-gray-50 text-gray-500">
                  <tr>
                    <th className="px-3 py-1.5 text-left font-medium">수집 시각</th>
                    <th className="px-3 py-1.5 text-left font-medium">채널</th>
                    <th className="px-3 py-1.5 text-right font-medium">가격</th>
                    <th className="px-3 py-1.5 text-left font-medium">판매 상태</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedLogs.map((log) => (
                    <tr key={log.id} className="border-t border-gray-100">
                      <td className="px-3 py-1.5 text-gray-600 tabular-nums whitespace-nowrap">
                        {/* 일별 요약 행의 시각은 만든 값이라 날짜만 — 실제 수집 시각처럼 보이면 안 된다 */}
                        {log.source === 'daily' ? `${dateKeyKST(log.collected_at)} (하루 최저)` : formatKstDateTime(log.collected_at)}
                      </td>
                      <td className="px-3 py-1.5 text-gray-800">
                        {name(log.channel)}
                      </td>
                      <td className="px-3 py-1.5 text-right font-medium text-gray-900 tabular-nums">
                        {log.price === null ? '가격 없음' : `${log.price.toLocaleString('ko-KR')}원`}
                      </td>
                      <td className="px-3 py-1.5">
                        {/* 기록 당시 판정 — 옛 기록·요약 행은 근거가 없어 비워 둔다 */}
                        {log.stock_status ? (
                          <StatusBadge
                            cp={{
                              channel: log.channel,
                              price: log.price ?? 0,
                              store_name: log.store_name,
                              change: null,
                              status: log.stock_status === 'sold_out' ? 'sold_out' : 'on_sale',
                            }}
                          />
                        ) : (
                          <span className="text-gray-300">-</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {totalPages > 1 && (
              <nav className="mt-2 flex items-center justify-end gap-1 text-xs text-gray-600" aria-label="수집 기록 페이지">
                <button
                  type="button"
                  onClick={() => setPage(safePage - 1)}
                  disabled={safePage === 1}
                  aria-label="이전 페이지"
                  className="min-h-8 min-w-8 px-2 py-1 border border-gray-300 rounded disabled:opacity-30 hover:bg-gray-50"
                >
                  <span aria-hidden="true">‹</span>
                </button>
                <span className="px-2 tabular-nums" aria-current="page">
                  {safePage} / {totalPages}
                </span>
                <button
                  type="button"
                  onClick={() => setPage(safePage + 1)}
                  disabled={safePage === totalPages}
                  aria-label="다음 페이지"
                  className="min-h-8 min-w-8 px-2 py-1 border border-gray-300 rounded disabled:opacity-30 hover:bg-gray-50"
                >
                  <span aria-hidden="true">›</span>
                </button>
              </nav>
            )}
          </div>
        </>
      )}
    </div>
  );
}
