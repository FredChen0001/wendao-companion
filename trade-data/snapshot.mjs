// Shared by the refresh command and the offline plugin build.
import { isDeepStrictEqual } from "node:util";
import { createHash } from "node:crypto";
import {
  copyFile,
  readFile,
  mkdir,
  writeFile,
  rename,
  mkdtemp,
  rm,
} from "node:fs/promises";
import { join } from "node:path";

export const hosts = {
  cn: "https://poe.game.qq.com",
  intl: "https://www.pathofexile.com",
};
export const kinds = ["items", "stats", "filters"];
export const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const snapshotName = /^\d{8}T\d{6}Z-[a-f0-9]{16}$/;
export const filename = (kind, realm) => kind + "_" + realm + ".json";

function countRecords(bytes, kind, realm) {
  const { result } = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(bytes),
  );
  if (!Array.isArray(result) || !result.length)
    throw Error("Empty result: " + filename(kind, realm));
  const seen = new Set();
  let count = 0;
  for (const group of result) {
    const rows = kind === "filters" ? group.filters : group.entries;
    if (typeof group.id !== "string" || !group.id || !Array.isArray(rows))
      throw Error("Invalid group in " + kind);
    for (const row of rows) {
      if (
        kind === "items" &&
        (typeof row.type !== "string" ||
          !row.type ||
          ["name", "text", "disc"].some(
            (k) => row[k] !== undefined && typeof row[k] !== "string",
          ))
      )
        throw Error("Invalid market item in " + group.id);
      if (kind === "stats") {
        if (
          typeof row.id !== "string" ||
          !row.id ||
          typeof row.text !== "string"
        )
          throw Error("Invalid stat");
        if (
          row.option &&
          (!Array.isArray(row.option.options) ||
            !row.option.options.every(
              (o) =>
                (typeof o.id === "string" || Number.isFinite(o.id)) &&
                typeof o.text === "string",
            ))
        )
          throw Error("Unexpected stat options: " + row.id);
      }
      if (kind === "filters") {
        const key = group.id + "." + row.id;
        if (!row.id || seen.has(key))
          throw Error("Invalid or duplicate field: " + key);
        seen.add(key);
        if (
          row.option?.options &&
          !row.option.options.every(
            (o) =>
              (o.id === null || typeof o.id === "string") &&
              typeof o.text === "string",
          )
        )
          throw Error("Unexpected option format: " + key);
        if (
          !(
            Array.isArray(row.option?.options) ||
            row.minMax ||
            row.input ||
            row.option?.knownItem
          )
        )
          throw Error("Unknown filter format: " + key);
      }
      count++;
    }
  }
  if (!count) throw Error("Empty catalog: " + kind);
  if (kind === "filters") {
    const options = (group, field) =>
      result.find((g) => g.id === group)?.filters.find((f) => f.id === field)
        ?.option?.options;
    if (
      !options("status_filters", "status")?.some(
        (o) => o.id === (realm === "cn" ? "securable" : "online"),
      )
    )
      throw Error("Market status default changed: " + realm);
    if (
      !options("type_filters", "rarity")?.length ||
      !options("type_filters", "category")?.length
    )
      throw Error("Missing rarity/category catalog: " + realm);
  }
  return count;
}

export async function describe(directory, generated_at) {
  if (!Number.isFinite(Date.parse(generated_at)))
    throw Error("Invalid generated_at");
  const raw = {},
    counts = {},
    digests = [];
  for (const [realm, host] of Object.entries(hosts)) {
    raw[realm] = {};
    counts[realm] = {};
    for (const kind of kinds) {
      const bytes = await readFile(join(directory, filename(kind, realm)));
      const sha256 = hash(bytes);
      counts[realm][kind] = countRecords(bytes, kind, realm);
      raw[realm][kind] = {
        url: host + "/api/trade/data/" + kind,
        bytes: bytes.length,
        sha256,
      };
      digests.push(sha256);
    }
  }
  const date = new Date(generated_at)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
  return {
    schema: 2,
    snapshot: date + "-" + hash(digests.join("/")).slice(0, 16),
    generated_at,
    raw,
    counts,
  };
}

export async function verify(root, snapshot) {
  const manifestFile = snapshot
    ? join(root, "snapshots", validName(snapshot), "manifest.json")
    : join(root, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestFile, "utf8"));
  const directory = join(root, "snapshots", validName(manifest.snapshot));
  const actual = await describe(directory, manifest.generated_at);
  const stored = JSON.parse(
    await readFile(join(directory, "manifest.json"), "utf8"),
  );
  if (
    (snapshot && actual.snapshot !== snapshot) ||
    [manifest, stored].some((m) => !isDeepStrictEqual(actual, m))
  )
    throw Error("Manifest, file hashes or snapshot counts differ");
  return { manifest: actual, directory };
}
function validName(id) {
  if (!snapshotName.test(id)) throw Error("Invalid snapshot ID");
  return id;
}
export async function activate(root, manifest) {
  const tmp = await mkdtemp(join(root, ".activate-"));
  try {
    await writeFile(
      join(tmp, "manifest.json"),
      JSON.stringify(manifest, null, 2) + "\n",
    );
    await rename(join(tmp, "manifest.json"), join(root, "manifest.json"));
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}
// The TGZ contains only the verified active snapshot, never the research archive or rollback history.
export async function stageForPlugin(root, dest) {
  const { manifest, directory } = await verify(root);
  await mkdir(dest, { recursive: true });
  for (const realm of Object.keys(hosts))
    for (const kind of kinds) {
      const name = filename(kind, realm);
      await copyFile(join(directory, name), join(dest, name));
    }
  await copyFile(join(directory, "manifest.json"), join(dest, "manifest.json"));
  return manifest;
}
export async function publish(root, stage, date, makeActive = true) {
  let manifest = await describe(stage, date);
  await writeFile(
    join(stage, "manifest.json"),
    JSON.stringify(manifest, null, 2) + "\n",
  );
  const parent = join(root, "snapshots");
  await mkdir(parent, { recursive: true });
  try {
    await rename(stage, join(parent, manifest.snapshot));
  } catch (e) {
    if (!["EEXIST", "ENOTEMPTY", "EPERM"].includes(e.code)) throw e;
    manifest = (await verify(root, manifest.snapshot)).manifest;
  }
  if (makeActive) await activate(root, manifest);
  return manifest;
}
