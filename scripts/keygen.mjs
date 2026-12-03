import { generateKeyPairSync } from 'node:crypto';
import { realpath, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const input = process.argv[2];
if (!input) throw new Error('Usage: pnpm data:keygen <path outside repository/key-name>');
const prefix = resolve(await realpath(dirname(resolve(input))), basename(input));
const root = await realpath(fileURLToPath(new URL('../', import.meta.url)));
const pathInRepo = relative(root, prefix);
if (pathInRepo !== '..' && !pathInRepo.startsWith('..' + sep) && !isAbsolute(pathInRepo)) {
  throw new Error('Choose an existing private directory outside the repository for signing keys.');
}
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
await writeFile(resolve(`${prefix}.private.pem`), privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
await writeFile(resolve(`${prefix}.public.pem`), publicKey.export({ type: 'spki', format: 'pem' }), { flag: 'wx' });
console.log(`Created ${prefix}.public.pem and ${prefix}.private.pem. Keep the private key outside source control.`);
