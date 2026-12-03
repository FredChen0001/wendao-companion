import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-subprocess';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { WendaoError } from '../util.ts';
import { z } from 'zod';

/** Owns bounded DSH-managed child processes; no shell or independent Agent runtime. */
export class QueryRunner {
  private active = 0;
  private readonly shutdown = new AbortController();
  private readonly pending = new Set<Promise<unknown>>();
  private readonly queue: Array<() => void> = [];
  constructor(private readonly ctx: Context, private readonly node: string, private readonly timeoutMs: number) {}
  async run(input: unknown, signal: AbortSignal, timeoutMs = this.timeoutMs): Promise<Record<string, unknown>> {
    signal.throwIfAborted(); this.shutdown.signal.throwIfAborted();
    if (this.active >= 2) {
      if (this.queue.length >= 8) throw new WendaoError('BUSY', 'Local query queue is full');
      await new Promise<void>((resolve, reject) => {
        const abort = () => { const i = this.queue.indexOf(next); if (i >= 0) this.queue.splice(i, 1); cleanup(); reject(signal.reason ?? this.shutdown.signal.reason); };
        const cleanup = () => { signal.removeEventListener('abort', abort); this.shutdown.signal.removeEventListener('abort', abort); };
        const next = () => { cleanup(); this.active++; resolve(); };
        this.queue.push(next); signal.addEventListener('abort', abort, { once: true }); this.shutdown.signal.addEventListener('abort', abort, { once: true });
      });
    } else this.active++;
    let run: Promise<Record<string, unknown>> | undefined;
    try {
      signal.throwIfAborted(); this.shutdown.signal.throwIfAborted();
      run = this.execute(input, signal, timeoutMs); this.pending.add(run);
      return await run;
    } finally { if (run) this.pending.delete(run); this.active--; this.queue.shift()?.(); }
  }
  private async execute(input: unknown, signal: AbortSignal, timeoutMs: number): Promise<Record<string, unknown>> {
    const deadline = AbortSignal.timeout(timeoutMs);
    const combined = AbortSignal.any([signal, deadline, this.shutdown.signal]);
    const worker = fileURLToPath(new URL('./query-worker.js', import.meta.url));
    const child = this.ctx.subprocess.spawn({
      argv: [this.node || process.execPath, '--max-old-space-size=256', worker], cwd: dirname(worker),
      stdio: { stdin: { data: JSON.stringify(input) }, stdout: { maxBytes: 512 * 1024 }, stderr: { maxBytes: 8192 } },
      graceMs: 100, signal: combined, env: { ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: undefined },
    });
    const outcome = await child.done;
    signal.throwIfAborted(); this.shutdown.signal.throwIfAborted();
    if (deadline.aborted) throw new WendaoError('QUERY_TIMEOUT', `Local query exceeded ${timeoutMs}ms`);
    const output = child.collected.stdout?.readFrom(0);
    if (!output || output.lossy) throw new WendaoError('QUERY_INVALID', 'Query worker output was lost or exceeded its limit');
    let parsed: unknown;
    try { parsed = JSON.parse(output.text); }
    catch { throw new WendaoError('QUERY_INVALID', `Query worker exited (${outcome.exitCode}): ${child.collected.stderr?.readFrom(0).text ?? 'no diagnostic'}`); }
    const reply = z.discriminatedUnion('ok', [z.object({ ok: z.literal(true), value: z.record(z.string(), z.unknown()) }), z.object({ ok: z.literal(false), error: z.object({ code: z.string(), message: z.string() }) })]).parse(parsed);
    if (!reply.ok) throw new WendaoError(reply.error.code.replace(/^wendao\//, ''), reply.error.message);
    if (outcome.exitCode !== 0) throw new WendaoError('QUERY_INVALID', 'Query process did not exit successfully');
    return reply.value;
  }
  async close(): Promise<void> {
    this.shutdown.abort(new Error('Wendao plugin stopped'));
    await Promise.allSettled([...this.pending]);
  }
}
