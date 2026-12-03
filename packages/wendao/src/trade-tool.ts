import { z } from "zod";
import type { Context } from "@deepseek-ai/cordis";
import type { Agent } from "@deepseek-ai/dsh-agent";
import type { ObjectJsonSchema } from "@deepseek-ai/dsh-tools";
import type {} from "@deepseek-ai/dsh-subagent";
import {
  descriptionCandidates,
  freshness,
  itemMatches,
  loadCatalog,
  lookup,
  tradeHosts,
  type Catalog,
  type Field,
  type TradeRealm,
} from "./trade-catalog.ts";

const range = {
  min: z.number().finite().optional(),
  max: z.number().finite().optional(),
};
const statFilter = z
  .object({
    id: z.string().min(1),
    ...range,
    option: z.union([z.string(), z.number()]).optional(),
  })
  .strict();
const fieldFilter = z
  .object({
    group: z.string().min(1),
    field: z.string().min(1),
    value: z.union([z.string(), z.number(), z.null()]).optional(),
    ...range,
  })
  .strict();
export const tradeRequest = z
  .object({
    action: z.enum(["leagues", "lookup", "link"]).default("link"),
    realm: z.enum(["cn", "international"]),
    league: z.string().trim().min(1).max(100).optional(),
    item: z.string().trim().min(1).max(250).optional(),
    item_type: z
      .string()
      .trim()
      .min(1)
      .max(250)
      .optional()
      .describe(
        "Exact base type from item_candidates when an item name is ambiguous.",
      ),
    field: z
      .string()
      .max(150)
      .optional()
      .describe(
        "lookup: exact group.field, e.g. type_filters.rarity, to list allowed options.",
      ),
    filters: z
      .array(statFilter)
      .max(30)
      .default([])
      .describe("Stat IDs and bounds."),
    field_filters: z
      .array(fieldFilter)
      .max(30)
      .default([])
      .describe(
        'Market fields; e.g. {group:"type_filters",field:"rarity",value:"uniquefoil"}.',
      ),
    status: z.string().min(1).optional(),
    price_sort: z.enum(["asc", "desc"]).optional(),
    description: z.string().trim().min(1).max(4000).optional(),
  })
  .strict();
type Request = z.infer<typeof tradeRequest>;
const answerSchema = z
  .object({
    item: z.string(),
    filters: z.array(statFilter).max(30),
    field_filters: z.array(fieldFilter).max(30),
    price_sort: z.enum(["asc", "desc"]).optional(),
    unresolved: z.array(z.string()),
  })
  .strict();

// DSH structured output admits oneOf, but not Zod's anyOf, $schema or maxItems.
// Apply the stricter lengths and bounds with answerSchema after delivery.
const answerFormat: ObjectJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["item", "filters", "field_filters", "unresolved"],
  properties: {
    item: { type: "string" },
    price_sort: { type: "string", enum: ["asc", "desc"] },
    unresolved: { type: "array", items: { type: "string" } },
    filters: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id"],
        properties: {
          id: { type: "string" },
          min: { type: "number" },
          max: { type: "number" },
          option: { oneOf: [{ type: "string" }, { type: "number" }] },
        },
      },
    },
    field_filters: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["group", "field"],
        properties: {
          group: { type: "string" },
          field: { type: "string" },
          min: { type: "number" },
          max: { type: "number" },
          value: {
            oneOf: [{ type: "string" }, { type: "number" }, { type: "null" }],
          },
        },
      },
    },
  },
};

