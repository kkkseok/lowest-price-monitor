import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase';
import { ensureChannels, getChannels, invalidateChannelCache } from '@/lib/channels';
import { channelDisplayName, channelUrlErrors, matchChannelByHeader } from '@/lib/channel-utils';
import { chunkArray, selectAllRange } from '@/lib/query-chunk';
import { matchByUrl, planSoldoutProducts, type SoldoutListRow } from '@/lib/soldout-list';
import { siteFor } from '@/scraper/sites/registry';
import { saleStatusReader } from '@/scraper/sites/sale-status';
import type { ChannelInfo, ChannelUrls, SoldoutImportInput, SoldoutImportResult } from '@/types/database';

const MAX_ROWS = 10_000;
const COMPANY = 'jkm';

type ExistingRow = {
  id: string;
  name: string;
  material_code: string | null;
  channel_urls: ChannelUrls | null;
  is_active: boolean;
};

function validRows(input: unknown): SoldoutListRow[] | null {
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_ROWS) return null;
  const ok = input.every(
    (r) =>
      r &&
      typeof r === 'object' &&
      Number.isInteger(r.row) &&
      Number.isInteger(r.order) &&
      typeof r.matCode === 'string' &&
      typeof r.productName === 'string' &&
      typeof r.channel === 'string' &&
      r.channel.trim() !== '' &&
      typeof r.url === 'string' &&
      /^https?:\/\/\S+$/.test(r.url)
  );
  return ok ? (input as SoldoutListRow[]) : null;
}

const sameUrls = (a: ChannelUrls | null, b: ChannelUrls) =>
  JSON.stringify(Object.entries(a ?? {}).sort()) === JSON.stringify(Object.entries(b).sort());

/**
 * 품절 목록(JKM) 업로드. 키는 URL — 같은 URL의 상품은 이어 쓰고(가격 이력·품절 확인일 유지),
 * 새 URL은 등록, 목록에서 빠져 URL이 하나도 남지 않은 JKM 상품은 비활성화한다.
 * 채널 열은 이름이 같은 기존 채널에 붙고, 없는 이름(쇼핑엔티[제휴] 등)은 새 채널로 만든다.
 */
export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as SoldoutImportInput;
    const rows = validRows(body?.rows);
    if (!rows) {
      return NextResponse.json({ error: `목록을 읽지 못했어요. 주소가 있는 행이 1~${MAX_ROWS}건이어야 해요.` }, { status: 400 });
    }
    const dryRun = body.dryRun !== false;
    const supabase = createServiceClient();

    const names = [...new Set(rows.map((r) => r.channel))];
    let channels: ChannelInfo[] = await getChannels(supabase, { fresh: true });
    const newChannels = [...new Set(names.filter((n) => !matchChannelByHeader(channels, n)).map(channelDisplayName))];
    if (!dryRun && newChannels.length > 0) channels = await ensureChannels(supabase, newChannels);
    // 미리보기에서 아직 없는 채널은 이름을 임시 코드로 쓴다 — URL 대조에는 코드가 필요 없다
    const codeOf = (name: string) => matchChannelByHeader(channels, name)?.code ?? `new:${name}`;

    const planned = planSoldoutProducts(rows).map((p) => ({
      ...p,
      urls: Object.fromEntries(Object.entries(p.urls).map(([name, url]) => [codeOf(name), url])) as ChannelUrls,
    }));

    const urlErrors = planned.flatMap((p) =>
      channelUrlErrors(
        Object.fromEntries(Object.entries(p.urls).filter(([code]) => !code.startsWith('new:'))),
        channels
      ).map((e) => `${p.name}: ${e}`)
    );
    if (urlErrors.length > 0) {
      const rest = urlErrors.length > 5 ? ` 외 ${urlErrors.length - 5}건` : '';
      return NextResponse.json({ error: `저장할 수 없는 주소가 있어요. ${urlErrors.slice(0, 5).join(' / ')}${rest}` }, { status: 400 });
    }

    const existing = await selectAllRange<ExistingRow>((from, to) =>
      supabase
        .from('products')
        .select('id, name, material_code, channel_urls, is_active')
        .eq('company', COMPANY)
        .order('id', { ascending: true })
        .range(from, to)
    );
    const byId = new Map(existing.map((e) => [e.id, e]));
    const plan = matchByUrl(planned, existing);
    const changed = plan.update.filter(({ id, product: p }) => {
      const e = byId.get(id)!;
      return e.name !== p.name || e.material_code !== p.materialCode || !e.is_active || !sameUrls(e.channel_urls, p.urls);
    });
    const deactivate = plan.deactivate.filter((id) => byId.get(id)?.is_active);

    if (!dryRun) {
      for (const chunk of chunkArray(plan.create, 200)) {
        const { error } = await supabase.from('products').insert(
          chunk.map((p) => ({
            name: p.name,
            material_code: p.materialCode,
            company: COMPANY,
            channel_urls: p.urls,
            is_active: true,
          }))
        );
        if (error) throw new Error(`상품 등록 실패: ${error.message}`);
      }
      for (const chunk of chunkArray(changed, 10)) {
        const results = await Promise.all(
          chunk.map(({ id, product: p }) =>
            supabase
              .from('products')
              .update({ name: p.name, material_code: p.materialCode, channel_urls: p.urls, is_active: true })
              .eq('id', id)
          )
        );
        const failed = results.find((r) => r.error);
        if (failed?.error) throw new Error(`상품 수정 실패: ${failed.error.message}`);
      }
      for (const chunk of chunkArray(deactivate, 100)) {
        const { error } = await supabase.from('products').update({ is_active: false }).in('id', chunk);
        if (error) throw new Error(`상품 비활성화 실패: ${error.message}`);
      }
      invalidateChannelCache(); // 회사별 채널 목록이 바로 새 상품을 반영하게
    }

    const result: SoldoutImportResult = {
      dryRun,
      urlCount: rows.length,
      readableUrlCount: rows.filter((r) => saleStatusReader(r.url)).length,
      pausedUrlCount: rows.filter((r) => siteFor(r.url).paused).length,
      productCount: planned.length,
      created: plan.create.length,
      updated: changed.length,
      unchanged: plan.update.length - changed.length,
      deactivated: deactivate.length,
      newChannels,
    };
    return NextResponse.json(result);
  } catch (err) {
    console.error('[api/products/soldout-import]', err);
    const msg = err instanceof Error ? err.message : '서버에서 문제가 생겼어요. 잠시 후 다시 시도해 주세요.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
