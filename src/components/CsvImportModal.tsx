'use client';

import { useState, useRef } from 'react';
import Modal from './Modal';
import { useChannels, primeChannels } from '@/hooks/useChannels';
import {
  channelDisplayName,
  matchChannelByHeader,
  productFieldOf,
  visibleChannels,
} from '@/lib/channel-utils';
import { normalizeUrl, validateUrl } from '@/lib/url-rules';
import type { ChannelInfo, ChannelUrlsInput, ChannelsResponse } from '@/types/database';

// SheetJS는 약 1MB로 모든 페이지 초기 번들에 포함하지 않도록 사용 시점에만 동적 로드.
type XlsxModule = typeof import('xlsx');
let xlsxPromise: Promise<XlsxModule> | null = null;
function loadXlsx(): Promise<XlsxModule> {
  if (!xlsxPromise) {
    // 청크 로드가 한 번 실패해도 다음 시도에서 다시 받도록 캐시를 비운다
    xlsxPromise = import('xlsx').catch((e) => {
      xlsxPromise = null;
      throw e;
    });
  }
  return xlsxPromise;
}

/**
 * 업로드 헤더 해석 결과. 상품명·브랜드·사방넷코드 외의 헤더는 모두 채널이다.
 * existing: 레지스트리에 있는 채널 / isNew: 등록 승인이 필요한 새 채널명
 */
interface ChannelColumn {
  header: string;
  name: string;
  existing: ChannelInfo | null;
  isNew: boolean;
}

interface HeaderPlan {
  nameHeader: string | null;
  brandHeader: string | null;
  sabangnetHeader: string | null;
  channels: ChannelColumn[];
}

interface ParsedRow {
  rowIndex: number;
  name: string;
  sabangnet_code: string | null;
  brand_name: string | null;
  /** 헤더 → URL (채널 코드는 새 채널 등록 후에 정해진다) */
  urlsByHeader: Record<string, string>;
  error?: string;
}

interface CsvImportModalProps {
  open: boolean;
  onClose: () => void;
  onImported: () => void;
}

type BrandStatus = 'matched' | 'new' | 'empty';

interface DupResult {
  rowIndex: number;
  status: 'new' | 'duplicate' | 'similar' | 'sabangnet_conflict';
  duplicates: Array<{
    kind: 'urlMatch' | 'nameSimilar' | 'sabangnetMatch';
    productId: string;
    productName: string;
    matchedField?: string;
  }>;
  brand: {
    status: BrandStatus;
    matchedBrandId?: string;
    matchedBrandName?: string;
    inputName?: string;
  };
}

type Step = 'upload' | 'preview' | 'submitting' | 'done';

function planHeaders(headers: string[], registry: ChannelInfo[]): HeaderPlan {
  const plan: HeaderPlan = { nameHeader: null, brandHeader: null, sabangnetHeader: null, channels: [] };
  const seenChannel = new Set<string>();
  for (const raw of headers) {
    const header = raw.trim();
    // 빈 헤더 칸은 SheetJS가 __EMPTY로 채운다 — 데이터 없는 열이라 무시
    if (!header || header.startsWith('__EMPTY')) continue;
    const field = productFieldOf(header);
    if (field === 'name') {
      plan.nameHeader ??= raw;
      continue;
    }
    if (field === 'brand') {
      plan.brandHeader ??= raw;
      continue;
    }
    if (field === 'sabangnet') {
      plan.sabangnetHeader ??= raw;
      continue;
    }
    const existing = matchChannelByHeader(registry, header);
    const name = existing?.name ?? channelDisplayName(header);
    const key = existing?.code ?? name.toLowerCase();
    if (seenChannel.has(key)) continue; // 같은 채널을 가리키는 헤더가 둘이면 첫 열만
    seenChannel.add(key);
    plan.channels.push({ header: raw, name, existing, isNew: !existing });
  }
  return plan;
}

