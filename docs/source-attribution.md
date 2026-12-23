# Third-party source attribution

URDF Studio includes the browser MuJoCo and OpenUSD viewer runtime assets adapted from
[Mechaverse](https://github.com/jurmy24/mechaverse) (MIT License), copyright the Mechaverse contributors.

## Generated browser viewer dependencies

`npm ci` reconstructs the standalone viewer distributions using
`tools/scripts/viewerAssetParams.js` and `materialize-viewer-assets.mjs`.
The same materializer runs before dev, start, and all npm build variants.
The distributions are not tracked in Git or included in the npm source
tarball; Vite copies them into the deployed static output.

| Runtime | Package | Version | Generated destination |
| --- | --- | --- | --- |
| MuJoCo | three | 0.150.1 | `web/public/mujoco/modules/three` |
| OpenUSD | three | 0.163.0 | `web/public/usd-viewer/vendor/three` |
| OpenUSD | fflate | 0.8.3 | `web/public/usd-viewer/vendor/fflate` |
| OpenUSD | @needle-tools/materialx | 1.9.0 | `web/public/usd-viewer/vendor/materialx/npm` |

Versions are intentionally independent of the main application's Three.js
version. The aliases and lockfile pin package identity and npm integrity.
The manifest pins the exact generated file tree (SHA-256 of sorted paths
and file hashes); the materializer performs no downloads or code rewrites.
Licenses are copied along with the distributions. The USD import map no
longer needs a Three.js CDN at runtime.

To upgrade or add a distribution, update the exact npm dependency and
lockfile, review changes and license, update the manifest's copies,
required files, and reviewed digest, and add its destination to both
ignore files. Run `npm ci`, `npm test`, `npm run package:check`, and
`npm run build` before merging. Existing package size and repo-owned file
limits are unchanged. Generated assets must not be committed.

## Viewer runtime release and custom implementations

The MuJoCo and OpenUSD runtime files are distributed by the
[viewer-runtimes-v1 release](https://github.com/amtellezfernandez/urdf-studio/releases/tag/viewer-runtimes-v1).
They match the six files from Studio revision
`6097fd9243139b76cccdcb7ba4fc94a671df8c16` byte for byte.
`tools/scripts/viewerRuntimeParams.js` pins every file's size and SHA-256;
`npm ci` downloads missing files and verifies them before installation.
A changed, missing, or truncated release cannot silently enter the build.
With installed assets, `node tools/scripts/materialize-viewer-assets.mjs --offline`
verifies and reconstructs the static outputs without contacting the release.
No WASM files or generated viewer distributions are shipped in the source tarball.

The editable custom MaterialX, Gaussian-splat and VDB implementations are
in `viewer-adapters/`. Their original notices and provenance manifests are
preserved, and each complete source tree is content-pinned. The materializer
copies those sources unchanged into the original browser URLs. In particular,
the MaterialX and Gaussian upstream revisions recorded in their provenance
were not retrievable at migration time; do not make a clean install depend
on them. These snapshots are intentional source inputs, not compiled binaries.
To change one, review the source diff and license, update the reviewed tree
digest in the manifest, and run the complete CI including the USDZ regression.

The current release is reproducible as an exact artifact distribution, not
a proven bit-for-bit build from C++ source. The original source revisions and
compiler provenance were not recorded for both legacy binaries.
`tools/usd-viewer/wasm-build-lock.json` pins an OpenUSD source and SDK
candidate; the candidate build is isolated from released/runtime outputs.
A future release requires recording the complete toolchain and dependencies,
independent compiler builds with matching hashes, and passing browser and
simulator tests before changing the approved artifact manifest.
