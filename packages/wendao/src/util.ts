import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { HarnessError } from '@deepseek-ai/dsh-error';

export class WendaoError extends HarnessError {
  constructor(code: string, message: string) { super(message, `wendao/${code}`); }
}
export function digest(value: string | Uint8Array): string { return createHash('sha256').update(value).digest('hex'); }
export async function hashFile(path: string, signal?: AbortSignal): Promise<string> {
  const hash = createHash('sha256');
  for await (const part of createReadStream(path, {signal})) hash.update(part);
  return hash.digest('hex');
}
/** Write beside the target, flush, then rename; callers serialize registry mutations. */
export async function atomicWrite(path: string, data: string | Uint8Array): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    const file = await open(temp, 'wx', 0o600);
    try { await file.writeFile(data); await file.sync(); } finally { await file.close(); }
    await rename(temp, path);
  } finally { await rm(temp, { force: true }); }
}
export function quote(name: string): string { return `"${name.replaceAll('"', '""')}"`; }

/** Shared publisher/query tokenizer: English words and CJK unigrams/bigrams. */
export function tokens(text: string): string[] {
  const result = new Set<string>();
  for (const word of text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []) {
    if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(word)) {
      const chars = [...word];
      for (let i = 0; i < chars.length; i++) {
        result.add(chars[i]!);
        if (chars[i + 1]) result.add(chars[i]! + chars[i + 1]!);
      }
    } else result.add(word);
  }
  return [...result];
}