function parseRow(
  raw: Record<string, unknown>,
  rowIndex: number,
  plan: HeaderPlan
): ParsedRow {
  const get = (h: string | null) => (h ? String(raw[h] ?? '').trim() : '');
  const row: ParsedRow = {
    rowIndex,
    name: get(plan.nameHeader),
    sabangnet_code: get(plan.sabangnetHeader) || null,
    brand_name: get(plan.brandHeader) || null,
    urlsByHeader: {},
  };
  for (const col of plan.channels) {
    const v = get(col.header);
    if (!v) continue;
    // 전용 규칙이 있는 기존 채널은 등록 폼과 같은 검증·정규화를 거친다
    const code = col.existing?.code ?? '';
    const check = validateUrl(code, v);
    if (!check.ok) {
      row.error ??= `${col.name}: ${check.error}`;
      continue;
    }
    row.urlsByHeader[col.header] = code ? normalizeUrl(code, v) : v;
  }
  if (!row.name) row.error = '상품명 누락';
  return row;
}

const EXAMPLE_ROW_PREFIX = '예시 상품';

function isExampleRow(raw: Record<string, unknown>, plan: HeaderPlan): boolean {
  if (!plan.nameHeader) return false;
  return String(raw[plan.nameHeader] ?? '').trim().startsWith(EXAMPLE_ROW_PREFIX);
}

/**
 * 미리보기·오류에 보이는 행 번호를 Excel과 맞춘다. sheet_to_json은 헤더 행과 빈 행을 건너뛰어
 * 배열 순번과 실제 행이 어긋나므로, SheetJS가 붙여 주는 0-based 시트 행 번호(__rowNum__)를 쓴다.
 * 시트 행 번호라 행마다 유일하다 — check-duplicates는 이 값을 그대로 돌려줘 결과를 매칭한다.
 */
function excelRowNumber(raw: Record<string, unknown>, index: number): number {
  const n = (raw as { __rowNum__?: unknown }).__rowNum__;
  return typeof n === 'number' ? n + 1 : index + 2;
}

/**
 * 같은 파일 안에서 URL 또는 사방넷코드가 겹치는 행은 뒤쪽 행을 오류로 표시한다.
 * check-duplicates는 DB의 기존 상품과만 비교하므로, 파일 내 중복은 둘 다 '신규'로 등록된다.
 * URL은 parseRow에서 이미 정규화됐고, 서버처럼 채널 구분 없이 URL 문자열로 비교한다.
 */
function markInFileDuplicates(rows: ParsedRow[]): ParsedRow[] {
  const firstByUrl = new Map<string, number>();
  const firstBySabangnet = new Map<string, number>();
  return rows.map((row) => {
    if (row.error) return row;
    const urls = Object.values(row.urlsByHeader);
    const code = row.sabangnet_code?.trim() || null;
    const hit =
      urls.map((u) => firstByUrl.get(u)).find((n) => n !== undefined) ??
      (code ? firstBySabangnet.get(code) : undefined);
    if (hit !== undefined) return { ...row, error: `파일 내 중복 (${hit}행과 같음)` };
    for (const u of urls) firstByUrl.set(u, row.rowIndex);
    if (code) firstBySabangnet.set(code, row.rowIndex);
    return row;
  });
}

