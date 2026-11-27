import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const pkgRoot = path.resolve(__dirname, '..');
const distDir = path.join(pkgRoot, 'dist');

const sharedOptions = {
  platform: 'node',
  format: 'esm',
  target: 'node20',
  bundle: true,
  sourcemap: true,
  logLevel: 'info',
  external: ['@modelcontextprotocol/sdk', '@modelcontextprotocol/sdk/*', 'ws']
};

async function main() {
  fs.mkdirSync(distDir, { recursive: true });

  await Promise.all([
    esbuild.build({
      ...sharedOptions,
      entryPoints: [path.join(pkgRoot, 'src', 'index.ts')],
      outfile: path.join(distDir, 'index.js')
    }),
    esbuild.build({
      ...sharedOptions,
      entryPoints: [path.join(pkgRoot, 'src', 'host.ts')],
      outfile: path.join(distDir, 'host.js')
    }),
    esbuild.build({
      ...sharedOptions,
      entryPoints: [path.join(pkgRoot, 'src', 'mcp-server.ts')],
      outfile: path.join(distDir, 'mcp-server.js'),
      banner: { js: '#!/usr/bin/env node' }
    }),
    esbuild.build({
      ...sharedOptions,
      entryPoints: [path.join(pkgRoot, 'src', 'install-host.ts')],
      outfile: path.join(distDir, 'install-host.js'),
      banner: { js: '#!/usr/bin/env node' }
    })
  ]);

  if (process.platform !== 'win32') {
    for (const file of ['mcp-server.js', 'install-host.js']) {
      fs.chmodSync(path.join(distDir, file), 0o755);
    }
  }
}

main().catch((err) => {
  console.error('[mcp-bridge build] 构建失败:', err);
  process.exit(1);
});
