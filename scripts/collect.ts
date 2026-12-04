import { collectAll, type SiteScope } from '../src/scraper';
import { createServiceClient } from '../src/lib/supabase';
import { dateKeyKST, daysAgoKeyKST } from '../src/lib/date-utils';
import { refreshPriceDailyRange } from '../src/lib/price-daily';
import type { CollectorKind } from '../src/types/database';

/**
 * 가격 수집 스크립트 (GitHub Actions 샤드 1개 = 이 스크립트 1회 실행).
 *
 * - 단순 실행: 모든 활성 상품에 대해 collectAll()을 호출하고 결과를 출력
 * - COLLECT_REQUEST_ID: collect_requests row 상태를 함께 갱신 (대시보드/크론 진행률)
 * - COLLECT_PRODUCT_ID: 그 상품 하나만 수집 (상품별 즉시 수집 버튼)
 * - SHARD_INDEX / SHARD_TOTAL: matrix 샤드 좌표 (기본 0/1 = 단일 실행)
 * - COLLECT_TRIGGER_SOURCE: 'cron'이면 requestId가 있어도 저빈도 게이트를 유지
 *   (isManual은 "사용자가 버튼으로 요청했는가"의 의미 — 크론은 수동이 아니다)
 * - COLLECT_COLLECTOR: brightdata | crawler — 그 수집 방식의 채널만 (channels.collector).
 *   GitHub Actions는 brightdata(쿠팡), 국내 IP가 필요한 크롤러 채널은 로컬에서 crawler로 실행.
 *   미지정이면 수집 대상 채널 전부.
 * - --sites=remote|local (또는 COLLECT_SITE_SCOPE): remote = Actions가 받는 사이트(사이트 규칙 remote — 품절 확인
 *   대상 14곳, 해외 IP를 막는 곳은 서울 중계)만, local = 그 외만(로컬 PC 예약 작업). 미지정이면 둘 다.
 *
 * 진행률/완료 갱신은 016 마이그레이션의 원자적 RPC를 사용한다. 여러 샤드가 같은 row를
 * 동시에 갱신해도 경합이 없다. RPC 미적용 환경에서는 기존 직접 UPDATE로 폴백
 * (그 환경에서는 샤딩도 없으므로 단일 작성자라 안전).
 */
