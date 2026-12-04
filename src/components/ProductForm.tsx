'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { Product, CreateProductInput, ChannelUrlsInput } from '@/types/database';
import BrandCombobox from './BrandCombobox';
import Modal from './Modal';
import { useToast } from './Toast';
import { useChannels } from '@/hooks/useChannels';
import { channelName, visibleChannels } from '@/lib/channel-utils';
import { useCompany } from '@/components/RoleProvider';
import { normalizeUrl, urlPlaceholder, validateUrl, type UrlValidation } from '@/lib/url-rules';

interface ProductFormProps {
  initialData?: Product;
  /** false를 돌려주면 실패 — 새 등록일 때 입력을 비우지 않는다 */
  onSubmit: (data: CreateProductInput) => Promise<boolean | void>;
  onCancel?: () => void;
  /** 입력이 처음 값과 달라졌는지 — 모달을 닫을 때 저장 안 한 내용을 버릴지 묻는 데 쓴다 */
  onDirtyChange?: (dirty: boolean) => void;
  /** 채널 목록이 준비되면 이 채널 주소 칸으로 한 번 스크롤하고 초점을 둔다 */
  focusChannel?: string;
}

interface DupResponse {
  results: Array<{
    rowIndex: number;
    status: 'new' | 'duplicate' | 'similar' | 'sabangnet_conflict';
    duplicates: Array<{
      kind: 'urlMatch' | 'nameSimilar' | 'sabangnetMatch';
      productId: string;
      productName: string;
      /** urlMatch면 겹친 채널 코드 */
      matchedField?: string;
    }>;
  }>;
}

