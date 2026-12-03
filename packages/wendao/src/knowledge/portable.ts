import { copyFile, mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import { identifier, sha256, type QueryRequest, type SearchRequest } from '../contracts.ts';
import { digest, hashFile, WendaoError } from '../util.ts';
import type { Registry } from './registry.ts';
import type { QueryRunner } from './runner.ts';

const release = z.string().regex(/^wendao-data-[A-Za-z0-9_-]+$/);
const dataset = z.object({
  dataset_id: z.string().regex(/^[A-Za-z0-9_.-]+$/), alias: identifier, title: z.string(),
  timeless: z.record(z.string().regex(/^[A-Za-z0-9]{1,80}$/), z.object({
    bytes: z.number().int().positive().max(128 << 20), sha256,
  })).optional(),
  database: z.string().optional(), document_index: z.string().optional(),
  game_version: z.string().nullish(), source_version: z.string().nullish(),
  source: z.record(z.string(), z.unknown()).optional(),
  tables: z.array(z.object({
    name: identifier, columns: z.array(z.object({name: identifier, type: z.string()}).passthrough()),
  }).passthrough()).default([]),
});
const catalog = z.object({format_version: z.literal(1), release_id: release, datasets: z.array(dataset).min(1)});
const manifest = z.object({format: z.literal('wendao-offline-files'), format_version: z.literal(1), release_id: release,
  files: z.array(z.object({path: z.string(), sha256}))});
const documents = z.array(z.object({path: z.string(), title: z.string(), id: z.union([z.string(), z.number()])}).passthrough());
type Catalog = z.infer<typeof catalog>;

async function fileInside(root: string, name: string) {
  if (isAbsolute(name) || /[:\\]/.test(name) || name.split('/').some(x => !x || x === '.' || x === '..')) throw new Error('Invalid bundle file path');
  const path = await realpath(resolve(root, name));
  const local = relative(root, path);
  if (!local || local === '..' || local.startsWith('..' + sep) || isAbsolute(local) || !(await stat(path)).isFile()) throw new Error('Bundle member is outside the selected directory');
  return path;
}
async function metadata(path: string, limit: number) {
  if ((await stat(path)).size > limit) throw new Error('Bundle metadata exceeds size limit');
  return readFile(path, 'utf8');
}

export class PortableLibrary {
  constructor(private readonly registry: Registry, private readonly runner: QueryRunner) {
    registry.db.exec('CREATE TABLE IF NOT EXISTS portable_mounts (snapshot TEXT PRIMARY KEY, release TEXT UNIQUE NOT NULL, root TEXT NOT NULL, catalog TEXT NOT NULL)');
  }
  active() { return this.registry.db.prepare("SELECT value FROM state WHERE key='portable'").get()?.value as string | undefined; }
  /** Materialize only the declared release, even if the user chose a general downloads folder. */
  async storeDirectory(path: string, signal: AbortSignal) {
    if (!isAbsolute(path)) throw Error('请选择资料目录的绝对路径');
    const source = await realpath(path);
    const raw = await metadata(await fileInside(source, 'manifest.json'), 32 << 20);
    const pack = manifest.parse(JSON.parse(raw));
    const parent = join(dirname(this.registry.root), 'releases');
    await mkdir(parent, {recursive:true});
    const dest = join(await realpath(parent), pack.release_id);
    if (!relative(dest, source)) return dest;
    const signature = async (root:string) => {
      try { return await metadata(await fileInside(root,'signed-release.json'),32 << 20); }
      catch(e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e; }
    };
    async function verifyExisting() {
      if (relative(await realpath(dest),dest) || await metadata(await fileInside(dest,'manifest.json'),32 << 20) !== raw ||
          await signature(dest) !== await signature(source)) throw Error('工作区已有不同内容的同名资料包');
      for (const f of pack.files) {
        if (await hashFile(await fileInside(dest,f.path),signal) !== f.sha256) throw Error('工作区资料文件校验失败：' + f.path);
      }
      return dest;
    }
    if (existsSync(dest)) return verifyExisting();
    const stage = await mkdtemp(join(parent, '.import-'));
    try {
      for (const f of pack.files) {
        signal.throwIfAborted();
        const from = await fileInside(source, f.path);
        const to = join(stage, f.path);
        await mkdir(dirname(to), {recursive:true});
        await copyFile(from, to);
        if (await hashFile(to, signal) !== f.sha256) throw Error('资料文件校验失败：' + f.path);
      }
      await writeFile(join(stage,'manifest.json'), raw);
      for (const name of ['signed-release.json','SHA256SUMS']) {
        try { await copyFile(await fileInside(source,name), join(stage,name)); }
        catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
      }
      signal.throwIfAborted();
      try { await rename(stage, dest); }
      catch (e) {
        if (!['ENOTEMPTY','EEXIST','EPERM'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
        return await verifyExisting();
      }
      return dest;
    } finally { await rm(stage,{recursive:true,force:true}); }
  }
  /** Report the same source that schema/search select when no snapshot is supplied. */
  packStatus() {
    const legacy = this.registry.list();
    const snapshot = this.active();
    const mounted = snapshot
      ? this.registry.db.prepare('SELECT release FROM portable_mounts WHERE snapshot=?').get(snapshot)
      : undefined;
    if (snapshot && !mounted) throw new WendaoError('SNAPSHOT_UNAVAILABLE', 'Active platform mount is missing');
    return {
      ...legacy,
      active_release_id: mounted ? String(mounted.release) : legacy.active_release_id,
      active_format: mounted ? 'platform_zip' : legacy.active_release_id ? 'wdpack' : null,
      active_portable_snapshot: snapshot ?? null,
      wdpack_release_id: legacy.active_release_id,
    };
  }
  async mount(path: string, signal: AbortSignal, activate = true) {
    if (!isAbsolute(path)) throw new Error('Select the absolute path of the extracted release directory');
    const root = await realpath(path);
    const raw = await metadata(await fileInside(root, 'manifest.json'), 32 << 20);
    const m = manifest.parse(JSON.parse(raw));
    const hashes = new Map(m.files.map(f => [f.path, f.sha256]));
    const rawCatalog = await metadata(await fileInside(root, 'catalog.json'), 8 << 20);
    if (digest(rawCatalog) !== hashes.get('catalog.json')) throw new Error('Catalog checksum mismatch');
    const c = catalog.parse(JSON.parse(rawCatalog));
    if (c.release_id !== m.release_id) throw new Error('Catalog release mismatch');
    const aliases = new Set<string>(); const ids = new Set<string>();
    for (const d of c.datasets) {
      if (aliases.has(d.alias.toLowerCase()) || ids.has(d.dataset_id) || ['main','temp'].includes(d.alias.toLowerCase())) throw new Error('Ambiguous dataset identity');
      ids.add(d.dataset_id); aliases.add(d.alias.toLowerCase());
      const members = [d.database, d.document_index];
      if (d.timeless) {
        const commit = d.source?.git_commit;
        if (d.dataset_id !== 'pob.passives' || typeof commit !== 'string' || !/^[a-f0-9]{40}$/.test(commit))
          throw Error('Invalid Timeless Jewel dataset or engine commit');
        for (const name of Object.keys(d.timeless)) members.push(`timeless/${commit}/${name}.xz`);
      }
      for (const name of members) if (name) {
        if (!hashes.has(name)) throw new Error('Unlisted bundle member');
        signal.throwIfAborted();
        if (await hashFile(await fileInside(root, name), signal) !== hashes.get(name)) throw new Error('Bundle member checksum mismatch: ' + name);
      }
    }
    signal.throwIfAborted();
    let identity = raw;
    try {identity=await metadata(await fileInside(root,'signed-release.json'),32<<20);}
    catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
    const snapshot = 'zip1.' + digest(identity);
    const db = this.registry.db;
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('INSERT INTO portable_mounts VALUES (?,?,?,?) ON CONFLICT(snapshot) DO UPDATE SET root=excluded.root')
        .run(snapshot, c.release_id, c.release_id, rawCatalog);
      if (activate) db.prepare("INSERT OR REPLACE INTO state VALUES ('portable',?)").run(snapshot);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    return {snapshot_id: snapshot, release_id: c.release_id, root, datasets: c.datasets.map(d => d.dataset_id)};
  }
  private load(snapshot: string) {
    const row = this.registry.db.prepare('SELECT root,catalog FROM portable_mounts WHERE snapshot=?').get(snapshot);
    if (!row) throw new WendaoError('SNAPSHOT_UNAVAILABLE','Unknown mounted snapshot');
    return {root: join(dirname(this.registry.root),'releases',release.parse(row.root)), catalog: catalog.parse(JSON.parse(String(row.catalog)))};
  }
  rootFor(snapshot: string) {
    const row = this.registry.db.prepare('SELECT root FROM portable_mounts WHERE snapshot=?').get(snapshot);
    if (!row) throw new WendaoError('SNAPSHOT_UNAVAILABLE','Unknown mounted snapshot');
    return join(dirname(this.registry.root),'releases',release.parse(row.root));
  }
  private select(c: Catalog, ids?: string[]) {
    const selected = c.datasets.filter(d => !ids || ids.includes(d.dataset_id));
    if (ids && selected.length !== ids.length) throw new WendaoError('DATASET_NOT_INSTALLED','Requested dataset is unavailable in the selected release');
    return selected;
  }
  schema(snapshot: string, ids?: string[]) {
    const {catalog: c, root} = this.load(snapshot);
    return {snapshot_id: snapshot, release_id: c.release_id, root, datasets: this.select(c,ids).map(({tables,...d}) => ({...d,tables: ids ? tables : tables.map(t => t.name)}))};
  }
  timeless(snapshot?: string) {
    if (!snapshot?.startsWith('zip1.')) return null;
    const { root, catalog } = this.load(snapshot);
    const passives = catalog.datasets.find(d => d.dataset_id === 'pob.passives');
    return passives?.timeless && typeof passives.source?.git_commit === 'string'
      ? {root, commit: passives.source.git_commit, tables: passives.timeless} : null;
  }
  async query(input: QueryRequest, signal: AbortSignal) {
    const {root, catalog: c} = this.load(input.snapshot_id);
    const datasets = await Promise.all(this.select(c,input.datasets).map(async d => {
      if (!d.database) throw new Error('This dataset contains Markdown. Use search or read its document_index.');
      return {dataset:d, path:await fileInside(root,d.database)};
    }));
    const result = await this.runner.run({mode:'query', datasets, query:input},signal);
    return {...result,snapshot_id:input.snapshot_id,release_id:c.release_id};
  }
  async search(snapshot: string, input: SearchRequest, signal: AbortSignal) {
    const {root, catalog:c} = this.load(snapshot);
    const needle = input.q.toLowerCase();
    const items = [];
    for (const d of this.select(c,input.datasets)) {
      signal.throwIfAborted();
      if (!d.document_index) continue;
      const index = documents.parse(JSON.parse(await metadata(await fileInside(root,d.document_index),16 << 20)));
      for (const doc of index) if (doc.title.toLowerCase().includes(needle)) {
        items.push({...doc,dataset_id:d.dataset_id,path:await fileInside(root,doc.path)});
        if (items.length >= input.limit) break;
      }
      if (items.length >= input.limit) break;
    }
    return {snapshot_id:snapshot, release_id:c.release_id, items, root,
      scope:'Document title matches. For body text use DSH grep/read under texts/. For translated names use translation_tool with the mounted translations dataset.'};
  }
}
