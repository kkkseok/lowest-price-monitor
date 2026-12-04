/**
 * 품절 목록(JKM) 엑셀 → 상품. jkm-dashboard `src/lib/soldout/parse.ts`의 양식 규칙을 따른다.
 *
 * 양식: 시트 1개, `자재코드`·`상품명`이 함께 있는 행(위 10행 안)이 헤더. 그 행의 나머지 열 중
 * 주소(http)가 하나라도 있는 열이 채널 열이고, 채널명은 헤더 첫 줄(`GSshop\n(18%)` → `GSshop`).
 * 한 칸에 주소 여러 줄이면 각각 한 건, 주소 앞 `'`는 지운다, 같은 주소는 한 번만.
 * 자재코드는 목록 안에서 겹칠 수 있어(214339가 두 행) 키로 쓰지 않는다 — 키는 URL.
 *
 * 상품 = 자재코드 행. 한 칸에 주소가 여러 개면 두 번째부터는 같은 채널에서 따로 관리하는 판매 건이라
 * 별도 상품(같은 상품명 + 채널·순번 표시)으로 만든다(사용자 확정 2026-12-04).
 */

export interface SoldoutListRow {
  /** 헤더 다음부터 0으로 센 데이터 행 번호 — 같은 자재코드 두 행을 구분한다 */
  row: number;
  matCode: string;
  productName: string;
  channel: string;
  url: string;
  /** 같은 칸 안의 순번 (0 = 첫 주소) */
  order: number;
}

export interface SoldoutListParse {
  rows: SoldoutListRow[];
  /** 채널 열에 있던 주소 아닌 값(판매가·상품번호 등) — 건너뜀 */
  skippedCount: number;
  /** 목록 안에서 두 번 이상 나온 주소 — 처음 것만 */
  dupCount: number;
}

const HEADERS = { matCode: '자재코드', productName: '상품명' };
const HEADER_SCAN_ROWS = 10;

const norm = (v: unknown): string => (v == null ? '' : String(v).trim());
const normHeader = (v: unknown): string => norm(v).replace(/\s+/g, '');
const isUrl = (s: string): boolean => /^https?:\/\/\S+$/.test(s);

/** 시트 격자(header:1, A1부터) → 행 목록. 헤더가 없으면 throw */
export function parseSoldoutGrid(grid: unknown[][]): SoldoutListParse {
  const headerR = grid.slice(0, HEADER_SCAN_ROWS).findIndex((row) => {
    const names = (row ?? []).map(normHeader);
    return names.includes(HEADERS.matCode) && names.includes(HEADERS.productName);
  });
  if (headerR < 0) {
    throw new Error(`헤더를 찾지 못했어요. "${HEADERS.matCode}"와 "${HEADERS.productName}"이 한 행에 있어야 해요.`);
  }
  const header = grid[headerR];
  const matCol = header.findIndex((v) => normHeader(v) === HEADERS.matCode);
  const nameCol = header.findIndex((v) => normHeader(v) === HEADERS.productName);

  const rows: SoldoutListRow[] = [];
  const seen = new Set<string>();
  const urlCols = new Set<number>();
  const nonUrlByCol = new Map<number, number>();
  let dupCount = 0;

  grid.slice(headerR + 1).forEach((row, r) => {
    const matCode = norm(row?.[matCol]);
    const productName = norm(row?.[nameCol]);
    if (!matCode && !productName) return;
    for (let c = 0; c < header.length; c++) {
      const channel = norm(norm(header[c]).split('\n')[0]);
      if (c === matCol || c === nameCol || !channel) continue;
      const values = norm(row?.[c]).split('\n').map((s) => s.trim().replace(/^'/, '')).filter(Boolean);
      let order = 0;
      for (const url of values) {
        if (!isUrl(url)) {
          nonUrlByCol.set(c, (nonUrlByCol.get(c) ?? 0) + 1);
        } else if (seen.has(url)) {
          dupCount++;
        } else {
          seen.add(url);
          urlCols.add(c);
          rows.push({ row: r, matCode, productName, channel, url, order: order++ });
        }
      }
    }
  });

  let skippedCount = 0;
  for (const c of urlCols) skippedCount += nonUrlByCol.get(c) ?? 0;
  return { rows, skippedCount, dupCount };
}

/** 등록할 상품 하나 — 채널은 아직 이름(엑셀 헤더)이다. 서버가 레지스트리 코드로 바꾼다 */
export interface PlannedProduct {
  name: string;
  materialCode: string | null;
  /** 채널명 → URL */
  urls: Record<string, string>;
}

/** 행 목록 → 상품. 행마다 첫 주소들로 대표 상품 1개, 칸의 두 번째 주소부터는 하나씩 별도 상품 */
export function planSoldoutProducts(rows: SoldoutListRow[]): PlannedProduct[] {
  const byRow = new Map<number, SoldoutListRow[]>();
  for (const r of rows) byRow.set(r.row, [...(byRow.get(r.row) ?? []), r]);

  const out: PlannedProduct[] = [];
  for (const list of byRow.values()) {
    const { productName, matCode } = list[0];
    const main: PlannedProduct = { name: productName, materialCode: matCode || null, urls: {} };
    const extras: PlannedProduct[] = [];
    for (const r of list) {
      if (r.order === 0) main.urls[r.channel] = r.url;
      else
        extras.push({
          name: `${productName} (${r.channel} ${r.order + 1})`,
          materialCode: matCode || null,
          urls: { [r.channel]: r.url },
        });
    }
    if (Object.keys(main.urls).length > 0) out.push(main);
    out.push(...extras);
  }
  return out;
}

export interface ExistingProduct {
  id: string;
  channel_urls: Record<string, string> | null;
}

export interface MatchPlan<P> {
  /** 기존 상품을 이어 쓰는 것 — 같은 URL의 가격 이력·품절 확인일이 유지된다 */
  update: { id: string; product: P }[];
  create: P[];
  /** 새 목록에 URL이 하나도 남지 않은 기존 상품 — 비활성화(이력 보존, 사용자 확정) */
  deactivate: string[];
}

/**
 * 다시 올릴 때 URL로 기존 상품과 맞춘다. 겹치는 URL이 가장 많은 기존 상품을 고르고(같으면 앞의 것),
 * 기존 상품 하나는 한 번만 쓴다.
 */
export function matchByUrl<P extends { urls: Record<string, string> }>(
  planned: P[],
  existing: ExistingProduct[]
): MatchPlan<P> {
  const ownerOf = new Map<string, string>();
  for (const e of existing) for (const url of Object.values(e.channel_urls ?? {})) ownerOf.set(url, e.id);

  const used = new Set<string>();
  const update: MatchPlan<P>['update'] = [];
  const create: P[] = [];
  for (const p of planned) {
    const votes = new Map<string, number>();
    for (const url of Object.values(p.urls)) {
      const id = ownerOf.get(url);
      if (id && !used.has(id)) votes.set(id, (votes.get(id) ?? 0) + 1);
    }
    const best = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (best) {
      used.add(best);
      update.push({ id: best, product: p });
    } else {
      create.push(p);
    }
  }
  return { update, create, deactivate: existing.filter((e) => !used.has(e.id)).map((e) => e.id) };
}
