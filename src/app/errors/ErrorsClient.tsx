'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useHereHref } from '@/hooks/useHereHref';
import { useIsDeveloper } from '@/components/RoleProvider';
import { detailHref } from '@/lib/back-link';
import type { Channel } from '@/types/database';
import { useScrapeErrors, type ErrorGroupRow } from '@/hooks/useScrapeErrors';
import { ErrorsSkeleton } from '@/components/Skeleton';
import { useCollectionHealth } from '@/hooks/useCollectionHealth';
import { useChannels } from '@/hooks/useChannels';
import { channelName, visibleChannels } from '@/lib/channel-utils';
import { formatKstDateTime } from '@/lib/date-utils';
import { useUrlState, enumCodec, stringCodec } from '@/hooks/useUrlState';
import SearchInput from '@/components/SearchInput';
import {
  FAILURE_CAUSE_LABELS as CAUSE_LABELS,
  classifyFailure as classifyCause,
  failureHint,
  type FailureCause as ErrorCause,
} from '@/lib/failure-cause';

/** api/errors group_by=product_channel의 조회 창과 같아야 한다 */
const ERROR_WINDOW_DAYS = 14;
/** 이 횟수 이상 연속으로 실패하면 붉게 — 일시적 실패가 아니라 손봐야 할 가능성이 크다 */
const SEVERE_STREAK = 3;

const RELATIVE = new Intl.RelativeTimeFormat('ko', { numeric: 'auto' });

function formatRelative(iso: string | null): string {
  if (!iso) return '없음';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '없음';
  const min = Math.floor((Date.now() - t) / 60_000);
  if (min < 1) return '방금 전';
  if (min < 60) return RELATIVE.format(-min, 'minute');
  if (min < 60 * 24) return RELATIVE.format(-Math.floor(min / 60), 'hour');
  return RELATIVE.format(-Math.floor(min / (60 * 24)), 'day');
}

// 필터는 URL에 — 새로고침·링크 공유·가격 상세에서 돌아와도 같은 목록이 보이게
const CHANNEL_FILTER_CODEC = {
  parse: (raw: string | null): Channel | 'all' => raw || 'all',
  format: (v: Channel | 'all') => (v === 'all' ? null : v),
};
const CAUSE_FILTER_CODEC = enumCodec<ErrorCause | 'all'>(
  ['all', ...(Object.keys(CAUSE_LABELS) as ErrorCause[])],
  'all'
);
const RESOLVED_CODEC = {
  parse: (raw: string | null) => raw === '1',
  format: (v: boolean) => (v ? '1' : null),
};

interface ChannelSummary {
  channel: Channel;
  products: number;
  cause: ErrorCause;
  maxStreak: number;
}

/** 실패 중인 줄을 채널로 묶는다 — 같은 채널이 여러 상품에서 막히면 상품 문제가 아니라 채널 문제다 */
function summarizeByChannel(rows: ErrorGroupRow[]): ChannelSummary[] {
  const byChannel = new Map<Channel, { products: Set<string>; causes: Map<ErrorCause, number>; maxStreak: number }>();
  for (const r of rows) {
    const g = byChannel.get(r.channel) ?? { products: new Set(), causes: new Map(), maxStreak: 0 };
    g.products.add(r.product_id);
    const c = classifyCause(r.last_failure_message);
    g.causes.set(c, (g.causes.get(c) ?? 0) + 1);
    g.maxStreak = Math.max(g.maxStreak, r.consecutive_failures);
    byChannel.set(r.channel, g);
  }
  return [...byChannel.entries()]
    .map(([channel, g]) => ({
      channel,
      products: g.products.size,
      cause: [...g.causes.entries()].sort((a, b) => b[1] - a[1])[0][0],
      maxStreak: g.maxStreak,
    }))
    .sort((a, b) => b.products - a.products || b.maxStreak - a.maxStreak);
}

/** 원인 + 조치 안내 — 마우스가 없는 휴대폰·키보드에서도 눌러 펼쳐 볼 수 있게(title만으로는 못 본다) */
function CauseHint({ label, hint, title }: { label: string; hint: string; title?: string }) {
  return (
    <details className="group" title={title ?? hint}>
      <summary className="cursor-pointer list-none underline decoration-dotted decoration-gray-400 underline-offset-2">{label}</summary>
      <p className="mt-1 max-w-xs whitespace-normal text-xs text-gray-500">{hint}</p>
    </details>
  );
}

