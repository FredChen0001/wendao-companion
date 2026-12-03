import { DatabaseSync, backup } from 'node:sqlite';
import { createPrivateKey, sign } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, writeFile, rename, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { ZipFile } from 'yazl';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { catalogSchema, columnSchema, contextKey, datasetSchema, gameContext, identifier, manifestSchema, tableSchema, validateCatalog, type Catalog, type Manifest } from '../contracts.ts';
import { digest, hashFile, quote, tokens } from '../util.ts';
import { preparePlatform } from './platform.ts';

const exportTable = tableSchema.omit({ row_count: true, columns: true }).extend({
  source_table: identifier.optional(),
  columns: z.array(columnSchema.extend({ source: identifier.optional() })).min(1),
  search: z.object({ title: identifier, aliases: z.array(identifier).default([]), text: z.array(identifier).default([]) }).optional(),
});
const specification = z.object({
  release_id: z.string().min(1), key_id: z.string().min(1), notes: z.string().default(''),
  sources: z.record(z.string(), z.string()),
  datasets: z.array(datasetSchema.omit({ tables: true, bindings: true }).extend({
    tables: z.array(exportTable).min(1),
    bindings: z.array(z.object({ context: gameContext, source: z.string() })).min(1),
  })).min(1),
});
type Specification = z.infer<typeof specification>;
type ExportTable = z.infer<typeof exportTable>;

async function archive(path: string, manifestBytes: Buffer, signature: Buffer, objects: Array<{ sha256: string }>, objectRoot: string) {
  const zip = new ZipFile();
  const output = createWriteStream(path, { flags: 'wx' });
  const writing = pipeline(zip.outputStream, output);
  zip.addBuffer(manifestBytes, 'manifest.json'); zip.addBuffer(signature, 'manifest.sig');
  for (const object of objects) zip.addFile(join(objectRoot, object.sha256), `objects/${object.sha256}`);
  zip.end({ forceZip64Format: true, comment: '' });
  await writing;
}
async function putObject(path: string, objects: string) {
  const sha256 = await hashFile(path); const size = (await stat(path)).size;
  await pipeline(createReadStream(path), createWriteStream(join(objects, sha256), { flags: 'w', mode: 0o600 }));
  return { sha256, size };
}
function publishTable(source: DatabaseSync, target: DatabaseSync, table: ExportTable): number {
  const sourceTable = table.source_table ?? table.name;
  const sourceInfo = source.prepare(`PRAGMA table_info(${quote(sourceTable)})`).all();
  for (const column of table.columns) if (!sourceInfo.some(c => c.name === (column.source ?? column.name))) throw new Error(`Source column missing: ${sourceTable}.${column.source ?? column.name}`);
  target.exec(`CREATE TABLE ${quote(table.name)} (${table.columns.map(c => `${quote(c.name)} ${c.type}${table.primary_key.includes(c.name) || !c.nullable ? ' NOT NULL' : ''}`).join(',')}, PRIMARY KEY (${table.primary_key.map(quote).join(',')})) STRICT`);
  const query = source.prepare(`SELECT ${table.columns.map(c => quote(c.source ?? c.name)).join(',')} FROM ${quote(sourceTable)} ORDER BY ${table.primary_key.map(k => quote(table.columns.find(c => c.name === k)?.source ?? k)).join(',')}`);
  query.setReadBigInts(true); query.setReturnArrays(true);
  const insert = target.prepare(`INSERT INTO ${quote(table.name)} VALUES (${table.columns.map(() => '?').join(',')})`);
  let count = 0;
  target.exec('BEGIN');
  try {
    for (const row of query.iterate()) {
      if (!Array.isArray(row)) throw new Error('SQLite array-row support required');
      insert.run(...row); count++;
    }
    target.exec('COMMIT');
  } catch (e) { target.exec('ROLLBACK'); throw e; }
  return count;
}
function makeIndex(database: string, index: string, tables: ExportTable[]) {
  const db = new DatabaseSync(database, { readOnly: true, allowExtension: false });
  const out = new DatabaseSync(index);
  try {
    out.exec(`CREATE TABLE entries(rowid INTEGER PRIMARY KEY,title TEXT NOT NULL,aliases TEXT NOT NULL,body TEXT NOT NULL,tokens TEXT NOT NULL,table_name TEXT NOT NULL,key_json TEXT NOT NULL);
      CREATE VIRTUAL TABLE entries_fts USING fts5(title, aliases, tokens, content='entries', content_rowid='rowid', tokenize='unicode61 remove_diacritics 2');`);
    const insert = out.prepare('INSERT INTO entries(title,aliases,body,tokens,table_name,key_json) VALUES (?,?,?,?,?,?)');
    out.exec('BEGIN');
    for (const table of tables) {
      if (!table.search) continue;
      const fields = [...table.search.text, ...table.search.aliases, table.search.title];
      if (fields.some(f => !table.columns.some(c => c.name === f))) throw new Error(`Search references non-public field: ${table.name}`);
      for (const row of db.prepare(`SELECT * FROM ${quote(table.name)} ORDER BY ${table.primary_key.map(quote).join(',')}`).iterate()) {
        const title = String(row[table.search.title] ?? '');
        const aliases = table.search.aliases.map(f => String(row[f] ?? '')).join('\n');
        const body = table.search.text.map(f => String(row[f] ?? '')).join('\n');
        const key = Object.fromEntries(table.primary_key.map(k => [k, row[k]]));
        insert.run(title, aliases, body, tokens(`${title}\n${aliases}\n${body}`).join(' '), table.name, JSON.stringify(key));
      }
    }
    out.exec("INSERT INTO entries_fts(entries_fts) VALUES ('rebuild'); COMMIT;");
  } finally { out.close(); db.close(); }
}

