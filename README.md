# URDF Studio

URDF Studio is a simulator-transfer workbench: author or import a robot-world scene once, then open and validate that same scene in external targets such as Genesis, MuJoCo, PyBullet, and Blender.

One command opens the app. The launcher manages the supporting local services for you.

## See It First

<p align="center">
  <img src="docs/assets/quickstart-load.gif" alt="URDF Studio loading the built-in sample motion into the robotics workspace" width="900">
</p>

One click loads a sample robot, scene objects, cameras, and sample motion for a quick workspace check.

<p align="center">
  <img src="docs/assets/workspace-tour.gif" alt="URDF Studio 3D workspace with robot, joints, scene objects, cameras, and simulator transfer controls" width="900">
</p>

Use the workspace to inspect joints, links, cameras, scene objects, and prepared simulator targets in one dense desktop surface.

## Start Here

```bash
git clone https://github.com/amtellezfernandez/urdf-studio.git
cd urdf-studio
npm run setup
npm run start
```

Open:

```text
http://127.0.0.1:5173
```

Use `npm run start` for demos, verification, and normal work.

## What Should Happen

Run `npm start` to build Studio and serve it locally, then click **Open in local browser**. Terminals without hyperlink support show the address. Use `npm start -- --debug` for the development server, hot reload and service logs.

### Command-line options

Use `npm start -- --help` or `npm run setup -- --help` for the current options. The first `--` passes the remaining flags to Studio. With the CLI, use `urdf-studio start --help` or `urdf-studio setup --help`.

| Command | Options |
| --- | --- |
| Start locally | `--debug`, `--web-port`, `--api-port`, `--ikd-port` |
| Share a session | `--team`, `--team-host`, `--allow-remote`, `--ack-remote-exposure` |
| Override addresses | `--web-host`, `--api-host`, `--web-bind-host`, `--api-bind-host`, `--ikd-host` |
| Bypass version gate | `--allow-outdated` |
| Setup runtimes | `--with-simulators`, `--with-simulator-containers`, `--with-genesis`, `--with-mjx`, `--with-mjlab`, `--twin` |
| Setup access and tools | `--auth` (alias `--tokens`), `--install-global-ilu` |

Fast smoke test:

1. Open `http://127.0.0.1:5173`.
2. Click `Play Sample Motion`.
3. The robot pose, joint values, velocity fields, and camera list should update without UI freezes.
4. Open `Simulation Prep` and check that compatible targets report the expected prepared file type.

## Prerequisites

- Node.js and npm
- `uv` from <https://astral.sh/uv>. No separate Python install is required; setup creates the Python 3.12 backend runtime through `uv`.
- Linux build tools for native Python dependencies:

```bash
sudo apt-get update
sudo apt-get install python3-dev build-essential libosmesa6
```

`libosmesa6` gives the headless simulator workers a CPU software-OpenGL path.
Genesis builds an offscreen renderer even for physics-only rollouts; without a
software-GL fallback it requires a GPU EGL context, which fails when another
process already holds the GPU (for example the browser's 3D viewport under
WSLg). OSMesa keeps cross-simulator scenario runs working regardless.

On macOS, setup attempts the app and workspace viewer runtimes. Some optional native collision and simulation packages are skipped when their wheels are not portable across local Python environments.

## Setup

```bash
npm run setup
```

Setup installs the app dependencies and local runtime used by URDF Studio. It can take a while the first time.

By default, `npm run setup` installs the app dependencies, the unified Python runtime, and portable backend packages only. It never installs NVIDIA drivers, CUDA toolkits, NVIDIA Container Toolkit, or system packages.

Blender, Genesis, PyBullet, and simulator containers are optional profiles. The base app remains usable if an optional target runtime is absent on the current laptop.

During setup, `npm` and `uv` stream live output in the terminal so long installs do not look stalled.

Blender layout round-trip sessions use a local Blender runtime. Run `npm run setup:simulators` to install the managed Blender 4.5 LTS runtime under `.cache/blender-runtime` on Linux and WSL x64 along with the other local simulator runtimes. On macOS or Windows, Studio uses the native Blender app/executable; set `URDF_STUDIO_BLENDER_PATH` to a Blender executable, `.app` bundle, or install directory.

Useful setup commands:

```bash
npm run setup:check
npm run setup -- --twin
npm run setup -- --with-mjx
npm run setup -- --with-mjlab
```

Local simulator setup:

```bash
npm run setup:simulators
```

This installs Blender, Genesis, and PyBullet local runtimes. Add MJX or MJLab separately when needed.

Advanced per-runtime installs:

```bash
URDF_STUDIO_INSTALL_GENESIS=1 npm run setup
URDF_STUDIO_INSTALL_PYBULLET=1 npm run setup
```

