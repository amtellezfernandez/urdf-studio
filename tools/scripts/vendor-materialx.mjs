import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const src = path.resolve(root, 'node_modules/@needle-tools/materialx');
const dst = path.resolve(root, 'web/public/usd-viewer/vendor/materialx/npm');

// Validate the installed package before replacing the previously generated assets.
const requiredFiles = [
  'index.js',
  'package.json',
  'bin/JsMaterialXCore.wasm',
  'bin/JsMaterialXGenShader.wasm',
  'bin/JsMaterialXGenShader.data.txt',
];

async function main() {
  for (const file of requiredFiles) {
    const sourceFile = path.join(src, file);
    if (!(await fs.stat(sourceFile)).isFile()) {
      throw new Error(`Missing MaterialX asset: ${sourceFile}`);
    }
  }
  await fs.rm(dst, { recursive: true, force: true });
  await fs.cp(src, dst, { recursive: true, dereference: true });
  console.log(`Vendored @needle-tools/materialx -> ${dst}`);
}

main().catch(error => {
  console.error('Unable to vendor MaterialX; run npm ci first:', error);
  process.exitCode = 1;
});
