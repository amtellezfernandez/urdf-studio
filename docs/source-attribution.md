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

Locally modified USD adapters (MaterialX integration, Gaussian splatting,
VDB) and compiled MuJoCo/OpenUSD WASM runtime artifacts are intentionally
retained with their source attribution. They are not interchangeable with
unmodified npm packages. Moving compiled artifacts out of Git requires
a separate audited, immutable artifact/build pipeline and compatibility
testing; the npm materializer does not rebuild those binaries.
