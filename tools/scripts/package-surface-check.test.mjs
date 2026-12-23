import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluatePackageSurface, vendorTreeDigest } from "./package-surface-check.js";

const fixture = () => {
  const root = "web/public/robot-viewer/vendor/three/";
  const contents = new Map([
    [root + "package.json", Buffer.from('{"name":"three","version":"1.0.0"}')],
    [root + "LICENSE", Buffer.from("MIT")],
    [root + "index.js", Buffer.from("export {};")],
    ["web/src/main.js", Buffer.from("export {};")],
  ]);
  const readFile = path => {
    if (!contents.has(path)) throw new Error(`Missing ${path}`);
    return contents.get(path);
  };
  const pack = () => {
    const files = [...contents].map(([path, value]) => ({ path, size: value.length }));
    return { files, entryCount: files.length, size: 100, unpackedSize: files.reduce((n, file) => n + file.size, 0) };
  };
  const policy = {
    maxOwnedEntryCount: 1,
    maxPackedBytes: 120,
    maxUnpackedBytes: 200,
    blockedPathPrefixes: ["third_party/"],
    blockedPathPatterns: [/(^|\/)\.env($|\.)/],
    vendorBundles: [{ root, packageName: "three", version: "1.0.0", licenseFile: "LICENSE", maxEntryCount: 3,
      maxUnpackedBytes: 80, treeSha256: vendorTreeDigest(pack().files.filter(file => file.path.startsWith(root)), root, readFile) }],
  };
  return { root, contents, pack, policy, check: () => evaluatePackageSurface(pack(), { policy, readFile, hasNpmignore: true }) };
};

test("approved vendor files have their own bounded, verified budget", () => {
  const f = fixture();
  const result = f.check();
  assert.deepEqual(result.failures, []);
  assert.equal(result.ownedEntries, 1);
  assert.equal(result.bundles[0].count, 3);
});

test("ordinary code and lookalike vendor paths cannot bypass the original count", () => {
  const f = fixture();
  f.contents.set(f.root.slice(0, -1) + "-other/index.js", Buffer.from("export {};"));
  assert.ok(f.check().failures.some(message => message.includes("non-vendor entry count")));
});

test("vendor updates require renewed digest approval and remain within their budget", () => {
  const f = fixture();
  f.contents.set(f.root + "index.js", Buffer.from("export const modified = 1;"));
  assert.ok(f.check().failures.some(message => message.includes("digest mismatch")));
  f.contents.set(f.root + "extra.js", Buffer.alloc(100));
  const failures = f.check().failures;
  assert.ok(failures.some(message => message.includes("entry count")));
  assert.ok(failures.some(message => message.includes("unpacked size")));
});

test("vendor files still obey deny rules, metadata, licensing and aggregate budgets", () => {
  const f = fixture();
  f.contents.set(f.root + ".env", Buffer.from("not-allowed"));
  f.contents.delete(f.root + "LICENSE");
  f.contents.set(f.root + "package.json", Buffer.from('{"name":"three","version":"2.0.0"}'));
  f.policy.maxPackedBytes = 1;
  f.policy.maxUnpackedBytes = 1;
  const failures = f.check().failures;
  for (const fragment of ["blocked package path", "missing shipped license", "unapproved package identity/version", "package size", "package unpacked size"]) {
    assert.ok(failures.some(message => message.includes(fragment)), fragment);
  }
});
