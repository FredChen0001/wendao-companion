import { DatabaseSync } from 'node:sqlite';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { parse, stringify } from 'yaml';
import { z } from 'zod';
import { quote } from '../util.ts';
import { gameContext, identifier, type GameContext } from '../contracts.ts';

const dictionary = z.object({ datasets: z.array(z.object({
  dataset_id: z.string(), alias: identifier, enabled: z.boolean().default(true), description: z.string().default(''),
  tables: z.array(z.object({ name: identifier, exposed: z.boolean().default(true), description: z.string().default(''),
    columns: z.array(z.object({ name: identifier, meaning: z.string().default(''), sample: z.union([z.string(), z.number(), z.boolean()]).optional() })),
  })),
})) });

/** Convert the existing reviewed dictionary to a release spec; never reads admin databases. */
export async function preparePlatform(platform: string, output: string, releaseId: string, keyId: string, context: GameContext) {
  gameContext.parse(context);
  const root = resolve(platform); const destination = resolve(output);
  const source = dictionary.parse(parse(await readFile(join(root, 'docs', 'data-dictionary.yaml'), 'utf8')));
  const sources: Record<string, string> = {}; const datasets: Array<Record<string, unknown>> = [];
  for (const dataset of source.datasets.filter(d => d.enabled)) {
    if (!/^[a-zA-Z0-9._-]+$/.test(dataset.dataset_id)) throw new Error('Unsupported dataset path');
    const base = join(root, 'var', 'data', 'releases', dataset.dataset_id);
    let dbPath = join(base, 'v0.1', 'data.db');
    for (const pointer of [join(base, 'current_version'), join(base, 'v0.1', 'current_version')]) {
      let version: string;
      try { version = (await readFile(pointer, 'utf8')).trim(); }
      catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') continue; throw e; }
      if (!/^[a-zA-Z0-9._-]+$/.test(version)) throw new Error(`Invalid version pointer for ${dataset.dataset_id}`);
      const candidate = join(dirname(pointer), 'versions', version, 'data.db');
      await stat(candidate); dbPath = candidate; break;
    }
    await stat(dbPath);
    const db = new DatabaseSync(dbPath, { readOnly: true, allowExtension: false });
    const tables: Array<Record<string, unknown>> = [];
    try {
      for (const table of dataset.tables.filter(t => t.exposed)) {
        const actual = db.prepare(`PRAGMA table_info(${quote(table.name)})`).all();
        const key = actual.filter(c => Number(c.pk) > 0).sort((a, b) => Number(a.pk) - Number(b.pk)).map(c => String(c.name));
        if (!key.length || key.some(k => !table.columns.some(c => c.name === k))) throw new Error(`${dataset.alias}.${table.name} needs a complete public primary key; review the dictionary instead of exposing hidden keys automatically`);
        const columns = table.columns.map(c => {
          const found = actual.find(a => a.name === c.name);
          if (!found) throw new Error(`Unknown public column ${table.name}.${c.name}`);
          let type = String(found.type).toUpperCase();
          if (type.includes('INT')) type = 'INTEGER';
          else if (/REAL|FLOA|DOUB/.test(type)) type = 'REAL';
          else if (/CHAR|CLOB|TEXT/.test(type)) type = 'TEXT';
          else if (type === '') type = 'BLOB';
          if (!['TEXT', 'INTEGER', 'REAL', 'BLOB'].includes(type)) throw new Error(`Review SQLite affinity ${type} for ${table.name}.${c.name}`);
          return { name: c.name, type, meaning: c.meaning, nullable: !Number(found.notnull), ...(c.sample !== undefined ? { sample: String(c.sample) } : {}) };
        });
        const title = ['name', 'title', 'display_name', 'name_en'].find(n => columns.some(c => c.name === n));
        tables.push({ name: table.name, description: table.description, primary_key: key, columns,
          ...(title ? { search: { title, text: columns.filter(c => c.type === 'TEXT').map(c => c.name), aliases: [] } } : {}) });
      }
    } finally { db.close(); }
    if (!tables.length) continue;
    sources[dataset.alias] = relative(dirname(destination), dbPath).replaceAll('\\', '/');
    datasets.push({ dataset_id: dataset.dataset_id, alias: dataset.alias, title: dataset.dataset_id,
      description: dataset.description, contract_version: '1.0.0',
      sources: [{ title: dataset.dataset_id, license: 'REVIEW_REQUIRED' }],
      bindings: [{ context, source: dataset.alias }], tables, examples: [] });
  }
  await writeFile(destination, stringify({ release_id: releaseId, key_id: keyId,
    notes: 'Review source licenses, game coverage and generated public field projections before building.', sources, datasets }), { flag: 'wx' });
  console.log(`Prepared ${destination}. Confirm actual realm/patch coverage and replace REVIEW_REQUIRED licenses before publishing.`);
}
