import { DatabaseSync, constants } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { identifier, queryRequest } from '../contracts.ts';
import { quote, tokens, WendaoError } from '../util.ts';
import { singleReadStatement } from './sql.ts';

const workerRequest = z.object({
  mode: z.enum(['query', 'search', 'validate']),
  datasets: z.array(z.object({ dataset: z.object({dataset_id:z.string(), alias:identifier, tables:z.array(z.object({name:identifier,columns:z.array(z.object({name:identifier,type:z.string()}))})), sources:z.array(z.unknown()).default([])}), path: z.string(), searchPath: z.string().optional() })).max(8),
  query: queryRequest.optional(), q: z.string().optional(), limit: z.number().int().min(1).max(50).optional(),
});
type Request = z.infer<typeof workerRequest>;
const functions = new Set(`abs avg char coalesce concat concat_ws count format glob group_concat hex if ifnull iif instr json json_array json_array_length json_each json_extract json_group_array json_group_object json_object json_quote json_tree json_type json_valid julianday length like likelihood likely lower ltrim max min nullif octet_length printf quote random round row_number rank dense_rank percent_rank cume_dist ntile lag lead first_value last_value nth_value replace rtrim sign strftime substr substring sum time timediff total trim typeof unicode unixepoch unlikely upper date datetime zeroblob -> ->>`.split(' '));