async function build(configPath: string, output: string) {
  const config = specification.parse(parseYaml(await readFile(configPath, 'utf8')));
  if (config.datasets.some(d => d.sources.some(s => s.license === 'REVIEW_REQUIRED'))) throw new Error('Review and fill source licenses before building a distributable release');
  const releaseDir = join(output, config.release_id);
  try { await stat(releaseDir); throw new Error('Release directory already exists; choose a new release_id'); }
  catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  const staging = join(output, `.staging-${randomUUID()}`); const scratch = join(tmpdir(), `wendao-publish-${randomUUID()}`);
  await mkdir(join(staging, 'objects'), { recursive: true }); await mkdir(scratch, { recursive: true });
  const sourceSnapshots = new Map<string, string>();
  try {
    // Freeze every explicitly selected source once; never discover crawler staging implicitly.
    for (const [name, filename] of Object.entries(config.sources)) {
      const path = resolve(dirname(configPath), filename);
      const db = new DatabaseSync(path, { readOnly: true, allowExtension: false });
      const snapshot = join(scratch, `${digest(name)}.sqlite`);
      try { await backup(db, snapshot); } finally { db.close(); }
      sourceSnapshots.set(name, snapshot);
    }
    const catalog: Catalog = { catalog_format_version: 1, datasets: [] };
    const objectMap = new Map<string, { sha256: string; size: number }>();
    const sourceReport: Array<{ source: string; snapshot_sha256: string }> = [];
    for (const [name, path] of sourceSnapshots) sourceReport.push({ source: name, snapshot_sha256: await hashFile(path) });
    for (const dataset of config.datasets) {
      const bindings = []; const counts: number[][] = [];
      for (const binding of dataset.bindings) {
        const sourcePath = sourceSnapshots.get(binding.source);
        if (!sourcePath) throw new Error(`Unknown source ${binding.source}`);
        const source = new DatabaseSync(sourcePath, { readOnly: true, allowExtension: false });
        const name = digest(dataset.dataset_id + contextKey(binding.context));
        const dest = join(scratch, `${name}.public.sqlite`); const db = new DatabaseSync(dest);
        try { counts.push(dataset.tables.map(t => publishTable(source, db, t))); }
        finally { source.close(); db.close(); }
        const object = await putObject(dest, join(staging, 'objects')); objectMap.set(object.sha256, object);
        let search: string | undefined;
        if (dataset.tables.some(t => t.search)) {
          const index = join(scratch, `${name}.search.sqlite`); makeIndex(dest, index, dataset.tables);
          const object = await putObject(index, join(staging, 'objects')); objectMap.set(object.sha256, object); search = object.sha256;
        }
        bindings.push({ context: binding.context, database: object.sha256, table_counts: Object.fromEntries(dataset.tables.map((t, i) => [t.name, counts.at(-1)?.[i] ?? 0])), ...(search ? { search } : {}) });
      }
      catalog.datasets.push(datasetSchema.parse({ ...dataset, bindings,
        tables: dataset.tables.map((t, i) => ({ ...t, row_count: counts[0]?.[i] ?? 0 })) }));
    }
    // Counts are binding-specific; avoid presenting one realm's count as another's.
    const catalogBytes = JSON.stringify(catalogSchema.parse(catalog));
    const catalogHash = digest(catalogBytes); await writeFile(join(staging, 'objects', catalogHash), catalogBytes);
    objectMap.set(catalogHash, { sha256: catalogHash, size: Buffer.byteLength(catalogBytes) });
    const manifest = manifestSchema.parse({ format_version: 1, release_id: config.release_id,
      created_at: new Date().toISOString(), catalog_object_sha256: catalogHash,
      required_features: ['sql-v1', 'fts-v1'], objects: [...objectMap.values()].sort((a, b) => a.sha256.localeCompare(b.sha256)), notes: config.notes, key_id: config.key_id });
    validateCatalog(catalog, manifest);
    await writeFile(join(staging, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    await writeFile(join(staging, 'build-report.json'), JSON.stringify({ sources: sourceReport, datasets: catalog.datasets.map(d => ({ dataset_id: d.dataset_id, tables: d.tables })), status: 'built-not-signed' }, null, 2));
    await rename(staging, releaseDir);
    console.log(`Built ${releaseDir}; sign to create distributable packs. No network requests were made.`);
  } finally { await rm(scratch, { recursive: true, force: true }); await rm(staging, { recursive: true, force: true }); }
}
async function signRelease(releaseDir: string, keyPath: string, previous?: string) {
  const bytes = await readFile(join(releaseDir, 'manifest.json')); const manifest = manifestSchema.parse(JSON.parse(bytes.toString('utf8')));
  const key = createPrivateKey(await readFile(keyPath));
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('An Ed25519 private key is required');
  for (const object of manifest.objects) {
    const path = join(releaseDir, 'objects', object.sha256);
    if ((await stat(path)).size !== object.size || await hashFile(path) !== object.sha256) throw new Error('Release object changed before signing');
  }
  const signature = sign(null, bytes, key);
  await archive(join(releaseDir, `${manifest.release_id}.full.wdpack`), bytes, signature, manifest.objects, join(releaseDir, 'objects'));
  if (previous) {
    const old = manifestSchema.parse(JSON.parse(await readFile(join(previous, 'manifest.json'), 'utf8')));
    const hashes = new Set(old.objects.map(o => o.sha256));
    await archive(join(releaseDir, `${manifest.release_id}.update.wdpack`), bytes, signature, manifest.objects.filter(o => !hashes.has(o.sha256)), join(releaseDir, 'objects'));
    await writeFile(join(releaseDir, 'changes.json'), JSON.stringify({ previous: old.release_id, current: manifest.release_id, changed_objects: manifest.objects.filter(o => !hashes.has(o.sha256)) }, null, 2));
  }
  console.log(`Signed ${manifest.release_id}; upload the .wdpack files and release notes to your chosen drive.`);
}
const [command, ...args] = process.argv.slice(2);
const flags = new Map<string, string>();
for (let i = 0; i < args.length; i += 2) { if (!args[i]?.startsWith('--') || !args[i + 1]) throw new Error('Expected --option value'); flags.set(args[i]!, args[i + 1]!); }
function required(name: string): string { const value = flags.get(name); if (!value) throw new Error(`Missing ${name}`); return resolve(value); }
async function main() {
  if (command === 'prepare-platform') {
    const release = flags.get('--release-id'); const key = flags.get('--key-id');
    if (!release || !key) throw new Error('prepare-platform requires --release-id and --key-id');
    const context = gameContext.parse({ game: 'poe1', realm: flags.get('--realm'), patch: flags.get('--patch'), ...(flags.has('--league') ? { league: flags.get('--league') } : {}) });
    return preparePlatform(required('--platform'), required('--out'), release, key, context);
  }
  if (command === 'build') return build(required('--config'), required('--out'));
  if (command === 'sign') return signRelease(required('--release'), required('--key'), flags.get('--previous') ? resolve(flags.get('--previous')!) : undefined);
  throw new Error('Usage: data:release build --config release.yaml --out releases | sign --release releases/id --key private.pem [--previous releases/old]');
}
main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
