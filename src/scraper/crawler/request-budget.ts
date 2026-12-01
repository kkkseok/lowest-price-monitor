import type { Channel } from '@/types/database';
import { delay } from '../utils';

/**
 * 크롤러 채널의 요청 예산 — 한 사이트에 보내는 요청을 직렬화하고 배치마다 쉬게 한다.
 *
 * 배경(네이버 실측, 가정용 IP, 2026-11-30):
 *   - 간격(2초/5초)·쿠키 유지와 무관하게 IP당 약 45~50건마다 로그인 페이지로 리디렉트(소프트 차단).
 *   - 40건 → 3분 휴식은 매번 막혔고, 40건 → 10분 휴식은 160건 연속 무차단.
 *   - 차단은 쉬면 2~5분 안에 풀렸다.
 * 그래서 기본값은 "1.5초 간격 40건 → 10분 휴식", 차단을 만나면 10분 쉬고, 누적 3회면 이번 실행에서
 * 그 채널을 멈춘다 — 계속 두드려 차단을 키우지 않고, 남은 상품은 다음 실행으로 넘긴다.
 *
 * 환경변수로 조정: CRAWL_<CHANNEL>_BATCH / _REST_MS / _GAP_MS / _BLOCK_LIMIT (예: CRAWL_NAVER_BATCH=40)
 */

export interface BudgetConfig {
  batchSize: number;
  restMs: number;
  gapMs: number;
  blockLimit: number;
}

const DEFAULTS: BudgetConfig = {
  batchSize: 40,
  restMs: 10 * 60_000,
  gapMs: 1_500,
  blockLimit: 3,
};

function fmtDuration(ms: number): string {
  return ms >= 60_000 ? `${Math.round(ms / 60_000)}분` : `${Math.round(ms / 1000)}초`;
}

function envInt(name: string, fallback: number, min: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const v = Number(raw);
  if (!Number.isFinite(v) || v < min) {
    throw new Error(`${name} 값이 잘못됐습니다: "${raw}" (${min} 이상의 숫자)`);
  }
  return Math.floor(v);
}

function configFor(channel: Channel, base: BudgetConfig): BudgetConfig {
  const p = `CRAWL_${channel.toUpperCase()}_`;
  return {
    batchSize: envInt(`${p}BATCH`, base.batchSize, 1),
    restMs: envInt(`${p}REST_MS`, base.restMs, 0),
    gapMs: envInt(`${p}GAP_MS`, base.gapMs, 0),
    blockLimit: envInt(`${p}BLOCK_LIMIT`, base.blockLimit, 1),
  };
}

/** 이번 실행에서 이 채널의 차단이 누적돼 수집을 멈췄다는 신호. 상위는 실패 백오프에 넣지 않는다. */
export class CrawlerHaltedError extends Error {
  constructor(channel: Channel, blocks: number) {
    super(`${channel} 차단 ${blocks}회 누적 — 이번 실행에서 ${channel} 수집 중단 (다음 실행에서 재개)`);
    this.name = 'CrawlerHaltedError';
  }
}

export class RequestBudget {
  private readonly cfg: BudgetConfig;
  /** 직렬화 체인 — 동시에 여러 워커가 불러도 한 번에 한 요청만 나간다 */
  private chain: Promise<unknown> = Promise.resolve();
  private sentInBatch = 0;
  private nextAllowedAt = 0;
  private blocks = 0;
  private halted = false;

  constructor(private readonly channel: Channel, base: BudgetConfig = DEFAULTS) {
    this.cfg = configFor(channel, base);
  }

  get isHalted(): boolean {
    return this.halted;
  }

  get blockCount(): number {
    return this.blocks;
  }

  /** fn(요청 1건)을 예산 안에서 실행한다. 멈춘 채널이면 요청 없이 CrawlerHaltedError. */
  run<T>(fn: () => Promise<T>): Promise<T> {
    const task = this.chain.then(async () => {
      if (this.halted) throw new CrawlerHaltedError(this.channel, this.blocks);
      if (this.sentInBatch >= this.cfg.batchSize) {
        console.log(
          `[crawler] ${this.channel} ${this.cfg.batchSize}건 배치 완료 — ${fmtDuration(this.cfg.restMs)} 휴식`
        );
        this.nextAllowedAt = Math.max(this.nextAllowedAt, Date.now() + this.cfg.restMs);
        this.sentInBatch = 0;
      }
      const wait = this.nextAllowedAt - Date.now();
      if (wait > 0) await delay(wait);
      try {
        return await fn();
      } finally {
        this.sentInBatch++;
        this.nextAllowedAt = Math.max(this.nextAllowedAt, Date.now() + this.cfg.gapMs);
      }
    });
    // 실패한 요청이 체인을 끊지 않도록 결과와 무관하게 다음 요청을 잇는다
    this.chain = task.catch(() => undefined);
    return task;
  }

  /**
   * 차단 응답을 받았다고 알린다. 휴식 시간만큼 다음 요청을 미루고 배치를 새로 센다.
   * 누적이 한도에 닿으면 채널을 멈추고 true를 돌려준다.
   */
  reportBlocked(): boolean {
    this.blocks++;
    this.sentInBatch = 0;
    if (this.blocks >= this.cfg.blockLimit) {
      this.halted = true;
      console.error(
        `[crawler] ${this.channel} 차단 ${this.blocks}회 누적 — 이번 실행에서 ${this.channel} 수집 중단`
      );
      return true;
    }
    this.nextAllowedAt = Math.max(this.nextAllowedAt, Date.now() + this.cfg.restMs);
    console.warn(
      `[crawler] ${this.channel} 차단 감지 (${this.blocks}/${this.cfg.blockLimit}) — ` +
        `${fmtDuration(this.cfg.restMs)} 휴식 후 재시도`
    );
    return false;
  }
}

const budgets = new Map<Channel, RequestBudget>();

/**
 * 채널(또는 사이트) 키별 예산. defaults는 그 키의 첫 호출에서만 쓰인다 — 키마다 차단 성격이 달라
 * 네이버 실측값(40건→10분)을 모든 사이트에 강제하지 않는다. 환경변수가 있으면 그쪽이 이긴다.
 */
export function budgetFor(channel: Channel, defaults?: Partial<BudgetConfig>): RequestBudget {
  let b = budgets.get(channel);
  if (!b) {
    b = new RequestBudget(channel, { ...DEFAULTS, ...defaults });
    budgets.set(channel, b);
  }
  return b;
}

/** 이번 실행에서 차단 누적으로 멈춘 크롤러 채널인가 — 오케스트레이터가 호출 자체를 건너뛰는 데 쓴다. */
export function isCrawlerHalted(channel: Channel): boolean {
  return budgets.get(channel)?.isHalted ?? false;
}

export function haltedCrawlerChannels(): Channel[] {
  return [...budgets.entries()].filter(([, b]) => b.isHalted).map(([c]) => c);
}

/** 실행 시작 시 호출 — 이전 실행의 예산·차단 상태가 새 실행으로 새지 않도록. */
export function resetCrawlerBudgets(): void {
  budgets.clear();
}
