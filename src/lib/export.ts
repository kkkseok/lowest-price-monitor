import type { PriceWithChange, Channel, ChannelInfo, ChannelPrice } from '@/types/database';
import { channelName } from '@/lib/channel-utils';
import { shortFailureLabel } from '@/lib/failure-cause';
import { CHANNEL_STATUS_LABELS } from '@/lib/channel-status';
import {
  baselineShown,
  channelPrice,
  cheaperThanBaseline,
  shortDate,
  shownPrice,
  vsBaseline,
} from '@/lib/price-utils';

interface ExportRow {
  date: string;
  productName: string;
  sabangnetCode: string | null;
  brandName: string | null;
  channel: string;
  price: number;
  storeName: string | null;
}

export function exportToCSV(data: ExportRow[], filename: string): void {
  const header = '날짜,브랜드,상품명,사방넷코드,채널,가격,스토어명';
  const rows = data.map(
    (row) =>
      `${row.date},"${row.brandName ?? ''}","${row.productName}","${row.sabangnetCode ?? ''}",${row.channel},${row.price},"${row.storeName || ''}"`
  );
  const csv = '\uFEFF' + [header, ...rows].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  downloadBlob(blob, filename.endsWith('.csv') ? filename : `${filename}.csv`);
}

// xlsx 라이브러리(약 600KB)는 사용 시점에만 로드한다.
// 모듈 정적 import 시 모든 페이지 초기 번들에 포함돼 라우팅 체감 속도가 느려진다.
export async function exportToExcel(data: ExportRow[], filename: string): Promise<void> {
  const XLSX = await import('xlsx');
  const wsData = data.map((row) => ({
    날짜: row.date,
    브랜드: row.brandName || '',
    상품명: row.productName,
    사방넷코드: row.sabangnetCode || '',
    채널: row.channel,
    가격: row.price,
    스토어명: row.storeName || '',
  }));

  const ws = XLSX.utils.json_to_sheet(wsData);
  ws['!cols'] = [
    { wpx: 85 },  // 날짜
    { wpx: 110 }, // 브랜드
    { wpx: 375 }, // 상품명
    { wpx: 120 }, // 사방넷코드
    { wpx: 75 },  // 채널
    { wpx: 75 },  // 가격
    { wpx: 150 }, // 스토어명
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
  XLSX.writeFile(wb, filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`);
}

/**
 * 메인 화면 스냅샷(상품 1행 × 채널 컬럼 와이드 포맷) Excel 내보내기.
 * 검색·필터·정렬 적용 후 화면에 보이는 그대로 받기 위해 호출자가 정리된 데이터를 넘긴다.
 *
 * 헤더: 브랜드 / 상품명 / 사방넷코드 / (채널마다) 가격·상태·[쿠팡 대비]·판매처·링크 /
 *       쿠팡보다 싼 곳 / 최저 채널 / 최저가
 * 채널 수가 레지스트리를 따라 늘어나므로 aoa_to_sheet로 행 배열을 직접 구성한다.
 * 기준 채널(쿠팡)은 자기 자신과 비교하지 않아 "쿠팡 대비" 열이 없다.
 */
export async function exportSnapshotToExcel(
  data: PriceWithChange[],
  channels: ChannelInfo[],
  baseline: Channel | null,
  filename: string
): Promise<void> {
  const XLSX = await import('xlsx');
  const baseName = baseline ? channelName(channels, baseline) : '';

  const header: string[] = ['브랜드', '상품명', '사방넷코드'];
  const cols: Array<{ wpx: number }> = [{ wpx: 110 }, { wpx: 280 }, { wpx: 120 }];
  const linkColumns: number[] = [];
  for (const ch of channels) {
    const isBase = ch.code === baseline;
    header.push(`${ch.name} 가격`, `${ch.name} 상태`);
    cols.push({ wpx: 85 }, { wpx: 90 });
    if (!isBase) {
      header.push(`${ch.name} ${baseName} 대비`);
      cols.push({ wpx: 95 });
    }
    header.push(`${ch.name} 판매처`);
    cols.push({ wpx: 120 });
    linkColumns.push(header.length);
    header.push(`${ch.name} 링크`);
    cols.push({ wpx: 200 });
  }
  header.push(`${baseName}보다 싼 곳`, '최저 채널', '최저가');
  cols.push({ wpx: 90 }, { wpx: 80 }, { wpx: 90 });

  const rows: Array<Array<string | number>> = data.map((item) => {
    const base = baselineShown(item, baseline);
    const row: Array<string | number> = [
      item.brand_name ?? '',
      item.product_name,
      item.sabangnet_code ?? '',
    ];
    for (const ch of channels) {
      const cp = channelPrice(item, ch.code);
      const shown = shownPrice(cp);
      row.push(shown ? shown.price : '');
      row.push(cp ? statusText(cp) : '');
      if (ch.code !== baseline) {
        const cmp = cp ? vsBaseline(cp, base) : null;
        row.push(cmp ? `${cmp.diff > 0 ? '+' : ''}${cmp.pct.toFixed(1)}%` : '');
      }
      row.push(cp?.store_name ?? '');
      row.push(item.urls[ch.code] ?? '');
    }
    const cheaper = cheaperThanBaseline(item, baseline);
    row.push(cheaper.length);
    // 최저는 현재가만 — 며칠 전 가격을 "지금 최저"로 쓰지 않는다
    const current = item.prices.filter((p) => p.price > 0);
    const lowest = current.length > 0 ? current.reduce((a, b) => (b.price < a.price ? b : a)) : null;
    row.push(lowest ? channelName(channels, lowest.channel) : '');
    row.push(lowest ? lowest.price : '');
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
  if (cp.status === 'failed') return `${shortFailureLabel(cp.failure_message)}`;
  if (cp.status === 'stale' && cp.last_known) return `${shortDate(cp.last_known.date)} 기준`;
  return label;
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