Heavy simulator container image builds are separate from local simulator setup. Use this only when you need containerized simulators and have Docker/GPU support ready:

```bash
npm run setup:simulator-containers
```

Direct manual installs into the managed Python environment:

```bash
uv pip install --python .venv/bin/python3 genesis-world==1.1.0 imgui-bundle==1.92.801 "torch>=2.8"
uv pip install --python .venv/bin/python3 pybullet
```

Default `npm run setup` install inventory:

- `node_modules` for the web app and local tooling
- `.venv` with the unified Python runtime used by backend services
- Portable backend Python packages required by URDF Studio

Not installed by default:

- Blender runtime
- Genesis
- MJX / JAX native simulation runtime
- MJLab / MuJoCo Warp validation runtime
- PyBullet
- Simulator container images
- Every simulator globally

## WSL2 Simulator Setup

Use WSL2, not WSL1. The core app, URDF loading, PyBullet, MuJoCo, MJLab, Genesis, MJX containers, and managed Blender are the supported WSL path when the host has the required display, GPU, and Docker features. Setup detects the machine first; add individual runtimes only with an explicit setup profile.

Before installing heavy simulator runtimes, check the basics inside WSL:

```bash
nvidia-smi
docker version
npm run simulator:compatibility
npm run setup:check
```

If you want GPU-accelerated simulator containers, Docker must be available inside WSL and the NVIDIA container runtime must work:

```bash
docker run --rm --gpus all nvidia/cuda:12.4.1-base-ubuntu22.04 nvidia-smi
```

WSL target behavior:

- Genesis uses CUDA when `nvidia-smi` and `libcuda` are visible; otherwise it falls back to CPU. For interactive workspace opens, Genesis performance mode is off by default to avoid slow static-shape recompilation on every scene change; set `URDF_STUDIO_GENESIS_PERFORMANCE_MODE=1` only for long fixed-scene runs.
- PyBullet uses the WSLg D3D12 OpenGL path when `/dev/dxg`, the Mesa `d3d12` driver, and `/usr/lib/wsl/lib` are available. If a launch warning reports `llvmpipe`, PyBullet is on software OpenGL and mouse/camera interaction can be slow; use MuJoCo or Genesis until the WSL graphics stack is fixed.
- MuJoCo and MJLab use the desktop OpenGL path when WSLg/display is available, EGL when a headless NVIDIA GPU path is available, and OSMesa as the CPU fallback.
- MJX uses a Docker fast path when Docker and the NVIDIA runtime are available. Inspect it with `npm run simulator:container:build -- mjx --print` and `npm run simulator:container:plan -- mjx --workspace <workspace-dir>`.
- Blender uses a managed Linux runtime in WSL x64 when Blender is not already installed.
- Isaac Sim is intentionally blocked inside WSL. Use native Linux with the official NVIDIA workflow, or an official Isaac Sim container on a compatible native Linux GPU host.
- SAPIEN Vulkan rendering is intentionally blocked inside WSL. Use a native Linux GPU host with a Vulkan render device.

Do not install every simulator globally. Run `npm run setup` for the portable application runtime. Add each simulator only when you need it. Use `npm run simulator:container:plan -- <simulator-id>` to see the exact Docker command for simulator targets that should run in a container.

To inspect one simulator target before installing or launching it:

```bash
npm run simulator:compatibility -- genesis
npm run simulator:compatibility -- mjx
```

To prebuild every compatible managed simulator container for the current machine:

```bash
npm run simulator:container:build -- all --print
npm run simulator:container:build -- all
npm run simulator:container:plan -- all --workspace <workspace-dir>
```

## Run Modes

| Command | Use For |
| --- | --- |
| `npm run start` | Normal local app |
| `npm run team` | Intentional same-Wi-Fi or Tailnet sharing |
| `npm run start -- --help` | Runtime options |

Use `npm run start` when you want the real app.

## Common Workflows

### Load The Sample Motion

1. Start the app with `npm run start`.
2. Click `Play Sample Motion`.
3. Inspect the joint tree, velocity/effort fields, cameras, and scene objects.

### Load Your Own Robot

1. Use the `Robot` loader on the first screen.
2. Drop a URDF/Xacro folder, zip, or files with meshes.
3. Check the scene tree and joints panel after load.
4. Use `Reset Pose`, joint controls, and simulator preparation tools to inspect behavior.

### Prepare A Simulator Workspace

1. Load a robot-world scene.
2. Open `Simulation Prep`.
3. Pick a compatible target such as Blender, PyBullet, MuJoCo, MJLab, or Genesis.
4. Review whether the target uses URDF directly or needs a converted workspace file.

### Run A Scenario Across Simulators (`urdf-studio` CLI)

