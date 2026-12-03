/**
 * 쿠팡 수집 서비스 비교 시험 — 같은 시각에 같은 URL을 서비스마다 받아 성공 여부·가격·소요 시간을 나란히 본다.
 * .env.local에 키가 있는 서비스만 돈다 (없으면 건너뜀으로 표시).
 *
 *   BRIGHTDATA_API_TOKEN + BRIGHTDATA_ZONE  (현재 쓰는 Web Unlocker, 기준선)
 *   APIFY_TOKEN        — zen-studio/coupang-detail-scraper (JSON)
 *   OXYLABS_USERNAME + OXYLABS_PASSWORD     — Web Scraper API (HTML)
 *   SCRAPEDO_TOKEN     — Scrape.do (HTML)
 *   SCRAPFLY_KEY       — Scrapfly (HTML)
 *   FIRECRAWL_API_KEY  — Firecrawl (HTML)
 *   SCRAPINGBEE_API_KEY — ScrapingBee (HTML, stealth 프록시 = 요청당 75크레딧)
 *
 * 실행: npx tsx --env-file=.env.local scripts/diagnose-coupang-providers.ts [URL당 시도 횟수=2]
 */
export {};

const URLS = [
  'https://www.coupang.com/vp/products/195242950?itemId=560731797&vendorItemId=3000332866',
  'https://www.coupang.com/vp/products/195242950?itemId=560731791&vendorItemId=88308581805',
];
const ATTEMPTS = Math.max(1, Number(process.argv[2] ?? 2));
const TIMEOUT_MS = 180_000;
const env = process.env;

type Outcome = { ok: boolean; note: string };

/** 수집기(channels/coupang.ts)와 같은 근거 — JSON-LD Product의 offers.price */
function priceFromHtml(html: string): Outcome {
  for (const m of html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
    try {
      const d = JSON.parse(m[1]);
      if (d['@type'] === 'Product' && d?.offers?.price) return { ok: true, note: `가격 ${d.offers.price}` };
    } catch {
      continue;
    }
  }
  const blocked = html.includes('차단된 접근입니다') || /Access Denied/i.test(html);
  return { ok: false, note: `${blocked ? '차단 페이지' : '가격 없음'} (${html.length}B)` };
}

/** 서비스가 응답에 실어 주는 이번 요청의 크레딧 소모 — 비용 비교용 */
function withCost(out: Outcome, cost: unknown): Outcome {
  return cost === null || cost === undefined ? out : { ...out, note: `${out.note} | 크레딧 ${cost}` };
}

async function htmlProvider(req: () => Promise<Response>, costHeader: string): Promise<Outcome> {
  const res = await req();
  const body = await res.text();
  const cost = res.headers.get(costHeader);
  if (!res.ok) return withCost({ ok: false, note: `HTTP ${res.status} ${body.replace(/\s+/g, ' ').slice(0, 100)}` }, cost);
  return withCost(priceFromHtml(body), cost);
}

const signal = () => AbortSignal.timeout(TIMEOUT_MS);
const q = (o: Record<string, string>) => new URLSearchParams(o).toString();

