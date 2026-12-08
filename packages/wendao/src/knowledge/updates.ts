import semver from 'semver';
import pkg from '../../package.json' with {type:'json'};
import {readFileSync} from "node:fs";
import { createPublicKey, randomUUID, verify } from "node:crypto";
import { gunzipSync } from "node:zlib";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
  copyFile,
} from "node:fs/promises";
import { dirname, join, relative, isAbsolute } from "node:path";
import { z } from "zod";
import type { Context } from "@deepseek-ai/cordis";
import type { Agent } from "@deepseek-ai/dsh-agent";
import { gameContext, type GameContext } from "../contracts.ts";
import type {} from "@deepseek-ai/dsh-system-prompt";
import type {} from "@deepseek-ai/dsh-workspace";
import { workspaceOf } from "../workspace.ts";
import { digest, hashFile, atomicWrite } from "../util.ts";
import type { PortableLibrary } from "./portable.ts";
import type { Registry } from "./registry.ts";

const hash = z.string().regex(/^[0-9a-f]{64}$/);
const id = z.string().regex(/^[0-9a-f]{32}$/);
const channel = z.object({
  id,
  sequence: z.number().int().positive(),
  manifest_sha256: hash,
  mirror: z.string(),
});
const release = z.object({
  id,
  version: z.literal(1),
  prompt_format:z.union([z.literal(1),z.literal(2)]).default(1),
  min_plugin: z.string(),
  release_id: z.string(),
  files: z.record(
    z.string(),
    z.object({
      hash,
      size: z
        .number()
        .int()
        .nonnegative()
        .max(512 * 1024 ** 2),
      module: z.string(),
    }),
  ),
  objects: z.record(
    hash,
    z.object({
      size: z.number().int().positive(),
      kind: z.enum(["group", "file"]),
      paths: z.array(z.string()).min(1),
    }),
  ),
});
type Release = z.infer<typeof release>;
type Active = {
  snapshot: string;
  root: string;
  version: string;
  season?: GameContext;
  prompts: Record<string, string>;
};
type Plan = {
  target: Release;
  bytes: number;
  missing: string[];
  reuse: Map<string, string>;
  envelope: Buffer;
};
const systemFile = "prompts/system.md";
const legacySlots = ["persona", "rules", "season"] as const;
const baseline=readFileSync(new URL("../" + systemFile, import.meta.url),"utf8");
const checkGuidance = readFileSync(new URL("../prompts/update-check.md", import.meta.url), "utf8").trim();

function dataPrompt(active: Active) {
  if (active.prompts.system) return { source: "signed", text: active.prompts.system };
  const legacy = legacySlots.map(slot => active.prompts[slot]).filter(Boolean);
  if (legacy.length) return { source: "legacy", text: legacy.join("\n\n") };
  return { source: "kit", text: baseline };
}

function effectivePrompt(active: Active | null) {
  if (!active) return {source: "kit", text: checkGuidance};
  const prompt = dataPrompt(active);
  const body = prompt.text.trimEnd();
  return {source: prompt.source, text: body.endsWith(checkGuidance) ? body : body + "\n\n" + checkGuidance};
}

function safe(name: string) {
  if (
    name
      .split("/")
      .some(
        (p) =>
          !p ||
          p === "." ||
          p === ".." ||
          /[<>:"\\|?*\x00-\x1f]|[. ]$|^(CON|PRN|AUX|NUL|(?:COM|LPT)[1-9])(?:\.|$)/i.test(
            p,
          ),
      )
  )
    throw Error("Unsafe update path");
  return name;
}
async function valid(
  path: string,
  sha: string,
  size: number,
  signal: AbortSignal,
) {
  try {
    return (
      (await stat(path)).size === size && (await hashFile(path, signal)) === sha
    );
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw e;
  }
}
function signed(raw: Buffer, key: string) {
  const env = z
    .object({ signature: z.string(), payload: z.string() })
    .parse(JSON.parse(raw.toString()));
  const data = Buffer.from(env.payload, "base64");
  const pub = createPublicKey(key);
  if (
    pub.asymmetricKeyType !== "ed25519" ||
    !verify(null, data, pub, Buffer.from(env.signature, "base64"))
  )
    throw Error("更新签名无效");
  return JSON.parse(data.toString());
}
function parseRelease(raw: Buffer, key: string) {
  const m = release.parse(signed(raw, key));
  if(!semver.valid(m.min_plugin) || semver.lt(pkg.version,m.min_plugin)) throw Error("此资料需要问道插件 "+m.min_plugin+" 或更新版本");
  if (m.release_id !== "wendao-data-" + m.id)
    throw Error("Release ID mismatch");
  const paths = new Set<string>();
  for (const o of Object.values(m.objects)) {
    if (
      o.kind === "file" &&
      new Set(o.paths.map((n) => m.files[n]?.hash)).size !== 1
    )
      throw Error("Invalid shared object");
    for (const n of o.paths) {
      safe(n);
      if (!Object.hasOwn(m.files, n) || paths.has(n.toLowerCase()))
        throw Error("Invalid release inventory");
      paths.add(n.toLowerCase());
    }
  }
  if (paths.size !== Object.keys(m.files).length)
    throw Error("Incomplete release inventory");
  return m;
}

