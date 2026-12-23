import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';

const root = fileURLToPath(new URL('../..', import.meta.url));
const viewerDir = path.join(root, 'web/public/usd-viewer');
const script = path.join(root, 'tools/scripts/materialize-viewer-assets.mjs');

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

test('all generated viewer assets reproduce the reviewed digest and are excluded from Git', async () => {
  const { VIEWER_ASSETS } = await import('./viewerAssetParams.js');
  const { treeDigest } = await import('./materialize-viewer-assets.mjs');
  const { PACKAGE_SURFACE_CHECK } = await import('./packageSurfaceParams.js');
  for (const asset of VIEWER_ASSETS) {
    const destination = path.join(root, asset.destination);
    assert.equal(await treeDigest(destination), asset.treeSha256);
    assert.ok(PACKAGE_SURFACE_CHECK.blockedPathPrefixes.includes(asset.destination + '/'));
    assert.equal(execFileSync('git', ['ls-files', '--', asset.destination], { cwd: root, encoding: 'utf8' }), '');
    execFileSync('git', ['check-ignore', asset.destination + '/'], { cwd: root });
  }
  execFileSync(process.execPath, [script], { cwd: root });
  for (const asset of VIEWER_ASSETS) {
    assert.equal(await treeDigest(path.join(root, asset.destination)), asset.treeSha256);
  }
});

test('both standalone viewers resolve the original Three.js versions locally', async () => {
  for (const [file, version] of [['usd-viewer/usd.html', '163'], ['mujoco/mujoco.html', '150']]) {
    const publicRoot = path.join(root, 'web/public');
    const page = path.join(publicRoot, file);
    const html = readFileSync(page, 'utf8');
    const { imports } = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]);
    const resolveLocal = target => target.startsWith('/') ? path.join(publicRoot, target) : path.resolve(path.dirname(page), target);
    for (const target of Object.values(imports)) {
      assert.doesNotMatch(target, /^https?:/);
      assert.ok(statSync(resolveLocal(target)));
    }
    const three = await import(pathToFileURL(resolveLocal(imports.three)).href);
    assert.equal(three.REVISION, version);
    assert.ok(statSync(path.join(resolveLocal(imports['three/addons/']), 'controls/OrbitControls.js')).isFile());
  }
  const fflate = await import(pathToFileURL(path.join(viewerDir, 'vendor/fflate/fflate.js')).href);
  assert.equal(typeof fflate.Unzlib, 'function');
  const data = new Uint8Array([0, 1, 2, 255]);
  assert.deepEqual(fflate.unzlibSync(fflate.zlibSync(data)), data);
});

test('a tampered dependency fails before replacing verified output', async () => {
  const { mkdtemp, mkdir, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { treeDigest, materializeAssets } = await import('./materialize-viewer-assets.mjs');
  const repo = await mkdtemp(path.join(tmpdir(), 'viewer-assets-'));
  try {
    const source = path.join(repo, 'node_modules/fixture');
    const destination = path.join(repo, 'public/fixture');
    await mkdir(source, { recursive: true });
    const metadata = { name: 'fixture', version: '1.0.0' };
    const dependencies = { fixture: '1.0.0' };
    await writeFile(path.join(repo, 'package.json'), JSON.stringify({ dependencies }));
    await writeFile(path.join(repo, 'package-lock.json'), JSON.stringify({ packages: {
      '': { dependencies }, 'node_modules/fixture': { version: '1.0.0', integrity: 'sha512-fixture' },
    } }));
    await writeFile(path.join(source, 'package.json'), JSON.stringify(metadata));
    await writeFile(path.join(source, 'index.js'), 'export {};');
    const asset = { dependency: 'fixture', packageName: 'fixture', version: '1.0.0',
      destination: 'public/fixture', copies: [['.', '.']], required: ['index.js'], treeSha256: await treeDigest(source) };
    await materializeAssets(repo, [asset]);
    await writeFile(path.join(source, 'index.js'), 'changed');
    await assert.rejects(materializeAssets(repo, [asset]), /digest mismatch/);
    assert.equal(await treeDigest(destination), asset.treeSha256);
  } finally { await rm(repo, { recursive: true, force: true }); }
});
