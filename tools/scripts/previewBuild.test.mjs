import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensurePreviewBuild } from "./previewBuild.mjs";
import { applyRuntimeEnvOverrides, buildRuntimeUrls, recoverLoopbackPorts } from "./runConfig.js";
import { runtimeConfig } from "../../config/runtime.js";
import { buildDevServerProxy } from "../../config/devServerProxy.js";

test("preview reuses verified output and rebuilds on input or output changes", async t => {
  const root = await mkdtemp(join(tmpdir(), "studio-preview-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const dir of ["web/src", "web/public", "web/dist", "config", "runtime"]) {
    await mkdir(join(root, dir), { recursive: true });
  }
  const index = join(root, "web/dist/index.html");
  let builds = 0;
  const build = () => writeFile(index, String(++builds));
  const start = () => ensurePreviewBuild(root, {}, build);
  await start();
  await start();
  assert.equal(builds, 1);
  await writeFile(join(root, "web/src/app.ts"), "export {};");
  await start();
  await start();
  assert.equal(builds, 2);
  await writeFile(index, "damaged");
  await start();
  assert.equal(builds, 3);
  await ensurePreviewBuild(root, { VITE_API_BASE_URL: "/other" }, build);
  assert.equal(builds, 4);
});

test("a busy API port changes the live proxy target without rebuilding the preview", async t => {
  const root = await mkdtemp(join(tmpdir(), "studio-preview-port-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const dir of ["web/src", "web/public", "web/dist", "config", "runtime"]) {
    await mkdir(join(root, dir), { recursive: true });
  }
  const base = { ...runtimeConfig, api: { host: "127.0.0.1", bindHost: "127.0.0.1", port: 8000 } };
  const { runtimeConfig: fallback } = await recoverLoopbackPorts(base, {
    portAvailabilityChecker: async (_, port) => port !== 8000,
  });
  let builds = 0;
  for (const config of [base, fallback]) {
    const env = applyRuntimeEnvOverrides({}, config, { preview: true });
    assert.equal(env.VITE_API_BASE_URL, "/api");
    await ensurePreviewBuild(root, env, () => writeFile(join(root, "web/dist/index.html"), String(++builds)));
  }
  assert.equal(builds, 1);
  const proxy = buildDevServerProxy({ runtimeConfig: fallback, runtimeUrls: buildRuntimeUrls(fallback) });
  assert.equal(proxy["/api"].target, "http://127.0.0.1:8001");
});
