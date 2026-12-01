/**
 * 활성 상품이 많아지면(현재 600+개) `.in('product_id', [...전체...])` 형태의 쿼리가
 * PostgREST의 URL 길이 한도를 넘겨 400 Bad Request로 실패한다.
 *
 * 이 헬퍼는 ID 목록을 청크로 쪼개 병렬 조회하고, 각 청크는 `range`로 페이지네이션해
 * 기본 행 상한(Supabase max-rows)도 넘기지 않도록 결과를 합친다.
 *
 * build(chunk, from, to)는 supabase 쿼리 빌더(.in(col, chunk) ... .range(from, to))를
 * 그대로 반환하면 된다. 빌더는 thenable이라 await 시 { data, error }로 풀린다.
 *
 * 청크는 product 단위로 분할되므로, 정렬은 "청크 내"에서만 보장된다.
 * (한 product의 row는 한 청크에만 속하므로, product 단위 latest/groupBy 용도엔 안전)
 */
const DEFAULT_CHUNK_SIZE = 100;
const PAGE_SIZE = 1000;

/**
 * id 청크 없이 range 페이지네이션만 도는 전량 조회.
 * Supabase 기본 행 상한(max-rows=1000)을 넘는 테이블의 전수 조회용.
 *
 * build(from, to)는 반드시 결정적 정렬(.order(...))을 포함한 쿼리 빌더를 반환해야
 * 페이지 경계에서 행이 중복/누락되지 않는다.
 */
export async function selectAllRange<T>(
  build: (
    from: number,
    to: number
  ) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>
): Promise<T[]> {
  const acc: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await build(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) break;
    acc.push(...(data as T[]));
    if (data.length < PAGE_SIZE) break;
  }
  return acc;
}

/** selectAllRangeParallel이 한 번에 띄우는 페이지 요청 수 — DB 커넥션을 한 요청이 독점하지 않게 */
const PARALLEL_PAGES = 6;

/**
 * selectAllRange와 같은 결과(같은 순서)를 병렬로 받는다. 수천 행을 1,000행씩 순차로 받으면
 * 왕복이 20회 넘게 직렬로 쌓여 대시보드가 느려진다.
 *
 * build(from, to, withCount): 첫 페이지(withCount=true)는 select에 { count: 'exact' }를 넣어야 한다.
 * 그 count로 나머지 페이지를 PARALLEL_PAGES개씩 동시에 받는다. count가 없으면 순차로 진행하고,
 * count 이후 행이 늘어 마지막 페이지가 꽉 찼으면 남은 부분도 순차로 이어 받아 누락이 없다.
 */
export async function selectAllRangeParallel<T>(
  build: (
    from: number,
    to: number,
    withCount: boolean
  ) => PromiseLike<{
    data: unknown[] | null;
    error: { message: string } | null;
    count?: number | null;
  }>
): Promise<T[]> {
  const first = await build(0, PAGE_SIZE - 1, true);
  if (first.error) throw new Error(first.error.message);
  const acc: T[] = [...((first.data ?? []) as T[])];
  let lastLen = first.data?.length ?? 0;
  let next = PAGE_SIZE;

  const total = first.count;
  if (lastLen === PAGE_SIZE && typeof total === 'number') {
    const starts: number[] = [];
    for (let from = PAGE_SIZE; from < total; from += PAGE_SIZE) starts.push(from);
    for (let i = 0; i < starts.length; i += PARALLEL_PAGES) {
      const batch = starts.slice(i, i + PARALLEL_PAGES);
      const pages = await Promise.all(batch.map((from) => build(from, from + PAGE_SIZE - 1, false)));
      for (const page of pages) {
        if (page.error) throw new Error(page.error.message);
        const rows = (page.data ?? []) as T[];
        acc.push(...rows);
        lastLen = rows.length;
      }
      next = batch[batch.length - 1] + PAGE_SIZE;
    }
  }

  while (lastLen === PAGE_SIZE) {
    const { data, error } = await build(next, next + PAGE_SIZE - 1, false);
    if (error) throw new Error(error.message);
    lastLen = data?.length ?? 0;
    acc.push(...((data ?? []) as T[]));
    next += PAGE_SIZE;
  }
  return acc;
}

/**
 * [offset, offset+limit) 구간만 조회 — 응답을 페이지로 나눠 내려주는 API용.
 * max-rows(1,000) 단위 하위 구간을 병렬로 받아 순서대로 잇는다.
 * build는 selectAllRange와 마찬가지로 결정적 정렬을 포함해야 한다.
 */
export async function selectRangeWindow<T>(
  offset: number,
  limit: number,
  build: (
    from: number,
    to: number
  ) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>
): Promise<T[]> {
  const end = offset + limit;
  const ranges: Array<[number, number]> = [];
  for (let from = offset; from < end; from += PAGE_SIZE) {
    ranges.push([from, Math.min(from + PAGE_SIZE, end) - 1]);
  }
  const pages = await Promise.all(ranges.map(([from, to]) => build(from, to)));
  const acc: T[] = [];
  for (let i = 0; i < pages.length; i++) {
    const { data, error } = pages[i];
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) break;
    acc.push(...(data as T[]));
    const [from, to] = ranges[i];
    if (data.length < to - from + 1) break;
  }
  return acc;
}

/** 배열을 size개 단위로 분할 — 대량 .in() update/delete의 URL 길이 한도 대응용 */
export function chunkArray<T>(arr: T[], size: number = DEFAULT_CHUNK_SIZE): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    chunks.push(arr.slice(i, i + size));
  }
  return chunks;
}

export async function selectByIdChunks<T>(
  ids: string[],
  build: (
    chunk: string[],
    from: number,
    to: number
  ) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>,
  chunkSize: number = DEFAULT_CHUNK_SIZE
): Promise<T[]> {
  if (ids.length === 0) return [];

  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += chunkSize) {
    chunks.push(ids.slice(i, i + chunkSize));
  }

  const perChunk = await Promise.all(
    chunks.map(async (chunk) => {
      const acc: T[] = [];
      for (let from = 0; ; from += PAGE_SIZE) {
        const { data, error } = await build(chunk, from, from + PAGE_SIZE - 1);
        if (error) throw new Error(error.message);
        if (!data || data.length === 0) break;
        acc.push(...(data as T[]));
        if (data.length < PAGE_SIZE) break;
      }
      return acc;
    })
  );

  return perChunk.flat();
}
