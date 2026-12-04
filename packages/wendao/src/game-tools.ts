import { z } from "zod";
import { readFile, realpath } from "node:fs/promises";
import { resolve, dirname, relative, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { tradeRequest, tradeSearch } from "./trade-tool.ts";
import type { Context } from "@deepseek-ai/cordis";
import type { ToolRunContext } from "@deepseek-ai/dsh-tools";
import type { Updates } from "./knowledge/updates.ts";
import type { PortableLibrary } from "./knowledge/portable.ts";
import type { KnowledgeService } from "./knowledge/service.ts";
import { queryRequest } from "./contracts.ts";

import { runtimeReceipt } from './local-upgrade.ts';

const slot = z.number().int().min(1).max(5).default(1);
const number = z.number().int().positive();
const mutation = { slot, revision: z.string().optional(), include_details: z.boolean().optional() };
const chatEditResult = " This edit and undo are chat-only actions. Finish by reporting the change and its calculated result. Discuss undo only if asked.";
const gem = {
  gem_name: z.string().min(1),
  level: z.number().int().min(1).max(40).optional(),
  quality: z.number().int().min(0).max(100).optional(),
};
export const gameRules = {
  wiki_search: [
    "Search the local Wiki, documents and reviewed Findings by literal keyword. The corpus is primarily English. Extract one English entry name, keyword or short phrase from the user's question. If a Chinese term's English name is uncertain, look it up with translation_tool (target=en). Search matches the entire text as one case-insensitive substring in the title or body. Results rank exact titles first, then partial titles, then body matches. Fetch the matched reference for evidence; related pages are supplementary.",
    z.object({
      action: z.enum(["search", "fetch"]).default("search"),
      text: z.string().trim().min(1).max(2000).describe(
        "For search, supply one literal keyword or phrase, preferably in English (e.g. Lightning Arrow for 闪电箭). For fetch, copy the ref from a search result exactly.",
      ),
      offset: z.number().int().nonnegative().default(0),
      limit: z.number().int().min(1).max(50).default(10),
    }),
  ],
  db_query: [
    "Query local game facts such as gems, items and modifiers. Inspect schema first, then use read-only SQL on alias.table within one snapshot. Cite units, record identifiers and coverage. For community character discovery, browse poe.ninja PoE1 Builds. Query local builds only when the user explicitly requests historical local samples.",
    z.object({
      action: z.enum(["schema", "query"]).default("schema"),
      datasets: z.array(z.string()).optional(),
      sql: z.string().optional(),
      params: queryRequest.shape.params.optional(),
      snapshot_id: z.string().optional(),
      max_rows: queryRequest.shape.max_rows.optional(),
    }),
  ],
  translation_tool: [
    "Match English/Chinese terms and numeric modifier templates using the mounted dictionary. For display labels, pass an array of terms or modifier lines and a target language (zh or en). Preserve variants and numbers.",
    z.object({
      text: z.union([z.string().min(1).max(4000), z.array(z.string().min(1).max(2000)).min(1).max(512)]),
      target: z.enum(["zh", "en"]).optional(),
    }),
  ],
  economy_price_tool: [
    "Look up international PoE1 prices. Omit league for the current softcore challenge league. Supply an exact league only when the user specifies one, including Standard or Hardcore. Quote the returned league, units, source and age; show the current challenge league first in comparisons.",
    z.object({
      query: z.string().min(1).max(200),
      league: z.string().trim().min(1).max(80).optional(),
      mode: z.enum(["auto", "exchange", "items"]).default("auto"),
    }),
  ],
  trade_search_tool: [
    "Query official PC leagues with leagues. Use lookup with item keywords to discover realm-specific item names, stat IDs and fields, or with field=group.field to get allowed options (including type_filters.rarity). For link supply the returned league ID, stat filters and/or field_filters. Use status only when requested. Description delegates bounded candidates to a subagent. For actual listing prices, open the returned URL using the current session’s visible browser and read the matching listing, amount and currency. At a login or verification page, let the user sign in in that window and re-read the results. Check wendao_status and the actual session tools before diagnosing a missing provider. A link alone does not verify listings.",
    tradeRequest,
  ],
  build_read_tool: [
    "Read calculated metrics or import a complete PoE1 PoB share code into a slot. The panel offers import on empty slots. Replacing an occupied build and undoing an edit are chat-only actions. can_undo means the slot has a previous revision available through this chat tool. When the player requests undo, call action=undo with the slot and its current revision. Preserve all jewels, seeds and passive allocations. On failure, report the engine error and keep the current slot. For Timeless Jewel errors, inspect wendao_status and retry the original code once the cause is fixed. Use export to return the active revision’s share code or export_code to copy it to the Windows clipboard.",
    z.object({
      ...mutation,
      action: z.enum(["list", "read", "import", "delete", "undo", "export", "export_code"]).default("read")
        .describe("Use list for the five-slot overview with saved summaries; read calculates one slot."),
      code: z.string().trim().min(1).max(1000000).optional().describe("Complete PoB share code, required for import."),
      expect_empty: z.boolean().optional().describe("Import only if the target slot is still empty."),
      confirm: z.literal(true).optional().describe("Delete the specified slot and its revisions only on explicit request. Provide its current revision."),
    }).refine(a => a.action !== "import" || !!a.code, {message: "请粘贴完整的 PoB 分享码", path: ["code"]}),
  ],
  build_set_main_skill_tool: [
    "Select the PoB socket group and active skill used for DPS. Use group index and activeChoices index from build_details_tool. Save and recalculate the selected slot.",
    z.object({ ...mutation, revision: z.string().min(1), group: number, active_skill: number }),
  ],
  build_details_tool: [
    "Inspect skill group and gem positions, equipped slots or passives before changing a Build. Positions start at one.",
    z.object({
      slot,
      category: z.enum(["all", "skills", "items", "passives"]).default("all"),
      offset: z.number().int().nonnegative().default(0),
      limit: z.number().int().min(1).max(200).default(50),
    }),
  ],
  build_passive_tree_tool: [
    "Read the active slot's PoB passive tree for the Build panel. Allocate or refund a node only when requested, using the current revision. Allocating can add a path, and refunding can remove dependent nodes. For mastery allocation, supply the chosen effect ID.",
    z.object({
      ...mutation,
      action: z.enum(["read", "allocate", "refund"]).default("read"),
      node_id: number.optional(),
      effect_id: number.optional(),
    }),
  ],
  build_equip_item_tool: [
    "Equip directly in the requested build slot. Supply unique_name for a named unique (Mageblood / 法血: slot_name=Belt), using the PoB catalog defaults, or item_text for an exact rolled item. The result verifies the slot and reports before/after in one call. A prior read is optional; if you already know the revision, pass it. On version conflict read again." + chatEditResult,
    z.object({
      ...mutation,
      slot_name: z.string().min(1),
      item_text: z.string().trim().min(1).max(48000).optional(),
      unique_name: z.string().trim().min(1).max(200).optional(),
    }).refine(a => Boolean(a.item_text) !== Boolean(a.unique_name), "请选择暗金名称或完整物品文本其中一种"),
  ],
  build_change_gem_tool: [
    "Replace a gem at the selected group and position. Resolve translated/variant gem names before modifying. Omitted level/quality inherit from that gem." + chatEditResult,
    z.object({ ...mutation, ...gem, group: number, position: number }),
  ],
  build_remove_gem_tool: [
    "Remove only a support gem from the selected group and position, then report the actual recalculated difference." + chatEditResult,
    z.object({ ...mutation, group: number, position: number }),
  ],
  build_add_support_tool: [
    "Add a support gem to the selected group and recompute. Distinguish addition from effectiveness and from a DPS gain." + chatEditResult,
    z.object({ ...mutation, ...gem, group: number }),
  ],
} as const;
export type GameTool = keyof typeof gameRules;

async function inside(root: string, name: string) {
  const path = await realpath(resolve(root, name));
  const rel = relative(root, path);
  if (isAbsolute(rel) || rel.startsWith(".."))
    throw Error("Document outside data release");
  return path;
}
export function gameTools(
  ctx: Context,
  updates: Updates,
  library: PortableLibrary,
  knowledge: KnowledgeService,
  workspacePath: string,
) {
  async function execute(
    name: GameTool,
    input: unknown,
    agent: ToolRunContext["agent"],
    signal: AbortSignal,
  ) {
    if (name === "trade_search_tool") return tradeSearch(input,agent,ctx,signal);
    const a = gameRules[name][1].parse(input);
    const active = updates.pinned(agent);
    const snap = active?.snapshot ?? library.active();
    if (name === "db_query") {
      const r = gameRules.db_query[1].parse(input),
        snapshot = r.snapshot_id ?? snap;
      if (r.action === "schema")
        return snapshot?.startsWith("zip1.")
          ? library.schema(snapshot, r.datasets)
          : knowledge.schema({ datasets: r.datasets, snapshot_id: snapshot });
      const q = queryRequest.parse({
        ...Object.fromEntries(
          Object.entries(r).filter(([k]) => k !== "action"),
        ),
        snapshot_id: snapshot,
      });
      return q.snapshot_id.startsWith("zip1.")
        ? library.query(q, signal)
        : knowledge.query(q, signal);
    }
    const catalog = snap?.startsWith("zip1.")
      ? library.schema(snap)
      : undefined;
    if (name === "wiki_search") {
      if (!catalog) throw Error("Mount a platform data ZIP first");
      const r = gameRules.wiki_search[1].parse(input),
        results = [];
      for (const d of catalog.datasets) {
        if (!d.document_index) continue;
        const docs = z
          .array(
            z
              .object({
                id: z.union([z.string(), z.number()]),
                title: z.string(),
                path: z.string(),
              })
              .passthrough(),
          )
          .parse(
            JSON.parse(
              await readFile(
                await inside(catalog.root, d.document_index),
                "utf8",
              ),
            ),
          );
        for (const doc of docs) {
          signal.throwIfAborted();
          const ref = d.dataset_id + "/" + doc.id;
          if (r.action === "fetch" && ref !== r.text) continue;
          const body = await readFile(await inside(catalog.root, doc.path), {
            encoding: "utf8",
            signal,
          });
          if (r.action === "fetch")
            return {
              ref,
              source: doc,
              release_id: catalog.release_id,
              text: body.slice(r.offset, r.offset + 16000),
              truncated: body.length > r.offset + 16000,
            };
          const q = r.text.toLowerCase(),
            pos = body.toLowerCase().indexOf(q);
          if (pos >= 0 || doc.title.toLowerCase().includes(q))
            results.push({
              ref,
              source: doc,
              score:
                doc.title.toLowerCase() === q
                  ? 2
                  : doc.title.toLowerCase().includes(q)
                    ? 1
                    : 0,
              snippet: body.slice(
                Math.max(0, pos - 80),
                Math.max(0, pos) + 220,
              ),
            });
        }
      }
      if (r.action === "fetch")
        throw Error("Unknown document reference in this snapshot");
      return {
        results: results.sort((a, b) => b.score - a.score).slice(0, r.limit),
        release_id: catalog.release_id,
        snapshot_id: snap,
      };
    }
    const receipt = runtimeReceipt();
    const script = fileURLToPath(
      new URL("../assets/domain/runtime.py", import.meta.url),
    );
    const translation = catalog?.datasets.find(
      (d) => d.dataset_id === "translations",
    )?.database;
    const path =
      translation && catalog ? await inside(catalog.root, translation) : null;
    if (name === "translation_tool" && !path)
      throw Error("Mount the translations dataset first");
    const child = ctx.subprocess.spawn({
      argv: [receipt.python, "-I", "-B", script],
      cwd: dirname(script),
      signal: AbortSignal.any([signal, AbortSignal.timeout(180000)]),
      graceMs: 200,
      stdio: {
        stdin: {
          data: JSON.stringify({
            tool: name,
            args: a,
            engine: receipt.engine,
            workspace: workspacePath,
            translation: path,
            timeless: name.startsWith("build_") ? library.timeless(snap) : null,
          }),
        },
        stdout: { maxBytes: 4 << 20 },
        stderr: { maxBytes: 4096 },
      },
    });
    const result = await child.done;
    signal.throwIfAborted();
    const out = child.collected.stdout?.readFrom(0);
    if (!out || out.lossy)
      throw Error("Result too large; narrow the category/page");
    if (!out.text)
      throw Error(
        child.collected.stderr?.readFrom(0).text || "Local worker failed",
      );
    const reply = JSON.parse(out.text);
    if (result.exitCode || reply.error)
      throw Error(reply.error ?? "Worker failed");
    return reply.value;
  }
  return { rules: gameRules, execute };
}
