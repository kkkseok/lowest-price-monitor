'use client';

import { useId, useState } from 'react';
import type { Channel } from '@/types/database';
import { normalizeUrl, urlPlaceholder, validateUrl } from '@/lib/url-rules';
import { useToast } from './Toast';

interface InlineUrlEditorProps {
  productId: string;
  productName: string;
  channel: Channel;
  channelName: string;
  onSaved: () => void;
}

/**
 * 상품 관리 펼친 행에서 누락된 채널 URL을 모달 없이 바로 채우는 입력칸.
 * 등록 폼과 같은 검증·정규화·URL 중복 차단을 거친다 — 여기만 느슨하면 같은 페이지가
 * 두 상품에 등록돼 수집이 이중으로 돈다.
 */
export default function InlineUrlEditor({
  productId,
  productName,
  channel,
  channelName,
  onSaved,
}: InlineUrlEditorProps) {
  const toast = useToast();
  const msgId = useId();
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);
  // 중복·저장 실패는 입력칸 바로 아래에 — 토스트는 사라지면 어느 칸의 문제였는지 남지 않는다
  const [serverError, setServerError] = useState<string | null>(null);
  const check = validateUrl(channel, value);
  const message = serverError ?? check.error ?? check.warning ?? null;
  const isError = !!serverError || !!check.error;

  const save = async () => {
    const url = normalizeUrl(channel, value);
    if (!url || !check.ok) return;
    setSaving(true);
    setServerError(null);
    try {
      const dupRes = await fetch('/api/products/check-duplicates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [
            { rowIndex: 0, name: productName, channel_urls: { [channel]: url }, excludeId: productId },
          ],
        }),
      });
      if (dupRes.ok) {
        const json = (await dupRes.json()) as {
          results?: Array<{ duplicates: Array<{ kind: string; productName: string }> }>;
        };
        const hit = json.results?.[0]?.duplicates.find((d) => d.kind === 'urlMatch');
        if (hit) {
          setServerError(`이 URL은 이미 "${hit.productName}"에 등록돼 있습니다. 다른 URL을 입력하세요.`);
          return;
        }
      }
      const res = await fetch(`/api/products/${productId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        // 부분 패치 — 이 채널만 바꾸고 나머지 URL은 서버가 보존한다
        body: JSON.stringify({ channel_urls: { [channel]: url } }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setServerError(`${body.error || `저장 실패 (HTTP ${res.status})`}. 다시 시도하세요.`);
        return;
      }
      toast.success('URL을 저장했습니다. 다음 수집부터 반영됩니다.');
      setValue('');
      onSaved();
    } catch {
      setServerError('저장 중 오류가 발생했습니다. 연결을 확인하고 다시 시도하세요.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex-1 min-w-0">
      <form
        className="flex items-center gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <input
          type="url"
          name={`url_${channel}`}
          autoComplete="off"
          spellCheck={false}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setServerError(null);
          }}
          placeholder={urlPlaceholder(channel)}
          aria-label={`${productName} ${channelName} URL 입력`}
          aria-invalid={isError || undefined}
          aria-describedby={message ? msgId : undefined}
          className={`flex-1 min-w-0 px-2 py-1 text-xs border rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
            isError ? 'border-red-400' : 'border-gray-300'
          }`}
        />
        <button
          type="submit"
          disabled={saving || !value.trim() || !check.ok}
          className="shrink-0 px-2 py-1 text-xs rounded bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-40"
        >
          {saving ? '저장 중…' : '저장'}
        </button>
      </form>
      <p
        id={msgId}
        aria-live="polite"
        className={`text-[11px] ${message ? 'mt-1' : ''} ${isError ? 'text-red-600' : 'text-amber-700'}`}
      >
        {message}
      </p>
    </div>
  );
}
