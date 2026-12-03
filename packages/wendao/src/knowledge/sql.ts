import { WendaoError } from '../util.ts';

/** Lex only statement boundaries; SQLite parses syntax and authorizes operations. */
export function singleReadStatement(sql: string): string {
  let mode: 'plain' | 'single' | 'double' | 'backtick' | 'bracket' | 'line' | 'block' = 'plain';
  let ended = false; let first = ''; let firstDone = false;
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i]!; const next = sql[i + 1];
    if (mode === 'line') { if (c === '\n') mode = 'plain'; continue; }
    if (mode === 'block') { if (c === '*' && next === '/') { mode = 'plain'; i++; } continue; }
    if (mode !== 'plain') {
      const end = mode === 'single' ? "'" : mode === 'double' ? '"' : mode === 'backtick' ? '`' : ']';
      if (c === end) {
        if (next === end && mode !== 'bracket') i++; else mode = 'plain';
      }
      continue;
    }
    if (c === '-' && next === '-') { mode = 'line'; i++; continue; }
    if (c === '/' && next === '*') { mode = 'block'; i++; continue; }
    if (/\s/.test(c)) { if (first) firstDone = true; continue; }
    if (ended) throw new WendaoError('QUERY_INVALID', 'Exactly one SQL statement is accepted');
    if (!firstDone && /[a-z]/i.test(c)) first += c;
    else firstDone = true;
    if (c === ';') ended = true;
    else if (c === "'") mode = 'single';
    else if (c === '"') mode = 'double';
    else if (c === '`') mode = 'backtick';
    else if (c === '[') mode = 'bracket';
  }
  if (!['SELECT', 'WITH'].includes(first.toUpperCase()) || !['plain', 'line'].includes(mode)) throw new WendaoError('QUERY_INVALID', 'Expected one complete SELECT or WITH statement');
  return sql;
}
