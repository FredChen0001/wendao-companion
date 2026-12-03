import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { catalogSchema, manifestSchema, validateCatalog, contextKey, gameContext, type Manifest, type Catalog, type GameContext, type Snapshot } from '../contracts.ts';
import { z } from 'zod';
import { digest, WendaoError } from '../util.ts';

/** One transaction selects the active immutable release; private player storage is separate. */
export class Registry {
  readonly db: DatabaseSync;
  private readonly snapshots = new Map<string, Snapshot>();
  private readonly leases = new Map<string, number>();
  constructor(readonly root: string) {
    mkdirSync(join(root, 'objects'), { recursive: true });
    mkdirSync(join(root, 'staging'), { recursive: true });
    this.db = new DatabaseSync(join(root, 'registry.sqlite'));
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS releases (id TEXT PRIMARY KEY, manifest TEXT NOT NULL, installed_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS activations (seq INTEGER PRIMARY KEY AUTOINCREMENT, release_id TEXT NOT NULL, activated_at TEXT NOT NULL);`);
  }
  object(hash: string): string { return join(this.root, 'objects', hash); }
  activeId(): string | undefined {
    return this.db.prepare("SELECT value FROM state WHERE key='active'").get()?.value as string | undefined;
  }
  list() {
    return { active_release_id: this.activeId() ?? null, releases: this.db.prepare('SELECT id, installed_at FROM releases ORDER BY installed_at DESC').all() };
  }
  manifest(id: string): Manifest {
    const value = this.db.prepare('SELECT manifest FROM releases WHERE id=?').get(id)?.manifest;
    if (typeof value !== 'string') throw new WendaoError('SNAPSHOT_UNAVAILABLE', `Release not installed: ${id}`);
    return manifestSchema.parse(JSON.parse(value));
  }
  catalog(manifest: Manifest): Catalog {
    const bytes = readFileSync(this.object(manifest.catalog_object_sha256));
    if (digest(bytes) !== manifest.catalog_object_sha256) throw new WendaoError('PACK_INVALID', 'Installed catalog hash mismatch');
    const catalog = catalogSchema.parse(JSON.parse(bytes.toString('utf8')));
    validateCatalog(catalog, manifest);
    return catalog;
  }
  install(manifest: Manifest): void {
    const previous = this.db.prepare('SELECT manifest FROM releases WHERE id=?').get(manifest.release_id)?.manifest;
    const json = JSON.stringify(manifest);
    if (previous && previous !== json) throw new WendaoError('PACK_INVALID', 'An immutable release ID cannot be reused with different content');
    this.db.prepare('INSERT OR IGNORE INTO releases VALUES (?,?,?)').run(manifest.release_id, json, new Date().toISOString());
  }
  activate(id: string): void {
    this.catalog(this.manifest(id));
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.exec("DELETE FROM state WHERE key='portable'");
      this.db.prepare("INSERT INTO state VALUES ('active',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(id);
      this.db.prepare('INSERT INTO activations(release_id, activated_at) VALUES (?,?)').run(id, new Date().toISOString());
      this.db.exec('COMMIT');
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  rollback(): string {
    const current = this.activeId();
    const id = this.db.prepare('SELECT release_id FROM activations WHERE release_id != ? ORDER BY seq DESC LIMIT 1').get(current ?? '')?.release_id;
    if (typeof id !== 'string') throw new WendaoError('SNAPSHOT_UNAVAILABLE', 'No previous release is retained');
    this.activate(id); return id;
  }
  resolve(context?: GameContext, snapshotId?: string): Snapshot {
    if (snapshotId) {
      const saved = this.snapshots.get(snapshotId);
      if (!saved) {
        // Snapshot IDs include the release and encoded context, so they survive Host restarts.
        const parts = snapshotId.split('.');
        if (parts.length !== 3) throw new WendaoError('SNAPSHOT_UNAVAILABLE', 'Invalid snapshot identity');
        const request = z.object({ release: z.string(), context: gameContext }).parse(JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')));
        const resolved = this.createSnapshot(request.release, request.context);
        if (resolved.snapshot_id !== snapshotId) throw new WendaoError('SNAPSHOT_UNAVAILABLE', 'Snapshot content is no longer available');
        return resolved;
      }
      return saved;
    }
    const id = this.activeId();
    if (!id) throw new WendaoError('DATASET_NOT_INSTALLED', 'Import and activate an offline data pack first');
    return this.createSnapshot(id, context);
  }
  private createSnapshot(id: string, requested?: GameContext): Snapshot {
    const manifest = this.manifest(id); const catalog = this.catalog(manifest);
    const contexts = new Map(catalog.datasets.flatMap(d => d.bindings.map(b => [contextKey(b.context), b.context] as const)));
    const context = requested ?? (contexts.size === 1 ? [...contexts.values()][0] : undefined);
    if (!context) throw new WendaoError('CONTEXT_REQUIRED', `Select game context: ${JSON.stringify([...contexts.values()])}`);
    const datasets = catalog.datasets.flatMap(dataset => {
      const binding = dataset.bindings.find(b => contextKey(b.context) === contextKey(context));
      return binding ? [{ dataset, binding }] : [];
    });
    if (!datasets.length) throw new WendaoError('CONTEXT_NOT_COVERED', 'This data pack does not cover the selected context');
    const token = Buffer.from(JSON.stringify({ release: id, context })).toString('base64url');
    const snapshot_id = `wd1.${token}.${digest(JSON.stringify([manifest, contextKey(context)]))}`;
    const snapshot = { snapshot_id, release_id: id, catalog_revision: manifest.catalog_object_sha256, context, datasets };
    this.snapshots.set(snapshot_id, snapshot); return snapshot;
  }
  lease(snapshot: Snapshot): () => void {
    this.leases.set(snapshot.release_id, (this.leases.get(snapshot.release_id) ?? 0) + 1);
    return () => this.leases.set(snapshot.release_id, Math.max(0, (this.leases.get(snapshot.release_id) ?? 1) - 1));
  }
  close(): void { this.db.close(); }
}