export default function ProductForm({
  initialData,
  onSubmit,
  onCancel,
  onDirtyChange,
  focusChannel,
}: ProductFormProps) {
  const toast = useToast();
  const formRef = useRef<HTMLFormElement>(null);
  const fieldId = useId();
  const { channels: registry, error: channelsError } = useChannels();
  const channels = visibleChannels(registry ?? []);
  const focusedOnce = useRef(false);
  useEffect(() => {
    if (!focusChannel || !registry || focusedOnce.current) return;
    const input = formRef.current?.querySelector<HTMLInputElement>(`[name="url_${CSS.escape(focusChannel)}"]`);
    if (!input) return;
    focusedOnce.current = true;
    input.scrollIntoView({ block: 'center' });
    input.focus();
  }, [focusChannel, registry]);
  const [name, setName] = useState(initialData?.name || '');
  const [sabangnetCode, setSabangnetCode] = useState(initialData?.sabangnet_code || '');
  const [materialCode, setMaterialCode] = useState(initialData?.material_code || '');
  // JKM은 자재코드로 상품을 구분하고 브랜드를 쓰지 않는다 — 사방넷코드·브랜드 칸 대신 자재코드 칸
  const isJkm = useCompany() === 'jkm';
  const [brandName, setBrandName] = useState(initialData?.brand_name || '');
  // 채널코드 → 입력값. 숨긴 채널 URL은 폼에 보이지 않고, 수정 시 보내지 않아 서버가 보존한다
  const [urls, setUrls] = useState<Record<string, string>>(() => ({ ...(initialData?.channel_urls ?? {}) }));
  // 서버 중복 확인에서 걸린 채널 → 메시지. 해당 칸 아래에 표시하고, 값을 고치면 지운다
  const [dupErrors, setDupErrors] = useState<Record<string, string>>({});
  const setUrl = (code: string, value: string) => {
    setUrls((prev) => ({ ...prev, [code]: value }));
    setDupErrors((prev) => {
      if (!(code in prev)) return prev;
      const next = { ...prev };
      delete next[code];
      return next;
    });
  };
  const [loading, setLoading] = useState(false);

  // 비동기 흐름 중 사용자 승인이 필요할 때 띄우는 in-form confirm dialog.
  // window.confirm을 Promise로 감싸서 await 가능하게 만든다.
  const [confirmState, setConfirmState] = useState<{
    title: string;
    message: string;
  } | null>(null);
  const confirmResolverRef = useRef<((ok: boolean) => void) | null>(null);
  const requestConfirm = (title: string, message: string): Promise<boolean> =>
    new Promise((resolve) => {
      confirmResolverRef.current = resolve;
      setConfirmState({ title, message });
    });
  const closeConfirm = (ok: boolean) => {
    setConfirmState(null);
    const r = confirmResolverRef.current;
    confirmResolverRef.current = null;
    r?.(ok);
  };

  const checks = new Map<string, UrlValidation>(
    channels.map((c) => {
      const v = validateUrl(c.code, urls[c.code] ?? '');
      const dup = dupErrors[c.code];
      return [c.code, v.ok && dup ? { ok: false, error: dup } : v];
    })
  );
  const hasAnyError = [...checks.values()].some((c) => !c.ok);

  // 버튼을 막아 두면 무엇이 문제인지 알 수 없다 — 누르게 두고 첫 오류 칸으로 데려간다
  const focusFirstUrlError = () => {
    const bad = channels.find((c) => !checks.get(c.code)?.ok);
    if (bad) document.getElementById(`${fieldId}-url-${bad.code}`)?.focus();
  };

  const initialUrls = initialData?.channel_urls ?? {};
  const dirty =
    name !== (initialData?.name || '') ||
    sabangnetCode !== (initialData?.sabangnet_code || '') ||
    materialCode !== (initialData?.material_code || '') ||
    brandName !== (initialData?.brand_name || '') ||
    channels.some((c) => (urls[c.code] ?? '') !== (initialUrls[c.code] ?? ''));
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    if (hasAnyError) {
      focusFirstUrlError();
      return;
    }

    setLoading(true);
    try {
      // 노출 채널만 보낸다. 수정이면 비운 칸은 null로 보내 삭제, 숨긴 채널은 키가 없어 보존된다
      const channelUrls: ChannelUrlsInput = {};
      for (const c of channels) {
        const v = normalizeUrl(c.code, urls[c.code] ?? '');
        if (v) channelUrls[c.code] = v;
        else if (initialData) channelUrls[c.code] = null;
      }
      const payload: CreateProductInput = {
        name: name.trim(),
        sabangnet_code: sabangnetCode.trim() || null,
        material_code: materialCode.trim() || null,
        brand_name: brandName.trim() || null,
        channel_urls: channelUrls,
      };

      // URL 또는 사방넷코드 중복 확인
      // - URL 중복: 동일 상품을 두 번 등록하는 것이므로 완전 차단
      // - 사방넷코드 충돌: 다른 상품에 같은 ERP 코드가 있을 수 있음 → 사용자 승인 필요
      const hasAnyUrl = Object.values(channelUrls).some(Boolean);
      if (payload.sabangnet_code || hasAnyUrl) {
        try {
          const res = await fetch('/api/products/check-duplicates', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              items: [
                {
                  rowIndex: 0,
                  name: payload.name,
                  sabangnet_code: payload.sabangnet_code,
                  channel_urls: channelUrls,
                  excludeId: initialData?.id ?? null,
                },
              ],
            }),
          });
          if (res.ok) {
            const json: DupResponse = await res.json();
            const r = json.results?.[0];

            // 1) URL 중복 차단 (여러 개일 수 있음)
            const urlMatches = r?.duplicates.filter((d) => d.kind === 'urlMatch') ?? [];
            if (urlMatches.length > 0) {
              const next: Record<string, string> = {};
              for (const d of urlMatches) {
                if (d.matchedField) {
                  next[d.matchedField] = `이미 "${d.productName}"에 등록된 URL이에요. 그 상품을 수정하거나 다른 URL을 넣어 주세요.`;
                }
              }
              setDupErrors(next);
              const first = channels.find((c) => next[c.code]);
              if (first) {
                // 오류 메시지가 렌더된 뒤 포커스
                requestAnimationFrame(() =>
                  document.getElementById(`${fieldId}-url-${first.code}`)?.focus()
                );
              } else {
                // 어느 칸인지 못 찾으면(숨긴 채널 등) 놓치지 않게 토스트로
                toast.error(
                  `이미 다른 상품에 등록된 URL이 있어요: ${urlMatches
                    .map((d) => `${channelName(registry ?? [], d.matchedField ?? '')} → "${d.productName}"`)
                    .join(', ')}`,
                  7000
                );
              }
              setLoading(false);
              return;
            }

            // 2) 사방넷코드 충돌 — 사용자 승인 시 기존 상품의 코드를 지우고
            //    현재 상품에만 재부여 (ownership 이전)
            if (r?.status === 'sabangnet_conflict') {
              const other = r.duplicates.find((d) => d.kind === 'sabangnetMatch');
              const ok = await requestConfirm(
                '사방넷코드 중복',
                `사방넷코드 "${payload.sabangnet_code}"가 이미 "${other?.productName ?? '다른 상품'}"에 등록돼 있어요.\n\n` +
                  `계속하면 "${other?.productName ?? '해당 상품'}"의 사방넷코드를 지우고 이 상품으로 옮겨요.\n\n계속할까요?`
              );
              if (!ok) {
                setLoading(false);
                return;
              }
              // 기존 상품의 sabangnet_code를 null로 clear
              if (other?.productId) {
                try {
                  const clearRes = await fetch(`/api/products/${other.productId}`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ sabangnet_code: null }),
                  });
                  if (!clearRes.ok) {
                    const body = await clearRes.json().catch(() => ({}));
                    toast.error(
                      `기존 상품의 사방넷코드를 지우지 못했어요: ${body.error ?? clearRes.statusText}`
                    );
                    setLoading(false);
                    return;
                  }
                } catch {
                  toast.error(
                    '연결 문제로 기존 상품의 사방넷코드를 지우지 못했어요. 다시 시도해 주세요.'
                  );
                  setLoading(false);
                  return;
                }
              }
            }
          }
        } catch {
          /* 중복 확인 실패는 폼 제출을 막지 않는다 */
        }
      }

      const ok = await onSubmit(payload);
      if (!initialData && ok !== false) {
        setName('');
        setSabangnetCode('');
        setMaterialCode('');
        setBrandName('');
        setUrls({});
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <form ref={formRef} onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label htmlFor={`${fieldId}-name`} className="block text-sm font-medium text-gray-700 mb-1">
          상품명 *
        </label>
        <input
          id={`${fieldId}-name`}
          name="name"
          type="text"
          autoComplete="off"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 text-gray-900"
          placeholder="예: 비비고 왕교자 1.05kg x2개…"
          required
        />
      </div>
      {isJkm ? (
        <div>
          <label htmlFor={`${fieldId}-material`} className="block text-sm font-medium text-gray-700 mb-1">
            자재코드
            <span className="ml-1 text-xs text-gray-400 font-normal">(선택)</span>
          </label>
          <input
            id={`${fieldId}-material`}
            name="material_code"
            type="text"
            autoComplete="off"
            spellCheck={false}
            value={materialCode}
            onChange={(e) => setMaterialCode(e.target.value)}
            className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 text-gray-900"
            placeholder="예: 214643…"
          />
        </div>
      ) : (
      <>
      <div>
        <label htmlFor={`${fieldId}-brand`} className="block text-sm font-medium text-gray-700 mb-1">
          브랜드
          <span className="ml-1 text-xs text-gray-400 font-normal">(선택)</span>
        </label>
        <BrandCombobox id={`${fieldId}-brand`} value={brandName} onChange={setBrandName} />
      </div>
      <div>
        <label htmlFor={`${fieldId}-sabangnet`} className="block text-sm font-medium text-gray-700 mb-1">
          사방넷코드
          <span className="ml-1 text-xs text-gray-400 font-normal">(선택)</span>
        </label>
        <input
          id={`${fieldId}-sabangnet`}
          name="sabangnet_code"
          type="text"
          autoComplete="off"
          spellCheck={false}
          value={sabangnetCode}
          onChange={(e) => setSabangnetCode(e.target.value)}
          className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 text-gray-900"
          placeholder="예: SB-12345…"
        />
      </div>
      </>
      )}
      {channelsError && (
        <p className="text-sm text-red-600">채널 목록을 불러오지 못했어요: {channelsError}</p>
      )}
      {!registry && !channelsError && <p className="text-sm text-gray-400">채널 불러오는 중…</p>}
      <p className="text-sm font-medium text-gray-700">채널 URL</p>
      {/* 고칠 때는 빈 칸이 먼저 — 대부분 빠진 URL을 채우러 온다. JKM은 반대로 등록된 칸이 먼저(채널 한두 곳만 쓰므로).
          처음 값 기준이라 입력 중엔 순서가 안 바뀐다 */}
      {(initialData
        ? [...channels].sort(
            (a, b) =>
              (Number(!!initialData.channel_urls[a.code]) - Number(!!initialData.channel_urls[b.code])) * (isJkm ? -1 : 1)
          )
        : channels
      ).map((c) => (
        <UrlField
          key={c.code}
          id={`${fieldId}-url-${c.code}`}
          name={`url_${c.code}`}
          label={c.name}
          baseline={c.is_baseline}
          value={urls[c.code] ?? ''}
          check={checks.get(c.code) ?? { ok: true }}
          onChange={(v) => setUrl(c.code, v)}
          onBlur={() => setUrl(c.code, normalizeUrl(c.code, urls[c.code] ?? ''))}
          placeholder={urlPlaceholder(c.code)}
        />
      ))}
      <div className="sticky bottom-0 -mx-1 px-1 py-3 bg-white border-t border-gray-100 flex gap-2">
        <button
          type="submit"
          disabled={loading || !registry}
          className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:opacity-50"
        >
          {loading ? '처리 중…' : initialData ? '저장' : '등록'}
        </button>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 bg-gray-200 text-gray-700 rounded-md hover:bg-gray-300"
          >
            취소
          </button>
        )}
      </div>

      <Modal
        open={confirmState !== null}
        onClose={() => closeConfirm(false)}
        title={confirmState?.title}
        size="sm"
      >
        <div className="space-y-4">
          <p className="text-sm text-gray-700 whitespace-pre-line">
            {confirmState?.message}
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => closeConfirm(false)}
              className="px-3 py-1.5 text-sm border border-gray-300 rounded text-gray-700 hover:bg-gray-50"
            >
              취소
            </button>
            <button
              type="button"
              onClick={() => closeConfirm(true)}
              className="px-3 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700"
            >
              계속
            </button>
          </div>
        </div>
      </Modal>
    </form>
  );
}

