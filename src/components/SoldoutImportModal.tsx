'use client';

import { useState } from 'react';
import Modal from './Modal';
import { parseSoldoutGrid, type SoldoutListRow } from '@/lib/soldout-list';
import type { SoldoutImportResult } from '@/types/database';

interface Props {
  open: boolean;
  onClose: () => void;
  onImported: () => void;
}

type Step =
  | { kind: 'pick' }
  | { kind: 'busy'; message: string }
  | { kind: 'preview'; rows: SoldoutListRow[]; skipped: number; dup: number; result: SoldoutImportResult }
  | { kind: 'done'; result: SoldoutImportResult };

async function readGrid(file: File): Promise<unknown[][]> {
  const XLSX = await import('xlsx');
  let wb;
  try {
    wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
  } catch (e) {
    const msg = e instanceof Error ? e.message : '';
    throw new Error(
      /password|encrypt/i.test(msg)
        ? '비밀번호가 걸린 파일이에요. 엑셀에서 비밀번호를 풀어 저장한 뒤 다시 올려 주세요.'
        : '엑셀 파일을 읽지 못했어요.'
    );
  }
  const ws = wb.Sheets[wb.SheetNames[0]];
  // A1부터 읽어 배열 인덱스 = 시트 행·열로 맞춘다 (목록은 B열에서 시작한다)
  const ref = XLSX.utils.decode_range(ws['!ref'] ?? 'A1');
  return XLSX.utils.sheet_to_json<unknown[]>(ws, {
    header: 1,
    defval: null,
    raw: true,
    blankrows: true,
    range: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: ref.e }),
  });
}

async function send(rows: SoldoutListRow[], dryRun: boolean): Promise<SoldoutImportResult> {
  const res = await fetch('/api/products/soldout-import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rows, dryRun }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? '업로드하지 못했어요. 잠시 후 다시 시도해 주세요.');
  return body as SoldoutImportResult;
}

function Summary({ r }: { r: SoldoutImportResult }) {
  const items: [string, string][] = [
    ['주소', `${r.urlCount.toLocaleString('ko-KR')}개 (품절 확인 ${r.readableUrlCount.toLocaleString('ko-KR')}개)`],
    ['수집하지 않는 주소', `${r.pausedUrlCount.toLocaleString('ko-KR')}개 (가격을 받을 수 없는 사이트)`],
    ['상품', `${r.productCount.toLocaleString('ko-KR')}개`],
    [r.dryRun ? '새로 등록할 상품' : '새로 등록한 상품', `${r.created}개`],
    [r.dryRun ? '바뀔 상품' : '바뀐 상품', `${r.updated}개`],
    ['그대로인 상품', `${r.unchanged}개`],
    [r.dryRun ? '목록에서 빠져 수집을 멈출 상품' : '수집을 멈춘 상품', `${r.deactivated}개`],
  ];
  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        {items.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-gray-600">{k}</dt>
            <dd className="text-gray-900 tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
      {r.newChannels.length > 0 && (
        <p className="text-sm text-gray-700">
          새 채널 {r.newChannels.length}개{r.dryRun ? '가 추가돼요' : '를 추가했어요'}: {r.newChannels.join(', ')}
        </p>
      )}
    </div>
  );
}

/** JKM 품절 목록 엑셀 업로드 — 지금 쓰는 목록 양식(자재코드·상품명·채널 열) 그대로 받는다 */
export default function SoldoutImportModal({ open, onClose, onImported }: Props) {
  const [step, setStep] = useState<Step>({ kind: 'pick' });
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    if (step.kind === 'busy') return;
    setStep({ kind: 'pick' });
    setError(null);
    onClose();
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setStep({ kind: 'busy', message: '목록을 읽는 중이에요' });
    try {
      const { rows, skippedCount, dupCount } = parseSoldoutGrid(await readGrid(file));
      if (rows.length === 0) throw new Error('목록에서 주소를 찾지 못했어요.');
      const result = await send(rows, true);
      setStep({ kind: 'preview', rows, skipped: skippedCount, dup: dupCount, result });
    } catch (e) {
      setError(e instanceof Error ? e.message : '목록을 읽지 못했어요.');
      setStep({ kind: 'pick' });
    }
  };

  const apply = async (rows: SoldoutListRow[]) => {
    setError(null);
    setStep({ kind: 'busy', message: '상품을 등록하는 중이에요' });
    try {
      const result = await send(rows, false);
      setStep({ kind: 'done', result });
      onImported();
    } catch (e) {
      setError(e instanceof Error ? e.message : '업로드하지 못했어요.');
      setStep({ kind: 'pick' });
    }
  };

  return (
    <Modal open={open} onClose={close} title="JKM 품절 목록 업로드" size="md">
      <div className="space-y-4">
        {error && (
          <p role="alert" className="text-sm text-red-700 bg-red-50 rounded px-3 py-2">
            {error}
          </p>
        )}

        {step.kind === 'pick' && (
          <>
            <p className="text-sm text-gray-700">
              자재코드·상품명과 채널별 주소가 있는 품절 목록 엑셀을 올려 주세요. 다시 올리면 같은 주소의 상품은 그대로 이어지고,
              목록에서 빠진 상품은 수집을 멈춰요(가격 기록은 남아요).
            </p>
            <input
              type="file"
              accept=".xlsx,.xls"
              aria-label="품절 목록 엑셀 파일"
              onChange={(e) => onFile(e.target.files?.[0])}
              className="block w-full text-sm"
            />
          </>
        )}

        {step.kind === 'busy' && (
          <p className="text-sm text-gray-700" role="status">
            {step.message}…
          </p>
        )}

        {step.kind === 'preview' && (
          <>
            <Summary r={step.result} />
            {(step.dup > 0 || step.skipped > 0) && (
              <p className="text-sm text-gray-600">
                {step.dup > 0 && `목록 안에서 겹친 주소 ${step.dup}개는 한 번만 넣어요. `}
                {step.skipped > 0 && `채널 칸의 주소 아닌 값 ${step.skipped}개는 건너뛰어요.`}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button onClick={close} className="min-h-9 px-3 py-1.5 text-sm border border-gray-300 rounded hover:bg-gray-50">
                취소
              </button>
              <button
                onClick={() => apply(step.rows)}
                className="min-h-9 px-4 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700"
              >
                반영하기
              </button>
            </div>
          </>
        )}

        {step.kind === 'done' && (
          <>
            <Summary r={step.result} />
            <p className="text-sm text-gray-700">다음 정기 수집부터 가격과 판매 상태를 확인해요.</p>
            <div className="flex justify-end">
              <button onClick={close} className="min-h-9 px-4 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700">
                닫기
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
