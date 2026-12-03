#!/usr/bin/env node
import { mkdir, mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import {
  hosts,
  kinds,
  filename,
  verify,
  publish,
  activate,
  describe,
} from "./snapshot.mjs";

const args = process.argv.slice(2);
const mode = args[0]?.startsWith("--") ? args.shift() : "--refresh";
const snapshot = mode === "--activate" ? args.shift() : undefined;
const root = resolve(args.shift() ?? dirname(fileURLToPath(import.meta.url)));
if (
  args.length ||
  !["--refresh", "--restore", "--stage", "--verify", "--activate"].includes(mode) ||
  (mode === "--activate" && !snapshot)
)
  throw Error(
    "Usage: node refresh.mjs [--restore | --stage | --verify | --activate SNAPSHOT] [directory]",
  );
if (mode === "--verify" || mode === "--activate") {
  const { manifest } = await verify(root, snapshot);
  if (mode === "--activate") await activate(root, manifest);
  console.log(manifest.snapshot, manifest.generated_at, manifest.counts);
} else {
  await mkdir(root, { recursive: true });
  const previous = await readFile(join(root, "manifest.json"), "utf8").then(
    JSON.parse,
    (err) => {
      if (err.code !== "ENOENT") throw err;
    },
  );
  if (mode === "--restore" && !previous)
    throw Error("Restoring a pinned snapshot requires trade-data/manifest.json");
  const stage = await mkdtemp(join(root, ".refresh-"));
  try {
    for (const [realm, host] of Object.entries(hosts))
      for (const kind of kinds) {
        const url = host + "/api/trade/data/" + kind;
        console.error("GET", url);
        for (let attempt = 0; ; attempt++) {
          const res = await fetch(url, {
            headers: {
              Accept: "application/json",
              "User-Agent": "WendaoCompanion trade catalog refresh",
            },
            signal: AbortSignal.timeout(60000),
          });
          if (res.status === 429 && attempt < 2) {
            const header = res.headers.get("retry-after");
            const seconds =
              header && /^\d+$/.test(header)
                ? Number(header)
                : header
                  ? (Date.parse(header) - Date.now()) / 1000
                  : 30;
            await res.body?.cancel();
            if (seconds > 300)
              throw Error("HTTP 429: retry later (" + header + ")");
            await delay(
              1000 * Math.max(1, Number.isFinite(seconds) ? seconds : 30),
            );
            continue;
          }
          if (!res.ok) throw Error(url + " HTTP " + res.status);
          await writeFile(
            join(stage, filename(kind, realm)),
            Buffer.from(await res.arrayBuffer()),
          );
          break;
        }
      }
    if (mode === "--restore") {
      const candidate = await describe(stage, previous.generated_at);
      if (candidate.snapshot !== previous.snapshot)
        throw Error("Official responses differ from the pinned snapshot. Restore an exact local copy or use pnpm trade:refresh for a new snapshot.");
    }
    const manifest = await publish(
      root,
      stage,
      mode === "--restore" ? previous.generated_at : new Date().toISOString(),
      mode === "--refresh",
    );
    if (mode === "--restore") await verify(root);
    for (const realm of Object.keys(hosts))
      for (const kind of kinds) {
        if (
          manifest.counts[realm][kind] <
          0.95 * (previous?.counts?.[realm]?.[kind] ?? 0)
        )
          console.warn(
            "Review count decrease:",
            realm,
            kind,
            previous.counts[realm][kind],
            "->",
            manifest.counts[realm][kind],
          );
      }
    console.log(manifest.snapshot, manifest.counts);
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
