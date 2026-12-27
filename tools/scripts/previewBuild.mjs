import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import { join } from "node:path";
import { treeDigest } from "./materialize-viewer-assets.mjs";

// Keep the receipt outside the served directory and publish it only after postbuild succeeds.
export async function ensurePreviewBuild(root, env, build) {
  const output = join(root, "web/dist");
  const receipt = join(root, "node_modules/.vite/urdf-studio-preview.json");
  const inputs = createHash("sha256");
  const settings = Object.entries(env).filter(([key]) =>
    /^(VITE_|URDF_(IKD_|STUDIO_BUILD_SHA|STUDIO_PREVIEW)|VERCEL_GIT_COMMIT_SHA$|GITHUB_SHA$|CF_PAGES_COMMIT_SHA$|SOURCE_VERSION$)/.test(key)
  ).sort();
  inputs.update(JSON.stringify([process.version, settings]));
  for (const dir of ["web/src", "web/public", "config", "runtime"]) {
    inputs.update(await treeDigest(join(root, dir)));
  }
  for (const file of ["package.json", "package-lock.json", "node_modules/.package-lock.json",
    "web/index.html", "web/.env", "web/.env.local", "web/.env.production", "web/.env.production.local"]) {
    inputs.update(file);
    try {
      inputs.update(await fs.readFile(join(root, file)));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  const key = inputs.digest("hex");
  const previous = await fs.readFile(receipt, "utf8").catch(() => "");
  if (previous.startsWith(key + ":") && await fs.stat(join(output, "index.html")).catch(() => null)) {
    if (previous === key + ":" + await treeDigest(output)) return;
  }
  await fs.rm(receipt, { force: true });
  await build();
  await fs.mkdir(join(root, "node_modules/.vite"), { recursive: true });
  await fs.writeFile(receipt, key + ":" + await treeDigest(output));
}
