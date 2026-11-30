'use client';

import { useState } from 'react';
import Link from 'next/link';
import type { Channel, ChannelInfo } from '@/types/database';
import { useScrapeErrors, type ErrorGroupRow } from '@/hooks/useScrapeErrors';
import { ErrorsSkeleton } from '@/components/Skeleton';
import { useCollectionHealth } from '@/hooks/useCollectionHealth';
import { useChannels } from '@/hooks/useChannels';
import { useToast } from '@/components/Toast';
import Modal from '@/components/Modal';
import { channelColor, channelName, visibleChannels } from '@/lib/channel-utils';
import { formatKstDateTime } from '@/lib/date-utils';
import { useUrlState, enumCodec } from '@/hooks/useUrlState';
import {
  FAILURE_CAUSE_LABELS as CAUSE_LABELS,
  classifyFailure as classifyCause,
  type FailureCause as ErrorCause,
} from '@/lib/failure-cause';

/** api/errors group_by=product_channel의 조회 창과 같아야 한다 */
const ERROR_WINDOW_DAYS = 14;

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

const formatAbsolute = formatKstDateTime;

// 필터는 URL에 — 새로고침·링크 공유 후에도 같은 목록이 보이게
const CHANNEL_FILTER_CODEC = {
  parse: (raw: string | null): Channel | 'all' => raw || 'all',
  format: (v: Channel | 'all') => (v === 'all' ? null : v),
};
const CAUSE_FILTER_CODEC = enumCodec<ErrorCause | 'all'>(
  ['all', ...(Object.keys(CAUSE_LABELS) as ErrorCause[])],
  'all'
);

