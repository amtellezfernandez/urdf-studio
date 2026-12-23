#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { PACKAGE_SURFACE_CHECK } from "./packageSurfaceParams.js";

const rootDir = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const npmignoreFile = resolve(rootDir, PACKAGE_SURFACE_CHECK.npmignorePath);
const sha256 = (contents) => createHash("sha256").update(contents).digest("hex");
const formatBytes = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MiB`;

// Stable digest of the *shipped* relative paths and file content, not mtimes.
export const vendorTreeDigest = (files, root, readFile) => {
  const hash = createHash("sha256");
  const sorted = [...files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  for (const file of sorted) {
    hash.update(`${file.path.slice(root.length)}\0${sha256(readFile(file.path))}\n`);
  }
  return hash.digest("hex");
};

export const evaluatePackageSurface = (pack, {
  policy = PACKAGE_SURFACE_CHECK,
  readFile = (file) => readFileSync(resolve(rootDir, file)),
  hasNpmignore = existsSync(npmignoreFile),
} = {}) => {
  const failures = [];
  if (!hasNpmignore) failures.push("missing .npmignore; package contents must not depend on .gitignore fallback.");
  if (pack.entryCount !== pack.files.length) failures.push("package entry count does not match file inventory.");
  if (pack.size > policy.maxPackedBytes) failures.push(`package size ${formatBytes(pack.size)} exceeds ${formatBytes(policy.maxPackedBytes)}.`);
  if (pack.unpackedSize > policy.maxUnpackedBytes) failures.push(`package unpacked size ${formatBytes(pack.unpackedSize)} exceeds ${formatBytes(policy.maxUnpackedBytes)}.`);

  const bundleFiles = new Map(policy.vendorBundles.map(bundle => [bundle.root, []]));
  let ownedEntries = 0;
  for (const file of pack.files) {
    // All files, including vendor bundles, are subject to the same deny rules.
    if (policy.blockedPathPrefixes.some(prefix => file.path.startsWith(prefix)) ||
      policy.blockedPathPatterns.some(pattern => pattern.test(file.path))) {
      failures.push(`blocked package path: ${file.path}`);
    }
    const matching = policy.vendorBundles.filter(bundle => file.path.startsWith(bundle.root));
    if (matching.length > 1) failures.push(`overlapping vendor bundles: ${file.path}`);
    if (matching.length === 1) bundleFiles.get(matching[0].root).push(file);
    else ownedEntries++;
  }
  if (ownedEntries > policy.maxOwnedEntryCount) failures.push(`non-vendor entry count ${ownedEntries} exceeds ${policy.maxOwnedEntryCount}.`);

  const bundles = [];
  for (const bundle of policy.vendorBundles) {
    const files = bundleFiles.get(bundle.root);
    const bytes = files.reduce((total, file) => total + file.size, 0);
    bundles.push({ root: bundle.root, count: files.length, bytes });
    if (files.length > bundle.maxEntryCount) failures.push(`${bundle.root}: entry count ${files.length} exceeds ${bundle.maxEntryCount}.`);
    if (bytes > bundle.maxUnpackedBytes) failures.push(`${bundle.root}: unpacked size ${formatBytes(bytes)} exceeds ${formatBytes(bundle.maxUnpackedBytes)}.`);
    if (!files.some(file => file.path === bundle.root + bundle.licenseFile)) failures.push(`${bundle.root}: missing shipped license.`);
    if (!files.some(file => file.path === bundle.root + "package.json")) failures.push(`${bundle.root}: missing shipped package metadata.`);
    try {
      const metadata = JSON.parse(readFile(bundle.root + "package.json"));
      if (metadata.name !== bundle.packageName || metadata.version !== bundle.version) failures.push(`${bundle.root}: unapproved package identity/version.`);
      if (vendorTreeDigest(files, bundle.root, readFile) !== bundle.treeSha256) failures.push(`${bundle.root}: vendor tree digest mismatch; review and pin the new distribution.`);
    } catch (error) {
      failures.push(`${bundle.root}: could not validate vendor metadata/content: ${error.message}`);
    }
  }
  return { failures, ownedEntries, bundles };
};

const main = () => {
  const result = spawnSync(PACKAGE_SURFACE_CHECK.npmCommand, PACKAGE_SURFACE_CHECK.npmPackDryRunArgs, {
    cwd: rootDir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.status !== 0) throw new Error(`npm pack --dry-run failed.\n${result.stdout}\n${result.stderr}`);
  const [pack] = JSON.parse(result.stdout);
  if (!pack) throw new Error("npm pack --dry-run did not return package metadata.");
  const { failures, ownedEntries, bundles } = evaluatePackageSurface(pack);
  if (failures.length) {
    console.error("[package-surface] failed");
    failures.forEach(failure => console.error(`- ${failure}`));
    process.exitCode = 1;
    return;
  }
  console.log(`[package-surface] OK ${ownedEntries} non-vendor files, ${pack.entryCount} total files, ${formatBytes(pack.size)} packed, ${formatBytes(pack.unpackedSize)} unpacked`);
  for (const bundle of bundles) console.log(`[package-surface] vendor ${bundle.root}: ${bundle.count} files, ${formatBytes(bundle.bytes)}`);
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
