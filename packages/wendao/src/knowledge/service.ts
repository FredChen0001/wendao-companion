import { queryRequest, schemaRequest, searchRequest, type GameContext, type Snapshot } from '../contracts.ts';
import type { Registry } from './registry.ts';
import type { QueryRunner } from './runner.ts';
import { WendaoError } from '../util.ts';

export class KnowledgeService {
  constructor(readonly registry: Registry, private readonly runner: QueryRunner, private readonly context: () => GameContext | undefined) {}
  schema(raw: unknown) {
    const request = schemaRequest.parse(raw);
    const snapshot = this.registry.resolve(request.snapshot_id ? undefined : request.context ?? this.context(), request.snapshot_id);
    const datasets = this.select(snapshot, request.datasets).map(({ dataset: d, binding }) => ({
      dataset_id: d.dataset_id, alias: d.alias, title: d.title, description: d.description,
      contract_version: d.contract_version, sources: d.sources,
      ...(request.datasets ? { tables: d.tables.map(t => ({ ...t, row_count: binding.table_counts[t.name] ?? t.row_count })), examples: d.examples } : { tables: d.tables.map(t => ({ name: t.name, description: t.description })) }),
    }));
    return { ...this.envelope(snapshot), datasets, capabilities: ['select', 'join', 'cte', 'aggregate', 'json', 'fts-v1'],
      schema_text: request.datasets ? datasets.map(d => JSON.stringify(d)).join('\n') : 'Call schema with dataset IDs to discover columns, keys and relationships. Always qualify SQL as alias.table.' };
  }
  async query(raw: unknown, signal: AbortSignal) {
    const request = queryRequest.parse(raw); const snapshot = this.registry.resolve(undefined, request.snapshot_id);
    const selected = this.select(snapshot, request.datasets); const release = this.registry.lease(snapshot);
    const started = performance.now();
    try {
      const result = await this.runner.run({ mode: 'query', datasets: this.paths(selected), query: request }, signal);
      return { ...result, ...this.envelope(snapshot), elapsed_ms: Math.round(performance.now() - started) };
    } finally { release(); }
  }
  async search(raw: unknown, signal: AbortSignal) {
    const request = searchRequest.parse(raw);
    const snapshot = this.registry.resolve(request.snapshot_id ? undefined : this.context(), request.snapshot_id);
    const selected = this.select(snapshot, request.datasets); const release = this.registry.lease(snapshot);
    const items: Array<Record<string, unknown>> = []; const warnings: string[] = [];
    try {
      for (let offset = 0; offset < selected.length; offset += 8) {
        const result = await this.runner.run({ mode: 'search', datasets: this.paths(selected.slice(offset, offset + 8)), q: request.q, limit: request.limit }, signal);
        if (Array.isArray(result.items)) items.push(...result.items);
        if (Array.isArray(result.warnings)) warnings.push(...result.warnings.map(String));
      }
      items.sort((a, b) => Number(b.score) - Number(a.score));
      return { ...this.envelope(snapshot), items: items.slice(0, request.limit), partial: warnings.length > 0, warnings };
    } finally { release(); }
  }
  private select(snapshot: Snapshot, ids?: string[]) {
    if (!ids) return snapshot.datasets;
    const selected = snapshot.datasets.filter(d => ids.includes(d.dataset.dataset_id));
    if (new Set(ids).size !== ids.length || selected.length !== ids.length) throw new WendaoError('DATASET_NOT_INSTALLED', 'One or more requested datasets are unavailable in this context');
    return selected;
  }
  private paths(selected: Snapshot['datasets']) {
    return selected.map(({ dataset, binding }) => ({ dataset, path: this.registry.object(binding.database), searchPath: binding.search ? this.registry.object(binding.search) : undefined }));
  }
  private envelope(snapshot: Snapshot) {
    return { protocol_version: 1, snapshot_id: snapshot.snapshot_id, catalog_revision: snapshot.catalog_revision, release_id: snapshot.release_id, context: snapshot.context };
  }
}