async function main(): Promise<void> {
  const requestId = process.env.COLLECT_REQUEST_ID || null;
  const productId = process.env.COLLECT_PRODUCT_ID || null;
  const triggerSource = process.env.COLLECT_TRIGGER_SOURCE || null;
  const shardIndex = Math.max(0, parseInt(process.env.SHARD_INDEX || '0', 10) || 0);
  const shardTotal = Math.max(1, parseInt(process.env.SHARD_TOTAL || '1', 10) || 1);
  // --collector=crawler 인자도 받는다 — Windows에서 npm script로 env를 넘기기 번거로워서
  const argCollector = process.argv
    .find((a) => a.startsWith('--collector='))
    ?.slice('--collector='.length);
  const rawCollector = (argCollector ?? process.env.COLLECT_COLLECTOR ?? '').trim();
  if (rawCollector && rawCollector !== 'brightdata' && rawCollector !== 'crawler') {
    console.error(`COLLECT_COLLECTOR 값이 잘못됐습니다: "${rawCollector}" (brightdata | crawler)`);
    process.exit(1);
  }
  const collector = (rawCollector || undefined) as CollectorKind | undefined;
  // --sites=remote|local — remote: Actions가 받는 사이트(사이트 규칙 remote)만, local: 그 외만(로컬 PC 예약 작업)
  const rawScope = (process.argv.find((a) => a.startsWith('--sites='))?.slice('--sites='.length) ?? process.env.COLLECT_SITE_SCOPE ?? '').trim();
  if (rawScope && rawScope !== 'remote' && rawScope !== 'local') {
    console.error(`--sites 값이 잘못됐습니다: "${rawScope}" (remote | local)`);
    process.exit(1);
  }
  const siteScope = (rawScope || undefined) as SiteScope | undefined;
  // soft deadline — 강제 종료 전에 새 상품을 그만 집고 정상 마무리한다.
  // CI 기본 5h15m(collect job timeout 5h45m보다 30분 앞). 로컬 크롤러는 작업 스케줄러 실행 한도(5h,
  // register-local-collect-task.ps1)보다 30분 앞인 4h30m — 강제 종료되면 Python 워커가 남을 수 있다.
  const defaultDeadline = collector === 'crawler' ? 270 : 315;
  const deadlineMinutes = Math.max(
    5,
    parseInt(process.env.COLLECT_DEADLINE_MINUTES || String(defaultDeadline), 10) || defaultDeadline
  );
  const supabase = requestId ? createServiceClient() : null;
  const startedAtMs = Date.now();
  const deadlineMs = startedAtMs + deadlineMinutes * 60_000;

  // 배치 수집: collect_requests row 에 저장된 product_ids 를 읽어 그 상품들만 수집
  let batchProductIds: string[] | null = null;
  if (supabase && requestId) {
    const { data: reqRow } = await supabase
      .from('collect_requests')
      .select('product_ids')
      .eq('id', requestId)
      .single();
    const ids = (reqRow?.product_ids ?? null) as string[] | null;
    if (Array.isArray(ids) && ids.length > 0) {
      batchProductIds = ids;
    }
  }

  // 우선순위: 단일 상품(env) > 배치(row.product_ids) > 전역(undefined)
  const targetProductIds = productId
    ? [productId]
    : batchProductIds ?? undefined;

  console.log(
    productId
      ? `가격 수집 시작 (단일 상품 ${productId})...`
      : batchProductIds
        ? `가격 수집 시작 (배치 ${batchProductIds.length}개 상품, 샤드 ${shardIndex + 1}/${shardTotal})...`
        : `가격 수집 시작 (샤드 ${shardIndex + 1}/${shardTotal})...`
  );

  // RPC가 없는 환경(016 미적용)이 감지되면 이후 호출은 기존 직접 UPDATE로 폴백
  let rpcUnavailable = false;
  let lastDone = 0;

  const reportProgress = async (done: number, total: number): Promise<void> => {
    if (!supabase || !requestId) return;

    if (rpcUnavailable) {
      // 폴백: 단일 작성자 전제의 기존 절대값 UPDATE (샤딩 없는 환경)
      await supabase
        .from('collect_requests')
        .update({
          status: 'running',
          started_at: new Date(startedAtMs).toISOString(),
          progress_done: done,
          progress_total: total,
        })
        .eq('id', requestId);
      return;
    }

    if (done === 0) {
      // 샤드 시작 신고: pending→running 전환 + 이 샤드 몫을 progress_total에 가산
      const { error } = await supabase.rpc('start_collect_shard', {
        p_request_id: requestId,
        p_shards_total: shardTotal,
        p_progress_total_inc: total,
      });
      if (error) {
        console.warn(`[collect] start_collect_shard RPC 실패 — 직접 UPDATE 폴백: ${error.message}`);
        rpcUnavailable = true;
        await reportProgress(done, total);
      }
    } else {
      const inc = done - lastDone;
      const { error } = await supabase.rpc('increment_collect_progress', {
        p_request_id: requestId,
        p_inc: inc,
      });
      if (error) {
        console.warn(`[collect] increment_collect_progress RPC 실패 — 직접 UPDATE 폴백: ${error.message}`);
        rpcUnavailable = true;
        await reportProgress(done, total);
        return;
      }
    }
    lastDone = done;
  };

  try {
    const result = await collectAll({
      // 크론(전역/샤드)은 requestId가 있어도 수동이 아니다 — 저빈도 차등 게이트 유지
      isManual: !!requestId && triggerSource !== 'cron',
      productIds: targetProductIds,
      onProgress: supabase && requestId ? reportProgress : undefined,
      shard: shardTotal > 1 ? { index: shardIndex, total: shardTotal } : undefined,
      deadlineMs,
      collector,
      siteScope,
    });
    console.log(
      `수집 완료: ${result.success}건 성공, ${result.failed}건 실패` +
        (result.circuitSkipped > 0 ? `, 차단으로 건너뜀 ${result.circuitSkipped}건` : '')
    );
    if (result.errors.length > 0) {
      console.error('에러:', result.errors);
    }

    // 샤드 종료 신고 — 마지막 샤드(allDone)만 mark_outliers 등 전역 후처리를 1회 실행
    let allDone = true;
    if (supabase && requestId) {
      const durationS = Math.round((Date.now() - startedAtMs) / 1000);
      if (!rpcUnavailable) {
        const { data, error } = await supabase.rpc('finalize_collect_shard', {
          p_request_id: requestId,
          p_success: result.success,
          p_failed: result.failed,
          p_error: result.errors.length > 0 ? result.errors.join('\n') : null,
          p_shard_stat: {
            shard: shardIndex,
            success: result.success,
            failed: result.failed,
            duration_s: durationS,
            ...(result.deadlineHit
              ? { deadline_hit: true, unprocessed: result.unprocessed }
              : {}),
            ...(result.circuitSkipped > 0 ? { circuit_skipped: result.circuitSkipped } : {}),
          },
        });
        if (error) {
          console.warn(`[collect] finalize_collect_shard RPC 실패 — 직접 UPDATE 폴백: ${error.message}`);
          rpcUnavailable = true;
        } else {
          allDone = data === true;
        }
      }
      if (rpcUnavailable) {
        await supabase
          .from('collect_requests')
          .update({
            status: 'completed',
            result_success: result.success,
            result_failed: result.failed,
            error_message: result.errors.length > 0 ? result.errors.join('\n') : null,
            completed_at: new Date().toISOString(),
          })
          .eq('id', requestId);
      }
    }

    if (allDone && productId) {
      // 단일 상품 수집은 collectAll이 그 상품의 price_daily를 이미 갱신했다 — 전 상품 30일
      // 이상치 마킹·재계산을 상품 하나 때문에 돌릴 이유가 없다
      console.log('[collect] 단일 상품 수집 — 전역 이상치 마킹·요약 재계산 생략');
    } else if (allDone) {
      // 마지막 샤드의 성공 수만 보면, 이 샤드가 0건이어도 다른 샤드가 쌓은 가격의 후처리가 빠진다
      const totalSuccess =
        supabase && requestId && !rpcUnavailable
          ? await readAggregatedSuccess(supabase, requestId)
          : result.success;
      // 로컬 크롤러 실행은 네이버 등 일부 채널만 쌓는다 — 30일 재계산을 전 상품이 아니라
      // 이번에 가격이 쌓인 상품으로 좁힌다 (전 상품 재계산은 매일 크론이 한다).
      // 샤딩된 실행이면 이 샤드가 다른 샤드의 상품을 모르므로 좁히지 않는다.
      const refreshProductIds =
        collector === 'crawler' && shardTotal === 1 ? result.collectedProductIds : undefined;
      await runGlobalPostProcessing(
        supabase ?? createServiceClient(),
        totalSuccess,
        refreshProductIds
      );
    } else {
      console.log(`[collect] 샤드 ${shardIndex + 1}/${shardTotal} 완료 — 전역 후처리는 마지막 샤드가 실행`);
    }

    if (result.failed > 0 && result.success === 0) {
      process.exit(1);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('수집 실패:', message);

    if (supabase && requestId) {
      const durationS = Math.round((Date.now() - startedAtMs) / 1000);
      let finalized = false;
      if (!rpcUnavailable) {
        // 샤드 하나의 실패로 전체 요청을 failed로 만들지 않는다 — 다른 샤드는 계속 돈다.
        // 대신 에러를 집계에 남기고, 마지막 샤드였는데 성공이 전무하면 failed로 강등.
        const { data: allDoneOnError, error } = await supabase.rpc('finalize_collect_shard', {
          p_request_id: requestId,
          p_success: 0,
          p_failed: 0,
          p_error: `[샤드 ${shardIndex + 1}/${shardTotal}] ${message}`,
          p_shard_stat: {
            shard: shardIndex,
            error: message,
            duration_s: durationS,
          },
        });
        if (!error) {
          finalized = true;
          if (allDoneOnError === true) {
            // 정상 경로와 같은 규칙 — 다른 샤드가 쌓은 가격이 있으면 이 샤드가 실패했어도 후처리한다
            const totalSuccess = await readAggregatedSuccess(supabase, requestId);
            if (totalSuccess === 0) {
              await supabase
                .from('collect_requests')
                .update({ status: 'failed' })
                .eq('id', requestId);
            }
            if (!productId) await runGlobalPostProcessing(supabase, totalSuccess);
          }
        }
      }
      if (!finalized) {
        await supabase
          .from('collect_requests')
          .update({
            status: 'failed',
            error_message: message,
            completed_at: new Date().toISOString(),
          })
          .eq('id', requestId);
      }
    }

    process.exit(1);
  }
}

/**
 * 요청 전체(모든 샤드)의 성공 수. 조회에 실패하면 null — 후처리를 건너뛰면 그날 이상치 마킹·요약이
 * 통째로 빠지므로, 모를 때는 실행하는 쪽(runGlobalPostProcessing이 null을 "있음"으로 본다)을 택한다.
 */
async function readAggregatedSuccess(
  supabase: ReturnType<typeof createServiceClient>,
  requestId: string
): Promise<number | null> {
  const { data, error } = await supabase
    .from('collect_requests')
    .select('result_success')
    .eq('id', requestId)
    .single();
  if (error) {
    console.warn(`[collect] 집계 성공 수 조회 실패 — 후처리는 실행: ${error.message}`);
    return null;
  }
  return (data?.result_success as number | null) ?? 0;
}

/**
 * 마지막 샤드가 1회 실행하는 전역 후처리 — 이상치 마킹 + 30일 일별 요약 재계산.
 * totalSuccess는 요청 전체의 성공 수(null = 모름). refreshProductIds가 있으면 재계산을 그 상품으로 한정.
 */
async function runGlobalPostProcessing(
  sb: ReturnType<typeof createServiceClient>,
  totalSuccess: number | null,
  refreshProductIds?: string[]
): Promise<void> {
  // 새로 쌓인 가격이 없으면 30일 재계산은 헛일이다 (크롤러 채널이 없는 로컬 실행 등)
  if (totalSuccess === 0) {
    console.log('[collect] 새로 수집된 가격이 없어 이상치 마킹·요약 재계산을 건너뜁니다');
    return;
  }
  // 수집 직후 이상치 자동 마킹 — 차트·KPI에 즉시 반영.
  // RPC 미적용 환경에서는 무해하게 skip.
  try {
    const { data: flagged, error: rpcErr } = await sb.rpc('mark_outliers', {
      p_window_days: 30,
      p_min_samples: 5,
      p_mad_threshold: 6.0,
      p_ratio_threshold: 0.5,
    });
    if (rpcErr) {
      console.warn(`[mark_outliers] skip: ${rpcErr.message}`);
      return;
    }
    console.log(`[mark_outliers] ${flagged ?? 0}건 의심 마킹`);
    // 이상치 마킹이 과거 30일 로그의 is_suspicious를 플립하므로
    // 같은 윈도우의 일별 요약을 재계산해 반영한다 (timeout 방지 위해 날짜 청크).
    const { errors: refreshErrors } = await refreshPriceDailyRange(
      sb,
      daysAgoKeyKST(30),
      dateKeyKST(),
      refreshProductIds ? { productIds: refreshProductIds } : undefined
    );
    if (refreshErrors.length > 0) {
      console.warn(`[refresh_price_daily] 일부 skip: ${refreshErrors.join('; ')}`);
    }
  } catch (e) {
    console.warn('[mark_outliers] 예외:', e);
  }
}

main();
