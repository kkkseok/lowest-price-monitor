'use client';

import { useEffect, useId, useRef } from 'react';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}

const SIZE_CLASS = {
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl',
};

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * 열린 모달 스택 — 모달 안에서 확인 모달을 여는 경우(상품 폼 → 사방넷 충돌 확인)가 있다.
 * Esc·Tab은 맨 위 모달만 처리해야 한 번의 Esc로 둘 다 닫혀 입력이 날아가지 않고,
 * 배경 스크롤 잠금은 마지막 모달이 닫힐 때만 풀어야 바깥 모달 뒤가 스크롤되지 않는다.
 */
const openStack: string[] = [];

function isTop(id: string): boolean {
  return openStack[openStack.length - 1] === id;
}

export default function Modal({
  open,
  onClose,
  title,
  children,
  size = 'md',
}: ModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const id = useId();
  const titleId = `${id}-title`;

  // 호출부가 매 렌더 새 onClose를 넘겨도 effect가 다시 돌지 않게 ref로 최신값만 따라간다.
  // (effect가 다시 돌면 cleanup의 포커스 복귀 → 재진입으로 입력 중 커서가 튄다)
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    openStack.push(id);
    if (openStack.length === 1) document.body.style.overflow = 'hidden';

    const focusFirst = () => {
      const root = dialogRef.current;
      if (!root) return;
      const focusables = root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
      // 제목이 있으면 첫 요소는 닫기 버튼 — 건너뛰고 본문의 첫 컨트롤로 진입
      const target = (title ? focusables[1] : undefined) ?? focusables[0] ?? root;
      target.focus();
    };
    // 다음 tick에 포커스 — children이 마운트된 뒤 안전하게.
    const t = window.setTimeout(focusFirst, 0);

    const onKey = (e: KeyboardEvent) => {
      if (!isTop(id)) return;
      if (e.key === 'Escape') {
        // 모달 안 컨트롤(콤보박스 목록 등)이 Esc를 먼저 썼으면 모달은 닫지 않는다
        if (e.defaultPrevented) return;
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const root = dialogRef.current;
      if (!root) return;
      const focusables = Array.from(
        root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
      ).filter((el) => !el.hasAttribute('disabled'));
      if (focusables.length === 0) {
        e.preventDefault();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (e.shiftKey) {
        if (active === first || !root.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else {
        if (active === last || !root.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener('keydown', onKey);
      const idx = openStack.lastIndexOf(id);
      if (idx >= 0) openStack.splice(idx, 1);
      if (openStack.length === 0) document.body.style.overflow = '';
      // 모달 닫힘 시 호출자에게 포커스 복귀
      previousFocusRef.current?.focus?.();
    };
    // title은 첫 포커스 위치 계산에만 쓰여 열릴 때 값이면 충분하다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, id]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40"
      onClick={() => onCloseRef.current()}
      role="presentation"
    >
      <div
        ref={dialogRef}
        className={`bg-white rounded-lg shadow-xl w-full ${SIZE_CLASS[size]} max-h-[90vh] overflow-y-auto overscroll-contain`}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
      >
        {title && (
          <div className="flex items-center justify-between px-5 py-3 border-b border-gray-200">
            <h2 id={titleId} className="text-lg font-semibold text-gray-900">
              {title}
            </h2>
            <button
              type="button"
              onClick={onClose}
              className="text-gray-400 hover:text-gray-600 text-xl leading-none"
              aria-label="닫기"
            >
              <span aria-hidden="true">✕</span>
            </button>
          </div>
        )}
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}
