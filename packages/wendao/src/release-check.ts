import type { DatabaseSync } from 'node:sqlite';
import semver from 'semver';
import { z } from 'zod';

const manifestUrl = 'https://www.poeagent.com/releases/wendao-companion.json';
const dataId = z.string().regex(/^wendao-data-\d{8}T\d{6}Z-[0-9a-f]{8}$/);
const links = z.object({
  github: z.url().startsWith('https://github.com/FredChen0001/wendao-companion/releases/'),
  baidu: z.url().startsWith('https://pan.baidu.com/'),
  baidu_code: z.string().regex(/^[A-Za-z0-9]{4}$/).optional(),
});
const manifestSchema = z.object({
  schema_version: z.literal(1),
  plugin: links.extend({version: z.string().refine(value => semver.valid(value) !== null)}),
  data: links.extend({release_id: dataId, other_official_releases: z.array(dataId)}),
});

export const releaseCheckDescription = [
  'Check the official Wendao release manifest for both the running Windows plugin and the active data pack in this DSH workspace. Call whenever the user asks about updates, even if recently checked.',
  'At your discretion, check during a relevant conversation if this workspace has never been checked or its last successful check was at least 7 days ago. wendao_status exposes last_successful_update_check_at without networking.',
  'Report plugin and data pack separately. For updates, give the installed and recommended versions and both GitHub and Baidu download options, including the extraction code if provided. A missing pack is available to install. Explain an unknown comparison or failed check when reporting results. This check only reads release information.',
].join(' ');

export function lastSuccessfulCheck(db: DatabaseSync): string | null {
  const row = db.prepare("SELECT value FROM state WHERE key='last_successful_update_check_at'").get();
  return row ? String(row.value) : null;
}

function dataStatus(current: string | null, recommended: string, official: string[]) {
  if (!current) return 'not_installed';
  if (current === recommended) return 'up_to_date';
  // Local exports use the same timestamped naming scheme as official releases.
  if (!official.includes(current)) return 'unknown';
  const time = current.split('-')[2]!;
  const recommendedTime = recommended.split('-')[2]!;
  if (time === recommendedTime) return 'unknown';
  return time < recommendedTime ? 'update_available' : 'installed_newer';
}

export async function checkReleases(db: DatabaseSync, version: string, activeData: string | null, signal: AbortSignal) {
  let manifest: z.infer<typeof manifestSchema>;
  try {
    const response = await fetch(manifestUrl, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
      redirect: 'error', headers: {Accept: 'application/json'}, cache: 'no-store',
    });
    if (!response.ok) throw Error('Manifest HTTP ' + response.status);
    manifest = manifestSchema.parse(await response.json());
  } catch (error) {
    signal.throwIfAborted();
    return {
      status: 'check_failed', last_successful_update_check_at: lastSuccessfulCheck(db),
      reason: error instanceof z.ZodError || error instanceof SyntaxError ? 'Invalid release manifest'
        : error instanceof Error ? error.message : 'Release manifest unavailable',
    };
  }

  const {version: recommendedPlugin, ...pluginLinks} = manifest.plugin;
  const {release_id: recommendedData, other_official_releases, ...dataLinks} = manifest.data;
  const comparison = semver.compare(version, recommendedPlugin);
  const checkedAt = new Date().toISOString();
  db.prepare(`INSERT INTO state(key,value) VALUES ('last_successful_update_check_at',?)
    ON CONFLICT(key) DO UPDATE SET value=max(value,excluded.value)`).run(checkedAt);
  return {
    status: 'checked', checked_at: checkedAt,
    plugin: {
      status: comparison < 0 ? 'update_available' : comparison > 0 ? 'installed_newer' : 'up_to_date',
      installed: version, recommended: recommendedPlugin, downloads: pluginLinks,
    },
    data: {
      status: dataStatus(activeData, recommendedData, other_official_releases),
      installed: activeData, recommended: recommendedData, downloads: dataLinks,
    },
  };
}