export class Updates {
  private head?: z.infer<typeof channel>;
  private etag = "";
  private busy = false;
  private checking?: Promise<void>;
  private lastCheck = 0;
  private lastError = "";
  private pins = new WeakMap<Agent, { turn: number; active: Active | null }>();
  private readonly life = new AbortController();
  constructor(
    private ctx: Context,
    private registry: Registry,
    private library: PortableLibrary,
    private url: string,
    private key: string,
    private locale: string,
    private context: () => GameContext | undefined,
  ) {
    registry.db.exec(
      "CREATE TABLE IF NOT EXISTS wd_bind(w TEXT PRIMARY KEY, active TEXT, previous TEXT, notified TEXT); CREATE TABLE IF NOT EXISTS wd_release_state(k TEXT PRIMARY KEY,v TEXT)",
    );
  }
  close() { this.life.abort(); }
  bindingChanged() {
    this.pins = new WeakMap();
    this.ctx.emit("system-prompt/change");
  }
  prompt(agent: Agent) {
    return effectivePrompt(this.pinned(agent)).text;
  }
  workspace(agent?: Agent) {
    if (!agent || agent.session.header.origin === "subagent") return;
    return this.ctx.workspaceRegistry
      .list()
      .find((w) => w.sessionIds.includes(agent.session.id))?.id;
  }
  private binding(w: string) {
    return this.registry.db.prepare("SELECT * FROM wd_bind WHERE w=?").get(w);
  }
  active(w: string): Active | null {
    const s = this.binding(w)?.active;
    if (typeof s !== "string") return null;
    const active: Active = JSON.parse(s);
    return {...active, root:this.library.rootFor(active.snapshot)};
  }
  pinned(agent?: Agent) {
    const w = workspaceOf(this.ctx,agent)?.id;
    if (!agent || !w) return null;
    const turn = this.ctx.agents.turnBoundaryOf(agent.session).lastTurn;
    const pin = this.pins.get(agent);
    if (pin?.turn === turn) return pin.active;
    const active = this.scopedActive(w);
    this.pins.set(agent, { turn, active });
    return active;
  }
  private scopedActive(w: string) {
    let active = this.active(w);
    if (active?.prompts.season) {
      const match = this.context(),
        scope = active.season;
      if (
        !match ||
        !scope ||
        scope.realm !== match.realm ||
        scope.patch !== match.patch ||
        (scope.league && scope.league !== match.league)
      ) {
        active = { ...active, prompts: { ...active.prompts } };
        delete active.prompts.season;
      }
    }
    return active;
  }
  async bind(w: string, path: string, signal: AbortSignal, retainedSystem?: string, expected?: { before: string | null; after: string }) {
    const root = await this.library.storeDirectory(path, signal);
    const prompts: Record<string, string> = {};
    let version = "";
    let season: GameContext | undefined;
    let raw: Buffer | undefined;
    try {
      raw = await readFile(join(root, "signed-release.json"));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
    if (raw) {
      const m = parseRelease(raw, this.key);
      version = m.release_id;
      if (!Object.hasOwn(m.files, "catalog.json"))
        throw Error("Signed catalog required");
      for (const [n, f] of Object.entries(m.files)) {
        const file = await realpath(join(root, n));
        if (
          relative(root, file).startsWith("..") ||
          isAbsolute(relative(root, file)) ||
          !(await valid(file, f.hash, f.size, signal))
        )
          throw Error("Signed file mismatch " + n);
      }
      if (m.files["prompts/season-context.json"]) {
        const bytes = await readFile(join(root, "prompts/season-context.json"));
        if (digest(bytes) !== m.files["prompts/season-context.json"].hash)
          throw Error("Season context checksum mismatch");
        season = gameContext.parse(JSON.parse(bytes.toString()));
      }
      const c = JSON.parse(await readFile(join(root, "catalog.json"), "utf8"));
      if (c.release_id !== version) throw Error("Signed catalog mismatch");
      if(m.prompt_format===2){
        const f=m.files[systemFile];
        if(!f || f.module!=="prompts" || f.size>65536 || !f.size)throw Error("Invalid system prompt");
        const body=await readFile(join(root,systemFile));
        if(digest(body)!==f.hash)throw Error("System prompt changed");
        prompts.system=body.toString("utf8");
      }else for (const slot of legacySlots) {
        const n = "prompts/" + this.locale + "/" + slot + ".md",
          f = m.files[n];
        if (f?.module === "prompts" && f.size <= 32768) {
          const text = await readFile(join(root, n));
          if (digest(text) !== f.hash) throw Error("Prompt changed");
          prompts[slot] = text.toString();
        }
      }
    }
    if (!raw && retainedSystem) prompts.system = retainedSystem;
    const mounted = await this.library.mount(root, signal, false);
    if (expected && (mounted.snapshot_id !== expected.after ||
        (this.active(w)?.snapshot ?? null) !== expected.before)) {
      throw Error("资料或工作区绑定在准备后发生变化，请重新检查");
    }
    const state = JSON.stringify({
      snapshot: mounted.snapshot_id,
      root: mounted.release_id,
      version,
      prompts,
      season,
    });
    this.registry.db
      .prepare(
        "INSERT INTO wd_bind(w,active) VALUES(?,?) ON CONFLICT(w) DO UPDATE SET previous=wd_bind.active, active=excluded.active WHERE wd_bind.active IS NOT excluded.active",
      )
      .run(w, state);
    this.bindingChanged();
    return mounted;
  }
  async restoreLocal(w: string, expected: string, previous: string | null, signal: AbortSignal) {
    const binding=this.binding(w);
    if (this.active(w)?.snapshot!==expected) throw Error("活动快照已改变");
    if (previous===null && typeof binding?.active==='string' && !binding.previous) {
      this.registry.db.prepare("DELETE FROM wd_bind WHERE w=? AND active=?").run(w,binding.active);
      this.bindingChanged();
      return;
    }
    const prior=typeof binding?.previous==="string" ? JSON.parse(binding.previous) as Active : null;
    if (!prior || prior.snapshot!==previous) throw Error("找不到匹配的上一份绑定");
    await this.bind(w,this.library.rootFor(prior.snapshot),signal,prior.prompts.system,{before: expected, after: prior.snapshot});
  }
  private async request(
    path: string,
    limit: number,
    signal: AbortSignal,
    etag = "",
  ) {
    if (new URL(this.url).protocol !== "https:") throw Error("更新站点需要 HTTPS");
    const res = await fetch(this.url.replace(/\/$/, "") + "/" + path, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(120000)]),
      redirect: "error",
      headers: etag ? { "If-None-Match": etag } : {},
    });
    if (res.status === 304) return null;
    if (!res.ok || !res.body) throw Error("Update HTTP " + res.status);
    let size = 0;
    const parts: Buffer[] = [];
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.length;
      if (size > limit) throw Error("Download exceeds declared limit");
      parts.push(Buffer.from(chunk));
    }
    return { bytes: Buffer.concat(parts), etag: res.headers.get("etag") || "" };
  }
  private async refresh() {
    if (!this.url || !this.key)
      throw Error("请配置 updateSite 和 updatePublicKey");
    const r = await this.request(
      "channels/stable.json",
      65536,
      this.life.signal,
      this.etag,
    );
    if (r) {
      const h = channel.parse(signed(r.bytes, this.key));
      const k = "sequence:" + digest(this.key);
      const old = this.registry.db
        .prepare("SELECT v FROM wd_release_state WHERE k=?")
        .get(k);
      if (h.sequence < Number(old?.v || 0)) throw Error("过期频道公告");
      this.registry.db
        .prepare("INSERT OR REPLACE INTO wd_release_state VALUES(?,?)")
        .run(k, String(h.sequence));
      this.head = h;
      this.etag = r.etag;
    }
    this.lastCheck = Date.now();
    this.lastError = "";
  }
  async check() {
    this.checking ??= this.refresh().finally(() => {
      this.checking = undefined;
    });
    await this.checking;
    return this.head!;
  }
  private polling = false;
  private lastAttempt = 0;
  private poll() {
    if (!this.url || !this.key || this.polling || this.life.signal.aborted)
      return;
    this.polling = true;
    void (async () => {
      if (
        Date.now() - this.lastCheck >= 21600000 &&
        Date.now() - this.lastAttempt > 60000
      ) {
        this.lastAttempt = Date.now();
        await this.check();
      }
      if (!this.head) return;
      for (const agent of this.ctx.agents.list()) {
        const w = this.workspace(agent);
        if (!w) continue;
        const a = this.active(w);
        if (
          !a ||
          a.version === "wendao-data-" + this.head.id ||
          this.binding(w)?.notified === this.head.id
        )
          continue;
        const p = await this.plan(w, this.life.signal);
        const msg =
          "问道资料有更新 " +
          p.target.release_id +
          "，预计下载 " +
          p.bytes +
          " 字节。用户可说“更新问道资料”。";
        if (process.platform === "win32") {
          // The public notification contains only a verified release ID and byte count.
          const ps =
            "Add-Type -AssemblyName System.Windows.Forms; Add-Type -AssemblyName System.Drawing; $n=New-Object System.Windows.Forms.NotifyIcon; try { $n.Icon=[System.Drawing.SystemIcons]::Information; $n.Visible=$true; $n.ShowBalloonTip(8000,'问道资料更新','" +
            msg +
            "',[System.Windows.Forms.ToolTipIcon]::Info); Start-Sleep -Seconds 9 } finally { $n.Dispose() }";
          const proc = this.ctx.subprocess.spawn({
            argv: [
              "powershell.exe",
              "-NoProfile",
              "-NonInteractive",
              "-EncodedCommand",
              Buffer.from(ps, "utf16le").toString("base64"),
            ],
            cwd: this.registry.root,
            stdio: {
              stdin: "ignore",
              stdout: { maxBytes: 1024 },
              stderr: { maxBytes: 2048 },
            },
            graceMs: 200,
            signal: this.life.signal,
          });
          if ((await proc.done).exitCode !== 0)
            throw Error("Windows 更新通知未能显示");
        } else this.ctx.logger.info(msg);
        this.registry.db
          .prepare("UPDATE wd_bind SET notified=? WHERE w=?")
          .run(this.head.id, w);
      }
    })()
      .catch((e) => {
        this.lastError = String(e);
      })
      .finally(() => {
        this.polling = false;
      });
  }
  private cache(h: string) {
    return join(this.registry.root, "update-cache", h);
  }
  private async plan(w: string, signal: AbortSignal): Promise<Plan> {
    const h = this.head ?? (await this.check());
    const r = await this.request(
      "releases/" + h.id + "/manifest.json",
      32 << 20,
      signal,
    );
    if (!r || digest(r.bytes) !== h.manifest_sha256)
      throw Error("清单摘要不匹配");
    const target = parseRelease(r.bytes, this.key);
    if (target.id !== h.id) throw Error("频道版本不匹配");
    const active = this.active(w);
    const missing: string[] = [];
    const reuse = new Map<string, string>();
    let bytes = 0;
    for (const [hash, obj] of Object.entries(target.objects)) {
      let complete = true;
      for (const name of obj.paths) {
        if (active) {
          const path = join(active.root, name),
            f = target.files[name]!;
          if (await valid(path, f.hash, f.size, signal)) {
            reuse.set(name, path);
            continue;
          }
        }
        complete = false;
      }
      if (
        !complete &&
        !(await valid(this.cache(hash), hash, obj.size, signal))
      ) {
        bytes += obj.size;
        missing.push(hash);
      }
    }
    return { target, reuse, missing, bytes, envelope: r.bytes };
  }
  async run(
    action: string,
    w: string,
    target: string | undefined,
    signal: AbortSignal,
  ) {
    if (action === "rollback") {
      const old = this.binding(w)?.previous;
      if (typeof old !== "string") throw Error("没有上一版本");
      const previous: Active = JSON.parse(old);
      await this.bind(w, this.library.rootFor(previous.snapshot), signal, previous.prompts.system);
      return this.status(w);
    }
    if (action === "status") return this.status(w);
    const head = await this.check();
    if (action === "check") return head;
    if (this.busy) throw Error("已有更新任务");
    this.busy = true;
    try {
      const p = await this.plan(w, signal);
      if (action === "plan")
        return {
          target: p.target.id,
          release_id: p.target.release_id,
          bytes: p.bytes,
          objects: p.missing.length,
          modules: [
            ...new Set(
              p.missing.flatMap((h) =>
                p.target.objects[h]!.paths.map(
                  (n) => p.target.files[n]!.module,
                ),
              ),
            ),
          ],
          mirror: head.mirror,
        };
      if (target !== p.target.id) throw Error("请重新比对并授权当前目标版本");
      const parent = join(this.registry.root, "update-releases");
      await mkdir(parent, { recursive: true });
      const stage = await mkdtemp(join(parent, "stage-"));
      try {
        for (const [h, o] of Object.entries(p.target.objects)) {
          const missing = o.paths.filter((n) => !p.reuse.has(n));
          let decoded: Buffer | undefined;
          let group: Record<string, string> = {};
          if (missing.length) {
            if (p.missing.includes(h)) {
              const res = await this.request("objects/" + h, o.size, signal);
              if (
                !res ||
                res.bytes.length !== o.size ||
                digest(res.bytes) !== h
              )
                throw Error("下载对象校验失败");
              await atomicWrite(this.cache(h), res.bytes);
            }
            decoded = gunzipSync(await readFile(this.cache(h)), {
              maxOutputLength: Math.max(
                1024,
                2 *
                  o.paths.reduce(
                    (s, n) => s + p.target.files[n]!.size + n.length + 40,
                    0,
                  ),
              ),
            });
            if (o.kind === "group") group = JSON.parse(decoded.toString());
          }
          for (const n of o.paths) {
            signal.throwIfAborted();
            const path = join(stage, n),
              f = p.target.files[n]!;
            await mkdir(dirname(path), { recursive: true });
            if (p.reuse.has(n)) await copyFile(p.reuse.get(n)!, path);
            else
              await writeFile(
                path,
                o.kind === "file" ? decoded! : Buffer.from(group[n]!, "base64"),
              );
            if (!(await valid(path, f.hash, f.size, signal)))
              throw Error("文件校验失败 " + n);
          }
        }
        await writeFile(join(stage, "signed-release.json"), p.envelope);
        await writeFile(
          join(stage, "manifest.json"),
          JSON.stringify({
            format: "wendao-offline-files",
            format_version: 1,
            release_id: p.target.release_id,
            files: Object.entries(p.target.files).map(([path, f]) => ({
              path,
              size: f.size,
              sha256: f.hash,
            })),
          }),
        );
        // Use unique directories so a retry never replaces a directory with live readers.
        const dest = join(parent, p.target.id + "-" + randomUUID());
        await rename(stage, dest);
        await this.bind(w, dest, signal);
        return this.status(w);
      } finally {
        await rm(stage, { recursive: true, force: true });
      }
    } finally {
      this.busy = false;
    }
  }
  packStatus(agent?: Agent) {
    const old = this.library.packStatus();
    const w = workspaceOf(this.ctx,agent)?.id,
      a = w && this.active(w);
    if (!a) return old;
    return {
      ...old,
      active_format: "platform_zip",
      active_release_id:
        a.version || this.library.schema(a.snapshot).release_id,
      active_portable_snapshot: a.snapshot,
    };
  }
  status(w?: string) {
    const a = w ? this.scopedActive(w) : null;
    const prompt = a ? effectivePrompt(a) : null;
    return {
      workspace: w ?? null,
      snapshot: a?.snapshot,
      release: a?.version,
      language: this.locale,
      system_prompt_sha256:prompt ? digest(prompt.text) : null,
      system_prompt_source:prompt?.source ?? null,
      sections: prompt ? ["system"] : [],
      available: this.head,
      last_check: this.lastCheck,
      last_error: this.lastError,
    };
  }
}
