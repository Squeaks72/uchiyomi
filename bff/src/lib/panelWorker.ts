/**
 * Panel detection in a child process of its own (2026-12-21).
 *
 * The detector (lib/panelDetect.ts) is onnxruntime-web: WebAssembly, whose memory only grows -- a WASM heap is never handed back
 * while the instance lives -- plus libvips decoding every page. Run inside the server it measured +160 MiB of native memory and
 * 120-180% CPU on timnode during an on-import pass, in a container capped at 1 GiB beside the embedded Postgres, and that memory
 * stayed until the pass ended. Here it runs in a child that:
 *   - is niced (15), so readers and the API come first;
 *   - decodes with one libvips thread (the server's default was one per core, 10 on timnode);
 *   - has its own limits: a small JS heap (--max-old-space-size), and a resident-size ceiling the parent checks after every page
 *     (PANEL_WORKER_MAX_MB, default 512) -- over it, the child is replaced before the next page;
 *   - exits when idle (IDLE_MS) or when a pass ends, which is what gives the WASM memory back.
 * The same file is the child's entry: it listens only when forked with UCHIYOMI_PANEL_WORKER=1.
 */
import { fork, type ChildProcess, type ForkOptions } from 'node:child_process';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { detectPanels, releaseModels, type Detection, type Tier } from './panelDetect';

/** A page's deadline: the thorough tier runs a large model twice (a page and its mirror image), ~5 s on one core. */
const PAGE_TIMEOUT_MS: Record<Tier, number> = { fast: 60_000, careful: 120_000, thorough: 180_000 };
/** Stop the child this long after its last page: its models and WASM heap are tens to hundreds of MB. */
export const IDLE_MS = 60_000;
const maxMb = (): number => Math.max(128, Number(process.env.PANEL_WORKER_MAX_MB) || 512);

interface HostOptions {
  /** Injectable process boundary for lifecycle tests. */
  spawn?: (entry: string, options: ForkOptions) => ChildProcess;
  /** The child's resident size in MB, or null when unknown (tests). */
  rss?: (pid: number) => number | null;
  idleMs?: number;
}

/** Resident set of a process from /proc, in MB; null off Linux or when it is gone. */
export function rssMb(pid: number): number | null {
  try {
    const m = /VmRSS:\s+(\d+)\s+kB/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'));
    return m ? Math.round(Number(m[1]) / 1024) : null;
  } catch { return null; }
}

