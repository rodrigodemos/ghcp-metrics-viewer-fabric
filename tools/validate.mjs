import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
if (Number(process.versions.node.split('.')[0]) !== 24) {
  throw new Error('Use Node.js 24 LTS for the supported Rayfin 2.0 toolchain.');
}
const commands = [
  ['node_modules/typescript/bin/tsc', '--noEmit', '-p', 'packages/data'],
  ['node_modules/typescript/bin/tsc', '--noEmit', '-p', 'packages/shared'],
  ['node_modules/typescript/bin/tsc', '--noEmit', '-p', 'packages/functions'],
  ['node_modules/typescript/bin/tsc', '--noEmit', '-p', 'packages/frontend'],
  ['node_modules/vitest/vitest.mjs', 'run'],
  ['node_modules/vite/bin/vite.js', 'build', 'packages/frontend', '--config', 'packages/frontend/vite.config.ts'],
];
for (const args of commands) {
  console.log(`\n> node ${args.join(' ')}`);
  const result = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
const bundle = spawnSync(process.execPath, [
  '../../node_modules/esbuild/bin/esbuild', 'src/function_app.ts', '--bundle', '--platform=node',
  '--format=esm', '--target=node24', '--external:@microsoft/*', '--external:mssql',
  '--external:zod', '--external:decimal.js', '--external:papaparse', '--outfile=dist/function_app.js',
], { cwd: path.join(root, 'packages/functions'), stdio: 'inherit' });
if (bundle.error) throw bundle.error;
if (bundle.status !== 0) process.exit(bundle.status ?? 1);
console.log('\nLocal TypeScript validation and bundles complete. No Fabric calls performed.');