interface UrlFieldProps {
  id: string;
  name: string;
  label: string;
  baseline: boolean;
  value: string;
  check: UrlValidation;
  placeholder: string;
  onChange: (next: string) => void;
  onBlur: () => void;
}

function UrlField({
  id,
  name,
  label,
  baseline,
  value,
  check,
  placeholder,
  onChange,
  onBlur,
}: UrlFieldProps) {
  const borderClass = !check.ok
    ? 'border-red-400 focus:ring-red-500'
    : check.warning
      ? 'border-yellow-400 focus:ring-yellow-500'
      : 'border-gray-300 focus:ring-blue-500';
  const messageId = `${id}-msg`;
  const message = !check.ok ? check.error : check.warning;
  return (
    <div className="flex items-start gap-2">
      <label htmlFor={id} className="w-24 shrink-0 pt-1.5 text-sm text-gray-700 truncate" title={label}>
        {label}
        {baseline && <span className="ml-1 text-[11px] text-blue-600">기준</span>}
      </label>
      <div className="flex-1 min-w-0">
      <input
        id={id}
        name={name}
        type="url"
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        aria-invalid={!check.ok}
        aria-describedby={message ? messageId : undefined}
        className={`w-full px-2 py-1.5 text-sm border rounded-md focus:outline-none focus:ring-2 text-gray-900 ${borderClass}`}
        placeholder={placeholder}
      />
      {message && (
        <p
          id={messageId}
          aria-live="polite"
          className={`mt-1 text-xs ${!check.ok ? 'text-red-600' : 'text-yellow-700'}`}
        >
          {message}
        </p>
      )}
      </div>
    </div>
  );
}
