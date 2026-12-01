import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectAllRange, selectAllRangeParallel, selectRangeWindow } from './query-chunk';

/** max-rows(1,000)를 흉내 내는 가짜 테이블 — range 요청을 1,000행으로 자른다 */
function fakeTable(rows: number[]) {
  const calls: Array<[number, number]> = [];
  const build = (from: number, to: number, withCount = false) => {
    calls.push([from, to]);
    const data = rows.slice(from, Math.min(to + 1, from + 1000));
    return Promise.resolve({ data, error: null, count: withCount ? rows.length : null });
  };
  return { build, calls };
}

const range = (n: number) => Array.from({ length: n }, (_, i) => i);

for (const n of [0, 1, 999, 1000, 1001, 5432, 12_000]) {
  test(`selectAllRangeParallel은 selectAllRange와 같은 결과·순서 (${n}행)`, async () => {
    const rows = range(n);
    const seq = await selectAllRange<number>(fakeTable(rows).build);
    const par = await selectAllRangeParallel<number>(fakeTable(rows).build);
    assert.deepEqual(par, seq);
    assert.deepEqual(par, rows);
  });
}

test('count 이후 행이 늘어도 순차로 이어 받아 누락이 없다', async () => {
  const rows = range(3000);
  const build = (from: number, to: number, withCount: boolean) => {
    const data = rows.slice(from, Math.min(to + 1, from + 1000));
    // count는 2,000으로 낮게 보고 — 그 사이 1,000행이 더 들어온 상황
    return Promise.resolve({ data, error: null, count: withCount ? 2000 : null });
  };
  assert.deepEqual(await selectAllRangeParallel<number>(build), rows);
});

test('count가 없으면 순차로 끝까지 받는다', async () => {
  const rows = range(2500);
  const build = (from: number, to: number) =>
    Promise.resolve({ data: rows.slice(from, Math.min(to + 1, from + 1000)), error: null });
  assert.deepEqual(await selectAllRangeParallel<number>(build), rows);
});

test('페이지 에러는 throw', async () => {
  const build = (from: number) =>
    Promise.resolve(
      from === 0
        ? { data: range(1000), error: null, count: 3000 }
        : { data: null, error: { message: 'boom' }, count: null }
    );
  await assert.rejects(selectAllRangeParallel<number>(build), /boom/);
});

test('selectRangeWindow는 [offset, offset+limit) 구간만, 끝에서 짧게', async () => {
  const rows = range(7300);
  const { build } = fakeTable(rows);
  assert.deepEqual(await selectRangeWindow<number>(0, 5000, build), rows.slice(0, 5000));
  assert.deepEqual(await selectRangeWindow<number>(5000, 5000, build), rows.slice(5000));
  assert.deepEqual(await selectRangeWindow<number>(7300, 5000, build), []);
  assert.deepEqual(await selectRangeWindow<number>(1500, 2500, build), rows.slice(1500, 4000));
});
