import type { StockStatus } from '@/types/database';
import type { ScrapeResult } from '../types';

/**
 * 상품 구조화 데이터(Schema.org Product JSON-LD) → 가격 메타 태그 순으로 판매가를 찾는다.
 * 많은 쇼핑몰이 검색 노출용으로 둘 중 하나를 넣는다. 사이트 전용 파서가 없을 때의 기본 추출기.
 */
export function parseStructured(html: string): ScrapeResult | null {
  return parseJsonLd(html) ?? parseMeta(html);
}

type LdNode = Record<string, unknown>;

/**
 * JSON-LD 본문 파싱. 롯데홈쇼핑·신세계tv쇼핑은 배열·객체 끝에 쉼표를 남긴 비표준 JSON을 내보내서
 * (2026-12-01 실측) 표준 파싱이 실패하면 끝 쉼표만 지우고 한 번 더 읽는다. 그래도 안 되면 null.
 */
export function parseLdJson(text: string): unknown {
  const s = text.trim();
  try {
    return JSON.parse(s);
  } catch {
    try {
      return JSON.parse(s.replace(/,(\s*[\]}])/g, '$1'));
    } catch {
      return null;
    }
  }
}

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

export function toPrice(raw: unknown): number | null {
  if (raw === undefined || raw === null) return null;
  const n = typeof raw === 'number' ? raw : Number(String(raw).replace(/[^0-9.]/g, ''));
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n);
}

/** schema.org ItemAvailability — URL·축약형 둘 다 온다 */
export function toStockStatus(raw: unknown): StockStatus | null {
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
    collectProducts(parseLdJson(m[1]), products);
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
