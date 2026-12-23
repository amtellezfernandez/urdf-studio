import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';

const root = fileURLToPath(new URL('../..', import.meta.url));
const viewerDir = path.join(root, 'web/public/usd-viewer');
const script = path.join(root, 'tools/scripts/vendor-materialx.mjs');

test('MaterialX is pinned and included in the npm lockfile', () => {
  const { dependencies } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  const { packages } = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  assert.match(dependencies['@needle-tools/materialx'], /^\d+\.\d+\.\d+$/);
  assert.equal(packages[''].dependencies['@needle-tools/materialx'], dependencies['@needle-tools/materialx']);
  assert.equal(packages['node_modules/@needle-tools/materialx'].version, dependencies['@needle-tools/materialx']);
});

test('the standalone USD viewer resolves vendored MaterialX and local WASM assets', async () => {
  execFileSync(process.execPath, [script], { cwd: root });
  const html = readFileSync(path.join(viewerDir, 'usd.html'), 'utf8');
  const { imports } = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]);
  const entry = path.resolve(viewerDir, imports['@needle-tools/materialx']);
  assert.ok(statSync(entry).isFile());
  assert.equal(imports['three/examples/jsm/'], imports['three/addons/']);
  assert.match(html, /NEEDLE_MATERIALX_LOCATION\s*=\s*new URL\("\.\/vendor\/materialx\/npm\/bin\/", document\.baseURI\)\.href/);
  for (const asset of ['JsMaterialXCore.wasm', 'JsMaterialXGenShader.wasm', 'JsMaterialXGenShader.data.txt']) {
    assert.ok(statSync(path.join(path.dirname(entry), 'bin', asset)).size > 0);
  }
  const materialX = await import(pathToFileURL(entry).href);
  assert.equal(typeof materialX.Experimental_API.createMaterialXMaterial, 'function');
  assert.equal(typeof materialX.MaterialXMaterial, 'function');
  assert.equal(typeof materialX.MaterialXEnvironment, 'function');
  await materialX.ready();
});
