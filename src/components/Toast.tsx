'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';

type ToastKind = 'info' | 'success' | 'error';

interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
  expiresAt: number;
}

interface ToastContextValue {
  show: (message: string, kind?: ToastKind, durationMs?: number) => void;
  success: (message: string, durationMs?: number) => void;
  error: (message: string, durationMs?: number) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>');
  return ctx;
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const show = useCallback(
    (message: string, kind: ToastKind = 'info', durationMs = 3500) => {
      const id = Date.now() + Math.random();
      const expiresAt = Date.now() + durationMs;
      setItems((prev) => [...prev, { id, kind, message, expiresAt }]);
    },
    []
  );

  const success = useCallback(
    (message: string, durationMs?: number) => show(message, 'success', durationMs),
    [show]
  );
  const error = useCallback(
    (message: string, durationMs?: number) => show(message, 'error', durationMs),
    [show]
  );

  // expiresAt 지난 toast를 주기적으로 제거 (기존 state 정리)
  useEffect(() => {
    if (items.length === 0) return;
    const timer = setInterval(() => {
      const now = Date.now();
      setItems((prev) => prev.filter((t) => t.expiresAt > now));
    }, 500);
    return () => clearInterval(timer);
  }, [items.length]);

  // value를 고정해야 토스트가 뜨고 사라질 때마다 useToast를 쓰는 화면 전체가 다시 그려지지 않는다
  const value = useMemo(() => ({ show, success, error }), [show, success, error]);
  const dismiss = useCallback(
    (id: number) => setItems((prev) => prev.filter((x) => x.id !== id)),
    []
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      {/*
        live region은 항상 마운트해 둔다 — 새로 마운트되는 요소에 role을 붙이면
        스크린리더 다수가 읽지 않는다. 안에 들어오는 토스트만 바뀐다.
      */}
      <div
        role="status"
        aria-live="polite"
        aria-label="알림"
        data-toast-region
        className="fixed top-4 right-4 z-50 flex flex-col gap-2 max-w-[90vw] sm:max-w-sm pointer-events-none"
      >
        {items.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto rounded-md border px-4 py-3 shadow-md text-sm ${
              t.kind === 'error'
                ? 'bg-red-50 border-red-200 text-red-800'
                : t.kind === 'success'
                  ? 'bg-green-50 border-green-200 text-green-800'
                  : 'bg-blue-50 border-blue-200 text-blue-800'
            }`}
          >
            <div className="flex items-start gap-2">
              <span aria-hidden="true">
                {t.kind === 'error' ? '⚠' : t.kind === 'success' ? '✓' : 'ℹ'}
              </span>
              <span className="flex-1 whitespace-pre-line">
                {t.kind === 'error' && <span className="sr-only">오류: </span>}
                {t.message}
              </span>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                aria-label="알림 닫기"
                className="-m-1 shrink-0 rounded p-1 opacity-60 hover:opacity-100 focus-visible:opacity-100"
              >
                <span aria-hidden="true">✕</span>
              </button>
            </div>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