The scenario layer runs the same task, robot, and policy on multiple simulators and emits
one comparison report (formats: `docs/specs/SCENARIO_FORMAT.md`):

```bash
tools/urdf-studio doctor          # check which simulators/interchange deps are available
tools/urdf-studio demo            # carton pick-and-place on every available simulator
                                  # (emits report.html + episode.mp4 per sim)
tools/urdf-studio scenario validate scenarios/carton_sorting_0001
tools/urdf-studio scenario run scenarios/carton_sorting_0001 \
    --sim mujoco --sim genesis --out reports/scenario-runs/carton
tools/urdf-studio scenario report reports/scenario-runs/carton   # self-contained HTML playback
tools/urdf-studio scenario repro reports/scenario-runs/carton --out /tmp/repro-check
tools/urdf-studio pack publish carton_sorting_0001 1.0.0         # content-addressed pack
tools/urdf-studio pack pull carton_sorting_0001 1.0.0
tools/urdf-studio world usd-export <world-package.json> <out.usda>   # OpenUSD interchange
tools/urdf-studio world usd-import <scene.usd> <out.world-package.json>
```

Every run stages a frozen scenario copy, seeded episode manifests, digest-signed
trace/decision artifacts, and environment fingerprints — `scenario repro` re-runs a
recorded run and verifies the outcomes match. Set
`URDF_WORLD_ROLLOUT_CLI=tools/world_rollout_cli.sh` to drive the same episodes from the
rollout UI. External VLA policies plug in over WebSocket
(`docs/specs/SCENARIO_POLICY_PROTOCOL.md`).

Zero-install one-command demo via Docker:

```bash
docker build -t urdf-studio-demo -f docker/demo/Dockerfile .
docker run --rm -v "$PWD/demo-out:/out" urdf-studio-demo
# -> demo-out/carton-demo/{comparison.json, report.html, <sim>/episode-0/episode.mp4}
# add --build-arg WITH_GENESIS=1 for the full two-simulator comparison
```

## Sharing

Local start is private to your laptop. For a shared demo or team session:

```bash
npm run team
```

Open the printed Team URL on the server laptop, use `Share`, then send the collaboration link to the people who should join. Use sharing only on a network you trust.

## Troubleshooting

### Setup Fails Creating Python 3.12

Use `uv` to install Python 3.12, then rerun setup:

```bash
uv python install 3.12
npm run setup
```

Advanced: point setup at a specific interpreter instead of the `uv` managed one:

```bash
URDF_STUDIO_BACKEND_BOOTSTRAP_PYTHON=/path/to/python3.12 npm run setup
```

### The App Does Not Open

Run:

```bash
npm run start
```

Then use the URL printed in the `Ready:` block.

### Port 5173 Is Busy

Use another app port:

```bash
npm run start -- --web-port 3001
```

### The UI Opens But Actions Fail

Restart from the launcher:

```bash
npm run start
```

### Sample Motion Does Not Move

- Use `npm run start`.
- Confirm `Play Sample Motion` toggles to pause.
- Confirm joint angle and velocity values update.
- Refresh the page and repeat the smoke test.

## Security Defaults

`npm run start` is local-only by default.

For collaboration, prefer:

```bash
npm run team
```

Advanced network options are available through `npm run start -- --help`, but normal sharing should use `npm run team`.

## Documentation

- [User Guide](docs/USER_GUIDE.md) - first launch, UI map, workflows, and troubleshooting.
- [Setup Guide](docs/SETUP.md) - installation, launch modes, sharing, and runtime checks.
- [Documentation Index](docs/README.md) - advanced operation guides and public file/session specs.

## Developer Checks

```bash
npm run release:check
npm run simulator:workspace:check:fixtures
npm run simulator:blender:check:fixtures
npm run lint
npm run typecheck
npm run test
npm run build
```

## License And Contributions

URDF Studio is research-use source-available software under the
[Research Use License 1.1](LICENSE), not MIT, Apache or OSI open source.
Local noncommercial research modifications are permitted. Commercial use,
independent releases, redistribution outside your research team and rebranded
derivatives require prior written permission, including for universities.
Modifications put into use must be offered upstream within 30 days or before
publishing dependent results, whichever comes first; maintainer acceptance is
not guaranteed. Independent research code and results remain yours.

Issues and PRs do not require an individually signed collaboration agreement,
copyright assignment or direct repository write access. Fork the repository and
target `urdf-studio-main`; see [CONTRIBUTING.md](CONTRIBUTING.md).
Contributors retain ownership and grant the published additional commercial,
transfer and relicensing rights to Alba Maria Tellez Fernandez in LICENSE section 5.
[CLA.md](CLA.md) now redirects to those published terms.

Third-party code, robot assets, datasets, model weights and dependencies retain
their own licenses. Existing separately signed agreements remain applicable.
