import yauzl from 'yauzl';
import type { Entry, ZipFile } from 'yauzl';
import { createWriteStream } from 'node:fs';
import { mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash, createPublicKey, randomUUID, verify } from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { catalogSchema, manifestSchema, validateCatalog, type Manifest } from '../contracts.ts';
import { hashFile, WendaoError } from '../util.ts';
import type { Registry } from './registry.ts';
import type { QueryRunner } from './runner.ts';

export type TrustedKey = { id: string; pem: string };
async function entries(path: string, signal: AbortSignal, visit: (zip: ZipFile, entry: Entry) => Promise<void>): Promise<void> {
  signal.throwIfAborted();
  await new Promise<void>((resolve, reject) => {
    yauzl.open(path, { lazyEntries: true, validateEntrySizes: true, strictFileNames: true }, (error, zip) => {
      if (error || !zip) { reject(error); return; }
      let count = 0; let total = 0; const names = new Set<string>();
      const finish = (err?: unknown) => { signal.removeEventListener('abort', aborted); zip.close(); err ? reject(err) : resolve(); };
      const aborted = () => finish(signal.reason);
      signal.addEventListener('abort', aborted, { once: true });
      zip.on('error', finish); zip.on('end', () => finish());
      zip.on('entry', (entry: Entry) => {
        count++; total += entry.uncompressedSize;
        const allowed = ['manifest.json', 'manifest.sig'].includes(entry.fileName) || /^objects\/[a-f0-9]{64}$/.test(entry.fileName);
        const fileType = (entry.externalFileAttributes >>> 16) & 0xf000;
        if (!allowed || names.has(entry.fileName) || (fileType && fileType !== 0x8000) || entry.isEncrypted() || count > 10000 || total > 32 * 1024 ** 3 || entry.uncompressedSize > 2 * 1024 ** 3) {
          finish(new WendaoError('PACK_INVALID', 'Unexpected, duplicate, encrypted or oversized archive entry')); return;
        }
        names.add(entry.fileName);
        visit(zip, entry).then(() => { if (!signal.aborted) zip.readEntry(); }, finish);
      });
      if (signal.aborted) aborted(); else zip.readEntry();
    });
  });
}
async function stream(zip: ZipFile, entry: Entry) {
  return await new Promise<NodeJS.ReadableStream>((resolve, reject) => zip.openReadStream(entry, (e, s) => e || !s ? reject(e) : resolve(s)));
}
async function smallEntry(zip: ZipFile, entry: Entry): Promise<Buffer> {
  if (entry.uncompressedSize > 4 * 1024 * 1024) throw new WendaoError('PACK_INVALID', 'Metadata exceeds 4 MiB');
  const chunks: Buffer[] = []; const input = await stream(zip, entry);
  for await (const chunk of input as AsyncIterable<Buffer>) chunks.push(chunk);
  return Buffer.concat(chunks);
}

/** Imports immutable, signed full collections or changed-object updates. */
export class PackManager {
  private busy = false;
  constructor(private readonly registry: Registry, private readonly runner: QueryRunner, private readonly keys: TrustedKey[]) {}
  async inspect(path: string, signal: AbortSignal) {
    let raw: Buffer | undefined; let signature: Buffer | undefined;
    await entries(path, signal, async (zip, entry) => {
      if (entry.fileName === 'manifest.json') raw = await smallEntry(zip, entry);
      if (entry.fileName === 'manifest.sig') signature = await smallEntry(zip, entry);
    });
    if (!raw || !signature) throw new WendaoError('PACK_INVALID', 'Missing manifest or signature');
    const manifest = manifestSchema.parse(JSON.parse(raw.toString('utf8')));
    const key = this.keys.find(k => k.id === manifest.key_id);
    if (!key) throw new WendaoError('PACK_INVALID', `Untrusted publisher key: ${manifest.key_id}. Add its public key in plugin settings.`);
    const publicKey = createPublicKey(key.pem);
    if (publicKey.asymmetricKeyType !== 'ed25519' || !verify(null, raw, publicKey, signature)) throw new WendaoError('PACK_INVALID', 'Invalid Ed25519 manifest signature');
    if (new Set(manifest.objects.map(o => o.sha256)).size !== manifest.objects.length) throw new WendaoError('PACK_INVALID', 'Duplicate manifest objects');
    if (!manifest.objects.some(o => o.sha256 === manifest.catalog_object_sha256)) throw new WendaoError('PACK_INVALID', 'Catalog is not in the signed object list');
    return manifest;
  }
  async install(path: string, activate: boolean, signal: AbortSignal) {
    if (this.busy) throw new WendaoError('BUSY', 'Another data pack is being installed');
    this.busy = true;
    const staging = join(this.registry.root, 'staging', randomUUID());
    try {
      const manifest = await this.inspect(path, signal);
      const declared = new Map(manifest.objects.map(o => [o.sha256, o]));
      await mkdir(staging, { recursive: true });
      await entries(path, signal, async (zip, entry) => {
        if (!entry.fileName.startsWith('objects/')) return;
        const hash = entry.fileName.slice(8); const info = declared.get(hash);
        if (!info || info.size !== entry.uncompressedSize) throw new WendaoError('PACK_INVALID', 'Object does not match signed size declaration');
        const checksum = createHash('sha256'); let bytes = 0;
        const meter = new Transform({ transform(chunk: Buffer, _enc, callback) {
          bytes += chunk.length;
          if (bytes > info.size) { callback(new Error('Expanded object exceeds declared size')); return; }
          checksum.update(chunk); callback(null, chunk);
        } });
        await pipeline(await stream(zip, entry), meter, createWriteStream(join(staging, hash), { flags: 'wx', mode: 0o600 }), { signal });
        if (bytes !== info.size || checksum.digest('hex') !== hash) throw new WendaoError('PACK_INVALID', 'Object checksum mismatch');
      });
      const paths = new Map<string, string>();
      for (const info of manifest.objects) {
        signal.throwIfAborted();
        let path = join(staging, info.sha256);
        try { await stat(path); } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
          path = this.registry.object(info.sha256);
        }
        try {
          if ((await stat(path)).size !== info.size || await hashFile(path) !== info.sha256) throw new Error('Checksum mismatch');
        } catch { throw new WendaoError('PACK_INVALID', `Missing or invalid base object ${info.sha256}; import a full pack first`); }
        paths.set(info.sha256, path);
      }
      const catalog = catalogSchema.parse(JSON.parse(await readFile(paths.get(manifest.catalog_object_sha256)!, 'utf8')));
      validateCatalog(catalog, manifest);
      for (const dataset of catalog.datasets) for (const binding of dataset.bindings) {
        await this.runner.run({ mode: 'validate', datasets: [{ dataset, path: paths.get(binding.database), searchPath: binding.search ? paths.get(binding.search) : undefined }] }, signal, 120_000);
      }
      for (const [hash, path] of paths) {
        if (path === this.registry.object(hash)) continue;
        const target = this.registry.object(hash);
        try {
          await stat(target);
          if (await hashFile(target) !== hash) throw new WendaoError('PACK_INVALID', 'An existing installed object is corrupted; restore it before installation');
          await rm(path);
        }
        catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; await rename(path, target); }
        const file = await open(target, 'r');
        try { await file.sync(); } finally { await file.close(); }
      }
      signal.throwIfAborted();
      this.registry.install(manifest);
      if (activate) this.registry.activate(manifest.release_id);
      return { release_id: manifest.release_id, activated: activate, ...this.registry.list() };
    } finally { await rm(staging, { recursive: true, force: true }); this.busy = false; }
  }
}