const PROVIDERS: Record<string, { ready: boolean; run: (url: string) => Promise<Outcome> }> = {
  'brightdata-unlocker': {
    ready: !!(env.BRIGHTDATA_API_TOKEN && env.BRIGHTDATA_ZONE),
    run: async (url) => {
      const res = await fetch('https://api.brightdata.com/request', {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.BRIGHTDATA_API_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ zone: env.BRIGHTDATA_ZONE, url, format: 'raw', country: 'kr' }),
        signal: signal(),
      });
      const body = await res.text();
      const code = res.headers.get('x-brd-error-code');
      return code ? { ok: false, note: code } : priceFromHtml(body);
    },
  },
  'apify-zen-studio': {
    ready: !!env.APIFY_TOKEN,
    run: async (url) => {
      const res = await fetch(
        'https://api.apify.com/v2/acts/zen-studio~coupang-detail-scraper/run-sync-get-dataset-items',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${env.APIFY_TOKEN}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ productUrls: [url] }),
          signal: signal(),
        }
      );
      const text = await res.text();
      if (!res.ok) return { ok: false, note: `HTTP ${res.status} ${text.slice(0, 100)}` };
      const item = (JSON.parse(text) as Array<Record<string, unknown>>)[0];
      if (!item?.price) return { ok: false, note: `가격 없음 ${text.slice(0, 100)}` };
      const core = (item.detail as { core?: Record<string, unknown> } | undefined)?.core ?? {};
      // 어느 값이 화면의 와우할인가인지 눈으로 대조할 수 있게 가격 필드를 모두 찍는다
      return {
        ok: true,
        note: `price ${item.price} | sale ${core.salePrice} coupon ${core.couponPrice} final ${core.finalPrice} type ${core.instantPriceType}`,
      };
    },
  },
  oxylabs: {
    ready: !!(env.OXYLABS_USERNAME && env.OXYLABS_PASSWORD),
    run: async (url) => {
      const res = await fetch('https://realtime.oxylabs.io/v1/queries', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${env.OXYLABS_USERNAME}:${env.OXYLABS_PASSWORD}`).toString('base64')}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ source: 'universal', url, geo_location: 'South Korea', render: 'html' }),
        signal: signal(),
      });
      const text = await res.text();
      if (!res.ok) return { ok: false, note: `HTTP ${res.status} ${text.slice(0, 100)}` };
      const r = (JSON.parse(text) as { results?: Array<{ content?: string; status_code?: number }> }).results?.[0];
      if (!r?.content) return { ok: false, note: `본문 없음 (대상 상태 ${r?.status_code})` };
      return priceFromHtml(r.content);
    },
  },
  'scrape.do': {
    ready: !!env.SCRAPEDO_TOKEN,
    run: (url) =>
      htmlProvider(() =>
        fetch(`https://api.scrape.do/?${q({ token: env.SCRAPEDO_TOKEN!, url, geoCode: 'kr', super: 'true', render: 'true' })}`, {
          signal: signal(),
        }),
        'scrape.do-request-cost'
      ),
  },
  scrapfly: {
    ready: !!env.SCRAPFLY_KEY,
    run: async (url) => {
      const res = await fetch(
        `https://api.scrapfly.io/scrape?${q({ key: env.SCRAPFLY_KEY!, url, asp: 'true', country: 'kr', render_js: 'true' })}`,
        { signal: signal() }
      );
      const text = await res.text();
      const cost = res.headers.get('x-scrapfly-api-cost');
      if (!res.ok) return withCost({ ok: false, note: `HTTP ${res.status} ${text.slice(0, 100)}` }, cost);
      return withCost(priceFromHtml((JSON.parse(text) as { result?: { content?: string } }).result?.content ?? ''), cost);
    },
  },
  firecrawl: {
    ready: !!env.FIRECRAWL_API_KEY,
    run: async (url) => {
      const res = await fetch('https://api.firecrawl.dev/v2/scrape', {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.FIRECRAWL_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, formats: ['rawHtml'], location: { country: 'KR' }, proxy: 'auto' }),
        signal: signal(),
      });
      const text = await res.text();
      if (!res.ok) return { ok: false, note: `HTTP ${res.status} ${text.slice(0, 100)}` };
      const data = (JSON.parse(text) as { data?: { rawHtml?: string; metadata?: { creditsUsed?: number } } }).data;
      return withCost(priceFromHtml(data?.rawHtml ?? ''), data?.metadata?.creditsUsed);
    },
  },
  scrapingbee: {
    ready: !!env.SCRAPINGBEE_API_KEY,
    run: (url) =>
      htmlProvider(() =>
        fetch(
          `https://app.scrapingbee.com/api/v1/?${q({ api_key: env.SCRAPINGBEE_API_KEY!, url, render_js: 'true', stealth_proxy: 'true', country_code: 'kr' })}`,
          { signal: signal() }
        ),
        'spb-cost'
      ),
  },
};

async function main(): Promise<void> {
  console.log(`시작 ${new Date().toISOString()} — URL ${URLS.length}개 × ${ATTEMPTS}회`);
  const summary: string[] = [];
  // 서비스끼리는 동시에(같은 시각 비교), 한 서비스 안에서는 차례로(몰아 보내지 않게)
  await Promise.all(
    Object.entries(PROVIDERS).map(async ([name, p]) => {
      if (!p.ready) {
        summary.push(`${name}: 건너뜀 (키 없음)`);
        return;
      }
      let ok = 0;
      let total = 0;
      for (let a = 0; a < ATTEMPTS; a++) {
        for (const [i, url] of URLS.entries()) {
          const t0 = Date.now();
          let out: Outcome;
          try {
            out = await p.run(url);
          } catch (e) {
            out = { ok: false, note: `예외 ${e instanceof Error ? e.name + ': ' + e.message : e}` };
          }
          total++;
          if (out.ok) ok++;
          console.log(`[${name}] url${i + 1} #${a + 1} ${out.ok ? '성공' : '실패'} ${Date.now() - t0}ms — ${out.note}`);
        }
      }
      summary.push(`${name}: ${ok}/${total} 성공`);
    })
  );
  console.log('\n=== 요약 ===\n' + summary.join('\n'));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
