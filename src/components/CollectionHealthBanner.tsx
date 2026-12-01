'use client';

import Link from 'next/link';
import { useCollectionHealth } from '@/hooks/useCollectionHealth';
import { formatElapsedHours } from '@/lib/collection-health';
import { formatKstDateTime } from '@/lib/date-utils';
import { useIsDeveloper } from '@/components/RoleProvider';

/**
 * 수집 지연·중단 경고 배너 — 모든 페이지 상단.
 * 정상(ok)일 때는 아무것도 그리지 않는다. 상태 조회 자체가 실패해도 조용히 숨기지 않고
 * 알린다 — 상태를 모르는 것을 정상으로 보이게 하면 이 배너를 둔 의미가 없다.
 */
export default function CollectionHealthBanner() {
  const { health, error } = useCollectionHealth();
  const isDeveloper = useIsDeveloper();

  if (error) {
    return (
      <Banner tone="warn" title="수집 상태를 확인하지 못했어요">
        <p>{error}</p>
      </Banner>
    );
  }
  if (!health || health.status === 'ok') return null;

  const title =
    health.status === 'unknown'
      ? '아직 수집된 가격이 없어요'
      : health.status === 'stopped'
        ? `가격 수집이 ${formatElapsedHours(health.hours_since_collected ?? 0)}째 멈춰 있어요`
        : `가격 수집이 ${formatElapsedHours(health.hours_since_collected ?? 0)}째 늦어지고 있어요`;

  return (
    <Banner tone={health.status === 'delayed' ? 'warn' : 'danger'} title={title}>
      {health.last_collected_at && (
        <p>
          마지막 수집:{' '}
          <time dateTime={health.last_collected_at}>
            {formatKstDateTime(health.last_collected_at)}
          </time>
          . 화면의 가격은 그 시점 기준이에요.
        </p>
      )}
      {!isDeveloper ? (
        // 원인(접속 키·잔액·예약 수집 설정)은 개발자가 손볼 일이라 운영자에게는 알릴 곳만
        <p className="mt-1">개발자에게 알려 주세요.</p>
      ) : health.causes.length > 0 ? (
        <ul className="mt-1.5 space-y-1">
          {health.causes.map((c) => (
            <li key={c.code} className="flex flex-wrap items-baseline gap-x-2">
              <span>
                <span aria-hidden="true">• </span>
                {c.message}
              </span>
              {c.href &&
                (c.href.startsWith('/') ? (
                  <Link
                    href={c.href}
                    className="font-medium underline underline-offset-2 hover:no-underline"
                  >
                    확인하기
                  </Link>
                ) : (
                  <a
                    href={c.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium underline underline-offset-2 hover:no-underline"
                  >
                    확인하기 <span aria-hidden="true">↗</span>
                    <span className="sr-only">(새 탭)</span>
                  </a>
                ))}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1">
          자동으로 찾은 원인이 없어요. GitHub Actions의 Collect Prices 실행 기록을 확인해 주세요.
        </p>
      )}
    </Banner>
  );
}

function Banner({
  tone,
  title,
  children,
}: {
  tone: 'warn' | 'danger';
  title: string;
  children: React.ReactNode;
}) {
  const toneClass =
    tone === 'danger'
      ? 'bg-red-50 border-red-200 text-red-800'
      : 'bg-amber-50 border-amber-200 text-amber-900';
  // 페이지를 열 때마다 떠 있는 상태 안내라 assertive(alert)로 읽기를 끊지 않는다 — polite(status)
  return (
    <div role="status" className={`mb-4 rounded-lg border px-4 py-3 text-sm ${toneClass}`}>
      <div className="font-semibold">
        {title}
      </div>
      <div className="mt-1 text-[13px] leading-relaxed">{children}</div>
    </div>
  );
}