export default function ErrorsPage() {
  const { rows: allRows, loading, error: fetchError, refetch } = useScrapeErrors();
  const { channels: registry } = useChannels();
  const channels = visibleChannels(registry ?? []);
  // 숨긴 채널(다나와)의 과거 실패는 더 할 일이 없으니 보이지 않게
  const rows = registry
    ? allRows.filter((r) => channels.some((c) => c.code === r.channel))
    : allRows;
  const { health } = useCollectionHealth();
  const toast = useToast();
  // 같은 상품이 여러 채널 카드로 나뉘어 보이므로 조치 상태는 상품 단위로 묶는다
  const [busyById, setBusyById] = useState<Record<string, 'recollect' | 'deactivate'>>({});
  const setBusy = (id: string, v: 'recollect' | 'deactivate' | null) =>
    setBusyById((prev) => {
      const next = { ...prev };
      if (v) next[id] = v;
      else delete next[id];
      return next;
    });

  const handleRecollect = async (productId: string) => {
    setBusy(productId, 'recollect');
    try {
      const res = await fetch(`/api/collect/product/${productId}`, { method: 'POST' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || '수집 요청 실패');
        return;
      }
      const ok = body.success ?? 0;
      const failed = body.failed ?? 0;
      if (failed === 0 && ok > 0) toast.success(`수집 성공 (${ok}개 채널)`);
      else if (ok > 0) toast.show(`${ok}개 성공, ${failed}개 실패`, 'info');
      else toast.error(`다시 실패했습니다 (${failed}개 채널)`);
      refetch();
    } catch {
      toast.error('수집 요청 중 오류가 발생했습니다.');
    } finally {
      setBusy(productId, null);
    }
  };

  const handleDeactivate = async (productId: string) => {
    setBusy(productId, 'deactivate');
    try {
      // toggle API는 현재 값을 뒤집어, 이미 비활성인 상품이면 오히려 켜진다 — 값을 명시해 끈다
      const res = await fetch(`/api/products/${productId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: false }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        toast.error(`비활성화 실패: ${body.error ?? res.statusText}. 잠시 후 다시 시도하세요.`);
        return;
      }
      toast.success('비활성화했습니다. 상품 관리에서 다시 켤 수 있습니다.');
      refetch();
    } catch {
      toast.error('비활성화 중 네트워크 오류가 났습니다. 연결을 확인하고 다시 시도하세요.');
    } finally {
      setBusy(productId, null);
    }
  };
  // 비활성화는 수집 대상에서 빠지는 일이라 한 번 확인한다 (되돌리기는 상품 관리에서만 가능)
  const [confirmDeactivate, setConfirmDeactivate] = useState<ErrorGroupRow | null>(null);
  const [channelFilter, setChannelFilter] = useUrlState<Channel | 'all'>(
    'channel',
    'all',
    CHANNEL_FILTER_CODEC
  );
  const noRecentAttempt =
    !!health &&
    (!health.last_attempt_at ||
      Date.now() - Date.parse(health.last_attempt_at) > ERROR_WINDOW_DAYS * 86_400_000);

  const [causeFilter, setCauseFilter] = useUrlState<ErrorCause | 'all'>(
    'cause',
    'all',
    CAUSE_FILTER_CODEC
  );
  const channelRows = rows.filter((r) => channelFilter === 'all' || r.channel === channelFilter);
  const filtered = channelRows.filter(
    (r) => causeFilter === 'all' || classifyCause(r.last_failure_message) === causeFilter
  );
  // 채널 필터를 건 상태 기준 원인별 건수 — 0건 원인은 칩을 숨겨 줄을 짧게 유지
  const causeCounts = channelRows.reduce<Partial<Record<ErrorCause, number>>>((acc, r) => {
    const c = classifyCause(r.last_failure_message);
    acc[c] = (acc[c] ?? 0) + 1;
    return acc;
  }, {});

  const countByChannel = rows.reduce<Record<string, number>>((acc, r) => {
    acc[r.channel] = (acc[r.channel] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <div>
      <Modal
        open={confirmDeactivate !== null}
        onClose={() => setConfirmDeactivate(null)}
        title="상품 비활성화"
        size="sm"
      >
        {confirmDeactivate && (
          <div className="space-y-4 text-sm text-gray-700">
            <p>
              <strong className="break-words">{confirmDeactivate.product_name}</strong>을(를)
              수집 대상에서 뺍니다. 모든 채널의 수집이 멈추고 대시보드에서도 빠집니다.
            </p>
            <p className="text-gray-500">상품 관리 화면에서 언제든 다시 활성화할 수 있습니다.</p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeactivate(null)}
                className="min-h-9 px-4 py-2 rounded-md border border-gray-300 text-gray-700 hover:bg-gray-50"
              >
                취소
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = confirmDeactivate.product_id;
                  setConfirmDeactivate(null);
                  handleDeactivate(id);
                }}
                className="min-h-9 px-4 py-2 rounded-md bg-red-600 text-white hover:bg-red-700"
              >
                비활성화
              </button>
            </div>
          </div>
        )}
      </Modal>
      <div className="flex items-center justify-between mb-4 flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">수집 에러 로그</h1>
          <p className="text-xs text-gray-500 mt-1">
            최근 14일 기준 · 상품 × 채널 그룹 · 연속 실패 많은 순
          </p>
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="채널 필터">
          <FilterChip
            label="전체"
            count={rows.length}
            active={channelFilter === 'all'}
            onClick={() => setChannelFilter('all')}
          />
          {channels.map((ch) => (
            <FilterChip
              key={ch.code}
              label={ch.name}
              count={countByChannel[ch.code] ?? 0}
              active={channelFilter === ch.code}
              onClick={() => setChannelFilter(ch.code)}
              dotColor={channelColor(channels, ch.code)}
            />
          ))}
        </div>
      </div>

      {(channelRows.length > 0 || causeFilter !== 'all') && (
        <div className="mb-4 flex flex-wrap items-center gap-2" role="group" aria-label="원인 필터">
          <span className="text-xs text-gray-500" aria-hidden="true">
            원인
          </span>
          <FilterChip
            label="전체"
            count={channelRows.length}
            active={causeFilter === 'all'}
            onClick={() => setCauseFilter('all')}
          />
          {(Object.keys(CAUSE_LABELS) as ErrorCause[])
            // 선택된 원인은 0건이어도 보여야 한다 — 숨으면 필터가 걸린 줄 모르고 "에러 없음"으로 읽힌다
            .filter((c) => (causeCounts[c] ?? 0) > 0 || causeFilter === c)
            .map((c) => (
              <FilterChip
                key={c}
                label={CAUSE_LABELS[c]}
                count={causeCounts[c] ?? 0}
                active={causeFilter === c}
                onClick={() => setCauseFilter(c)}
              />
            ))}
        </div>
      )}

      {loading && <ErrorsSkeleton />}

      {fetchError && (
        <div role="alert" className="mx-auto max-w-md py-12 text-center">
          <p className="text-red-600">에러 로그를 불러오지 못했습니다: {fetchError}</p>
          <button
            type="button"
            onClick={() => refetch()}
            className="mt-3 min-h-9 rounded-md border border-gray-300 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50"
          >
            다시 불러오기
          </button>
        </div>
      )}

      {!loading && !fetchError && filtered.length === 0 && (
        noRecentAttempt ? (
          // 실패 기록이 없는 이유가 "수집이 돌지 않아서"일 수 있다 — 정상으로 오독하지 않게 구분
          <div className="mx-auto max-w-md text-center py-12">
            <div className="text-gray-700 font-medium">최근 14일간 수집 시도가 없습니다</div>
            <p className="mt-1 text-sm text-gray-500">
              에러가 없는 것이 아니라 수집 자체가 돌지 않았습니다.
              {health?.last_attempt_at &&
                ` 마지막 시도: ${formatAbsolute(health.last_attempt_at)}.`}
            </p>
          </div>
        ) : causeFilter !== 'all' && channelRows.length > 0 ? (
          <div className="text-center py-12 text-gray-500">
            선택한 원인({CAUSE_LABELS[causeFilter]})에 해당하는 에러가 없습니다.
            <button
              type="button"
              onClick={() => setCauseFilter('all')}
              className="ml-2 text-blue-600 hover:underline"
            >
              원인 필터 해제
            </button>
          </div>
        ) : (
          <div className="text-center py-12 text-gray-400">
            {channelFilter === 'all'
              ? '최근 14일간 수집 에러가 없습니다.'
              : `${channelName(channels, channelFilter)} 채널의 수집 에러가 없습니다.`}
          </div>
        )
      )}

      {!loading && !fetchError && filtered.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {filtered.map((r) => (
            <ErrorGroupCard
              key={`${r.product_id}:${r.channel}`}
              row={r}
              channels={channels}
              busy={busyById[r.product_id] ?? null}
              onRecollect={handleRecollect}
              onDeactivate={setConfirmDeactivate}
            />
          ))}
        </div>
      )}
    </div>
  );
}

interface ErrorGroupCardProps {
  row: ErrorGroupRow;
  channels: ChannelInfo[];
  /** 이 카드의 상품에 진행 중인 조치 */
  busy: 'recollect' | 'deactivate' | null;
  onRecollect: (productId: string) => void;
  onDeactivate: (row: ErrorGroupRow) => void;
}

function ErrorGroupCard({ row, channels, busy, onRecollect, onDeactivate }: ErrorGroupCardProps) {
  const severe = row.consecutive_failures >= 3;
  const dot = channelColor(channels, row.channel);
  return (
    <div
      className={`rounded-lg border p-4 bg-white ${
        severe ? 'border-red-300 shadow-sm' : 'border-gray-200'
      }`}
    >
      <div className="flex items-start justify-between gap-2 mb-2">
        <div className="min-w-0 flex-1">
          {row.brand_name && (
            <div className="text-xs font-semibold text-purple-700 mb-0.5">
              {row.brand_name}
            </div>
          )}
          <Link
            href={`/products/${row.product_id}`}
            className="font-medium text-gray-900 hover:text-blue-600 hover:underline text-sm leading-tight break-keep"
          >
            {row.product_name}
          </Link>
        </div>
        <span
          className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap"
          style={{ color: dot }}
        >
          <span
            className="inline-block w-1.5 h-1.5 rounded-full"
            style={{ backgroundColor: dot }}
          />
          {channelName(channels, row.channel)}
        </span>
      </div>

      <div className="flex items-baseline gap-2 mb-2">
        <span
          className={`text-2xl font-bold tabular-nums ${
            severe ? 'text-red-600' : 'text-gray-700'
          }`}
        >
          {row.consecutive_failures}
        </span>
        <span className="text-xs text-gray-500">연속 실패</span>
        {severe && (
          <span className="text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded px-1.5 py-0.5 ml-auto">
            <span aria-hidden="true">⚠ </span>점검 필요
          </span>
        )}
      </div>

      <dl className="text-xs space-y-1 text-gray-600 border-t border-gray-100 pt-2">
        {/* 절대 시각은 title(터치에서 안 보임)이 아니라 화면에 — 상대 시간과 함께 */}
        <div className="flex justify-between gap-2">
          <dt className="text-gray-500">마지막 실패</dt>
          <dd className="text-gray-700 tabular-nums text-right">
            <time dateTime={row.last_failure_at}>
              {formatRelative(row.last_failure_at)}
              <span className="ml-1 text-gray-400">{formatAbsolute(row.last_failure_at)}</span>
            </time>
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-gray-500">마지막 성공</dt>
          <dd
            className={`tabular-nums text-right ${row.last_success_at ? 'text-gray-700' : 'text-red-500'}`}
          >
            {row.last_success_at ? (
              <time dateTime={row.last_success_at}>
                {formatRelative(row.last_success_at)}
                <span className="ml-1 text-gray-400">{formatAbsolute(row.last_success_at)}</span>
              </time>
            ) : (
              '없음'
            )}
          </dd>
        </div>
      </dl>

      <div className="mt-2 text-[11px] text-red-600 font-mono break-words bg-red-50 rounded px-2 py-1">
        {row.last_failure_message}
      </div>

      {/* 원인을 본 자리에서 바로 조치하도록 — 상세로 갔다가 관리 화면으로 다시 가는 왕복을 줄인다 */}
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => onRecollect(row.product_id)}
          disabled={busy !== null}
          className="min-h-8 px-2.5 py-1 text-xs rounded border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 disabled:opacity-50"
        >
          {busy === 'recollect' ? (
            '수집 중…'
          ) : (
            <>
              <span aria-hidden="true">↻ </span>다시 수집
            </>
          )}
        </button>
        <Link
          href={`/products/manage?id=${row.product_id}`}
          className="min-h-8 inline-flex items-center px-2.5 py-1 text-xs rounded border border-gray-300 text-gray-700 hover:bg-gray-50"
        >
          <span aria-hidden="true">✏ </span>URL 수정
        </Link>
        <button
          type="button"
          onClick={() => onDeactivate(row)}
          disabled={busy !== null}
          className="min-h-8 px-2.5 py-1 text-xs rounded border border-gray-300 text-gray-700 hover:bg-gray-50 disabled:opacity-50"
        >
          {busy === 'deactivate' ? (
            '처리 중…'
          ) : (
            <>
              <span aria-hidden="true">🚫 </span>비활성화
            </>
          )}
        </button>
        <Link
          href={`/products/${row.product_id}`}
          aria-label={`${row.product_name} 상세`}
          className="ml-auto text-xs text-blue-600 hover:underline"
        >
          상세 <span aria-hidden="true">→</span>
        </Link>
      </div>
    </div>
  );
}

interface FilterChipProps {
  label: string;
  count: number;
  active: boolean;
  onClick: () => void;
  dotColor?: string;
}

function FilterChip({ label, count, active, onClick, dotColor }: FilterChipProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
        active
          ? 'bg-gray-900 text-white border-gray-900'
          : 'bg-white text-gray-700 border-gray-300 hover:border-gray-400'
      }`}
    >
      {dotColor && (
        <span
          className="inline-block w-1.5 h-1.5 rounded-full mr-1"
          style={{ backgroundColor: dotColor }}
          aria-hidden="true"
        />
      )}
      {label}
      <span className={`ml-1.5 tabular-nums ${active ? 'text-gray-300' : 'text-gray-500'}`}>
        {count.toLocaleString('ko-KR')}
      </span>
    </button>
  );
}
