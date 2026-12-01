'use client';

import { useState, useMemo, useEffect } from 'react';
import { useToast } from '@/components/Toast';
import { KpiCardSkeleton, Skeleton } from '@/components/Skeleton';
import Sparkline from '@/components/Sparkline';
import { useBrightdataUsage, type Bucket } from '@/hooks/useBrightdataUsage';
import { formatKstDateTime } from '@/lib/date-utils';
import { useChannels } from '@/hooks/useChannels';
import { channelName } from '@/lib/channel-utils';

interface BalanceResponse {
  balance: number | null;
  pendingBalance: number | null;
  pendingCosts: number | null;
  currency: string;
  fetchedAt: string;
}

interface BalanceErrorResponse {
  code?: string;
  permissionUrl?: string;
}

const NUM1 = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 1 });
const NUM2 = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 2 });
// 손으로 만든 `$${toFixed(2)}`는 $1,000 이상에서 천 단위 구분이 빠진다
const USD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

// 단위 앞은 줄바꿈 없는 공백 — "1.2" 와 "MB"가 다른 줄로 갈라지지 않게
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${NUM1.format(bytes)} B`;
  if (bytes < 1024 * 1024) return `${NUM1.format(bytes / 1024)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${NUM1.format(bytes / 1024 / 1024)} MB`;
  return `${NUM2.format(bytes / 1024 / 1024 / 1024)} GB`;
}

function formatNumber(n: number): string {
  return n.toLocaleString('ko-KR');
}

function formatUsd(amount: number): string {
  return USD.format(amount);
}

function formatMs(ms: number): string {
  return `${formatNumber(ms)} ms`;
}

export default function BrightDataPage() {
  const toast = useToast();
  // 사용량 로그의 채널은 코드(coupang 등) — 화면에는 표시명으로
  const { channels: registry } = useChannels();
  const { usage, sync, loading, error, refetch } = useBrightdataUsage();
  const [balance, setBalance] = useState<BalanceResponse | null>(null);
  const [balanceError, setBalanceError] = useState<string | null>(null);
  const [balanceErrorMeta, setBalanceErrorMeta] = useState<BalanceErrorResponse | null>(null);
  const [balanceLoading, setBalanceLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);

  const projected = usage?.projected ?? null;
  const official = usage?.official ?? null;

  // 월 예상 비용은 공식 과금 기준(누적 official 비용을 월 경과율로 나눠 월말 추정)을 우선하고,
  // 공식 값이 없으면 로컬 성공수 기반 projected로 폴백한다.
  const officialMonthlyCostUsd = useMemo(() => {
    if (official && projected && projected.elapsedMonthRatio > 0) {
      return official.estimatedCostUsd / projected.elapsedMonthRatio;
    }
    return projected?.estimatedCostUsd ?? null;
  }, [official, projected]);

  const officialProjectedRequests = useMemo(() => {
    if (official && projected && projected.elapsedMonthRatio > 0) {
      return Math.round(official.totalRequests / projected.elapsedMonthRatio);
    }
    return projected?.total ?? null;
  }, [official, projected]);

  const balanceRunwayMonths = useMemo(() => {
    if (!balance || typeof balance.balance !== 'number') return null;
    if (!officialMonthlyCostUsd || officialMonthlyCostUsd <= 0) return null;
    return balance.balance / officialMonthlyCostUsd;
  }, [balance, officialMonthlyCostUsd]);

  // 마운트 조회는 effect 안에서 동기 setState를 하지 않도록 로딩 표시를 초기 state로 대신한다
  const loadBalance = () => {
    setBalanceLoading(true);
    setBalanceError(null);
    setBalanceErrorMeta(null);
    return fetchBalance();
  };

  const fetchBalance = async () => {
    try {
      const res = await fetch('/api/brightdata/balance', { cache: 'no-store' });
      const body = await res.json();
      if (!res.ok) {
        setBalanceError(body.error ?? '잔액을 불러오지 못했어요.');
        setBalanceErrorMeta({
          code: body.code,
          permissionUrl: body.permissionUrl,
        });
        return;
      }
      setBalance(body);
    } catch (err) {
      setBalanceError(err instanceof Error ? err.message : '잔액을 불러오지 못했어요.');
    } finally {
      setBalanceLoading(false);
    }
  };

  // 잔액은 usage/sync를 담당하는 useBrightdataUsage와 별개로 마운트 시 1회 조회
  useEffect(() => {
    fetchBalance();
  }, []);

  const runSync = async () => {
    setSyncing(true);
    try {
      const res = await fetch('/api/brightdata/sync', { method: 'POST', body: '{}' });
      const body = await res.json();
      if (!res.ok) {
        toast.error(
          `Bright Data 집계를 가져오지 못했어요: ${body.error ?? '응답이 없어요'}. 잠시 후 다시 시도해 주세요. 계속 안 되면 Bright Data 접속 키를 확인해 주세요.`
        );
        return;
      }
      toast.success('Bright Data 집계를 가져왔어요');
      await refetch();
    } catch (err) {
      toast.error(
        `Bright Data 집계를 가져오다 오류가 났어요: ${err instanceof Error ? err.message : '알 수 없는 오류'}. 연결을 확인하고 다시 시도해 주세요.`
      );
    } finally {
      setSyncing(false);
    }
  };

  if (loading) {
    return (
      <div>
        <h1 className="text-2xl font-bold text-gray-900 mb-6">Bright Data 사용량</h1>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
          <KpiCardSkeleton />
          <KpiCardSkeleton />
          <KpiCardSkeleton />
        </div>
        <div className="bg-white rounded-lg shadow-sm border p-6 mb-6 space-y-2">
          <Skeleton className="h-4 w-32 mb-3" />
          <Skeleton className="h-8" />
          <Skeleton className="h-8" />
          <Skeleton className="h-8" />
        </div>
      </div>
    );
  }
  if (error) {
    return (
      <div role="alert" className="mx-auto max-w-md py-12 text-center">
        <p className="text-red-600">사용량을 불러오지 못했어요: {error}</p>
        <button
          type="button"
          onClick={() => refetch()}
          className="mt-3 min-h-9 rounded-md border border-gray-300 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50"
        >
          다시 불러오기
        </button>
      </div>
    );
  }
  if (!usage) return null;

  return (
    <div>
      <h1 className="text-2xl font-bold text-gray-900 mb-4">Bright Data 사용량</h1>

      {/* 한눈 요약 — 사용자가 이 화면에 오는 이유(돈이 얼마 들고, 얼마 남았나)를 맨 위 세 숫자로 */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-6">
        <HeadlineStat
          label="이번 달 비용"
          value={formatUsd(official ? official.estimatedCostUsd : usage.month.estimatedCostUsd)}
          note={official ? 'Bright Data 청구 기준' : '자체 집계로 추정'}
        />
        <HeadlineStat
          label="월말 예상"
          value={
            officialMonthlyCostUsd !== null
              ? formatUsd(officialMonthlyCostUsd)
              : projected
                ? formatUsd(projected.estimatedCostUsd)
                : '—'
          }
          note={official ? 'Bright Data 청구 기준으로 추정' : '자체 집계로 추정'}
        />
        <HeadlineStat
          label="계정 잔액"
          value={balance && balance.balance !== null ? formatUsd(balance.balance) : '—'}
          note={
            balanceError
              ? '불러오지 못했어요 (아래 참고)'
              : balanceRunwayMonths !== null
                ? `지금 쓰는 속도면 ${balanceRunwayMonths.toFixed(1)}개월`
                : balance === null
                  ? '불러오는 중'
                  : ''
          }
          danger={!!balanceError || (balanceRunwayMonths !== null && balanceRunwayMonths < 1)}
        />
      </div>

      {/* 계정 잔액 */}
      <div className="bg-white rounded-lg shadow-sm border p-6 mb-6">
        <div className="flex items-start justify-between gap-4">
          <div className="flex-1">
            <div className="text-sm text-gray-500 mb-2">계정 잔액 (USD)</div>
            {balanceError ? (
              <div className="text-sm text-amber-700">
                <div>{balanceError}</div>
                {balanceErrorMeta?.code === 'permission_denied' &&
                  balanceErrorMeta.permissionUrl && (
                  <a
                    href={balanceErrorMeta.permissionUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-block mt-1 text-blue-600 hover:text-blue-700 underline"
                  >
                    Bright Data 접속 키 권한 설정 열기
                  </a>
                )}
                <div className="mt-1 text-xs text-gray-500">
                  잔액만 불러오지 못했어요. 사용량과 예상 비용은 자체 집계로 계속 계산해요.
                </div>
              </div>
            ) : balance === null ? (
              <div className="text-sm text-gray-500">불러오는 중…</div>
            ) : (
              <div className="flex items-baseline gap-6 flex-wrap">
                <div>
                  <div className="text-3xl font-bold text-gray-900">
                    {balance.balance !== null ? formatUsd(balance.balance) : '—'}
                  </div>
                  <div className="text-xs text-gray-400 mt-1">사용 가능</div>
                </div>
                <div>
                  <div className="text-xl font-semibold text-gray-700">
                    {balance.pendingCosts !== null ? formatUsd(balance.pendingCosts) : '—'}
                  </div>
                  <div className="text-xs text-gray-400 mt-1">이번 달 미청구 금액</div>
                </div>
                {balanceRunwayMonths !== null && officialMonthlyCostUsd !== null && (
                  <div>
                    <div
                      className={`text-xl font-semibold ${
                        balanceRunwayMonths < 1 ? 'text-red-600' : 'text-gray-700'
                      }`}
                    >
                      {balanceRunwayMonths.toFixed(1)}개월
                    </div>
                    <div className="text-xs text-gray-400 mt-1">
                      지금 쓰는 속도 기준 (월 {formatUsd(officialMonthlyCostUsd)})
                    </div>
                  </div>
                )}
                <div className="text-xs text-gray-400 self-end">
                  {formatKstDateTime(balance.fetchedAt)} 조회
                </div>
              </div>
            )}
          </div>
          <button
            onClick={loadBalance}
            disabled={balanceLoading}
            className="px-3 py-1.5 text-sm border rounded-md hover:bg-gray-50 disabled:opacity-50"
          >
            {balanceLoading ? '불러오는 중…' : '새로고침'}
          </button>
        </div>
      </div>

      {/* 오늘/이번 달/예상 KPI */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
        <BucketCard title="오늘" bucket={usage.today} costLabel="자체 집계 · 참고용" />

        {/* 이번 달 비용 — 공식 과금 기준 우선, 없으면 로컬 추정 */}
        <div className="bg-white rounded-lg shadow-sm border p-6">
          <div className="text-sm text-gray-500 mb-2">이번 달</div>
          <div className="text-3xl font-bold text-gray-900 mb-1">
            {formatNumber(official ? official.totalRequests : usage.month.total)}
          </div>
          <div className="text-lg font-semibold text-blue-600 mb-3">
            {formatUsd(official ? official.estimatedCostUsd : usage.month.estimatedCostUsd)}
            <span className="text-xs text-gray-400 ml-1">
              {official ? 'Bright Data 청구 기준' : '자체 집계로 추정'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div>
              <div className="text-gray-500">
                {official ? 'Bright Data 청구 요청 수' : '자체 집계 성공'}
              </div>
              <div className="font-semibold text-gray-700">
                {formatNumber(official ? official.totalRequests : usage.month.success)}
              </div>
            </div>
            <div>
              <div className="text-gray-500">자체 집계 요청 수</div>
              <div className="font-semibold text-gray-700">
                {formatNumber(usage.month.total)}
              </div>
            </div>
          </div>
        </div>

        {projected && (
          <div className="bg-white rounded-lg shadow-sm border p-6">
            <div className="text-sm text-gray-500 mb-2">월말 예상</div>
            <div className="text-3xl font-bold text-gray-900 mb-1">
              {formatNumber(officialProjectedRequests ?? projected.total)}
            </div>
            <div className="text-lg font-semibold text-blue-600 mb-3">
              {formatUsd(officialMonthlyCostUsd ?? projected.estimatedCostUsd)}
              <span className="text-xs text-gray-400 ml-1">
                {official ? '예상 비용 (Bright Data 청구 기준)' : '예상 비용 (자체 집계로 추정)'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <div className="text-gray-500">예상 데이터 양</div>
                <div className="font-semibold text-gray-700">
                  {formatBytes(projected.bytes)}
                </div>
              </div>
              <div>
                <div className="text-gray-500">이번 달 지난 비율</div>
                <div className="font-semibold text-gray-700">
                  {(projected.elapsedMonthRatio * 100).toFixed(1)}%
                </div>
              </div>
            </div>
            {/* 바로 위 % 숫자와 같은 정보 — 스크린리더에 중복으로 읽히지 않게 */}
            <div className="mt-2 w-full bg-gray-100 rounded-full h-1.5 overflow-hidden" aria-hidden="true">
              <div
                className="bg-blue-500 h-1.5"
                style={{
                  width: `${Math.round(projected.elapsedMonthRatio * 100)}%`,
                }}
              />
            </div>
            <div className="mt-2 text-xs text-gray-500">
              {official
                ? `Bright Data 청구 요청 ${formatNumber(officialProjectedRequests ?? 0)}건 기준`
                : `성공 요청 ${formatNumber(projected.success)}건 기준 (자체 집계로 추정)`}
            </div>
          </div>
        )}
      </div>

      {/* 산정 방식 설명은 매번 읽을 필요가 없어 접어 둔다 */}
      <details className="bg-blue-50 border border-blue-100 rounded-lg px-4 py-3 mb-6 text-sm text-blue-900">
        <summary className="cursor-pointer font-medium">비용은 어떻게 계산하나요?</summary>
        <div className="mt-2">
        비용은 Bright Data가 청구하는 요청 수를 기준으로 계산해요
        {official ? '' : ' (Bright Data 집계를 불러오지 못하면 자체 집계로 추정해요)'}. 자체 집계는
        다시 시도한 요청과 막히거나 빈 응답까지 세서 실제 청구보다 많을 수 있어 참고용
        이에요. 요금은 1,000건당 {formatUsd(usage.pricing.cpmUsd)}
        {usage.pricing.includedRequests > 0
          ? `, 기본 포함 요청 ${formatNumber(usage.pricing.includedRequests)}건`
          : ''}
        {usage.pricing.monthlyCommitmentUsd > 0
          ? `, 월 기본료 ${formatUsd(usage.pricing.monthlyCommitmentUsd)}`
          : ''}
        이에요.
        </div>
      </details>

      {/* 채널별 분포 */}
      <div className="bg-white rounded-lg shadow-sm border p-6 mb-6">
        {official ? (
          <>
            <h2 className="text-lg font-semibold text-gray-800 mb-4">
              채널별 (이번 달 · Bright Data 청구 기준)
            </h2>
            {official.byChannel.length === 0 ? (
              <div className="text-sm text-gray-500">데이터 없음</div>
            ) : (
              <table className="w-full text-sm tabular-nums">
                <thead className="text-gray-500 text-left">
                  <tr>
                    <th className="py-2">채널</th>
                    <th className="py-2 text-right">청구 요청 수</th>
                    <th className="py-2 text-right">청구 비용</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {official.byChannel.map((c) => (
                    <tr key={c.channel}>
                      <td className="py-2 font-medium text-gray-900">
                        {channelName(registry ?? [], c.channel)}
                      </td>
                      <td className="py-2 text-right text-gray-700">
                        {formatNumber(c.requests)}
                      </td>
                      <td className="py-2 text-right text-blue-700 font-medium">
                        {formatUsd(c.estimatedCostUsd)}
                      </td>
                    </tr>
                  ))}
                  <tr className="border-t-2 border-gray-200 font-semibold">
                    <td className="py-2 text-gray-900">합계</td>
                    <td className="py-2 text-right text-gray-900">
                      {formatNumber(official.totalRequests)}
                    </td>
                    <td className="py-2 text-right text-blue-700">
                      {formatUsd(official.estimatedCostUsd)}
                    </td>
                  </tr>
                </tbody>
              </table>
            )}
          </>
        ) : (
          <>
            <h2 className="text-lg font-semibold text-gray-800 mb-4">
              채널별 (이번 달 · 자체 집계)
            </h2>
            {usage.byChannel.length === 0 ? (
              <div className="text-sm text-gray-500">데이터 없음</div>
            ) : (
              <table className="w-full text-sm tabular-nums">
                <thead className="text-gray-500 text-left">
                  <tr>
                    <th className="py-2">채널</th>
                    <th className="py-2 text-right">요청 수</th>
                    <th className="py-2 text-right">성공</th>
                    <th className="py-2 text-right">예상 비용</th>
                    <th className="py-2 text-right">실패율</th>
                    <th className="py-2 text-right">평균 응답 시간</th>
                    <th className="py-2 text-right">데이터 양</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {usage.byChannel.map((c) => (
                    <tr key={c.channel}>
                      <td className="py-2 font-medium text-gray-900">
                        {channelName(registry ?? [], c.channel)}
                      </td>
                      <td className="py-2 text-right text-gray-700">{formatNumber(c.total)}</td>
                      <td className="py-2 text-right text-gray-700">{formatNumber(c.success)}</td>
                      <td className="py-2 text-right text-blue-700 font-medium">
                        {formatUsd(c.estimatedCostUsd)}
                      </td>
                      <td className="py-2 text-right text-gray-700">
                        {c.total === 0 ? '-' : `${((c.failed / c.total) * 100).toFixed(1)}%`}
                      </td>
                      <td className="py-2 text-right text-gray-700">{formatMs(c.avgDurationMs)}</td>
                      <td className="py-2 text-right text-gray-700">{formatBytes(c.bytes)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}
      </div>

      {/* 일별 추이 (로컬 관측 · 재시도·무효응답 포함, 참고용) */}
      <div className="bg-white rounded-lg shadow-sm border p-6 mb-6">
        <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
          <div>
            <h2 className="text-lg font-semibold text-gray-800">일별 추이 (최근 14일)</h2>
            <p className="text-xs text-gray-400 mt-0.5">
              자체 집계 · 다시 시도·막힘·빈 응답 포함 · 참고용
            </p>
          </div>
          {usage.daily.length >= 2 && (
            <div className="flex items-center gap-2 text-xs text-gray-500">
              <span>요청 수</span>
              <Sparkline
                values={usage.daily.map((d) => d.total)}
                width={140}
                height={28}
                label="최근 14일 요청 수"
                unit="건"
              />
            </div>
          )}
        </div>
        {usage.daily.length === 0 ? (
          <div className="text-sm text-gray-500">데이터 없음</div>
        ) : (
          <table className="w-full text-sm tabular-nums">
            <thead className="text-gray-500 text-left">
              <tr>
                <th className="py-2">날짜</th>
                <th className="py-2 text-right">요청 수</th>
                <th className="py-2 text-right">실패</th>
                <th className="py-2 text-right">예상 비용</th>
                <th className="py-2 text-right">평균 응답 시간</th>
                <th className="py-2 text-right">데이터 양</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {usage.daily.map((d) => (
                <tr key={d.date}>
                  <td className="py-2 text-gray-700">{d.date}</td>
                  <td className="py-2 text-right text-gray-700">{formatNumber(d.total)}</td>
                  <td className="py-2 text-right text-gray-700">{formatNumber(d.failed)}</td>
                  <td className="py-2 text-right text-blue-700 font-medium">
                    {formatUsd(d.estimatedCostUsd)}
                  </td>
                  <td className="py-2 text-right text-gray-700">{formatMs(d.avgDurationMs)}</td>
                  <td className="py-2 text-right text-gray-700">{formatBytes(d.bytes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* 공식 통계 동기화 (A) */}
      <div className="bg-white rounded-lg shadow-sm border p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold text-gray-800">Bright Data 집계와 비교</h2>
          <button
            onClick={runSync}
            disabled={syncing}
            className="px-4 py-2 text-sm bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:opacity-50"
          >
            {syncing ? '가져오는 중…' : '지금 가져오기'}
          </button>
        </div>

        {!sync || !sync.latest ? (
          <div className="text-sm text-gray-500">
            아직 가져온 집계가 없어요. &ldquo;지금 가져오기&rdquo;를 눌러 Bright Data 집계를 가져와 주세요.
          </div>
        ) : (
          <div className="space-y-1 text-sm">
            <div className="text-gray-700">
              기간:{' '}
              <span className="font-semibold">
                {sync.latest.period_start} ~ {sync.latest.period_end}
              </span>{' '}
              <span className="text-gray-500">({formatKstDateTime(sync.latest.fetched_at)}에 가져옴)</span>
            </div>
            <div className="text-gray-700">
              Bright Data 집계 요청 수:{' '}
              <span className="font-semibold">
                {sync.latest.request_count !== null ? formatNumber(sync.latest.request_count) : '—'}
              </span>
              {sync.latest.request_count !== null && (
                <span className="ml-2 text-blue-600 font-semibold">
                  ({formatUsd((sync.latest.request_count / 1000) * usage.pricing.cpmUsd)})
                </span>
              )}
            </div>
            <div className="text-gray-700">
              자체 집계 요청 수:{' '}
              <span className="font-semibold">{formatNumber(sync.localCount ?? 0)}</span>
              <span className="ml-2 text-gray-500">
                성공 {formatNumber(sync.localSuccessCount ?? 0)}건
              </span>
              <span className="ml-2 text-blue-600 font-semibold">
                ({formatUsd(((sync.localSuccessCount ?? 0) / 1000) * usage.pricing.cpmUsd)})
              </span>
            </div>
            {sync.drift !== null && (
              <div className={sync.drift !== 0 ? 'text-amber-700' : 'text-green-700'}>
                차이: {sync.drift > 0 ? '+' : ''}
                {formatNumber(sync.drift)}{' '}
                <span className="text-xs text-gray-500">
                  (Bright Data 집계 - 자체 집계, 0에 가까울수록 정확해요)
                </span>
              </div>
            )}
            {sync.latest.bandwidth_bytes !== null && (
              <div className="text-gray-700">
                Bright Data 집계 데이터 양: <span className="font-semibold">{formatBytes(sync.latest.bandwidth_bytes)}</span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function BucketCard({
  title,
  bucket,
  cost,
  costLabel,
}: {
  title: string;
  bucket: Bucket;
  cost?: number;
  costLabel?: string;
}) {
  const failRate = bucket.total === 0 ? 0 : (bucket.failed / bucket.total) * 100;
  const displayCost = cost ?? bucket.estimatedCostUsd;
  return (
    <div className="bg-white rounded-lg shadow-sm border p-6">
      <div className="text-sm text-gray-500 mb-2">{title}</div>
      <div className="text-3xl font-bold text-gray-900 mb-1">{formatNumber(bucket.total)}</div>
      <div className="text-lg font-semibold text-blue-600 mb-3">
        {formatUsd(displayCost)}
        <span className="text-xs text-gray-400 ml-1">{costLabel ?? '성공 요청 기준'}</span>
      </div>
      <div className="grid grid-cols-2 gap-2 text-xs">
        <div>
          <div className="text-gray-500">성공</div>
          <div className="font-semibold text-green-700">{formatNumber(bucket.success)}</div>
        </div>
        <div>
          <div className="text-gray-500">실패율</div>
          <div className={`font-semibold ${failRate > 5 ? 'text-red-600' : 'text-gray-700'}`}>
            {failRate.toFixed(1)}%
          </div>
        </div>
        <div>
          <div className="text-gray-500">평균 응답 시간</div>
          <div className="font-semibold text-gray-700">{formatMs(bucket.avgDurationMs)}</div>
        </div>
        <div>
          <div className="text-gray-500">데이터 양</div>
          <div className="font-semibold text-gray-700">{formatBytes(bucket.bytes)}</div>
        </div>
      </div>
    </div>
  );
}

function HeadlineStat({
  label,
  value,
  note,
  danger = false,
}: {
  label: string;
  value: string;
  note: string;
  danger?: boolean;
}) {
  return (
    <div
      className={`rounded-lg border p-4 ${danger ? 'bg-red-50 border-red-200' : 'bg-white border-gray-200'}`}
    >
      <div className="text-xs font-medium text-gray-600">{label}</div>
      <div className="mt-1 text-2xl font-bold text-gray-900 tabular-nums">{value}</div>
      {note && (
        <div className={`mt-0.5 text-xs ${danger ? 'text-red-700' : 'text-gray-500'}`}>{note}</div>
      )}
    </div>
  );
}
