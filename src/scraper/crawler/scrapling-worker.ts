import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';

/**
 * Scrapling Python 워커(scripts/crawler/fetch_worker.py) 클라이언트.
 *
 * 요청마다 Python을 새로 띄우면 import에만 1~2초가 들어 실행 하나에 워커 하나를 상주시키고
 * JSON Lines로 주고받는다. 수집이 끝나면 shutdown()으로 반드시 닫아야 Node 프로세스가 종료된다.
 */

export interface WorkerResponse {
  status: number;
  finalUrl: string;
  html: string;
}

interface Pending {
  resolve: (r: WorkerResponse) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}

const READY_TIMEOUT_MS = 60_000;
/** 워커 쪽 요청 타임아웃(30초)에 여유를 둔 상한 — 워커가 멈췄을 때 수집이 영원히 묶이지 않게 */
const REQUEST_TIMEOUT_MS = 45_000;

function resolvePython(): string {
  const fromEnv = process.env.CRAWLER_PYTHON?.trim();
  if (fromEnv) return fromEnv;
  const venv = path.resolve(process.cwd(), '.venv-crawler');
  return process.platform === 'win32'
    ? path.join(venv, 'Scripts', 'python.exe')
    : path.join(venv, 'bin', 'python');
}

class ScraplingWorker {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private ready: Promise<void> | null = null;
  private pending = new Map<number, Pending>();
  private nextId = 1;
  private exitError: Error | null = null;

  private start(): Promise<void> {
    const python = resolvePython();
    if (!existsSync(python)) {
      return Promise.reject(
        new Error(
          `크롤러 Python이 없습니다: ${python} — 저장소 루트에서 "npm run crawler:setup" 실행 (또는 CRAWLER_PYTHON 지정)`
        )
      );
    }
    const script = path.resolve(process.cwd(), 'scripts', 'crawler', 'fetch_worker.py');
    // -I: 현재 폴더·사용자 site-packages의 모듈이 끼어들지 않게 격리 실행
    const proc = spawn(python, ['-I', script], { stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc = proc;
    this.exitError = null;

    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (chunk: string) => {
      for (const line of chunk.split(/\r?\n/)) {
        if (line.trim()) console.warn(`[crawler-worker] ${line}`);
      }
    });

    return new Promise<void>((resolve, reject) => {
      const readyTimer = setTimeout(() => {
        reject(new Error(`크롤러 워커가 ${READY_TIMEOUT_MS / 1000}초 안에 준비되지 않았습니다`));
        proc.kill();
      }, READY_TIMEOUT_MS);

      const rl = createInterface({ input: proc.stdout });
      rl.on('line', (line) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(line);
        } catch {
          console.warn(`[crawler-worker] 해석 불가 출력: ${line.slice(0, 200)}`);
          return;
        }
        if (msg.ready) {
          clearTimeout(readyTimer);
          console.log(`[crawler-worker] 준비 완료 (scrapling ${String(msg.scrapling)})`);
          resolve();
          return;
        }
        const id = msg.id as number;
        const p = this.pending.get(id);
        if (!p) return;
        this.pending.delete(id);
        clearTimeout(p.timer);
        if (typeof msg.error === 'string') {
          p.reject(new Error(`크롤러 요청 실패: ${msg.error}`));
        } else {
          p.resolve({
            status: Number(msg.status),
            finalUrl: String(msg.final_url ?? ''),
            html: String(msg.html ?? ''),
          });
        }
      });

      proc.on('exit', (code, signal) => {
        clearTimeout(readyTimer);
        const err = new Error(`크롤러 워커 종료 (code=${code}, signal=${signal})`);
        this.exitError = err;
        for (const p of this.pending.values()) {
          clearTimeout(p.timer);
          p.reject(err);
        }
        this.pending.clear();
        this.proc = null;
        this.ready = null;
        reject(err);
      });
      proc.on('error', (e) => {
        clearTimeout(readyTimer);
        this.proc = null;
        this.ready = null;
        reject(new Error(`크롤러 워커 실행 실패: ${e.message}`));
      });
    });
  }

  constructor(private readonly browser = false) {}

  async fetch(url: string, waitFor?: string): Promise<WorkerResponse> {
    if (!this.ready) this.ready = this.start();
    try {
      await this.ready;
    } catch (e) {
      // 다음 호출에서 다시 띄울 수 있도록 초기화 — 실패는 그대로 위로 올린다
      this.ready = null;
      throw e;
    }
    const proc = this.proc;
    if (!proc) throw this.exitError ?? new Error('크롤러 워커가 실행 중이 아닙니다');

    const id = this.nextId++;
    return new Promise<WorkerResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`크롤러 응답 시간 초과 (${REQUEST_TIMEOUT_MS / 1000}초)`));
      }, REQUEST_TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, timer });
      const req = { id, url, ...(this.browser ? { browser: true, wait_for: waitFor } : {}) };
      proc.stdin.write(JSON.stringify(req) + '\n');
    });
  }

  /** stdin을 닫아 정상 종료를 요청하고, 응답이 없으면 강제 종료한다. */
  async shutdown(): Promise<void> {
    const proc = this.proc;
    if (!proc) return;
    await new Promise<void>((resolve) => {
      const killTimer = setTimeout(() => {
        proc.kill();
        resolve();
      }, 5_000);
      proc.once('exit', () => {
        clearTimeout(killTimer);
        resolve();
      });
      proc.stdin.end();
    });
  }
}

let worker: ScraplingWorker | null = null;
// 브라우저 요청은 한 건에 수 초 — 같은 프로세스면 네이버 HTTP 요청이 그 뒤에 줄 서서 시간 초과가 난다
let browserWorker: ScraplingWorker | null = null;

export function scraplingFetch(url: string): Promise<WorkerResponse> {
  if (!worker) worker = new ScraplingWorker();
  return worker.fetch(url);
}

/** headless Chromium으로 연 페이지의 최종 HTML (같은 워커 스크립트의 browser 모드, 별도 프로세스) */
export function browserFetch(url: string, waitFor?: string): Promise<WorkerResponse> {
  if (!browserWorker) browserWorker = new ScraplingWorker(true);
  return browserWorker.fetch(url, waitFor);
}

export async function shutdownScraplingWorker(): Promise<void> {
  const ws = [worker, browserWorker];
  worker = null;
  browserWorker = null;
  await Promise.all(ws.map((w) => w?.shutdown()));
}
