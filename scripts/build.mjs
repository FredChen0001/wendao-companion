import { build } from 'esbuild';
import { copyFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { stageForPlugin } from '../trade-data/snapshot.mjs';

const outdir = 'packages/wendao/dist';
await mkdir(outdir, { recursive: true });
try {
  await stageForPlugin('trade-data', outdir + '/trade-data');
} catch (error) {
  if (error.code === 'ENOENT') throw new Error('Missing trade snapshot. Run pnpm trade:refresh or restore the pinned snapshot (see README).', {cause: error});
  throw error;
}
const requirePlugin = createRequire(new URL('../packages/wendao/package.json', import.meta.url));
await mkdir(join(outdir, 'licenses'), { recursive: true });
await copyFile(join(dirname(requirePlugin.resolve('zod/package.json')), 'LICENSE'), join(outdir, 'licenses', 'Zod.txt'));
await copyFile('LICENSE', join(outdir, 'LICENSE'));
await copyFile('THIRD_PARTY_NOTICES.md', join(outdir, 'THIRD_PARTY_NOTICES.md'));
await copyFile('windows-kit/setup.py', `${outdir}/setup.py`);
await copyFile('windows-kit/UPGRADE.md', `${outdir}/UPGRADE.md`);
await build({
  entryPoints: {
    index: 'packages/wendao/src/index.ts',
    'query-worker': 'packages/wendao/src/knowledge/query-worker.ts',
    publisher: 'packages/wendao/src/publisher/main.ts',
  },
  outdir, bundle: true, platform: 'node', format: 'esm', target: 'node24',
  packages: 'external', sourcemap: true,
});
await build({
  entryPoints: ['packages/wendao/src/client/index.tsx'],
  outfile: `${outdir}/client.js`, bundle: true, platform: 'browser', format: 'cjs',
  target: 'es2022', external: ['react', 'react/jsx-runtime', '@deepseek-ai/*'],
  banner: { js: 'window.__ModuleLoader__.load({id:"dsh-plugin-wendao",factory:(require)=>{var module={exports:{}};var exports=module.exports;' },
  footer: { js: 'return module.exports;}});' }, sourcemap: true,
});
console.log('Built plugin, isolated query worker, publisher and DSH Client bundle. No tests were run.');
