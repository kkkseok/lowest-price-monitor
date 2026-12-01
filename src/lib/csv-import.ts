/**
 * Excel 일괄 등록의 순수 파싱 로직 — 모달(UI)과 분리해 테스트한다.
 * SheetJS 의존 없이 sheet_to_json 결과(헤더 배열·행 객체)만 받는다.
 */
import { channelDisplayName, matchChannelByHeader, productFieldOf } from './channel-utils';
import { normalizeUrl, validateUrl } from './url-rules';
import type { ChannelInfo } from '@/types/database';

/**
 * 업로드 헤더 해석 결과. 상품명·브랜드·사방넷코드 외의 헤더는 모두 채널이다.
 * existing: 레지스트리에 있는 채널 / isNew: 등록 승인이 필요한 새 채널명
 */
export interface ChannelColumn {
  header: string;
  name: string;
  existing: ChannelInfo | null;
  isNew: boolean;
}

export interface HeaderPlan {
  nameHeader: string | null;
  brandHeader: string | null;
  sabangnetHeader: string | null;
  channels: ChannelColumn[];
}

export interface ParsedRow {
  rowIndex: number;
  name: string;
  sabangnet_code: string | null;
  brand_name: string | null;
  /** 헤더 → URL (채널 코드는 새 채널 등록 후에 정해진다) */
  urlsByHeader: Record<string, string>;
  error?: string;
}

/** 양식 다운로드의 예시 행 상품명 접두사 — 업로드 시 이 행은 건너뛴다 */
export const EXAMPLE_ROW_PREFIX = '예시 상품';

export function planHeaders(headers: string[], registry: ChannelInfo[]): HeaderPlan {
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

export function parseRow(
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
  if (!row.name) row.error = '상품명이 비어 있어요';
  return row;
}

export function isExampleRow(raw: Record<string, unknown>, plan: HeaderPlan): boolean {
  if (!plan.nameHeader) return false;
  return String(raw[plan.nameHeader] ?? '').trim().startsWith(EXAMPLE_ROW_PREFIX);
}

/**
 * 미리보기·오류에 보이는 행 번호를 Excel과 맞춘다. sheet_to_json은 헤더 행과 빈 행을 건너뛰어
 * 배열 순번과 실제 행이 어긋나므로, SheetJS가 붙여 주는 0-based 시트 행 번호(__rowNum__)를 쓴다.
 * 시트 행 번호라 행마다 유일하다 — check-duplicates는 이 값을 그대로 돌려줘 결과를 매칭한다.
 */
export function excelRowNumber(raw: Record<string, unknown>, index: number): number {
  const n = (raw as { __rowNum__?: unknown }).__rowNum__;
  return typeof n === 'number' ? n + 1 : index + 2;
}

/**
 * 같은 파일 안에서 URL 또는 사방넷코드가 겹치는 행은 뒤쪽 행을 오류로 표시한다.
 * check-duplicates는 DB의 기존 상품과만 비교하므로, 파일 내 중복은 둘 다 '신규'로 등록된다.
 * URL은 parseRow에서 이미 정규화됐고, 서버처럼 채널 구분 없이 URL 문자열로 비교한다.
 */
export function markInFileDuplicates(rows: ParsedRow[]): ParsedRow[] {
  const firstByUrl = new Map<string, number>();
  const firstBySabangnet = new Map<string, number>();
  return rows.map((row) => {
    if (row.error) return row;
    const urls = Object.values(row.urlsByHeader);
    const code = row.sabangnet_code?.trim() || null;
    const hit =
      urls.map((u) => firstByUrl.get(u)).find((n) => n !== undefined) ??
      (code ? firstBySabangnet.get(code) : undefined);
    if (hit !== undefined) return { ...row, error: `파일 안 ${hit}행과 URL이나 사방넷코드가 겹쳐요` };
    for (const u of urls) firstByUrl.set(u, row.rowIndex);
    if (code) firstBySabangnet.set(code, row.rowIndex);
    return row;
  });
}

/**
 * sheet_to_json 행 객체 → 미리보기 행. 예시 행은 빼고(남겨 두면 가짜 쿠팡 URL 상품이 생겨
 * 매일 수집 실패한다), 실제 Excel 행 번호를 붙이고, 파일 내 중복을 표시한다.
 */
export function parseSheetRows(
  json: Record<string, unknown>[],
  plan: HeaderPlan
): { rows: ParsedRow[]; skippedExamples: number } {
  const dataRows = json.filter((row) => !isExampleRow(row, plan));
  const rows = markInFileDuplicates(
    dataRows.map((row, i) => parseRow(row, excelRowNumber(row, i), plan))
  );
  return { rows, skippedExamples: json.length - dataRows.length };
}
