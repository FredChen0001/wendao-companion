import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { gameContext, type GameContext } from '../contracts.ts';
import { WendaoError } from '../util.ts';

export const playerRequest = z.discriminatedUnion('action', [
  z.object({ action: z.literal('list') }),
  z.object({ action: z.literal('create'), name: z.string().min(1).max(100), context: gameContext }),
  z.object({ action: z.literal('select'), character_id: z.string() }),
  z.object({ action: z.literal('snapshot'), character_id: z.string(), data: z.record(z.string(), z.json()), source: z.enum(['user', 'clipboard', 'pob', 'vision']), evidence: z.string().max(24000).optional() }),
  z.object({ action: z.literal('history'), character_id: z.string(), before: z.string().optional(), limit: z.number().int().min(1).max(100).default(30) }),
  z.object({ action: z.literal('diff'), before_id: z.string(), after_id: z.string() }),
  z.object({ action: z.literal('forget'), character_id: z.string(), confirm: z.literal(true) }),
]);

/** Player-owned SQLite is never attached to the public knowledge SQL service. */
export class PlayerStore {
  readonly db: DatabaseSync;
  constructor(readonly root: string, retentionDays: number) {
    mkdirSync(root, { recursive: true });
    this.db = new DatabaseSync(join(root, 'history.sqlite'));
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS characters(id TEXT PRIMARY KEY,name TEXT NOT NULL,context TEXT NOT NULL,created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS preferences(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS snapshots(id TEXT PRIMARY KEY,character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,created_at TEXT NOT NULL,source TEXT NOT NULL,data TEXT NOT NULL,evidence TEXT);
      CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,character_id TEXT REFERENCES characters(id) ON DELETE CASCADE,created_at TEXT NOT NULL,kind TEXT NOT NULL,data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS events_character_time ON events(character_id,created_at);
      CREATE INDEX IF NOT EXISTS snapshots_character_time ON snapshots(character_id,created_at);`);
    this.db.prepare('DELETE FROM events WHERE created_at < ?').run(new Date(Date.now() - retentionDays * 86_400_000).toISOString());
  }
  preference(key: string): string | undefined { return this.db.prepare('SELECT value FROM preferences WHERE key=?').get(key)?.value as string | undefined; }
  setPreference(key: string, value: string): void { this.db.prepare('INSERT INTO preferences VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, value); }
  current() {
    const id = this.preference('character');
    return id ? this.db.prepare('SELECT * FROM characters WHERE id=?').get(id) : undefined;
  }
  context(): GameContext | undefined { const current = this.current(); return current ? gameContext.parse(JSON.parse(String(current.context))) : undefined; }
  event(kind: string, data: unknown, characterId = this.current()?.id as string | undefined) {
    const id = randomUUID();
    this.db.prepare('INSERT INTO events VALUES (?,?,?,?,?)').run(id, characterId ?? null, new Date().toISOString(), kind, JSON.stringify(data));
    return id;
  }
  run(raw: unknown) {
    const request = playerRequest.parse(raw);
    if (request.action === 'list') return { selected: this.current() ?? null, characters: this.db.prepare('SELECT * FROM characters ORDER BY created_at DESC').all() };
    if (request.action === 'create') {
      const id = randomUUID(); this.db.prepare('INSERT INTO characters VALUES (?,?,?,?)').run(id, request.name, JSON.stringify(request.context), new Date().toISOString());
      this.setPreference('character', id); return { character_id: id, context: request.context };
    }
    if (request.action === 'diff') {
      const before = this.db.prepare('SELECT * FROM snapshots WHERE id=?').get(request.before_id);
      const after = this.db.prepare('SELECT * FROM snapshots WHERE id=?').get(request.after_id);
      if (!before || !after || before.character_id !== after.character_id) throw new WendaoError('QUERY_INVALID', 'Snapshots must exist and belong to the same character');
      const a = z.record(z.string(), z.json()).parse(JSON.parse(String(before.data)));
      const b = z.record(z.string(), z.json()).parse(JSON.parse(String(after.data)));
      const changes = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map(field => ({ field, before: a[field] ?? null, after: b[field] ?? null }));
      return { before_id: request.before_id, after_id: request.after_id, changes, note: 'Recorded observations; no DPS calculation or inferred missing fields.' };
    }
    if (!this.db.prepare('SELECT id FROM characters WHERE id=?').get(request.character_id)) throw new WendaoError('QUERY_INVALID', 'Unknown character');
    if (request.action === 'select') { this.setPreference('character', request.character_id); return { selected: this.current() }; }
    if (request.action === 'snapshot') {
      const data = JSON.stringify(request.data);
      if (Buffer.byteLength(data) > 1024 * 1024) throw new WendaoError('QUERY_INVALID', 'Snapshot exceeds 1 MiB');
      const id = randomUUID(); this.db.prepare('INSERT INTO snapshots VALUES (?,?,?,?,?,?)').run(id, request.character_id, new Date().toISOString(), request.source, data, request.evidence ?? null);
      this.event('snapshot', { snapshot_id: id, source: request.source }, request.character_id); return { snapshot_id: id };
    }
    if (request.action === 'history') {
      const time = request.before ?? new Date().toISOString();
      return { snapshots: this.db.prepare('SELECT id,created_at,source FROM snapshots WHERE character_id=? AND created_at<? ORDER BY created_at DESC LIMIT ?').all(request.character_id, time, request.limit),
        events: this.db.prepare('SELECT * FROM events WHERE character_id=? AND created_at<? ORDER BY created_at DESC LIMIT ?').all(request.character_id, time, request.limit) };
    }
    this.db.prepare('DELETE FROM characters WHERE id=?').run(request.character_id);
    if (this.preference('character') === request.character_id) this.db.prepare("DELETE FROM preferences WHERE key='character'").run();
    return { deleted: request.character_id, dsh_session_attachments_unchanged: true };
  }
  close() { this.db.close(); }
}
