'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import ProductForm from '@/components/ProductForm';
import UrlCoverage from '@/components/UrlCoverage';
import type { ChannelInfo, CreateProductInput, Product } from '@/types/database';

interface ProductSidePanelProps {
  /** 없으면 새 상품 등록 */
  product?: Product;
  channels: ChannelInfo[];
  onClose: () => void;
  onSave: (data: CreateProductInput) => Promise<boolean | void>;
  onDirtyChange: (dirty: boolean) => void;
  onToggleActive?: () => void;
  onDelete?: () => void;
  /** 가격 상세 주소 — 돌아올 상품 관리 주소를 담는다 */
  detailHref?: string;
  /** 저장 안 한 입력이 있으면 이동을 막고 확인을 띄우는 쪽은 부모 */
  onOpenDetail?: (e: React.MouseEvent) => void;
  /** 열자마자 이 채널 주소 칸으로 — 수집 실패 화면의 'URL 수정'에서 온 경우 */
  focusChannel?: string;
}

/**
 * 상품 관리의 오른쪽 패널 — 목록을 가리지 않고 상품을 바꿔 가며 바로 고치기 위한 것.
 * 모달이 아니라서 목록 클릭·스크롤은 그대로 된다. 저장 안 한 채 떠날 때 확인은 부모(onClose)가 한다.
 */
export default function ProductSidePanel({
  product,
  channels,
  onClose,
  onSave,
  onDirtyChange,
  onToggleActive,
  onDelete,
  detailHref,
  onOpenDetail,
  focusChannel,
}: ProductSidePanelProps) {
  // 패널 위에 뜬 확인창의 Esc는 확인창만 닫아야 한다
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  // 키보드로 열어도 바로 입력하게 상품명 칸으로, 닫으면 연 자리로 초점을 돌린다(채널 주소 칸으로 가는 경우는 폼이 맡음)
  const asideRef = useRef<HTMLElement>(null);
  // 연 자리를 먼저 기억한 뒤 상품명 칸으로 옮긴다(effect는 적힌 순서대로 돈다)
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    return () => {
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  // 다른 상품으로 바꾸면 본문을 맨 위부터 — 이전 상품의 스크롤 위치가 남지 않게
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // 채널 주소 칸으로 가는 경우는 폼이 이미 스크롤했다(자식 effect가 먼저 돈다)
    if (focusChannel) return;
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
    asideRef.current?.querySelector<HTMLInputElement>('input[name="name"]')?.focus({ preventScroll: true });
  }, [product?.id, focusChannel]);

  return (
    <aside
      ref={asideRef}
      aria-label={product ? `${product.name} 수정` : '새 상품 등록'}
      data-side-panel
      className="fixed inset-y-0 right-0 z-40 w-full sm:w-[480px] bg-white border-l border-gray-200 shadow-xl flex flex-col"
    >
      <div className="px-4 pt-4 pb-3 border-b border-gray-100">
        <div className="flex items-start gap-2">
          <h2 className="flex-1 font-semibold text-gray-900 break-keep">{product ? product.name : '새 상품 등록'}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="패널 닫기"
            className="w-8 h-8 -mt-1 -mr-1 inline-flex items-center justify-center rounded text-gray-500 hover:bg-gray-100"
          >
            <span aria-hidden="true">✕</span>
          </button>
        </div>
        {product && (
        <>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
          <span
            className={`px-1.5 py-0.5 rounded-full ${
              product.is_active ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'
            }`}
          >
            {product.is_active ? '활성' : '비활성'}
          </span>
          <span className="min-w-0 flex-1">
            <UrlCoverage urls={product.channel_urls} channels={channels} />
          </span>
        </div>
        <div className="mt-3 flex flex-wrap gap-2 text-xs">
          <button type="button" onClick={onToggleActive} className="min-h-8 px-3 border border-gray-300 rounded text-gray-700 hover:bg-gray-50">
            {product.is_active ? '비활성화' : '활성화'}
          </button>
          <button type="button" onClick={onDelete} className="min-h-8 px-3 border border-red-200 rounded text-red-600 hover:bg-red-50">
            삭제
          </button>
          {detailHref && (
            <Link
              href={detailHref}
              onClick={onOpenDetail}
              className="min-h-8 px-3 inline-flex items-center ml-auto text-blue-600 hover:underline"
            >
              가격 상세
            </Link>
          )}
        </div>
        </>
        )}
      </div>

      <div ref={bodyRef} className="flex-1 overflow-y-auto px-4 pt-3">
        {/* key: 다른 상품으로 바꾸면 입력 상태를 새로 시작한다 */}
        <ProductForm
          key={product?.id ?? 'new'}
          initialData={product}
          onSubmit={onSave}
          onCancel={onClose}
          onDirtyChange={onDirtyChange}
          focusChannel={focusChannel}
        />
      </div>
    </aside>
  );
}
