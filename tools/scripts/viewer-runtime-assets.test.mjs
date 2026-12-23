import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { materializeAdapters, materializeRuntimes } from "./materialize-runtime-assets.mjs";
import { treeDigest } from "./materialize-viewer-assets.mjs";
import { GENERATED_VIEWER_RUNTIME_DIRS, VIEWER_RUNTIME_RELEASE, VIEWER_ADAPTERS } from "./viewerRuntimeParams.js";
import { PACKAGE_SURFACE_CHECK } from "./packageSurfaceParams.js";

const root = fileURLToPath(new URL("../..", import.meta.url));

test("clean installation verifies all six release files and all adapted source trees offline", async () => {
  await materializeRuntimes(root, {
    offline: true,
    download: () => { throw new Error("Unexpected network access"); },
  });
  assert.equal(VIEWER_RUNTIME_RELEASE.files.length, 6);
  for (const adapter of VIEWER_ADAPTERS) {
    assert.equal(await treeDigest(path.join(root, adapter.source)), adapter.treeSha256);
    assert.equal(await treeDigest(path.join(root, adapter.destination), adapter.nestedGenerated), adapter.treeSha256);
    assert.ok((await fs.stat(path.join(root, adapter.source, "LICENSE"))).isFile());
  }
  for (const directory of GENERATED_VIEWER_RUNTIME_DIRS) {
    assert.equal(execFileSync("git", ["ls-files", "--", directory], { cwd: root, encoding: "utf8" }), "");
    assert.ok(PACKAGE_SURFACE_CHECK.blockedPathPrefixes.includes(directory + "/"));
    execFileSync("git", ["check-ignore", directory + "/"], { cwd: root });
  }
});

test("release materialization is bounded, digest checked, offline reusable, and fails closed", async t => {
  const repo = await fs.mkdtemp(path.join(os.tmpdir(), "viewer-runtime-test-"));
  t.after(() => fs.rm(repo, { recursive: true, force: true }));
  const bytes = Buffer.from("runtime fixture");
  const entry = { path: "public/runtime.wasm", bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex") };
  const release = { url: "https://example.invalid/release/", files: [entry] };
  await assert.rejects(materializeRuntimes(repo, { release, offline: true }), /offline runtime/);
  await assert.rejects(materializeRuntimes(repo, { release, download: async () => new Response(Buffer.alloc(bytes.length)) }), /digest mismatch/);
  await assert.rejects(materializeRuntimes(repo, { release, download: async () => new Response(Buffer.alloc(bytes.length + 1)) }), /exceeds approved size/);
  await assert.rejects(fs.stat(path.join(repo, entry.path)), { code: "ENOENT" });
  await materializeRuntimes(repo, { release, download: async () => new Response(bytes) });
  await materializeRuntimes(repo, { release, offline: true });
  assert.deepEqual(await fs.readFile(path.join(repo, entry.path)), bytes);
});

test("adapter changes require updated digest and preserve previous output on failure", async t => {
  const repo = await fs.mkdtemp(path.join(os.tmpdir(), "viewer-adapter-test-"));
  t.after(() => fs.rm(repo, { recursive: true, force: true }));
  const source = path.join(repo, "source");
  await fs.mkdir(source);
  await fs.writeFile(path.join(source, "index.js"), "export {};");
  const adapter = { source: "source", destination: "output", treeSha256: await treeDigest(source), nestedGenerated: [] };
  await materializeAdapters(repo, treeDigest, [adapter]);
  await fs.writeFile(path.join(source, "index.js"), "changed");
  await assert.rejects(materializeAdapters(repo, treeDigest, [adapter]), /Unreviewed viewer adapter source/);
  assert.equal(await treeDigest(path.join(repo, "output")), adapter.treeSha256);
});