async function interpret(
  req: Request,
  c: Catalog,
  agent: Agent | undefined,
  ctx: Context,
  signal: AbortSignal,
) {
  const service = ctx.get("subagents");
  if (!agent || agent.session.header.origin === "subagent" || !service)
    throw Error(
      "自然语言交易条件需要主会话及子任务服务。也可用 lookup 后传显式 filters 和 field_filters。",
    );
  const candidates = descriptionCandidates(c, req.description!);
  const task = await service.startActivation({
    parent: agent,
    provider: "spawn",
    delivery: "caller",
    label: "Trade filters",
    signal,
    maxDepth: 1,
    outputSchema: answerFormat,
    prompt: [
      {
        type: "text",
        text:
          "将描述转换成目标区服的交易条件。只选候选中提供的物品名称、词缀 ID、字段路径和枚举 ID。类别、稀有度、烫金配色及交易状态属于 field_filters，数值词缀属于 filters。至少用 min，至多用 max；枚举用 value，保留 0。只输出需要补充的条件，显式参数已指定的无需重复。要求价格升序或降序时用 price_sort 的 asc 或 desc。没有物品名时 item 为空字符串。无法表达的条件逐条放入 unresolved。不要读文件或访问网络。\n" +
          JSON.stringify({
            realm: req.realm,
            description: req.description,
            explicit: {
              item: req.item,
              item_type: req.item_type,
              status: req.status,
              price_sort: req.price_sort,
              filters: req.filters,
              field_filters: req.field_filters,
            },
            ...candidates,
          }),
      },
    ],
  });
  const cancel = () => {
    void task.dispose().catch(() => undefined);
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    signal.throwIfAborted();
    const answer = answerSchema.parse((await task.result).structured);
    signal.throwIfAborted();
    if (answer.unresolved.length)
      throw Error("需澄清的交易条件：" + answer.unresolved.join("，"));
    if (answer.item && !candidates.names.includes(answer.item))
      throw Error("子任务返回了候选之外的物品名：" + answer.item);
    if (req.item && answer.item && req.item !== answer.item)
      throw Error("描述中的物品与显式 item 冲突");
    for (const f of answer.filters) {
      const candidate = candidates.stats.find((s) => s.id === f.id);
      if (
        !candidate ||
        (f.option !== undefined &&
          !candidate.options?.some((o) => String(o.id) === String(f.option)))
      )
        throw Error("子任务返回了候选之外的词缀或选项：" + f.id);
    }
    for (const f of answer.field_filters) {
      const field = candidates.fields.find(
        (v) => v.group === f.group && v.field === f.field,
      );
      if (!field)
        throw Error("子任务返回了候选之外的字段：" + f.group + "." + f.field);
      if (
        c.fields.get(f.group + "." + f.field)?.options &&
        f.value !== undefined &&
        !field.options.some(
          (o) => o.id === (f.value === null ? null : String(f.value)),
        )
      )
        throw Error("子任务返回了候选之外的枚举值：" + f.value);
    }
    if (
      answer.price_sort &&
      req.price_sort &&
      req.price_sort !== answer.price_sort
    )
      throw Error("描述中的价格排序与显式参数冲突");
    const added = answer.filters.filter((f) => {
      const explicit = req.filters.find(
        (v) => v.id === f.id && v.option === f.option,
      );
      if (!explicit) return true;
      if (explicit.min !== f.min || explicit.max !== f.max)
        throw Error("描述中的词缀范围与显式参数冲突：" + f.id);
      return false;
    });
    return tradeRequest.parse({
      ...req,
      item: req.item || answer.item || undefined,
      price_sort: req.price_sort ?? answer.price_sort,
      filters: [...req.filters, ...added],
      field_filters: [...req.field_filters, ...answer.field_filters],
    });
  } finally {
    signal.removeEventListener("abort", cancel);
    await task.dispose();
  }
}

function checkRange(f: { min?: number; max?: number }) {
  if (f.min !== undefined && f.max !== undefined && f.min > f.max)
    throw Error("min 不能大于 max");
  return {
    ...(f.min !== undefined ? { min: f.min } : {}),
    ...(f.max !== undefined ? { max: f.max } : {}),
  };
}
function option(field: Field, value: string | number | null) {
  const id = value === null ? null : String(value);
  if (!field.options?.some((o) => o.id === id))
    throw Error(
      field.group +
        "." +
        field.field +
        " 的可用值：" +
        JSON.stringify(field.options?.map((o) => ({ id: o.id, text: o.text }))),
    );
  return id;
}