export class PanelWorker {
  private child: ChildProcess | null = null;
  private seq = 0;
  private waiting = new Map<number, { resolve: (d: Detection) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private idle: NodeJS.Timeout | null = null;
  /** Times the child was replaced for growing past its ceiling (status, tests). */
  recycled = 0;

  constructor(private readonly options: HostOptions = {}) {}

  private start(): ChildProcess {
    if (this.child && this.child.connected) return this.child;
    const entry = path.join(__dirname, `panelWorker${path.extname(__filename)}`);
    const opts: ForkOptions = {
      serialization: 'advanced',
      // The server's own loader (tsx in tests), not its inspector, and a small JS heap: the weight is WASM and pixels.
      execArgv: [...process.execArgv.filter((a) => !a.startsWith('--inspect') && !a.startsWith('--max-old-space-size')), '--max-old-space-size=128'],
      // Only what the detector needs: where the models are. Not the database URL, not the secrets.
      env: {
        PATH: process.env.PATH ?? '', UCHIYOMI_PANEL_WORKER: '1',
        ...(process.env.CONFIG_DIR ? { CONFIG_DIR: process.env.CONFIG_DIR } : {}),
        ...(process.env.PANEL_MODEL_DIR ? { PANEL_MODEL_DIR: process.env.PANEL_MODEL_DIR } : {}),
        ...(process.env.PANEL_THREADS ? { PANEL_THREADS: process.env.PANEL_THREADS } : {}),
        ...(process.env.HTTPS_PROXY ? { HTTPS_PROXY: process.env.HTTPS_PROXY } : {}),
      },
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    };
    const child = this.options.spawn ? this.options.spawn(entry, opts) : fork(entry, [], opts);
    try { if (child.pid) os.setPriority(child.pid, 15); } catch { /* not permitted: it runs at normal priority */ }
    child.on('message', (m: { type: string; id?: number; message?: string; result?: Detection }) => {
      if (this.child !== child) return;
      const w = m.id != null ? this.waiting.get(m.id) : undefined;
      if (!w) return;
      this.waiting.delete(m.id!);
      clearTimeout(w.timer);
      if (m.type === 'result' && m.result) w.resolve(m.result);
      else w.reject(new Error(m.message ?? 'panel detection failed'));
    });
    const gone = (why: string) => { if (this.child === child) this.stop(new Error(`the panel worker stopped (${why})`)); };
    child.on('exit', (code, signal) => gone(String(signal ?? code)));
    child.on('error', (e) => gone(e.message));
    this.child = child;
    return child;
  }

  /** The panels of one page (its bytes as stored), detected in the child. */
  detect(bytes: Buffer, tier: Tier): Promise<Detection> {
    if (this.idle) { clearTimeout(this.idle); this.idle = null; }
    const child = this.start();
    const id = ++this.seq;
    return new Promise<Detection>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.waiting.has(id)) return;
        this.waiting.delete(id);
        reject(new Error('the panel worker took too long on a page'));
        this.stop();
      }, PAGE_TIMEOUT_MS[tier]);
      this.waiting.set(id, { resolve, reject, timer });
      try { child.send({ type: 'detect', id, bytes, tier }); }
      catch (e) { this.stop(e instanceof Error ? e : new Error('the panel worker could not be reached')); }
    }).finally(() => this.afterPage(child));
  }

  /** After each page: replace a child that grew past its ceiling, and stop an idle one later. */
  private afterPage(child: ChildProcess): void {
    if (this.child !== child) return;
    const rss = child.pid ? (this.options.rss ?? rssMb)(child.pid) : null;
    if (rss != null && rss > maxMb() && this.waiting.size === 0) {
      this.recycled++;
      console.log(`[panels] worker at ${rss} MB (ceiling ${maxMb()} MB): replaced before the next page`);
      this.stop();
      return;
    }
    if (this.waiting.size === 0) {
      this.idle = setTimeout(() => { this.idle = null; if (this.waiting.size === 0) this.stop(); }, this.options.idleMs ?? IDLE_MS);
      this.idle.unref?.();
    }
  }

  get running(): boolean { return !!this.child?.connected; }

  /** Stop the child (its memory goes with it); pages still waiting fail with `error`. */
  stop(error = new Error('the panel worker stopped')): void {
    if (this.idle) { clearTimeout(this.idle); this.idle = null; }
    const c = this.child;
    this.child = null;
    for (const [, w] of this.waiting) { clearTimeout(w.timer); w.reject(error); }
    this.waiting.clear();
    if (c && c.exitCode == null) c.kill();
  }
}

let shared: PanelWorker | null = null;
/** The panels of a page, from the shared worker. PANEL_IN_PROCESS=1 runs the detector in this process instead (no fork). */
export async function detectPanelsIsolated(bytes: Buffer, tier: Tier): Promise<Detection> {
  if (process.env.PANEL_IN_PROCESS === '1') return detectPanels(bytes, tier);
  return (shared ??= new PanelWorker()).detect(bytes, tier);
}
/** Let the detector's memory go: stop the worker (and, in-process, release the models). */
export function releasePanelWorker(): void {
  if (process.env.PANEL_IN_PROCESS === '1') { releaseModels(); return; }
  shared?.stop();
}

// Only when forked as the worker: importing this file in the server or a test must not start listening.
if (process.env.UCHIYOMI_PANEL_WORKER === '1') {
  // The server went away (a crash, a restart): exit rather than keep the WASM runtime alive on its own.
  process.on('disconnect', () => process.exit(0));
  {
    // One libvips thread and no operation cache: this process exists to keep the detector small and polite.
    sharp.concurrency(1);
    sharp.cache(false);
    // One page at a time, in order: the parent sends the next only after the last answered, but a queue costs nothing.
    let chain: Promise<unknown> = Promise.resolve();
    process.on('message', (msg: { type: string; id: number; bytes: Buffer | Uint8Array; tier: Tier }) => {
      if (msg?.type !== 'detect') return;
      chain = chain.then(async () => {
        try {
          const result = await detectPanels(Buffer.from(msg.bytes as Uint8Array), msg.tier);
          process.send?.({ type: 'result', id: msg.id, result });
        } catch (e) {
          process.send?.({ type: 'error', id: msg.id, message: (e as Error)?.message ?? String(e) });
        }
      });
    });
  }
}
