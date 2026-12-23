# OpenUSD browser binding

The checked-in files under `web/public/usd-viewer/bindings/` are the runtime
artifacts used by the application. They are not hand-edited: regenerate them
from the pinned OpenUSD/HdEmscripten source before replacing them.

The current artifact was built from OpenUSD `pxrInternal_v0_24` and contains a
custom `Emscripten_Rprim`. The application-side renderer supports `constant`,
`uniform`, and `vertex` display colors, but the current binary still rejects
`uniform` in its Hydra primvar sync. A rebuilt binding must make this check
pass in the browser before it is committed:

```text
displayColor interpolation=uniform -> updatePrimvar(..., "uniform")
```

The source and Emscripten SDK are intentionally build inputs, not vendored
runtime files. To bootstrap the pinned source and Emscripten 3.1.55 into the
repository cache and build the binding, run:

```bash
node tools/usd-viewer/build-bindings.mjs --bootstrap
```

For CI or an already provisioned machine, set `OPENUSD_EMSCRIPTEN_SOURCE` to
the `needle/feature/wasm-improvements` checkout and `EMSDK` to the activated
Emscripten checkout, then run the same script without `--bootstrap`.

## Comau N-220-27 USDZ regression

With the Studio frontend and backend running, use `npm run test:usd:n220`.
Set `STUDIO_URL` to override the default `http://127.0.0.1:5173`, or
`CHROME_PATH` to use a local Chrome executable with Playwright.

The fixture is the first Studio-exported USDZ with an edited shoulder and
elbow, stored gzip-compressed. It includes the robot geometry and source
license. The test moves only the shoulder, checks the elbow relative to it,
and compares both rendered world transforms after opening the second USDZ
alone in a new browser context.

Robot asset by Comau, distributed under CC BY 4.0. Studio edits the pose
and packages the source layers. [Original N220-27 dataset at the fixture revision](https://huggingface.co/datasets/Comau/N220-27/tree/23af882268334b945e36955107603f904b83d554).

The **N-220-27 USDZ regression** GitHub Actions workflow runs this test on
pull requests and pushes to `urdf-studio-main` or `main` that touch the viewer, export code, or
test inputs. It also supports manual runs.

## Pose-layer selection regression

With Studio running, use `npm run test:usd:layer-order`. The test opens a base
USD and two successive pose layers in all six input orders. Each case uses a
fresh browser context and checks the rendered elbow position. It accepts the
same `STUDIO_URL` and `CHROME_PATH` overrides as the N-220-27 regression.
