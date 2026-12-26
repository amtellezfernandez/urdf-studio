import { promises as fs } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { VIEWER_ASSETS } from "./viewerAssetParams.js";
import { materializeAdapters, materializeRuntimes } from "./materialize-runtime-assets.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));
const json = async file => JSON.parse(await fs.readFile(file, "utf8"));

export async function treeDigest(directory, ignoredTopLevel = []) {
  const files = [];
  async function walk(current) {
    for (const entry of await fs.readdir(current, { withFileTypes: true })) {
      if (current === directory && ignoredTopLevel.includes(entry.name)) continue;
      const file = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(file);
      else if (entry.isFile()) files.push(path.relative(directory, file).split(path.sep).join("/"));
      else throw new Error(`Unexpected non-regular asset: ${file}`);
    }
  }
  await walk(directory);
  const digest = createHash("sha256");
  for (const file of files.sort()) {
    const hash = createHash("sha256").update(await fs.readFile(path.join(directory, file))).digest("hex");
    digest.update(`${file}\0${hash}\n`);
  }
  return digest.digest("hex");
}

export async function materializeAssets(repo = root, assets = VIEWER_ASSETS) {
  const { dependencies } = await json(path.join(repo, "package.json"));
  const { packages } = await json(path.join(repo, "package-lock.json"));
  for (const asset of assets) {
    const pin = asset.dependency === asset.packageName ? asset.version : `npm:${asset.packageName}@${asset.version}`;
    const lock = packages[`node_modules/${asset.dependency}`];
    const src = path.join(repo, "node_modules", asset.dependency);
    const dst = path.join(repo, asset.destination);
    const installed = await json(path.join(src, "package.json"));
    if (dependencies[asset.dependency] !== pin || packages[""].dependencies[asset.dependency] !== pin ||
        lock?.version !== asset.version || !lock.integrity?.startsWith("sha512-") ||
        installed.name !== asset.packageName || installed.version !== asset.version) {
      throw new Error(`Unapproved or unlocked viewer dependency: ${asset.dependency}`);
    }
    await fs.mkdir(path.dirname(dst), { recursive: true });
    const staging = await fs.mkdtemp(`${dst}.tmp-`);
    try {
      for (const [source, target] of asset.copies) {
        const output = path.join(staging, target);
        await fs.mkdir(path.dirname(output), { recursive: true });
        await fs.cp(path.join(src, source), output, { recursive: true });
      }
      for (const file of asset.required) {
        if (!(await fs.stat(path.join(staging, file))).isFile()) throw new Error(`Missing viewer asset: ${file}`);
      }
      if (await treeDigest(staging) !== asset.treeSha256) throw new Error(`Viewer asset digest mismatch: ${asset.dependency}`);
      // Avoid replacing unchanged files (including on repeated dev/build invocations).
      let current;
      try { current = await treeDigest(dst); } catch { /* Missing or invalid output is regenerated. */ }
      if (current !== asset.treeSha256) {
        await fs.rm(dst, { recursive: true, force: true });
        await fs.rename(staging, dst);
      }
      if (!process.argv.includes("--quiet")) console.log(`Viewer assets verified: ${asset.dependency}@${asset.version}`);
    } finally {
      await fs.rm(staging, { recursive: true, force: true });
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  (async () => {
    await materializeRuntimes(root, { offline: process.argv.includes("--offline") });
    await materializeAdapters(root, treeDigest);
    await materializeAssets();
  })().catch(error => {
    console.error("Unable to materialize viewer assets; run npm ci:", error);
    process.exitCode = 1;
  });
}
