import type { StockStatus } from '@/types/database';
import type { ScrapeResult } from '../types';

/**
 * 전용 파서가 없는 채널(업로드 양식으로 새로 추가된 판매처)의 공통 추출기.
 *
 * 직접 HTTP 요청 → 상품 구조화 데이터(Schema.org Product JSON-LD) → 가격 메타 태그 순으로 찾는다.
 * 많은 쇼핑몰이 검색 노출용으로 둘 중 하나를 넣지만, 없거나 봇 차단이 있는 사이트는 실패한다 —
 * 그때는 "전용 파서 필요"를 사유로 남겨 어떤 채널에 파서를 만들어야 하는지 보이게 한다.
 * Bright Data를 쓰지 않는다 (쿠팡 전용).
 */

const FETCH_TIMEOUT_MS = 20_000;
const MIN_HTML_BYTES = 1_000;

const BROWSER_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7',
};

export async function scrapeGeneric(url: string): Promise<ScrapeResult | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  let html: string;
  try {
    const res = await fetch(url, { headers: BROWSER_HEADERS, redirect: 'follow', signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} — 접근 차단 또는 페이지 없음`);
    html = await res.text();
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') {
      throw new Error(`시간 초과 (${FETCH_TIMEOUT_MS / 1000}초)`);
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }

  if (html.length < MIN_HTML_BYTES) {
    throw new Error(`빈 응답 (${html.length}B) — 봇 차단 의심, 전용 파서 필요`);
  }

  const fromLd = parseJsonLd(html);
  if (fromLd) return fromLd;
  const fromMeta = parseMeta(html);
  if (fromMeta) return fromMeta;

  throw new Error('가격 추출 실패 — 구조화 데이터 없음, 전용 파서 필요');
}

type LdNode = Record<string, unknown>;

function asArray<T>(v: T | T[] | undefined | null): T[] {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

function typeIncludes(node: LdNode, type: string): boolean {
  return asArray(node['@type'] as string | string[] | undefined).includes(type);
}

/** @graph·배열·중첩 구조를 평탄화해 Product 노드만 */
function collectProducts(data: unknown, out: LdNode[], depth = 0): void {
  if (depth > 4 || data === null || typeof data !== 'object') return;
  if (Array.isArray(data)) {
    for (const d of data) collectProducts(d, out, depth + 1);
    return;
  }
  const node = data as LdNode;
  if (typeIncludes(node, 'Product')) out.push(node);
  if (node['@graph']) collectProducts(node['@graph'], out, depth + 1);
}

function toPrice(raw: unknown): number | null {
  if (raw === undefined || raw === null) return null;
  const n = typeof raw === 'number' ? raw : Number(String(raw).replace(/[^0-9.]/g, ''));
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n);
}

/** schema.org ItemAvailability — URL·축약형 둘 다 온다 */
function toStockStatus(raw: unknown): StockStatus | null {
  if (typeof raw !== 'string') return null;
  const v = raw.split('/').pop()?.toLowerCase() ?? '';
  if (['instock', 'limitedavailability', 'onlineonly', 'instoreonly', 'preorder', 'presale', 'backorder'].includes(v)) {
    return 'in_stock';
  }
  if (['outofstock', 'soldout', 'discontinued'].includes(v)) return 'sold_out';
  return null;
}

function parseJsonLd(html: string): ScrapeResult | null {
  const scriptRegex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  const products: LdNode[] = [];
  for (const m of html.matchAll(scriptRegex)) {
    try {
      collectProducts(JSON.parse(m[1].trim()), products);
    } catch {
      continue;
    }
  }

  for (const product of products) {
    // 판매가 후보 중 최저 — 여러 판매자 offer가 있으면 가장 싼 것
    let best: { price: number; stock: StockStatus | null; seller: string | null } | null = null;
    for (const offer of asArray(product.offers as LdNode | LdNode[] | undefined)) {
      if (!offer || typeof offer !== 'object') continue;
      const price = toPrice(offer.price) ?? toPrice(offer.lowPrice);
      if (price === null) continue;
      const seller = offer.seller as LdNode | undefined;
      const sellerName = typeof seller?.name === 'string' ? seller.name.trim() || null : null;
      if (!best || price < best.price) {
        best = { price, stock: toStockStatus(offer.availability), seller: sellerName };
      }
    }
    if (best) return { price: best.price, storeName: best.seller, stockStatus: best.stock };
  }
  return null;
}

function metaContent(html: string, prop: string): string | null {
  const escaped = prop.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const a = new RegExp(
    `<meta[^>]+(?:property|name|itemprop)=["']${escaped}["'][^>]*content=["']([^"']+)["']`,
    'i'
  );
  const b = new RegExp(
    `<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name|itemprop)=["']${escaped}["']`,
    'i'
  );
  return html.match(a)?.[1] ?? html.match(b)?.[1] ?? null;
}

function parseMeta(html: string): ScrapeResult | null {
  const price =
    toPrice(metaContent(html, 'product:price:amount')) ??
    toPrice(metaContent(html, 'og:price:amount')) ??
    toPrice(metaContent(html, 'price'));
  if (price === null) return null;
  const availability =
    metaContent(html, 'product:availability') ?? metaContent(html, 'og:availability');
  const stock =
    availability === null
      ? null
      : /out|sold|품절/i.test(availability)
        ? 'sold_out'
        : /in ?stock|available/i.test(availability)
          ? 'in_stock'
          : null;
  return { price, storeName: null, stockStatus: stock };
}
