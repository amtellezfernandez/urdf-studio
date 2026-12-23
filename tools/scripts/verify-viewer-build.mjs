import path from "node:path";
import { fileURLToPath } from "node:url";
import { treeDigest } from "./materialize-viewer-assets.mjs";
import { materializeRuntimes } from "./materialize-runtime-assets.mjs";
import { VIEWER_ASSETS } from "./viewerAssetParams.js";
import { VIEWER_RUNTIME_RELEASE, VIEWER_ADAPTERS } from "./viewerRuntimeParams.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const buildPath = file => file.replace(/^web\/public\//, "web/dist/");
await materializeRuntimes(root, {
  offline: true,
  release: { ...VIEWER_RUNTIME_RELEASE, files: VIEWER_RUNTIME_RELEASE.files.map(file => ({ ...file, path: buildPath(file.path) })) },
});
for (const asset of [...VIEWER_ASSETS, ...VIEWER_ADAPTERS]) {
  const output = path.join(root, buildPath(asset.destination));
  if (await treeDigest(output, asset.nestedGenerated) !== asset.treeSha256) {
    throw new Error(`Build omitted or modified viewer assets: ${output}`);
  }
}
console.log("Production viewer assets match reviewed runtime and adapter digests");
