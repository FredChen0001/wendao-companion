import { z } from 'zod';

export const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
export const identifier = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/);
export const gameContext = z.object({
  game: z.literal('poe1'), realm: z.enum(['international', 'cn']),
  patch: z.string().min(1), league: z.string().min(1).optional(),
}).strict();
export type GameContext = z.infer<typeof gameContext>;
export const sourceSchema = z.object({
  title: z.string(), url: z.string().optional(), version: z.string().optional(),
  collected_at: z.string().optional(), license: z.string().min(1),
});
export const columnSchema = z.object({
  name: identifier, type: z.enum(['TEXT', 'INTEGER', 'REAL', 'BLOB']),
  meaning: z.string().default(''), unit: z.string().optional(),
  nullable: z.boolean().default(true), sample: z.string().optional(),
});
export const relationSchema = z.object({
  fields: z.array(identifier).min(1), target_dataset: z.string().min(1),
  target_table: identifier, target_fields: z.array(identifier).min(1),
  cardinality: z.enum(['one-to-one', 'many-to-one', 'one-to-many']),
});
export const tableSchema = z.object({
  name: identifier, description: z.string().default(''),
  primary_key: z.array(identifier).min(1), columns: z.array(columnSchema).min(1),
  relations: z.array(relationSchema).default([]), row_count: z.number().int().nonnegative(),
});
export const bindingSchema = z.object({
  context: gameContext, database: sha256, search: sha256.optional(),
  table_counts: z.record(identifier, z.number().int().nonnegative()).default({}),
});
export const datasetSchema = z.object({
  dataset_id: z.string().min(1), alias: identifier, title: z.string(),
  description: z.string(), contract_version: z.string(),
  tables: z.array(tableSchema).min(1), bindings: z.array(bindingSchema).min(1),
  sources: z.array(sourceSchema).min(1), examples: z.array(z.string()).default([]),
});
export type Dataset = z.infer<typeof datasetSchema>;
export type Binding = z.infer<typeof bindingSchema>;
export const catalogSchema = z.object({
  catalog_format_version: z.literal(1), datasets: z.array(datasetSchema).min(1),
});
export type Catalog = z.infer<typeof catalogSchema>;
export const manifestSchema = z.object({
  format_version: z.literal(1), release_id: z.string().regex(/^[a-zA-Z0-9._-]{1,120}$/),
  created_at: z.iso.datetime(), catalog_object_sha256: sha256,
  required_features: z.array(z.enum(['sql-v1', 'fts-v1'])),
  objects: z.array(z.object({ sha256, size: z.number().int().nonnegative() })).min(1),
  notes: z.string().default(''), key_id: z.string().min(1),
});
export type Manifest = z.infer<typeof manifestSchema>;
export type Snapshot = {
  snapshot_id: string; release_id: string; catalog_revision: string;
  context: GameContext; datasets: Array<{ dataset: Dataset; binding: Binding }>;
};
export const schemaRequest = z.object({
  datasets: z.array(z.string()).optional(), context: gameContext.optional(),
  snapshot_id: z.string().optional(),
}).strict().refine(v => !(v.context && v.snapshot_id), 'context and snapshot_id are mutually exclusive');
export const queryRequest = z.object({
  snapshot_id: z.string(), datasets: z.array(z.string()).min(1).max(8),
  sql: z.string().min(1).max(20_000),
  params: z.record(z.string(), z.union([z.string(), z.number().finite(), z.null()])).default({}),
  max_rows: z.number().int().min(1).max(200).default(100),
}).strict();
export const searchRequest = z.object({
  q: z.string().trim().min(1).max(2000), datasets: z.array(z.string()).optional(),
  snapshot_id: z.string().optional(), limit: z.number().int().min(1).max(50).default(10),
}).strict();
export type QueryRequest = z.infer<typeof queryRequest>;
export type SearchRequest = z.infer<typeof searchRequest>;

/** Stable identity uses exact context values; locales never identify a realm. */
export function contextKey(context: GameContext): string {
  return JSON.stringify([context.game, context.realm, context.patch, context.league ?? null]);
}

/** Reject ambiguous metadata before either schema rendering or SQL execution. */
export function validateCatalog(catalog: Catalog, manifest: Manifest): void {
  const hashes = new Set(manifest.objects.map(o => o.sha256));
  const ids = new Set<string>(); const aliases = new Set<string>();
  for (const d of catalog.datasets) {
    if (ids.has(d.dataset_id) || aliases.has(d.alias.toLowerCase()) || ['main', 'temp'].includes(d.alias.toLowerCase())) throw new Error('Duplicate dataset or reserved SQL alias');
    ids.add(d.dataset_id); aliases.add(d.alias.toLowerCase());
    const tables = new Set<string>();
    for (const t of d.tables) {
      const names = new Set(t.columns.map(c => c.name.toLowerCase()));
      if (tables.has(t.name.toLowerCase()) || names.size !== t.columns.length || t.primary_key.some(k => !t.columns.some(c => c.name === k))) throw new Error(`Invalid columns or primary key: ${d.alias}.${t.name}`);
      tables.add(t.name.toLowerCase());
    }
    const contexts = new Set<string>();
    for (const b of d.bindings) {
      const key = contextKey(b.context);
      if (contexts.has(key) || !hashes.has(b.database) || (b.search && !hashes.has(b.search))) throw new Error(`Invalid binding: ${d.dataset_id}`);
      contexts.add(key);
    }
  }
  for (const d of catalog.datasets) for (const t of d.tables) for (const r of t.relations) {
    const target = catalog.datasets.find(v => v.dataset_id === r.target_dataset)?.tables.find(v => v.name === r.target_table);
    if (!target || r.fields.length !== r.target_fields.length || r.fields.some(f => !t.columns.some(c => c.name === f)) || r.target_fields.some(f => !target.columns.some(c => c.name === f))) throw new Error(`Invalid relation: ${d.dataset_id}.${t.name}`);
  }
}
