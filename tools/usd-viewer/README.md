# OpenUSD browser binding

The runtime downloaded during npm ci is an approved legacy artifact release,
not a verified C++ source rebuild. Its bytes and original Studio revision are
pinned in tools/scripts/viewerRuntimeParams.js. Do not edit the generated
files in web/public/usd-viewer/bindings.

To build an isolated candidate from the pinned OpenUSD and SDK revisions:

```bash
node tools/usd-viewer/build-bindings.mjs --bootstrap
```

The candidate is written to .cache/usd-wasm/candidate, never the active viewer.
Alternatively supply OPENUSD_EMSCRIPTEN_SOURCE and EMSDK checkouts matching
wasm-build-lock.json. The script prints candidate hashes. The candidate
source and compiler pins do not claim provenance for the legacy release.
A promoted build must pass the browser regression, including uniform
displayColor interpolation, and have independently reproduced hashes.

## Comau N-220-27 USDZ regression

With the Studio frontend and backend running, use `npm run test:usd:n220`.
Set `STUDIO_URL` to override the default `http://127.0.0.1:5173`, or
`CHROME_PATH` to use a local Chrome executable with Playwright.

The fixture is the first Studio-exported USDZ with an edited shoulder and
elbow, stored gzip-compressed. It includes the robot geometry and source
license. The test moves the shoulder and checks that the elbow follows. It then edits
the elbow, reloads Studio, recovers both joint poses, and compares their
rendered world transforms after opening the second USDZ alone.

Robot asset by Comau, distributed under CC BY 4.0. Studio edits the pose
and packages the source layers. [Original N220-27 dataset at the fixture revision](https://huggingface.co/datasets/Comau/N220-27/tree/23af882268334b945e36955107603f904b83d554).

The **N-220-27 USDZ regression** GitHub Actions workflow runs this test, the six pose-layer orders, and the conversion check on
pull requests and pushes to `urdf-studio-main` or `main` that touch the viewer, export code, or
test inputs. It also supports manual runs.

## Pose-layer selection regression

With Studio running, use `npm run test:usd:layer-order`. The test opens a base
USD and two successive pose layers in all six input orders. Each case uses a
fresh browser context and checks the rendered elbow position. It accepts the
same `STUDIO_URL` and `CHROME_PATH` overrides as the N-220-27 regression.

Run the conversion check with `npm run test:usd:n220-conversion`. It clicks
**Convert to URDF**, verifies all seven link names, saves a rename from
`link_6` to `tool_flange`, and reopens the editor to verify the edit.
