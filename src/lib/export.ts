import type { PriceWithChange, Channel, ChannelInfo, ChannelPrice, ExportRow } from '@/types/database';
import { channelName } from '@/lib/channel-utils';
import { shortFailureLabel } from '@/lib/failure-cause';
import { CHANNEL_STATUS_LABELS } from '@/lib/channel-status';
import { baselineShown, channelPrice, failedPriceNote, shortDate, shownPrice, vsBaseline } from '@/lib/price-utils';

/**
 * 내보내기 행 정렬 — 날짜 → 상품명 → 채널. API는 페이지 경계가 안정적인 DB 키 순서로
 * 내려주므로 화면용 순서는 전부 받은 뒤 여기서 맞춘다. 안정 정렬이라 같은 키 안에서는
 * 수집 시각 순서가 유지된다.
 */
export function sortExportRows(rows: ExportRow[]): ExportRow[] {
  return rows.sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    if (a.productName !== b.productName) return a.productName.localeCompare(b.productName);
    return a.channel.localeCompare(b.channel);
  });
}

// xlsx 라이브러리(약 600KB)는 사용 시점에만 로드한다.
// 모듈 정적 import 시 모든 페이지 초기 번들에 포함돼 라우팅 체감 속도가 느려진다.
/**
 * 상품 열 — 투윙스는 브랜드·상품명·사방넷코드, JKM은 자재코드·상품명(브랜드·사방넷코드를 쓰지 않는다).
 * 파일과 미리보기가 같은 열을 쓰도록 한곳에서.
 */
export type ProductColumns = 'twowings' | 'jkm';
const PRODUCT_HEAD: Record<ProductColumns, string[]> = {
  twowings: ['브랜드', '상품명', '사방넷코드'],
  jkm: ['자재코드', '상품명'],
};
function productCells(row: ExportRow, cols: ProductColumns): string[] {
  return cols === 'jkm'
    ? [row.materialCode || '', row.productName]
    : [row.brandName || '', row.productName, row.sabangnetCode || ''];
}

/** 원본 기록 표 — 파일과 화면 미리보기가 같은 열을 쓰도록 한곳에서 만든다 */
export function rawSheet(
  data: ExportRow[],
  cols: ProductColumns = 'twowings'
): { header: string[]; rows: (string | number)[][] } {
  const header = ['날짜', ...PRODUCT_HEAD[cols], '채널', '가격', '판매 상태', '판매처'];
  const rows = data.map((row) => [
    row.date,
    ...productCells(row, cols),
    row.channel,
    row.price ?? '',
    row.stockStatus === 'sold_out' ? '품절' : row.stockStatus === 'in_stock' ? '판매중' : '',
    row.storeName || '',
  ]);
  return { header, rows };
}