function cell(value: unknown, warnings: string[]): unknown {
  if (typeof value === 'bigint') return value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : value.toString();
  if (value instanceof Uint8Array) { warnings.push('BLOB_OMITTED'); return null; }
  if (typeof value === 'string' && Buffer.byteLength(value) > 16_384) { warnings.push('CELL_TRUNCATED'); return [...value].slice(0, 4096).join(''); }
  return value;
}
function query(request: Request) {
  if (!request.query) throw new WendaoError('QUERY_INVALID', 'Missing query');
  const input = request.query; singleReadStatement(input.sql);
  const db = new DatabaseSync(':memory:', { allowExtension: false });
  if (typeof db.setAuthorizer !== 'function') throw new WendaoError('UNSUPPORTED_FEATURE', 'Query runtime requires Node >=24.10 with SQLite authorizer');
  const accessed = new Map<string, Set<string>>();
  try {
    // SQLite allocations are outside V8's heap; this limit belongs to the disposable process.
    db.exec('PRAGMA hard_heap_limit=134217728; PRAGMA temp_store=MEMORY;');
    for (const { dataset, path } of request.datasets) {
      const url = pathToFileURL(path); url.searchParams.set('mode', 'ro'); url.searchParams.set('immutable', '1');
      db.prepare(`ATTACH DATABASE ? AS ${quote(dataset.alias)}`).run(url.href);
    }
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF;');
    db.setAuthorizer((action, arg1, arg2, dbName) => {
      if (action === constants.SQLITE_SELECT || action === constants.SQLITE_RECURSIVE) return constants.SQLITE_OK;
      if (action === constants.SQLITE_FUNCTION) return functions.has((arg2 ?? arg1 ?? '').toLowerCase()) ? constants.SQLITE_OK : constants.SQLITE_DENY;
      if (action === constants.SQLITE_READ) {
        if ((!dbName || dbName === 'main') && ['json_each', 'json_tree'].includes(arg1 ?? '') && ['key', 'value', 'type', 'atom', 'id', 'parent', 'fullkey', 'path', 'json', 'root', ''].includes(arg2 ?? '')) return constants.SQLITE_OK;
        const data = request.datasets.find(d => d.dataset.alias === dbName)?.dataset;
        const table = data?.tables.find(t => t.name === arg1);
        if (!data || !table || (arg2 && !table.columns.some(c => c.name === arg2))) return constants.SQLITE_DENY;
        const seen = accessed.get(data.dataset_id) ?? new Set<string>(); seen.add(table.name); accessed.set(data.dataset_id, seen);
        return constants.SQLITE_OK;
      }
      return constants.SQLITE_DENY;
    });
    const statement = db.prepare(input.sql);
    statement.setReadBigInts(true); statement.setReturnArrays(true); statement.setAllowUnknownNamedParameters(false);
    const columns = statement.columns().map(c => c.name);
    const rows: unknown[][] = []; const warnings: string[] = [];
    let truncated = false; let bytes = Buffer.byteLength(JSON.stringify(columns));
    for (const value of statement.iterate(input.params)) {
      if (rows.length >= input.max_rows) { truncated = true; break; }
      if (!Array.isArray(value)) throw new Error('SQLite array-row support required');
      const row = value.map(v => cell(v, warnings));
      const size = Buffer.byteLength(JSON.stringify(row));
      if (bytes + size > 220_000) { truncated = true; warnings.push('RESULT_BYTES_LIMIT'); break; }
      rows.push(row); bytes += size;
    }
    return { columns, rows, row_count: rows.length, truncated, warnings: [...new Set(warnings)],
      sources: [...accessed].map(([dataset_id, tables]) => ({ dataset_id, tables: [...tables] })) };
  } finally { db.close(); }
}
function search(request: Request) {
  const terms = tokens(request.q ?? '').slice(0, 32);
  if (!terms.length) return { items: [], partial: false, warnings: [] };
  const match = terms.map(t => `"${t.replaceAll('"', '""')}"`).join(' OR ');
  const items: Array<Record<string, unknown>> = []; const warnings: string[] = [];
  for (const { dataset, searchPath } of request.datasets) {
    if (!searchPath) continue;
    let db: DatabaseSync | undefined;
    try {
      db = new DatabaseSync(searchPath, { readOnly: true, allowExtension: false });
      const rows = db.prepare(`SELECT e.title,e.body,e.table_name,e.key_json,e.aliases,bm25(entries_fts) AS rank
        FROM entries_fts JOIN entries e ON e.rowid=entries_fts.rowid
        WHERE entries_fts MATCH ? ORDER BY rank,e.rowid LIMIT ?`).all(match, request.limit ?? 10);
      rows.forEach((row, i) => {
        const exact = String(row.title).toLocaleLowerCase() === request.q?.toLocaleLowerCase();
        const alias = String(row.aliases).split('\n').some(s => s.toLocaleLowerCase() === request.q?.toLocaleLowerCase());
        items.push({ title: row.title, snippet: String(row.body).slice(0, 1200),
          match_type: exact ? 'name' : alias ? 'alias' : 'full_text', score: (exact ? 2 : alias ? 1 : 0) + 1 / (60 + i),
          record: { dataset_id: dataset.dataset_id, alias: dataset.alias, table: row.table_name, key: JSON.parse(String(row.key_json)) }, sources: dataset.sources });
      });
    } catch (e) { warnings.push(`${dataset.dataset_id}: ${e instanceof Error ? e.message : String(e)}`); }
    finally { db?.close(); }
  }
  items.sort((a, b) => Number(b.score) - Number(a.score));
  return { items: items.slice(0, request.limit ?? 10), partial: warnings.length > 0, warnings };
}
function validate(request: Request) {
  for (const { dataset, path, searchPath } of request.datasets) {
    for (const file of [path, ...(searchPath ? [searchPath] : [])]) {
      const db = new DatabaseSync(file, { readOnly: true, allowExtension: false });
      try {
        const result = db.prepare('PRAGMA integrity_check').all();
        if (result.length !== 1 || Object.values(result[0]!)[0] !== 'ok') throw new Error(`Invalid SQLite object for ${dataset.dataset_id}`);
        if (file === path) {
          const tables = db.prepare("SELECT name,type FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'").all();
          if (tables.some(t => t.type === 'view' || t.type === 'trigger')) throw new Error('Publish materialized tables, not views or triggers');
          const actualTables = tables.filter(t => t.type === 'table').map(t => String(t.name));
          if (actualTables.length !== dataset.tables.length || actualTables.some(t => !dataset.tables.some(v => v.name === t))) throw new Error('Database contains undeclared tables');
          for (const table of dataset.tables) {
            const columns = db.prepare(`PRAGMA table_info(${quote(table.name)})`).all();
            if (columns.length !== table.columns.length || columns.some(c => !table.columns.some(v => v.name === c.name && v.type === String(c.type).toUpperCase()))) throw new Error(`Schema mismatch: ${dataset.alias}.${table.name}`);
          }
        } else {
          db.prepare('SELECT title,aliases,body,tokens,table_name,key_json FROM entries LIMIT 0').all();
          db.prepare('SELECT rowid FROM entries_fts WHERE entries_fts MATCH ? LIMIT 0').all('wendao');
        }
      } finally { db.close(); }
    }
  }
  return { valid: true };
}

async function main() {
  let text = '';
  process.stdin.setEncoding('utf8');
  for await (const bytes of process.stdin) {
    text += String(bytes);
    if (Buffer.byteLength(text) > 4 * 1024 * 1024) throw new Error('Worker input too large');
  }
  const input = workerRequest.parse(JSON.parse(text));
  const value = input.mode === 'query' ? query(input) : input.mode === 'search' ? search(input) : validate(input);
  process.stdout.write(JSON.stringify({ ok: true, value }));
}
main().catch(error => {
  process.stdout.write(JSON.stringify({ ok: false, error: { code: error instanceof WendaoError ? error.code : 'wendao/QUERY_INVALID', message: error instanceof Error ? error.message : String(error) } }));
  process.exitCode = 1;
});