export default function ErrorsPage() {
  const { rows: allRows, loading, error: fetchError, refetch } = useScrapeErrors();
  const { channels: registry } = useChannels();
  const channels = visibleChannels(registry ?? []);
  const here = useHereHref();
  const isDeveloper = useIsDeveloper();
  // 숨긴 채널(다나와)의 과거 실패는 더 할 일이 없으니 보이지 않게
  const rows = registry ? allRows.filter((r) => channels.some((c) => c.code === r.channel)) : allRows;
  const { health } = useCollectionHealth();

  const [channelFilter, setChannelFilter] = useUrlState<Channel | 'all'>('channel', 'all', CHANNEL_FILTER_CODEC);
  const [causeFilter, setCauseFilter] = useUrlState<ErrorCause | 'all'>('cause', 'all', CAUSE_FILTER_CODEC);
  const [showResolved, setShowResolved] = useUrlState('resolved', false, RESOLVED_CODEC);
  const [q, setQ] = useUrlState('q', '', stringCodec);
  // 렌더마다 Date.now()를 부르면 순수성 규칙 위반 — 화면을 연 시점 기준이면 충분하다
  const [openedAt] = useState(() => Date.now());
  const noRecentAttempt =
    !!health &&
    (!health.last_attempt_at || openedAt - Date.parse(health.last_attempt_at) > ERROR_WINDOW_DAYS * 86_400_000);

  // 연속 실패 0 = 실패했다가 그 뒤 다시 수집된 것. 할 일이 없어 기본은 숨긴다
  const failing = rows.filter((r) => r.consecutive_failures > 0);
  const resolvedCount = rows.length - failing.length;
  const summary = summarizeByChannel(failing);
  const pool = showResolved ? rows : failing;
  const channelRows = pool.filter((r) => channelFilter === 'all' || r.channel === channelFilter);
  // 같은 채널에서 여러 상품이 실패할 때 고칠 상품을 바로 찾게 — 상품명·브랜드, 띄어 쓴 말은 모두 포함해야 맞음
  const terms = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  // 원인별 건수는 검색 결과 기준 — 고른 원인의 건수와 목록이 어긋나지 않게
  const searchRows = channelRows.filter((r) =>
    terms.every((t) => `${r.brand_name ?? ''} ${r.product_name}`.toLowerCase().includes(t))
  );
  const filtered = searchRows.filter(
    (r) => causeFilter === 'all' || classifyCause(r.last_failure_message) === causeFilter
  );
  const causeCounts = searchRows.reduce<Partial<Record<ErrorCause, number>>>((acc, r) => {
    const c = classifyCause(r.last_failure_message);
    acc[c] = (acc[c] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <div>
      <div className="mb-4">
        <h1 className="text-2xl font-bold text-gray-900">수집 실패 기록</h1>
        <p className="text-xs text-gray-500 mt-1">최근 {ERROR_WINDOW_DAYS}일 · 지금도 실패 중인 곳</p>
      </div>

      {loading && <ErrorsSkeleton />}

      {fetchError && (
        <div role="alert" className="mx-auto max-w-md py-12 text-center">
          <p className="text-red-600">수집 실패 기록을 불러오지 못했어요: {fetchError}</p>
          <button
            type="button"
            onClick={() => refetch()}
            className="mt-3 min-h-9 rounded-md border border-gray-300 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50"
          >
            다시 불러오기
          </button>
        </div>
      )}

      {!loading && !fetchError && summary.length > 0 && (
        <section className="mb-4 rounded-lg border border-gray-200 bg-white" aria-label="채널별 실패">
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-xs text-gray-500">
              <tr>
                <th className="px-3 py-1.5 text-left font-medium">채널</th>
                <th className="px-3 py-1.5 text-left font-medium">원인</th>
                <th className="px-3 py-1.5 text-right font-medium">상품</th>
                <th className="px-3 py-1.5 text-right font-medium">연속 실패</th>
                <th className="px-3 py-1.5" />
              </tr>
            </thead>
            <tbody>
              {summary.map((s) => {
                const active = channelFilter === s.channel;
                return (
                  <tr key={s.channel} className={`border-t border-gray-100 ${active ? 'bg-blue-50' : ''}`}>
                    <td className="px-3 py-1.5 font-medium text-gray-900">{channelName(channels, s.channel)}</td>
                    <td className="px-3 py-1.5 text-gray-700">
                      <CauseHint
                        label={CAUSE_LABELS[s.cause]}
                        hint={failureHint(failing.find((r) => r.channel === s.channel && classifyCause(r.last_failure_message) === s.cause)?.last_failure_message)}
                      />
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums text-gray-700">{s.products}개</td>
                    <td className={`px-3 py-1.5 text-right tabular-nums ${s.maxStreak >= SEVERE_STREAK ? 'font-semibold text-red-600' : 'text-gray-700'}`}>
                      최대 {s.maxStreak}회
                    </td>
                    <td className="px-3 py-1.5 text-right">
                      <button
                        type="button"
                        aria-pressed={active}
                        onClick={() => setChannelFilter(active ? 'all' : s.channel)}
                        className="text-xs text-blue-600 hover:underline"
                      >
                        {active ? '전체 보기' : '이 채널만'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}

      {!loading && !fetchError && (rows.length > 0 || causeFilter !== 'all') && (
        <div className="mb-2 flex flex-wrap items-center gap-3 text-xs">
          <SearchInput value={q} onChange={setQ} placeholder="상품명·브랜드 검색…" />
          <select
            value={causeFilter}
            onChange={(e) => setCauseFilter(e.target.value as ErrorCause | 'all')}
            aria-label="원인"
            className="rounded border border-gray-300 bg-white px-2 py-1 text-gray-700"
          >
            <option value="all">전체 원인 ({searchRows.length})</option>
            {(Object.keys(CAUSE_LABELS) as ErrorCause[])
              // 선택된 원인은 0건이어도 남긴다 — 숨으면 필터가 걸린 줄 모르고 "실패 없음"으로 읽힌다
              .filter((c) => (causeCounts[c] ?? 0) > 0 || causeFilter === c)
              .map((c) => (
                <option key={c} value={c}>
                  {CAUSE_LABELS[c]} ({causeCounts[c] ?? 0})
                </option>
              ))}
          </select>
          {channelFilter !== 'all' && (
            <button
              type="button"
              onClick={() => setChannelFilter('all')}
              className="rounded-full border border-gray-300 px-2 py-0.5 text-gray-700 hover:bg-gray-50"
            >
              {channelName(channels, channelFilter)} <span aria-hidden="true">✕</span>
            </button>
          )}
          {resolvedCount > 0 && (
            <label className="ml-auto inline-flex items-center gap-1.5 text-gray-600">
              <input type="checkbox" checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} />
              해결된 것도 보기 ({resolvedCount})
            </label>
          )}
        </div>
      )}

      {!loading && !fetchError && filtered.length === 0 && (
        noRecentAttempt ? (
          // 실패 기록이 없는 이유가 "수집이 돌지 않아서"일 수 있다 — 정상으로 오독하지 않게 구분
          <div className="mx-auto max-w-md text-center py-12">
            <div className="text-gray-700 font-medium">최근 {ERROR_WINDOW_DAYS}일 동안 수집한 적이 없어요</div>
            <p className="mt-1 text-sm text-gray-500">
              실패가 없는 게 아니라 수집이 아예 돌지 않았어요.
              {health?.last_attempt_at && ` 마지막 시도: ${formatKstDateTime(health.last_attempt_at)}.`}
            </p>
          </div>
        ) : causeFilter !== 'all' && searchRows.length > 0 ? (
          <div className="text-center py-12 text-gray-500">
            선택한 원인({CAUSE_LABELS[causeFilter]})으로 실패한 곳이 없어요.
            <button type="button" onClick={() => setCauseFilter('all')} className="ml-2 text-blue-600 hover:underline">
              원인 필터 해제
            </button>
          </div>
        ) : terms.length > 0 && channelRows.length > 0 ? (
          <div className="text-center py-12 text-gray-500">
            ‘{q.trim()}’에 맞는 실패 기록이 없어요.
            <button type="button" onClick={() => setQ('')} className="ml-2 text-blue-600 hover:underline">
              검색어 지우기
            </button>
          </div>
        ) : (
          <div className="text-center py-12 text-gray-400">
            {channelFilter !== 'all'
              ? `${channelName(channels, channelFilter)} 채널은 지금 실패 중인 곳이 없어요.`
              : resolvedCount > 0
                ? '지금 실패 중인 곳이 없어요. 최근에 실패했던 곳은 모두 다시 수집됐어요.'
                : `최근 ${ERROR_WINDOW_DAYS}일 동안 수집 실패가 없어요.`}
          </div>
        )
      )}

      {!loading && !fetchError && filtered.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
          <table className="min-w-full text-xs">
            <thead className="bg-gray-50 text-gray-500">
              <tr>
                <th className="px-3 py-2 text-left font-medium">상품</th>
                <th className="px-3 py-2 text-left font-medium">채널</th>
                <th className="px-3 py-2 text-left font-medium">원인</th>
                <th className="px-3 py-2 text-right font-medium whitespace-nowrap">연속 실패</th>
                <th className="px-3 py-2 text-left font-medium whitespace-nowrap">마지막 실패</th>
                <th className="px-3 py-2 text-left font-medium whitespace-nowrap">마지막 성공</th>
                <th className="px-3 py-2">
                  <span className="sr-only">작업</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => {
                const resolved = r.consecutive_failures === 0;
                const cause = classifyCause(r.last_failure_message);
                const editHref = `/products/manage?id=${r.product_id}&panel=${r.product_id}&focus=${encodeURIComponent(r.channel)}&back=${encodeURIComponent(here)}`;
                return (
                  <tr
                    key={`${r.product_id}:${r.channel}`}
                    className={`border-t border-gray-100 ${resolved ? 'text-gray-400' : 'text-gray-700'}`}
                  >
                    {/* max-w-0 + w-full: 남는 폭을 상품명이 갖고 넘치면 한 줄로 자른다 */}
                    <td className="px-3 py-1.5 max-w-0 w-full">
                      <Link
                        href={detailHref(r.product_id, here)}
                        title={r.product_name}
                        className={`block truncate hover:text-blue-600 hover:underline ${resolved ? '' : 'text-gray-900'}`}
                      >
                        {r.brand_name && <span className="mr-1 text-purple-700">{r.brand_name}</span>}
                        {r.product_name}
                      </Link>
                      {/* 휴대폰은 작업 열이 표 오른쪽 끝이라 밀어야 보인다 — 상품명 아래에도 둔다 */}
                      <Link href={editHref} className="sm:hidden text-xs text-blue-600 hover:underline">
                        URL 수정
                      </Link>
                    </td>
                    <td className="px-3 py-1.5 whitespace-nowrap">{channelName(channels, r.channel)}</td>
                    {/* 사용자 말 설명은 눌러 펼치고, 수집기 원문은 개발자에게만 마우스를 올렸을 때 */}
                    <td className="px-3 py-1.5 whitespace-nowrap">
                      <CauseHint
                        label={resolved ? `해결됨 (${CAUSE_LABELS[cause]})` : CAUSE_LABELS[cause]}
                        hint={failureHint(r.last_failure_message)}
                        title={
                          isDeveloper
                            ? `${failureHint(r.last_failure_message)}\n수집 기록: ${r.last_failure_message}`
                            : undefined
                        }
                      />
                    </td>
                    <td
                      className={`px-3 py-1.5 text-right tabular-nums ${
                        r.consecutive_failures >= SEVERE_STREAK ? 'font-semibold text-red-600' : ''
                      }`}
                    >
                      {r.consecutive_failures}
                    </td>
                    <td className="px-3 py-1.5 whitespace-nowrap tabular-nums" title={formatKstDateTime(r.last_failure_at)}>
                      <time dateTime={r.last_failure_at}>{formatRelative(r.last_failure_at)}</time>
                    </td>
                    <td
                      className={`px-3 py-1.5 whitespace-nowrap tabular-nums ${!r.last_success_at && !resolved ? 'text-red-500' : ''}`}
                      title={r.last_success_at ? formatKstDateTime(r.last_success_at) : undefined}
                    >
                      {r.last_success_at ? <time dateTime={r.last_success_at}>{formatRelative(r.last_success_at)}</time> : '없음'}
                    </td>
                    <td className="px-3 py-1.5 whitespace-nowrap text-right">
                      <Link href={editHref} className="text-blue-600 hover:underline">
                        URL 수정
                      </Link>
                      <span className="mx-1.5 text-gray-300" aria-hidden="true">
                        ·
                      </span>
                      <Link href={detailHref(r.product_id, here)} className="text-blue-600 hover:underline">
                        가격 상세
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
