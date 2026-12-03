import { open } from 'node:fs/promises';
import { TextDecoder } from 'node:util';

/** Bounded byte tail for a host-local file already resolved/allowed through DSH fs. */
export class LogTail {
  private offset: number | undefined;
  private identity = '';
  private decoder = new TextDecoder('utf-8');
  private partial = '';
  constructor(private readonly path: string) {}
  async read(signal: AbortSignal): Promise<string[]> {
    signal.throwIfAborted();
    const file = await open(this.path, 'r');
    try {
      const info = await file.stat();
      const identity = `${info.dev}:${info.ino}:${info.birthtimeMs}`;
      if (this.offset === undefined) { this.identity = identity; this.offset = info.size; return []; }
      if (identity !== this.identity || info.size < this.offset) {
        this.offset = 0; this.partial = ''; this.decoder = new TextDecoder('utf-8'); this.identity = identity;
      }
      const length = Math.min(128 * 1024, Math.max(0, info.size - this.offset));
      if (!length) return [];
      const buffer = Buffer.alloc(length); const { bytesRead } = await file.read(buffer, 0, length, this.offset);
      signal.throwIfAborted(); this.offset += bytesRead;
      const text = this.partial + this.decoder.decode(buffer.subarray(0, bytesRead), { stream: true });
      const lines = text.split(/\r?\n/); this.partial = lines.pop() ?? '';
      if (this.partial.length > 64 * 1024) this.partial = this.partial.slice(-64 * 1024);
      return lines;
    } finally { await file.close(); }
  }
}
