'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import InlineUrlEditor from '@/components/InlineUrlEditor';
import type { ChannelInfo, Product } from '@/types/database';

interface ProductSidePanelProps {
  product: Product;
  channels: ChannelInfo[];
  onClose: () => void;
  onEdit: () => void;
  onToggleActive: () => void;
  onDelete: () => void;
  onUrlSaved: () => void;
}

/** 주소에서 프로토콜·www를 떼어 좁은 칸에서도 어느 사이트인지 먼저 보이게 */
function shortUrl(url: string): string {
  return url.replace(/^https?:\/\/(www\.)?/, '');
}

/**
 * 상품 관리의 오른쪽 패널 — 목록을 가리지 않고 상품을 바꿔 가며 빈 URL을 채우기 위한 것.
 * 모달이 아니라서 목록 클릭·스크롤은 그대로 된다.
 */
export default function ProductSidePanel({
  product,
  channels,
  onClose,
  onEdit,
  onToggleActive,
  onDelete,
  onUrlSaved,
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

  const missing = channels.filter((c) => !product.channel_urls[c.code]);
  const registered = channels.filter((c) => product.channel_urls[c.code]);

  return (
    <aside
      aria-label={`${product.name} 상세`}
      className="fixed inset-y-0 right-0 z-40 w-full sm:w-[440px] bg-white border-l border-gray-200 shadow-xl flex flex-col"
    >
      <div className="px-4 pt-4 pb-3 border-b border-gray-100">
        <div className="flex items-start gap-2">
          <h2 className="flex-1 font-semibold text-gray-900 break-keep">{product.name}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="패널 닫기"
            className="w-8 h-8 -mt-1 -mr-1 inline-flex items-center justify-center rounded text-gray-500 hover:bg-gray-100"
          >
            <span aria-hidden="true">✕</span>
          </button>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-500">
          {product.brand_name && <span translate="no">{product.brand_name}</span>}
          {product.sabangnet_code && <span className="font-mono">사방넷코드 {product.sabangnet_code}</span>}
          <span
            className={`px-1.5 py-0.5 rounded-full ${
              product.is_active ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'
            }`}
          >
            {product.is_active ? '활성' : '비활성'}
          </span>
        </div>
        <div className="mt-3 flex flex-wrap gap-2 text-xs">
          <button type="button" onClick={onEdit} className="min-h-8 px-3 border border-gray-300 rounded text-gray-700 hover:bg-gray-50">
            수정
          </button>
          <button type="button" onClick={onToggleActive} className="min-h-8 px-3 border border-gray-300 rounded text-gray-700 hover:bg-gray-50">
            {product.is_active ? '비활성화' : '활성화'}
          </button>
          <button type="button" onClick={onDelete} className="min-h-8 px-3 border border-red-200 rounded text-red-600 hover:bg-red-50">
            삭제
          </button>
          <Link href={`/products/${product.id}`} className="min-h-8 px-3 inline-flex items-center ml-auto text-blue-600 hover:underline">
            가격 보기
          </Link>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-3 text-xs">
        {missing.length > 0 && (
          <section className="mb-4">
            <h3 className="mb-2 font-semibold text-amber-700">URL 없음 {missing.length}</h3>
            <ul className="space-y-1.5">
              {missing.map((c) => (
                <li key={c.code} className="flex items-center gap-2">
                  <span className="w-24 shrink-0 text-gray-600 truncate" title={c.name}>
                    {c.name}
                  </span>
                  <InlineUrlEditor
                    productId={product.id}
                    productName={product.name}
                    channel={c.code}
                    channelName={c.name}
                    onSaved={onUrlSaved}
                  />
                </li>
              ))}
            </ul>
          </section>
        )}
        <section>
          <h3 className="mb-2 font-semibold text-gray-700">등록됨 {registered.length}</h3>
          <ul className="divide-y divide-gray-100">
            {registered.map((c) => {
              const url = product.channel_urls[c.code]!;
              return (
                <li key={c.code} className="flex items-center gap-2 py-1.5">
                  <span className="w-24 shrink-0 text-gray-600 truncate" title={c.name}>
                    {c.name}
                  </span>
                  <a
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={url}
                    className="min-w-0 truncate text-blue-600 hover:underline"
                  >
                    {shortUrl(url)}
                  </a>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </aside>
  );
}
