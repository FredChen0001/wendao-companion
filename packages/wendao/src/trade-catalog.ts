import { readFile } from "node:fs/promises";

export const tradeHosts = {
  cn: "poe.game.qq.com",
  international: "www.pathofexile.com",
} as const;
export type TradeRealm = keyof typeof tradeHosts;
type Option = { id: string | null; text: string };
type FieldRow = {
  id: string;
  text?: string;
  minMax?: boolean;
  input?: object;
  option?: { options?: Option[]; knownItem?: Record<string, boolean> };
};
type FieldGroup = { id: string; filters: FieldRow[] };
type StatRow = {
  id: string;
  text: string;
  option?: { options: { id: number | string; text: string }[] };
};
type Group<T> = { id: string; entries: T[] };
type Item = {
  name?: string;
  type: string;
  text?: string;
  disc?: string;
  flags?: { unique?: boolean };
};
export type Field = {
  group: string;
  field: string;
  label: string;
  altLabel?: string;
  range: boolean;
  input: boolean;
  options?: (Option & { altText?: string })[];
  knownItem?: Record<string, boolean>;
};
export type Stat = {
  id: string;
  texts: string[];
  options?: { id: number | string; text: string }[];
};
type ItemQuery = {
  name?: string | { option: string; discriminator: string };
  type: string | { option: string; discriminator: string };
};
export type ItemChoice = {
  label: string;
  query: ItemQuery;
  group: string;
  unique: boolean;
};
export type Catalog = {
  items: ItemChoice[];
  stats: Map<string, Stat>;
  fields: Map<string, Field>;
  generated_at: string;
};
const base = new URL("./trade-data/", import.meta.url);
async function json<T>(name: string): Promise<T> {
  return JSON.parse(await readFile(new URL(name, base), "utf8"));
}
export async function tradeManifestDate() {
  const manifest = await json<{ schema: number; generated_at: string }>(
    "manifest.json",
  );
  if (
    manifest.schema !== 2 ||
    !Number.isFinite(Date.parse(manifest.generated_at))
  )
    throw Error("交易数据清单版本或日期无效");
  return manifest.generated_at;
}
async function readCatalog(realm: TradeRealm): Promise<Catalog> {
  const lang = realm === "cn" ? "cn" : "intl",
    other = lang === "cn" ? "intl" : "cn";
  const [generated_at, items, stats, otherStats, fields, otherFields] =
    await Promise.all([
      tradeManifestDate(),
      json<{ result: Group<Item>[] }>("items_" + lang + ".json"),
      json<{ result: Group<StatRow>[] }>("stats_" + lang + ".json"),
      json<{ result: Group<StatRow>[] }>("stats_" + other + ".json"),
      json<{ result: FieldGroup[] }>("filters_" + lang + ".json"),
      json<{ result: FieldGroup[] }>("filters_" + other + ".json"),
    ]);
  const statMap = new Map<string, Stat>();
  for (const g of stats.result)
    for (const row of g.entries) {
      const stat = statMap.get(row.id) ?? {
        id: row.id,
        texts: [],
        options: row.option?.options,
      };
      if (!stat.texts.includes(row.text)) stat.texts.push(row.text);
      statMap.set(row.id, stat);
    }
  for (const g of otherStats.result)
    for (const row of g.entries) {
      const stat = statMap.get(row.id);
      if (stat && !stat.texts.includes(row.text)) stat.texts.push(row.text);
    }
  const fieldMap = new Map<string, Field>();
  for (const group of fields.result) {
    const alt = otherFields.result.find((g) => g.id === group.id);
    for (const f of group.filters) {
      const pair = alt?.filters.find((v) => v.id === f.id);
      fieldMap.set(group.id + "." + f.id, {
        group: group.id,
        field: f.id,
        label: f.text ?? f.id,
        altLabel: pair?.text,
        range: !!f.minMax,
        input: !!f.input,
        knownItem: f.option?.knownItem,
        options: f.option?.options?.map((o) => ({
          ...o,
          altText: pair?.option?.options?.find((v) => v.id === o.id)?.text,
        })),
      });
    }
  }
  const choices = new Map<string, ItemChoice>();
  for (const group of items.result)
    for (const i of group.entries) {
      const label = (i.disc && i.text) || i.name || i.type;
      const qualified = (value: string) =>
        i.disc ? { option: value, discriminator: i.disc } : value;
      const query: ItemQuery = i.name
        ? { name: qualified(i.name), type: i.type }
        : { type: qualified(i.type) };
      choices.set(JSON.stringify([label, query]), {
        label,
        query,
        group: group.id,
        unique: i.flags?.unique === true,
      });
      // Named items also establish that their base is searchable by itself.
      if (i.name) {
        const baseQuery = { type: i.type };
        choices.set(JSON.stringify([i.type, baseQuery]), {
          label: i.type,
          query: baseQuery,
          group: group.id,
          unique: false,
        });
      }
    }
  return {
    items: [...choices.values()],
    stats: statMap,
    fields: fieldMap,
    generated_at,
  };
}
const cache = new Map<TradeRealm, Promise<Catalog>>();
export function loadCatalog(realm: TradeRealm) {
  let pending = cache.get(realm);
  if (!pending) {
    pending = readCatalog(realm).catch((err) => {
      cache.delete(realm);
      throw err;
    });
    cache.set(realm, pending);
  }
  return pending;
}
export function freshness(date: string) {
  return {
    generated_at: date,
    ...(Date.now() - Date.parse(date) > 30 * 86400_000
      ? { warning: "交易目录已超过 30 天，部分筛选条件可能与当前市集不一致。" }
      : {}),
  };
}