// xlsx 라이브러리(약 600KB)는 사용 시점에만 로드한다.
// 모듈 정적 import 시 모든 페이지 초기 번들에 포함돼 라우팅 체감 속도가 느려진다.
export async function exportToExcel(data: ExportRow[], filename: string, cols: ProductColumns = 'twowings'): Promise<void> {
  const XLSX = await import('xlsx');
  const { header, rows } = rawSheet(data, cols);
  const ws = XLSX.utils.aoa_to_sheet([header, ...rows]);
  ws['!cols'] = header.map((h) => ({ wpx: COL_WIDTH[h] ?? 80 }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '수집 기록');
  XLSX.writeFile(wb, filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`);
}

/**
 * 내려받을 파일의 앞부분 미리보기 — API 첫 페이지 한 장으로 만든다.
 * 페이지가 꽉 찼으면(뒤에 더 있음) 마지막 날짜·상품 묶음은 채널이 잘렸을 수 있어 뺀다
 * (API가 날짜 → 상품 id 순으로 주므로 잘릴 수 있는 건 마지막 묶음뿐).
 */
export function previewSheet(
  page: ExportRow[],
  mode: 'raw' | 'daily',
  channelNames: string[],
  pageFull: boolean,
  maxLines: number,
  cols: ProductColumns = 'twowings'
): { header: string[]; rows: (string | number | WideCell)[][] } {
  if (mode === 'raw') {
    const { header, rows } = rawSheet(sortExportRows([...page]), cols);
    return { header, rows: rows.slice(0, maxLines) };
  }
  let data = page;
  const last = page.at(-1);
  if (pageFull && last) {
    data = page.filter((r) => r.date !== last.date || r.productId !== last.productId);
  }
  const { header, rows } = pivotByChannel(sortExportRows([...data]), channelNames, cols);
  return { header, rows: rows.slice(0, maxLines) };
}

/**
 * 채널별 가격표 — 날짜·상품당 1행, 채널마다 1열(그날 최저가 + 그날 마지막 확인 때 품절이었는지).
 * 긴 표(채널당 1행)보다 행이 채널 수만큼 줄고, 엑셀에서 채널끼리 옆으로 비교된다.
 * 열 순서는 channelNames(쿠팡 먼저). 목록에 없는 채널 이름이 섞여 있으면 뒤에 붙여 값이 사라지지 않게 한다.
 * 행 순서는 들어온 순서(sortExportRows: 날짜 → 상품명)를 따른다.
 */
export function pivotByChannel(
  data: ExportRow[],
  channelNames: string[],
  productCols: ProductColumns = 'twowings'
): { header: string[]; rows: (string | WideCell)[][] } {
  const groups = new Map<string, { row: ExportRow; prices: Map<string, WideCell> }>();
  for (const r of data) {
    const key = `${r.date}|${r.productId}`;
    let g = groups.get(key);
    if (!g) {
      g = { row: r, prices: new Map() };
      groups.set(key, g);
    }
    const prev = g.prices.get(r.channel);
    // 가격 있는 기록이 가격 없는 품절보다 앞선다 — 둘 다 있으면 가격을 보여 준다
    if (prev === undefined || (r.price !== null && (prev.price === null || r.price < prev.price))) {
      g.prices.set(r.channel, { price: r.price, soldOut: r.stockStatus === 'sold_out' });
    }
  }
  const known = new Set(channelNames);
  const extra = [...new Set(data.map((r) => r.channel))].filter((c) => !known.has(c));
  const cols = [...channelNames, ...extra];
  const header = ['날짜', ...PRODUCT_HEAD[productCols], ...cols];
  const rows = [...groups.values()].map(({ row, prices }) => [
    row.date,
    ...productCells(row, productCols),
    ...cols.map((c) => prices.get(c) ?? ''),
  ]);
  return { header, rows };
}

export interface WideCell {
  /** 가격 없는 품절이면 null — 칸에 '품절'만 */
  price: number | null;
  soldOut: boolean;
}

/** 엑셀 열 폭 — 이름으로 정해 회사마다 상품 열이 달라도 맞는다. 없으면 채널 열 폭(80) */
const COL_WIDTH: Record<string, number> = {
  날짜: 85, 브랜드: 110, 상품명: 375, 사방넷코드: 120, 자재코드: 110, 채널: 75, 가격: 75, '판매 상태': 70, 판매처: 150,
};

/** 지난 가격이 섞인 차액 — 화면의 흐린 차액과 같은 뜻 */
const STALE_DIFF_FORMAT = '#,##0" (지난 가격)";-#,##0" (지난 가격)"';

// 칸 값은 숫자로 두고 표시 형식만 바꾼다 — 글자로 넣으면 엑셀에서 합계·정렬이 안 된다
const PRICE_FORMAT = '#,##0';
const SOLD_OUT_FORMAT = '#,##0" 품절"';

/** 채널별 가격표를 엑셀로 — 만든 행 수를 돌려준다 */
export async function exportWideToExcel(
  data: ExportRow[],
  channelNames: string[],
  filename: string,
  productCols: ProductColumns = 'twowings'
): Promise<number> {
  const XLSX = await import('xlsx');
  const { header, rows } = pivotByChannel(data, channelNames, productCols);
  const cells = rows.map((r) =>
    r.map((c) =>
      typeof c !== 'object'
        ? c
        : c.price === null
          ? { t: 's', v: '품절' }
          : { t: 'n', v: c.price, z: c.soldOut ? SOLD_OUT_FORMAT : PRICE_FORMAT }
    )
  );
  const ws = XLSX.utils.aoa_to_sheet([header, ...cells]);
  ws['!cols'] = header.map((h) => ({ wpx: COL_WIDTH[h] ?? 80 }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '채널별 가격');
  XLSX.writeFile(wb, filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`);
  return rows.length;
}

/**
 * 메인 화면 스냅샷(상품 1행 × 채널 컬럼 와이드 포맷) Excel 내보내기.
 * 검색·필터·정렬 적용 후 화면에 보이는 그대로 받기 위해 호출자가 정리된 데이터를 넘긴다.
 *
 * 헤더: 브랜드 / 상품명 / 사방넷코드 / (채널마다) 가격·상태·[쿠팡 대비 차액(원)]·판매처·링크
 * 채널 수가 레지스트리를 따라 늘어나므로 aoa_to_sheet로 행 배열을 직접 구성한다.
 * 기준 채널(쿠팡)은 자기 자신과 비교하지 않아 "쿠팡 대비" 열이 없다.
 */
export async function exportSnapshotToExcel(
  data: PriceWithChange[],
  channels: ChannelInfo[],
  baseline: Channel | null,
  filename: string,
  productCols: ProductColumns = 'twowings'
): Promise<void> {
  const XLSX = await import('xlsx');
  const baseName = baseline ? channelName(channels, baseline) : '';

  const header: string[] = [...PRODUCT_HEAD[productCols]];
  const cols: Array<{ wpx: number }> = header.map((h) => ({ wpx: h === '상품명' ? 280 : COL_WIDTH[h] ?? 110 }));
  const linkColumns: number[] = [];
  for (const ch of channels) {
    const isBase = ch.code === baseline;
    header.push(`${ch.name} 가격`, `${ch.name} 상태`);
    cols.push({ wpx: 85 }, { wpx: 90 });
    if (!isBase) {
      header.push(`${ch.name} ${baseName} 대비(원)`);
      cols.push({ wpx: 110 });
    }
    header.push(`${ch.name} 판매처`);
    cols.push({ wpx: 120 });
    linkColumns.push(header.length);
    header.push(`${ch.name} URL`);
    cols.push({ wpx: 200 });
  }

  const rows: Array<Array<string | number | { t: 'n'; v: number; z: string }>> = data.map((item) => {
    const base = baselineShown(item, baseline);
    const row: Array<string | number | { t: 'n'; v: number; z: string }> =
      productCols === 'jkm'
        ? [item.material_code ?? '', item.product_name]
        : [item.brand_name ?? '', item.product_name, item.sabangnet_code ?? ''];
    for (const ch of channels) {
      const cp = channelPrice(item, ch.code);
      const shown = shownPrice(cp);
      row.push(shown ? shown.price : '');
      row.push(cp ? statusText(cp) : '');
      if (ch.code !== baseline) {
        // 숫자로 넣어 엑셀에서 정렬·합계가 되게 한다 (음수 = 쿠팡보다 쌈)
        const cmp = vsBaseline(cp, base);
        // 어느 한쪽이 지난 가격이면 숫자는 그대로(정렬·합계) 두고 표시 형식으로만 알린다
        row.push(cmp ? (cmp.stale ? { t: 'n', v: cmp.diff, z: STALE_DIFF_FORMAT } : cmp.diff) : '');
      }
      // 지난 가격이면 그 가격의 판매처 — 가격과 판매처가 엇갈리지 않게
      row.push((shown?.stale && cp?.last_known ? cp.last_known.store_name : cp?.store_name) ?? '');
      row.push(item.urls[ch.code] ?? '');
    }
    return row;
  });

  const ws = XLSX.utils.aoa_to_sheet([header, ...rows]);

  for (let r = 0; r < rows.length; r++) {
    for (const c of linkColumns) {
      const url = rows[r][c];
      if (typeof url === 'string' && url) {
        const cellRef = XLSX.utils.encode_cell({ r: r + 1, c });
        ws[cellRef] = {
          t: 's',
          v: url,
          l: { Target: url, Tooltip: url },
        };
      }
    }
  }

  ws['!cols'] = cols;

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '현재가');
  XLSX.writeFile(wb, filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`);
}

/** 엑셀 상태 칸 — 화면 배지와 같은 문구 */
function statusText(cp: ChannelPrice): string {
  const label = CHANNEL_STATUS_LABELS[cp.status];
  if (cp.status === 'failed') return failedPriceNote(shortFailureLabel(cp.failure_message), cp);
  if (cp.status === 'stale' && cp.last_known) return `${shortDate(cp.last_known.date)} 기준`;
  return label;
}
