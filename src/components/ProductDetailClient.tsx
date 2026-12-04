'use client';

import { useEffect, useState, useMemo, useSyncExternalStore } from 'react';
import Link from 'next/link';
import ProductCurrentPanel from '@/components/ProductCurrentPanel';
import PriceHistorySection from '@/components/PriceHistorySection';
import { loadDashboardUrl, loadNeighbors } from '@/lib/dashboard-nav';
import { DEFAULT_BACK, detailHref, parseBack, withPanel } from '@/lib/back-link';
import { useChannels } from '@/hooks/useChannels';
import { LAST_CARD_KEY } from '@/components/ComparisonCardList';
import { baselineChannel, visibleChannels } from '@/lib/channel-utils';
import type { Product, ProductCurrentResponse } from '@/types/database';

/** 이전/다음 상품 (sessionStorage의 대시보드 맥락) */
interface DashboardNav {
  prev: { id: string; name: string } | null;
  next: { id: string; name: string } | null;
}
const NO_NEIGHBORS = JSON.stringify({ prev: null, next: null } satisfies DashboardNav);
/** sessionStorage는 다른 탭 변경 알림이 이 화면에 필요 없어 구독하지 않는다 */
const subscribeNoop = () => () => {};

interface Props {
  productId: string;
  initialProduct: Product;
  /** 출발 화면 주소 (?back=) — 검증 전 원문 */
  back?: string | null;
}

/**
 * 가격 상세 — 한 상품의 채널별 현재가를 쿠팡과 비교하는 화면.
 * 매일 보는 건 현재가 표라 위에 두고, 이력(차트·수집 기록)은 접어 두었다가 펼칠 때 불러온다.
 */
export default function ProductDetailClient({ productId, initialProduct, back: backRaw = null }: Props) {
  const product = initialProduct;
  const { channels: registry } = useChannels();
  const channels = useMemo(() => visibleChannels(registry ?? []), [registry]);
  const baseline = baselineChannel(channels)?.code ?? null;

  const origin = parseBack(backRaw);
  const back = origin ?? DEFAULT_BACK;
  // 이전/다음은 대시보드에서 들어왔고, 저장해 둔 목록이 그 대시보드 주소의 것일 때만 — 다른 목록 순서로 오해하지 않게.
  // sessionStorage는 클라이언트 전용이라 서버 렌더는 '없음'으로 맞추고, 문자열 스냅샷으로 받아 무한 렌더를 피한다
  const fromDashboard = origin?.pathname === '/';
  const navSnapshot = useSyncExternalStore(
    subscribeNoop,
    () =>
      fromDashboard && parseBack(loadDashboardUrl())?.href === origin.href
        ? JSON.stringify(loadNeighbors(productId))
        : NO_NEIGHBORS,
    () => NO_NEIGHBORS
  );
  const nav = useMemo(() => JSON.parse(navSnapshot) as DashboardNav, [navSnapshot]);
  // 상품 관리에서 왔으면 보던 목록 그대로 이 상품 패널을 열고, 아니면 이 상품만 보이게 연다
  // 다른 목록(대시보드 등)에서 왔으면 그 주소를 넘겨, 수정 후 '가격 상세'로 와도 원래 목록으로 돌아가게 한다
  const editHref =
    origin?.pathname === '/products/manage'
      ? withPanel(origin.href, productId)
      : `/products/manage?id=${productId}&panel=${productId}${origin ? `&back=${encodeURIComponent(origin.href)}` : ''}`;

  // 채널별 현재가·판매 상태 — 대시보드와 같은 계산(api/products/[id]/current)
  const [current, setCurrent] = useState<ProductCurrentResponse | null>(null);
  const [currentError, setCurrentError] = useState<string | null>(null);
  const [currentVersion, setCurrentVersion] = useState(0);
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/products/${productId}/current`)
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(body.error || '잠시 후 다시 시도해 주세요.');
        return body as ProductCurrentResponse;
      })
      .then(
        (body) => {
          if (cancelled) return;
          setCurrent(body);
          setCurrentError(null);
        },
        (e: unknown) => {
          if (cancelled) return;
          setCurrentError(e instanceof Error ? e.message : '잠시 후 다시 시도해 주세요.');
        }
      );
    return () => {
      cancelled = true;
    };
  }, [productId, currentVersion]);

  return (
    <div>
      <div className="mb-4 sm:mb-6">
        <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
          <Link
            href={back.href}
            onClick={() => {
              // 카드 목록에서 왔으면 이전·다음으로 넘겨 본 지금 상품의 카드로 돌아가게 복원 대상을 바꾼다
              try {
                const saved = JSON.parse(sessionStorage.getItem(LAST_CARD_KEY) ?? 'null');
                if (saved) sessionStorage.setItem(LAST_CARD_KEY, JSON.stringify({ ...saved, id: productId }));
              } catch {}
            }}
            className="text-sm text-blue-600 hover:underline inline-flex items-center gap-1"
          >
            ← {back.label}
          </Link>
          {(nav.prev || nav.next) && (
            <div className="flex items-center gap-1.5 text-sm">
              <NeighborLink target={nav.prev} back={back.href} label="← 이전 상품" />
              <NeighborLink target={nav.next} back={back.href} label="다음 상품 →" />
            </div>
          )}
        </div>
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="flex flex-col gap-1">
            {product.brand_name && (
              <span className="text-xs font-semibold text-purple-700 bg-purple-50 border border-purple-200 rounded px-2 py-0.5 self-start">
                {product.brand_name}
              </span>
            )}
            <h1 className="text-xl sm:text-2xl font-bold text-gray-900 break-keep">{product.name}</h1>
          </div>
          <Link
            href={editHref}
            className="min-h-9 inline-flex items-center px-3 py-1.5 text-sm border border-gray-300 rounded text-gray-700 hover:bg-gray-50"
          >
            상품 수정
          </Link>
        </div>

        {/* 채널별 현재가·쿠팡 대비 차액·판매 상태 — 대시보드와 같은 계산 */}
        <ProductCurrentPanel
          current={current}
          error={currentError}
          onRetry={() => setCurrentVersion((v) => v + 1)}
        />
      </div>

      <PriceHistorySection productId={productId} channels={channels} baseline={baseline} />
    </div>
  );
}

function NeighborLink({
  target,
  back,
  label,
}: {
  target: { id: string; name: string } | null;
  back: string;
  label: string;
}) {
  if (!target) {
    return (
      <span className="min-h-8 inline-flex items-center px-2.5 py-1 rounded border border-gray-200 text-gray-300">
        {label}
      </span>
    );
  }
  return (
    <Link
      href={detailHref(target.id, back)}
      title={target.name}
      className="min-h-8 inline-flex items-center px-2.5 py-1 rounded border border-gray-300 text-gray-700 hover:bg-gray-50"
    >
      {label}
    </Link>
  );
}
