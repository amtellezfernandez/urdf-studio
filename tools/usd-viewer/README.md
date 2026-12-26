# C++ browser runtime candidates

The approved legacy runtime release remains pinned by
`tools/scripts/viewerRuntimeParams.js`. It must not be overwritten by a build.
The source revisions below are compatible candidates, not a reconstruction of
the undocumented original compiler provenance.

Build either candidate from the immutable Linux/amd64 compiler container
(Docker is required; run from the repository root):

```bash
node tools/usd-viewer/build-bindings.mjs --bootstrap
node tools/usd-viewer/build-bindings.mjs --mujoco
```

Each invocation creates a distinct empty output directory under
`.cache/wasm-cpp/`. The recipe verifies its compiler version, Git commit
identities, and SHA-256 of archive inputs before compiling. All MuJoCo libraries
are compiled from source; no third-party prebuilt archives are linked.
OpenUSD's Tint dependency graph is fetched from immutable commits recorded by
its pinned DEPS files and checked after each checkout.

The WASM C++ reproducibility workflow runs two independent compilations per
engine, compares every output byte and verifies SHA-256 manifests, then
replaces the runtime only in an isolated browser testing workspace. The
workflow has read-only repository permissions and never publishes artifacts
to a release. Candidate artifacts are retained for seven days. Only promote a
new release after the two independent builds, both browser tests, and standard
Studio CI succeed; update the release manifest in a separate reviewed commit.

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
To also test Blender, set `URDF_STUDIO_BLENDER_PATH` before starting the backend
and `BLENDER_PATH` for the test. The test opens both the GLB and the downloaded
Blender rig, checks the seven link poses and colors, and moves all six joints.
It saves all six edits together, opens the edited file in a fresh Blender
process with scripts disabled, and checks Rotation Z, Angle, and each link
frame against the URDF. It rotates each joint again to verify the drivers.
It verifies that the elbow follows the shoulder while retaining its local angle.
With scripts disabled, select a joint and use **Rotate** around local Z or
enter an absolute angle in **Transform → Rotation Z**. The read-only **Custom
Properties → Angle** shows the actual joint angle after either edit. Both the
readout and the link stop at the URDF limits. **Open in Blender with angle
limits** also clamps the Rotation Z input using Studio's launch handler.