export default function CsvImportModal({
  open,
  onClose,
  onImported,
}: CsvImportModalProps) {
  const { channels: registry } = useChannels();
  const [step, setStep] = useState<Step>('upload');
  const [plan, setPlan] = useState<HeaderPlan | null>(null);
  const [rows, setRows] = useState<ParsedRow[]>([]);
  const [dupResults, setDupResults] = useState<Map<number, DupResult>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [includeSimilar, setIncludeSimilar] = useState(true);
  const [includeSabangnetConflict, setIncludeSabangnetConflict] = useState(false);
  const [createMissingBrands, setCreateMissingBrands] = useState(true);
  const [createNewChannels, setCreateNewChannels] = useState(true);
  const [createdCount, setCreatedCount] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);

  const shownChannels = visibleChannels(registry ?? []);

  const downloadTemplate = async () => {
    const XLSX = await loadXlsx();
    // 채널 열은 현재 노출 채널 — 새 채널은 오른쪽에 헤더(채널 이름)만 추가하면 된다
    const headers = ['상품명', '브랜드', '사방넷코드', ...shownChannels.map((c) => c.name)];
    const exampleUrl: Record<string, string> = {
      coupang: 'https://www.coupang.com/vp/products/123456789?itemId=987654321&vendorItemId=87654321',
      naver: 'https://search.shopping.naver.com/catalog/12345678',
    };
    const example = [
      `${EXAMPLE_ROW_PREFIX} (이 행은 삭제하고 사용하세요)`,
      '예시브랜드',
      'SB-12345',
      ...shownChannels.map((c) => exampleUrl[c.code] ?? ''),
    ];

    const ws = XLSX.utils.aoa_to_sheet([headers, example]);
    ws['!cols'] = headers.map((_, i) => (i === 0 ? { wpx: 300 } : i < 3 ? { wpx: 120 } : { wpx: 300 }));

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'products');
    XLSX.writeFile(wb, 'products-template.xlsx');
  };

  const reset = () => {
    setStep('upload');
    setPlan(null);
    setRows([]);
    setDupResults(new Map());
    setError(null);
    setIncludeSimilar(true);
    setIncludeSabangnetConflict(false);
    setCreateMissingBrands(true);
    setCreateNewChannels(true);
    setCreatedCount(0);
    if (fileRef.current) fileRef.current.value = '';
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  // 같은 파일을 다시 골라도 onChange가 발생하도록 선택값을 비운다 — 실패 후 재시도 경로
  const failUpload = (message: string) => {
    setError(message);
    setPlan(null);
    setRows([]);
    setDupResults(new Map());
    if (fileRef.current) fileRef.current.value = '';
  };

  const handleFile = async (file: File) => {
    setError(null);
    if (!registry) {
      setError('채널 목록을 아직 불러오지 못했습니다. 잠시 후 다시 시도하세요.');
      return;
    }

    // 손상되거나 확장자만 바꾼 파일은 XLSX.read가 throw한다 — 잡지 않으면 아무 안내 없이 멈춘다
    let headerRow: unknown[];
    let json: Record<string, unknown>[];
    try {
      const XLSX = await loadXlsx();
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      if (!sheet) throw new Error('시트 없음');
      headerRow = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false })[0] ?? [];
      json = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '', raw: false });
    } catch {
      failUpload('파일을 읽지 못했습니다. Excel(.xlsx) 파일인지 확인하고 다시 선택하세요.');
      return;
    }

    const nextPlan = planHeaders(headerRow.map((h) => String(h ?? '')), registry);
    if (!nextPlan.nameHeader) {
      failUpload('첫 줄 헤더에 상품명(또는 name) 열이 있어야 합니다.');
      return;
    }
    if (nextPlan.channels.length === 0) {
      failUpload('채널 열이 없습니다. 상품명·브랜드·사방넷코드 외의 열 이름을 채널 이름으로 적어 주세요.');
      return;
    }

    // 예시 행은 남겨 두면 가짜 쿠팡 URL 상품이 생겨 매일 수집 실패한다 — 행 자체를 뺀다
    const dataRows = json.filter((row) => !isExampleRow(row, nextPlan));
    const parsed = markInFileDuplicates(
      dataRows.map((row, i) => parseRow(row, excelRowNumber(row, i), nextPlan))
    );
    if (parsed.length === 0) {
      failUpload(
        json.length > dataRows.length
          ? '예시 행만 있습니다. 예시 행을 지우고 상품을 입력해 주세요.'
          : '파일에서 데이터 행을 찾지 못했습니다.'
      );
      return;
    }
    setPlan(nextPlan);
    setRows(parsed);

    // 중복 확인 — 서버는 URL만 색인하므로 새 채널 URL도 헤더 이름 키로 함께 검사된다
    const checkItems = parsed
      .filter((r) => !r.error)
      .map((r) => ({
        rowIndex: r.rowIndex,
        name: r.name,
        sabangnet_code: r.sabangnet_code,
        brand_name: r.brand_name,
        channel_urls: r.urlsByHeader,
      }));

    if (checkItems.length > 0) {
      try {
        const res = await fetch('/api/products/check-duplicates', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items: checkItems }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok || !Array.isArray(body.results)) {
          // 결과 없이 미리보기로 넘어가면 모든 행이 '신규'로 보여 기존 상품이 또 등록된다 — 업로드 단계에 머문다
          failUpload(`중복 확인 실패: ${body.error ?? res.statusText}. 다시 업로드해 보세요.`);
          return;
        }
        const map = new Map<number, DupResult>();
        for (const r of body.results as DupResult[]) map.set(r.rowIndex, r);
        setDupResults(map);
      } catch {
        failUpload('중복 확인 요청 중 오류가 발생했습니다. 다시 업로드해 보세요.');
        return;
      }
    }

    setStep('preview');
  };

  const newChannelCols = plan?.channels.filter((c) => c.isNew) ?? [];
  const hiddenChannelCols = plan?.channels.filter((c) => c.existing && !c.existing.is_visible) ?? [];

  const summary = (() => {
    let newCount = 0;
    let duplicate = 0;
    let similar = 0;
    let sabangnetConflict = 0;
    let errors = 0;
    let brandMatched = 0;
    let brandNew = 0;
    let brandEmpty = 0;
    const newBrandKeys = new Map<string, string>();
    for (const r of rows) {
      if (r.error) {
        errors++;
        continue;
      }
      const dup = dupResults.get(r.rowIndex);
      if (!dup || dup.status === 'new') newCount++;
      else if (dup.status === 'duplicate') duplicate++;
      else if (dup.status === 'sabangnet_conflict') sabangnetConflict++;
      else if (dup.status === 'similar') similar++;

      const bs = dup?.brand?.status ?? (r.brand_name ? 'new' : 'empty');
      if (bs === 'matched') brandMatched++;
      else if (bs === 'new') {
        brandNew++;
        if (r.brand_name) {
          const k = r.brand_name.trim().toLowerCase();
          if (!newBrandKeys.has(k)) newBrandKeys.set(k, r.brand_name.trim());
        }
      } else brandEmpty++;
    }
    return {
      newCount,
      duplicate,
      similar,
      sabangnetConflict,
      errors,
      brandMatched,
      brandNew,
      brandEmpty,
      newBrandList: Array.from(newBrandKeys.values()),
    };
  })();

  const willInsertCount =
    summary.newCount +
    (includeSimilar ? summary.similar : 0) +
    (includeSabangnetConflict ? summary.sabangnetConflict : 0);

  const handleSubmit = async () => {
    if (!plan) return;
    setStep('submitting');
    setError(null);

    // 1) 새 채널 등록 — 승인하지 않으면 그 열은 버린다
    let current: ChannelInfo[] = registry ?? [];
    if (newChannelCols.length > 0 && createNewChannels) {
      try {
        const res = await fetch('/api/channels', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ names: newChannelCols.map((c) => c.name) }),
        });
        const body = await res.json();
        if (!res.ok) {
          setError(body.error || '새 채널 등록 실패');
          setStep('preview');
          return;
        }
        current = (body as ChannelsResponse).channels;
        primeChannels(current);
      } catch {
        setError('새 채널 등록 중 오류가 발생했습니다.');
        setStep('preview');
        return;
      }
    }

    // 2) 헤더 → 채널 코드
    const codeByHeader = new Map<string, string>();
    for (const col of plan.channels) {
      const ch = col.existing ?? (createNewChannels ? matchChannelByHeader(current, col.name) : null);
      if (ch) codeByHeader.set(col.header, ch.code);
    }
    if (newChannelCols.length > 0 && createNewChannels) {
      const missing = newChannelCols.filter((c) => !codeByHeader.has(c.header));
      if (missing.length > 0) {
        setError(`새 채널 코드를 찾지 못했습니다: ${missing.map((c) => c.name).join(', ')}`);
        setStep('preview');
        return;
      }
    }

    const items = rows
      .filter((r) => !r.error)
      .filter((r) => {
        const dup = dupResults.get(r.rowIndex);
        if (!dup || dup.status === 'new') return true;
        if (dup.status === 'similar') return includeSimilar;
        if (dup.status === 'sabangnet_conflict') return includeSabangnetConflict;
        return false;
      })
      .map((r) => {
        const channel_urls: ChannelUrlsInput = {};
        for (const [header, url] of Object.entries(r.urlsByHeader)) {
          const code = codeByHeader.get(header);
          if (code) channel_urls[code] = url;
        }
        return {
          name: r.name,
          sabangnet_code: r.sabangnet_code,
          brand_name: r.brand_name,
          channel_urls,
        };
      });

    if (items.length === 0) {
      setError('등록할 항목이 없습니다.');
      setStep('preview');
      return;
    }

    try {
      const res = await fetch('/api/products/bulk-create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items, createMissingBrands }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || '일괄 등록 실패');
        setStep('preview');
        return;
      }
      setCreatedCount(json.created ?? items.length);
      setStep('done');
      onImported();
    } catch {
      setError('일괄 등록 요청 중 오류가 발생했습니다.');
      setStep('preview');
    }
  };

  return (
    <Modal open={open} onClose={handleClose} title="Excel 일괄 등록" size="xl">
      {step === 'upload' && (
        <div className="space-y-4">
          <p className="text-sm text-gray-600">
            Excel(.xlsx) 파일을 업로드하세요. 첫 줄은 헤더입니다.
          </p>
          <ul className="text-xs text-gray-500 list-disc pl-5 space-y-1">
            <li>
              <code className="bg-gray-100 px-1 rounded">상품명</code> (필수) ·{' '}
              <code className="bg-gray-100 px-1 rounded">브랜드</code> ·{' '}
              <code className="bg-gray-100 px-1 rounded">사방넷코드</code> (선택)
            </li>
            <li>
              그 외의 열은 모두 <strong>채널</strong>입니다. 열 이름을 채널 이름 그대로 적으세요.
              현재 채널:{' '}
              {shownChannels.length > 0
                ? shownChannels.map((c) => (
                    <code key={c.code} className="bg-gray-100 px-1 rounded mr-1">
                      {c.name}
                    </code>
                  ))
                : '불러오는 중…'}
            </li>
            <li>
              없는 채널 이름(예: <code className="bg-gray-100 px-1 rounded">11번가</code>)을 열로
              추가하면 미리보기에서 확인한 뒤 새 채널로 등록됩니다.
            </li>
          </ul>
          <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded p-2">
            <strong>⚠ 쿠팡 URL 주의:</strong> 상품 페이지에서 <em>옵션(수량/색상 등)을 한 번 클릭</em>한
            뒤 주소창의 URL을 복사하세요. <code className="bg-white px-1 rounded">vendorItemId</code>{' '}
            파라미터가 포함되어야 가격이 정상 수집됩니다.
          </div>
          <div className="flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={downloadTemplate}
              disabled={!registry}
              className="text-sm text-blue-600 hover:text-blue-700 hover:underline inline-flex items-center gap-1 disabled:opacity-50"
            >
              📄 양식 다운로드 (.xlsx)
            </button>
            <span className="text-xs text-gray-400">현재 채널 열 포함</span>
          </div>
          <input
            ref={fileRef}
            type="file"
            name="import_file"
            aria-label="업로드할 Excel 양식 파일"
            aria-describedby={error ? 'csv-import-error' : undefined}
            accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleFile(file);
            }}
            className="block w-full text-sm border border-gray-300 rounded-md p-2"
          />
          {error && (
            <div id="csv-import-error" role="alert" className="text-sm text-red-600">
              {error}
            </div>
          )}
        </div>
      )}

      {step === 'preview' && plan && (
        <div className="space-y-4">
          {/* 채널 열 해석 결과 — 헤더가 어떤 채널로 읽혔는지 등록 전에 보여준다 */}
          <div className="rounded border border-gray-200 bg-gray-50 p-3 space-y-2">
            <div className="text-xs font-semibold text-gray-700">채널 열</div>
            <div className="flex flex-wrap gap-1.5 text-xs">
              {plan.channels.map((c) => (
                <span
                  key={c.header}
                  className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 ${
                    c.isNew
                      ? 'border-blue-200 bg-blue-50 text-blue-700'
                      : c.existing && !c.existing.is_visible
                        ? 'border-gray-200 bg-white text-gray-400'
                        : 'border-green-200 bg-green-50 text-green-700'
                  }`}
                  title={c.header !== c.name ? `열 이름: ${c.header}` : undefined}
                >
                  {c.name}
                  <span className="opacity-70">
                    {c.isNew ? '신규' : c.existing && !c.existing.is_visible ? '숨김 채널' : '기존'}
                  </span>
                </span>
              ))}
            </div>
            {newChannelCols.length > 0 && (
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={createNewChannels}
                  onChange={(e) => setCreateNewChannels(e.target.checked)}
                />
                <span>
                  새 채널 {newChannelCols.length}개(
                  {newChannelCols.map((c) => c.name).join(', ')})를 추가 — 해제하면 그 열은 무시합니다.
                  새 채널은 자체 크롤러로 수집합니다.
                </span>
              </label>
            )}
            {hiddenChannelCols.length > 0 && (
              <p className="text-[11px] text-gray-500">
                {hiddenChannelCols.map((c) => c.name).join(', ')}은(는) 숨긴 채널이라 URL은 저장되지만
                화면·수집에는 쓰이지 않습니다.
              </p>
            )}
          </div>

          <div className="grid grid-cols-5 gap-2 text-center text-xs">
            <div className="bg-green-50 border border-green-200 rounded p-2">
              <div className="font-semibold text-green-700">신규</div>
              <div className="text-xl font-bold text-green-700">{summary.newCount}</div>
            </div>
            <div className="bg-red-50 border border-red-200 rounded p-2">
              <div className="font-semibold text-red-700">URL 중복</div>
              <div className="text-xl font-bold text-red-700">{summary.duplicate}</div>
            </div>
            <div className="bg-orange-50 border border-orange-200 rounded p-2">
              <div className="font-semibold text-orange-700">사방넷 중복</div>
              <div className="text-xl font-bold text-orange-700">{summary.sabangnetConflict}</div>
            </div>
            <div className="bg-yellow-50 border border-yellow-200 rounded p-2">
              <div className="font-semibold text-yellow-700">이름 유사</div>
              <div className="text-xl font-bold text-yellow-700">{summary.similar}</div>
            </div>
            <div className="bg-gray-100 border border-gray-300 rounded p-2">
              <div className="font-semibold text-gray-700">오류</div>
              <div className="text-xl font-bold text-gray-700">{summary.errors}</div>
            </div>
          </div>

          <div className="rounded border border-gray-200 bg-gray-50 p-3 space-y-2">
            <div className="text-xs font-semibold text-gray-700">브랜드 처리</div>
            <div className="flex flex-wrap gap-3 text-xs text-gray-700">
              <span>✓ 기존 매칭: <strong>{summary.brandMatched}</strong></span>
              <span className="text-blue-700">🆕 신규: <strong>{summary.brandNew}</strong></span>
              <span className="text-gray-500">미분류: <strong>{summary.brandEmpty}</strong></span>
            </div>
            {summary.newBrandList.length > 0 && (
              <>
                <div className="flex flex-wrap gap-1">
                  {summary.newBrandList.map((b) => (
                    <span
                      key={b}
                      className="inline-block px-1.5 py-0.5 text-[11px] bg-blue-50 text-blue-700 border border-blue-200 rounded"
                    >
                      {b}
                    </span>
                  ))}
                </div>
                <label className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={createMissingBrands}
                    onChange={(e) => setCreateMissingBrands(e.target.checked)}
                  />
                  <span>
                    위 신규 브랜드 {summary.newBrandList.length}개를 새로 추가 (해제 시 미분류로 등록)
                  </span>
                </label>
              </>
            )}
          </div>

          {summary.sabangnetConflict > 0 && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={includeSabangnetConflict}
                onChange={(e) => setIncludeSabangnetConflict(e.target.checked)}
              />
              <span>
                사방넷코드 중복 항목도 등록 ({summary.sabangnetConflict}건) —{' '}
                <span className="text-orange-700">같은 코드가 이미 존재함</span>
              </span>
            </label>
          )}

          {summary.similar > 0 && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={includeSimilar}
                onChange={(e) => setIncludeSimilar(e.target.checked)}
              />
              이름 유사 항목도 등록 ({summary.similar}건)
            </label>
          )}

          <div className="border border-gray-200 rounded max-h-96 overflow-y-auto">
            <table className="min-w-full text-xs">
              <thead className="bg-gray-50 sticky top-0">
                <tr>
                  <th className="px-2 py-1 text-left">#</th>
                  <th className="px-2 py-1 text-left">상품명</th>
                  <th className="px-2 py-1 text-left">브랜드</th>
                  <th className="px-2 py-1 text-center">채널 URL</th>
                  <th className="px-2 py-1 text-center">상태</th>
                  <th className="px-2 py-1 text-left">비고</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const dup = dupResults.get(r.rowIndex);
                  let badge: { text: string; color: string };
                  let note = '';
                  if (r.error) {
                    badge = { text: '오류', color: 'bg-gray-200 text-gray-700' };
                    note = r.error;
                  } else if (!dup || dup.status === 'new') {
                    badge = { text: '신규', color: 'bg-green-100 text-green-700' };
                  } else if (dup.status === 'duplicate') {
                    badge = { text: 'URL 중복', color: 'bg-red-100 text-red-700' };
                    note = `기존: ${dup.duplicates[0]?.productName ?? ''}`;
                  } else if (dup.status === 'sabangnet_conflict') {
                    badge = { text: '사방넷 중복', color: 'bg-orange-100 text-orange-700' };
                    const hit = dup.duplicates.find((d) => d.kind === 'sabangnetMatch');
                    note = `기존: ${hit?.productName ?? ''} (사방넷코드)`;
                  } else {
                    badge = { text: '이름 유사', color: 'bg-yellow-100 text-yellow-700' };
                    note = `기존: ${dup.duplicates[0]?.productName ?? ''}`;
                  }
                  const brandStatus = dup?.brand?.status ?? (r.brand_name ? 'new' : 'empty');
                  const brandLabel =
                    brandStatus === 'matched'
                      ? `${dup?.brand?.matchedBrandName ?? r.brand_name} (기존)`
                      : brandStatus === 'new'
                        ? `${r.brand_name} (신규)`
                        : '-';
                  const brandClass =
                    brandStatus === 'matched'
                      ? 'text-green-700'
                      : brandStatus === 'new'
                        ? 'text-blue-700'
                        : 'text-gray-400';
                  const urlCount = Object.keys(r.urlsByHeader).length;
                  return (
                    <tr key={r.rowIndex} className="border-t border-gray-100">
                      <td className="px-2 py-1 text-gray-400">{r.rowIndex}</td>
                      <td className="px-2 py-1 text-gray-800">{r.name || '-'}</td>
                      <td className={`px-2 py-1 ${brandClass}`}>{brandLabel}</td>
                      <td className="px-2 py-1 text-center text-gray-600 tabular-nums">
                        {urlCount}/{plan.channels.length}
                      </td>
                      <td className="px-2 py-1 text-center">
                        <span
                          className={`inline-block px-1.5 py-0.5 rounded text-xs font-semibold ${badge.color}`}
                        >
                          {badge.text}
                        </span>
                      </td>
                      <td className="px-2 py-1 text-gray-500">{note}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {error && <div className="text-sm text-red-600">{error}</div>}

          <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
            <button
              type="button"
              onClick={() => setStep('upload')}
              className="px-3 py-1.5 text-sm border border-gray-300 rounded text-gray-700 hover:bg-gray-50"
            >
              다시 업로드
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              disabled={willInsertCount === 0}
              className="px-3 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50"
            >
              {willInsertCount}건 등록
              {newChannelCols.length > 0 && createNewChannels ? ` · 채널 ${newChannelCols.length}개 추가` : ''}
            </button>
          </div>
        </div>
      )}

      {step === 'submitting' && (
        <div className="text-center py-12 text-gray-500 text-sm">등록 중…</div>
      )}

      {step === 'done' && (
        <div className="text-center py-8 space-y-4">
          <div className="text-3xl">✅</div>
          <div className="text-gray-700">{createdCount}건 등록 완료</div>
          <button
            type="button"
            onClick={handleClose}
            className="px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 text-sm"
          >
            닫기
          </button>
        </div>
      )}
    </Modal>
  );
}
