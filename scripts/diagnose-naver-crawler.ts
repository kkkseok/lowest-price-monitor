import { createServiceClient } from '../src/lib/supabase';
import { scrapeNaver } from '../src/scraper/channels/naver';
import { CrawlerHaltedError } from '../src/scraper/crawler/request-budget';
import { shutdownScraplingWorker } from '../src/scraper/crawler/scrapling-worker';

/**
 * 네이버 자체 크롤러(collector='crawler') 경로를 운영 코드 그대로 몇 건 돌려 본다.
 * 국내 가정용 IP인 로컬 PC에서만 의미가 있다.
 *
 * - DB는 읽기만 한다 (price_logs / scrape_errors 기록 없음). Bright Data를 호출하지 않는다.
 * - 요청 예산(배치·휴식·차단 중단)도 운영과 같다 — CRAWL_NAVER_* 환경변수로 줄여 시험할 수 있다.
 *
 * 사용: npm run diagnose:naver-crawler -- [--limit 10] [--offset 0]
 * 종료 코드: 가격 추출 성공이 하나도 없으면 1, 설정·DB 조회 실패는 2.
 */

function argNum(name: string, fallback: number): number {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return fallback;
  const v = Number(process.argv[i + 1]);
  if (!Number.isFinite(v) || v < 0) throw new Error(`--${name} 값이 잘못됐습니다: ${process.argv[i + 1]}`);
  return v;
}

async function main(): Promise<void> {
  const limit = argNum('limit', 10);
  const offset = argNum('offset', 0);
  const supabase = createServiceClient();
  const { data, error } = await supabase
    .from('products')
    .select('id, name, channel_urls')
    .eq('is_active', true)
    .not('channel_urls->naver', 'is', null)
    .order('created_at', { ascending: true })
    .range(offset, offset + limit - 1);
  if (error) throw new Error(`products 조회 실패: ${error.message}`);
  const rows = (data ?? []).filter((r) => typeof r.channel_urls?.naver === 'string');
  if (rows.length === 0) throw new Error('네이버 URL이 있는 활성 상품이 없습니다');

  console.log(`[대상] 네이버 ${rows.length}건 (offset ${offset})\n`);
  const tally = new Map<string, number>();
  const bump = (k: string) => tally.set(k, (tally.get(k) ?? 0) + 1);

  try {
    for (const [i, r] of rows.entries()) {
      const started = Date.now();
      let line: string;
      try {
        const res = await scrapeNaver(r.channel_urls.naver as string, r.name, { collector: 'crawler' });
        if (res) {
          bump('ok');
          line = `ok ${res.price?.toLocaleString() ?? '가격 없음'}원 / ${res.storeName ?? '-'}`;
        } else {
          bump('parse_fail');
          line = 'parse_fail (가격 추출 실패)';
        }
      } catch (e) {
        if (e instanceof CrawlerHaltedError) {
          bump('halted');
          console.log(`[${i + 1}/${rows.length}] ${e.message}`);
          break;
        }
        const msg = e instanceof Error ? e.message : String(e);
        bump(msg.includes('404') ? 'not_found' : 'error');
        line = `error ${msg}`;
      }
      console.log(`[${i + 1}/${rows.length}] ${Date.now() - started}ms ${line} | ${r.name.slice(0, 40)}`);
    }
  } finally {
    await shutdownScraplingWorker();
  }

  console.log(`\nRESULT ${[...tally].map(([k, v]) => `${k}=${v}`).join(' ')}`);
  if (!tally.get('ok')) process.exitCode = 1;
}

main().catch((err) => {
  console.error('[diagnose-naver-crawler] 실패:', err);
  process.exit(2);
});
