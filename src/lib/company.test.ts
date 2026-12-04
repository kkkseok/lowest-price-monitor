import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ChannelInfo, Company } from '@/types/database';
import { parseCompany, requestCompany } from './company';
import { scopeChannels } from './channels';

test('회사 쿠키: jkm·twowings만 받고, 없거나 이상한 값이면 투윙스', () => {
  assert.equal(parseCompany('jkm'), 'jkm');
  assert.equal(parseCompany('twowings'), 'twowings');
  assert.equal(parseCompany(undefined), 'twowings');
  assert.equal(parseCompany('admin'), 'twowings');
  const req = (cookie: string) => ({ headers: new Headers({ cookie }) });
  assert.equal(requestCompany(req('lpm_session=x; lpm_company=jkm')), 'jkm');
  assert.equal(requestCompany(req('company=jkm')), 'twowings'); // jkm-dashboard 쿠키는 무시
  assert.equal(requestCompany(req('xlpm_company=jkm')), 'twowings');
  assert.equal(requestCompany(req('')), 'twowings');
});

test('회사 채널: 그 회사가 쓰는 채널 + 쿠팡, 아무도 안 쓰는 채널은 투윙스에만, 다른 회사만 쓰는 채널은 뺀다', () => {
  const ch = (code: string, is_baseline = false) => ({ code, is_baseline }) as ChannelInfo;
  const channels = [ch('coupang', true), ch('cj'), ch('ntk_jehyu'), ch('unused')];
  const usage = new Map<Company, Map<string, number>>([
    ['twowings', new Map([['cj', 3]])],
    ['jkm', new Map([['cj', 2], ['ntk_jehyu', 5]])],
  ]);
  assert.deepEqual(scopeChannels(channels, 'twowings', usage).map((c) => c.code), ['coupang', 'cj', 'unused']);
  assert.deepEqual(scopeChannels(channels, 'jkm', usage).map((c) => c.code), ['coupang', 'cj', 'ntk_jehyu']);
});

test('JKM 채널 순서: 쿠팡 맨 앞, 그다음 주소가 많은 채널부터', () => {
  const ch = (code: string, is_baseline = false) => ({ code, is_baseline }) as ChannelInfo;
  const usage = new Map<Company, Map<string, number>>([['jkm', new Map([['a', 1], ['b', 9], ['c', 4]])]]);
  const order = scopeChannels([ch('coupang', true), ch('a'), ch('b'), ch('c')], 'jkm', usage, { byUsage: true });
  assert.deepEqual(order.map((c) => c.code), ['coupang', 'b', 'c', 'a']);
});