export function buildLink(req: Request, league: string, c: Catalog) {
  const groupFilters: Record<
    string,
    { filters: Record<string, Record<string, unknown>> }
  > = Object.create(null);
  let status = req.status;
  for (const f of req.field_filters) {
    const path = f.group + "." + f.field,
      field = c.fields.get(path);
    if (!field)
      throw Error(
        "未知筛选字段：" +
          path +
          "。可用字段：" +
          [...c.fields.keys()].join(", "),
      );
    const bounds = checkRange(f);
    if (Object.keys(bounds).length && !field.range)
      throw Error(path + " 不接受 min/max");
    const val: Record<string, unknown> = { ...bounds };
    if (f.value !== undefined) {
      if (field.options) {
        const id = option(field, f.value);
        if (path === "status_filters.status") {
          if (status && status !== id) throw Error("重复的 status 条件不一致");
          status = id ?? undefined;
          continue;
        }
        if (id !== null) val.option = id;
      } else if (field.input && typeof f.value === "string" && f.value.trim())
        val.input = f.value;
      else if (
        field.knownItem &&
        typeof f.value === "string" &&
        c.items.some(
          (i) =>
            i.label === f.value &&
            ((field.knownItem?.uniques && i.unique) ||
              (field.knownItem?.cards && i.group === "card") ||
              (field.knownItem?.currency && i.group === "currency")),
        )
      )
        val.option = f.value;
      else throw Error(path + " 的 value 无效；用 lookup 查看字段类型");
    }
    if (!Object.keys(val).length) {
      if (f.value === null && field.options) continue;
      throw Error(path + " 缺少有效的选项或 min/max");
    }
    const group = (groupFilters[f.group] ??= { filters: Object.create(null) });
    if (
      group.filters[f.field] &&
      JSON.stringify(group.filters[f.field]) !== JSON.stringify(val)
    )
      throw Error("同一字段的条件冲突：" + path);
    group.filters[f.field] = val;
  }
  const statusField = c.fields.get("status_filters.status");
  if (!statusField) throw Error("资料缺少 status_filters.status");
  const statusId = option(
    statusField,
    status ?? (req.realm === "cn" ? "securable" : "online"),
  );
  const stats = req.filters.map((f) => {
    const stat = c.stats.get(f.id);
    if (!stat) throw Error("目标区服无此词缀 ID：" + f.id);
    const value: Record<string, unknown> = checkRange(f);
    if (f.option !== undefined) {
      const o = stat.options?.find((x) => String(x.id) === String(f.option));
      if (!o)
        throw Error(
          "词缀选项无效：" + f.id + " " + JSON.stringify(stat.options ?? []),
        );
      value.option = o.id;
    }
    return { id: f.id, value };
  });
  const query: Record<string, unknown> = {
    status: { option: statusId },
    stats: [{ type: "and", filters: stats }],
  };
  if (Object.keys(groupFilters).length) query.filters = groupFilters;
  if (req.item) {
    const exact = c.items.filter(
      (i) =>
        i.label.toLowerCase() === req.item!.toLowerCase() &&
        (!req.item_type ||
          (typeof i.query.type === "string"
            ? i.query.type
            : i.query.type.option) === req.item_type),
    );
    if (exact.length !== 1) {
      const candidates = exact.length ? exact : itemMatches(c.items, req.item);
      return {
        needs_choice: true,
        item: req.item,
        candidates: candidates.slice(0, 30),
        reason: exact.length
          ? "物品名对应多个条目，请明确底材或变体"
          : "没有精确匹配，请选择目标区服的物品名称",
      };
    }
    Object.assign(query, exact[0]!.query);
  }
  if (
    !req.item &&
    !stats.length &&
    !req.field_filters.length &&
    req.status === undefined
  )
    throw Error("请提供物品、词缀或字段筛选条件");
  const sort = { price: req.price_sort ?? "asc" };
  return {
    url:
      "https://" +
      tradeHosts[req.realm] +
      "/trade/search/" +
      encodeURIComponent(league) +
      "?q=" +
      encodeURIComponent(JSON.stringify({ query, sort })),
    query,
    sort,
    league,
  };
}

const leagueSchema = z.object({
  result: z.array(
    z.object({
      id: z.string().min(1),
      text: z.string().min(1),
      realm: z.string(),
    }),
  ),
});
const leagueCache = new Map<
  TradeRealm,
  { expires: number; leagues: { id: string; text: string }[] }
>();
async function tradeLeagues(realm: TradeRealm, signal: AbortSignal) {
  const source = "https://" + tradeHosts[realm] + "/api/trade/data/leagues";
  const saved = leagueCache.get(realm);
  if (saved && saved.expires > Date.now())
    return { realm, source, leagues: saved.leagues };
  const response = await fetch(source, {
    headers: {
      Accept: "application/json",
      "User-Agent": "WendaoCompanion (PoE1 trade league lookup)",
    },
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  });
  if (!response.ok)
    throw Error(
      "读取市集赛季失败：" + source + " (HTTP " + response.status + ")",
    );
  const leagues = leagueSchema
    .parse(await response.json())
    .result.filter((l) => l.realm === "pc")
    .map(({ id, text }) => ({ id, text }));
  if (!leagues.length) throw Error("市集没有返回可用的 PC 赛季：" + source);
  leagueCache.set(realm, { expires: Date.now() + 60_000, leagues });
  return { realm, source, leagues };
}
export async function tradeSearch(
  input: unknown,
  agent: Agent | undefined,
  ctx: Context,
  signal: AbortSignal,
) {
  let req = tradeRequest.parse(input);
  if (req.action === "leagues") return tradeLeagues(req.realm, signal);
  const catalog = await loadCatalog(req.realm);
  const meta = freshness(catalog.generated_at);
  if (req.action === "lookup")
    return { ...lookup(catalog, req.item ?? "", req.field), ...meta };
  const { leagues } = await tradeLeagues(req.realm, signal);
  const wanted = req.league?.toLowerCase();
  const matches = leagues.filter(
    (l) => l.id.toLowerCase() === wanted || l.text.toLowerCase() === wanted,
  );
  if (matches.length !== 1)
    throw Error(
      "请选择市集返回的赛季 ID：" + leagues.map((l) => l.id).join("、"),
    );
  if (req.description) req = await interpret(req, catalog, agent, ctx, signal);
  return { ...buildLink(req, matches[0]!.id, catalog), ...meta };
}