const fold = (s: string) => s.toLowerCase();
export function itemMatches(items: ItemChoice[], text: string) {
  const needle = fold(text);
  return items.filter((i) =>
    [i.label, i.query.name, i.query.type].some(
      (s) => typeof s === "string" && fold(s).includes(needle),
    ),
  );
}
export function lookup(c: Catalog, text: string, path?: string) {
  if (path) {
    const field = c.fields.get(path);
    if (!field)
      throw Error(
        "未知交易筛选字段。可用字段：" + [...c.fields.keys()].join(", "),
      );
    return { fields: [field] };
  }
  if (!text) throw Error("lookup 需要 item 关键词或 field 路径");
  const needle = fold(text);
  const items = itemMatches(c.items, text)
    .sort(
      (a, b) =>
        Number(fold(b.label) === needle) - Number(fold(a.label) === needle),
    )
    .slice(0, 30);
  const stats = [...c.stats.values()]
    .filter((s) => [s.id, ...s.texts].some((v) => fold(v).includes(needle)))
    .slice(0, 30);
  const fields = [...c.fields.values()]
    .flatMap((f) => {
      if (
        [f.group + "." + f.field, f.label, f.altLabel].some(
          (v) => v && fold(v).includes(needle),
        )
      )
        return [f];
      const options = f.options?.filter((o) =>
        [o.id, o.text, o.altText].some((v) => v && fold(v).includes(needle)),
      );
      return options?.length ? [{ ...f, options }] : [];
    })
    .slice(0, 12);
  return {
    items: items.map((i) => i.label),
    item_candidates: items,
    stats: stats.map((s) => [s.id, ...s.texts].join(" ")),
    stat_options: stats
      .filter((s) => s.options)
      .map((s) => ({ id: s.id, options: s.options })),
    fields,
  };
}
export function descriptionCandidates(c: Catalog, description: string) {
  const q = fold(description);
  const terms = new Set(q.match(/[a-z0-9_.]+/g) ?? []);
  for (const [word] of q.matchAll(/\p{Script=Han}+/gu)) {
    if (word.length === 1) terms.add(word);
    for (let n = 0; n + 1 < word.length; n++) terms.add(word.slice(n, n + 2));
  }
  function score(s: string) {
    const v = fold(s);
    if (v && q.includes(v)) return 50 + v.length;
    let sum = 0;
    for (const t of terms) if (v.includes(t)) sum += t.length;
    return sum;
  }
  const names = [
    ...new Set(c.items.map((i) => i.label).filter((n) => q.includes(fold(n)))),
  ]
    .sort((a, b) => b.length - a.length)
    .slice(0, 30);
  const stats = [...c.stats.values()]
    .map((s) => ({ s, score: Math.max(score(s.id), ...s.texts.map(score)) }))
    .filter((v) => v.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 100)
    .map(({ s }) => ({
      id: s.id,
      text: s.texts.join(" / "),
      options: s.options
        ?.slice()
        .sort((a, b) => score(b.text) - score(a.text))
        .slice(0, 12),
    }));
  const fields = [...c.fields.values()]
    .map((f) => {
      const entries = (f.options ?? [])
        .map((o) => ({
          o,
          rank: Math.max(
            score(o.text),
            score(o.altText ?? ""),
            score(o.id ?? ""),
          ),
        }))
        .sort((a, b) => b.rank - a.rank);
      const fixed = f.group === "status_filters" || f.group === "type_filters";
      const rank = Math.max(
        score(f.label),
        score(f.altLabel ?? ""),
        score(f.field),
        entries[0]?.rank ?? 0,
      );
      const options = entries
        .filter((e) => e.rank > 0 || (fixed && entries.length <= 10))
        .slice(0, 16)
        .map((e) => e.o);
      return {
        rank,
        fixed,
        field: {
          group: f.group,
          field: f.field,
          label: f.label,
          altLabel: f.altLabel,
          range: f.range,
          input: f.input,
          knownItem: !!f.knownItem,
          options,
        },
      };
    })
    .filter((v) => v.fixed || v.rank > 0)
    .sort((a, b) => Number(b.fixed) - Number(a.fixed) || b.rank - a.rank)
    .slice(0, 20)
    .map((v) => v.field);
  return { names, stats, fields };
}
