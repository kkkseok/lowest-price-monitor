/**
 * 사이트 규칙 점검 — 업로드 양식(.xlsx)의 채널 URL을 실제로 받아 판매가·판매 상태를 뽑아 본다. DB에 쓰지 않는다.
 *
 * 사용: npx tsx scripts/diagnose-sites.ts <파일.xlsx> [--only=<사이트ID,...>]
 *   쿠팡·네이버 열은 건너뛴다(전용 수집기). Scrapling 규칙 사이트는 CRAWLER_PYTHON(또는 .venv-crawler)이 필요하다.
 */
import { readFileSync } from 'node:fs';
import * as XLSX from 'xlsx';
import { scrapeSite } from '@/scraper/sites';
import { siteFor } from '@/scraper/sites/registry';
import { shutdownScraplingWorker } from '@/scraper/crawler/scrapling-worker';

const SKIP_HEADERS = /^(상품명|브랜드|브랜드명|사방넷코드)$|쿠팡|네이버/;

async function main() {
  const file = process.argv[2];
  if (!file) throw new Error('사용: npx tsx scripts/diagnose-sites.ts <파일.xlsx> [--only=사이트ID,...]');
  const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7).split(',');

  const wb = XLSX.read(readFileSync(file));
  const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' });
  const head = rows[0].map((h) => String(h).trim());

  let ok = 0;
  let fail = 0;
  for (let c = 0; c < head.length; c++) {
    if (!head[c] || SKIP_HEADERS.test(head[c])) continue;
    for (const row of rows.slice(1)) {
      const url = String(row[c] ?? '').trim();
      if (!url) continue;
      const site = siteFor(url);
      if (only && !only.includes(site.id)) continue;
      const t0 = Date.now();
      try {
        const r = await scrapeSite(url);
        ok++;
        console.log(`✓ ${head[c]} [${site.id}] ${r?.price?.toLocaleString('ko-KR') ?? '가격 없음'}원 ${r?.stockStatus ?? '-'} (${Date.now() - t0}ms) ${url}`);
      } catch (e) {
        fail++;
        console.log(`✗ ${head[c]} [${site.id}] ${e instanceof Error ? e.message : e} ${url}`);
      }
    }
  }
  console.log(`\n성공 ${ok} · 실패 ${fail}`);
  await shutdownScraplingWorker();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
