# URDF Studio

## Local work

- Before implementing a feature or fix, search Studio, its runtime and viewer code, and the installed i-love-urdf package for existing implementations. Check Git history for removed or bypassed code. Reuse the existing implementation or explain the specific gap before adding new logic.

- Start with `git status -sb` and `git log -1 --oneline`. The development branch is `urdf-studio-main`. Preserve unrelated edits, stashes and worktrees.
- Run `npm start` from the repository root. Reuse an existing Studio session if the UI at http://127.0.0.1:5173/ and the API at http://127.0.0.1:8000/version respond. The launcher prepares viewer assets and starts both services.
- Use `npm run typecheck` for TypeScript changes. Run focused tests with `node_modules/.bin/vitest run --config config/vite.config.ts <test-file>` or `.venv/bin/python -m pytest -q <test-file>`.

## Recovery and export checks

Use `npm start` for the production preview and `npm start -- --debug` for browser tests that import development modules, including `tools/usd-viewer/test-joint-slider.mjs`. Run `node --test tools/usd-viewer/test-preview-import.mjs` against the preview to check the GitHub picker and joint controls.

Run the browser checks against a running Studio. Set `STUDIO_URL` for a different port. See [viewer test instructions](tools/usd-viewer/README.md) for fixtures and Blender setup.

| Change | Local check |
| --- | --- |
| Regular URDF drafts | `node --test tools/usd-viewer/test-local-urdf-recovery.mjs` |
| GitHub picker and Go2 recovery (live Unitree repository) | `node --test tools/usd-viewer/test-unitree-go2-recovery.mjs` |
| Native USD pose and USDZ export | `npm run test:usd:n220` |
| USD pose layer selection | `npm run test:usd:layer-order` |
| USD conversion, GLB and Blender rigs | `npm run test:usd:n220-conversion` |

- Regular URDF recovery uses `useLocalUrdfDraft.ts`. Native USD and converted URDF use `useNativeRobotDraft.ts`. Both live in `web/src/app/pages/index/` and share `robotDraftStorage.ts`. Keep their draft keys separate. Match pose updates to the draft ID before applying them.
- Verify recovery through **Review → Recover** after a real reload. Compare exact store values and rendered link transforms. Allow for viewer smoothing. A shoulder-only edit must move the elbow in world space while preserving its angle relative to the arm.
- For Blender checks, set `URDF_STUDIO_BLENDER_PATH` on the backend and `BLENDER_PATH` on the test process. The conversion test runs without Blender if the latter is unset.

## Test coverage and performance

- Add regressions beside the closest existing Vitest suite and run it with `node_modules/.bin/vitest run --config config/vite.config.ts <test-file>`. Cover partial and invalid recovered values, changed limits, stale draft IDs, and Revert to original and saved state. Browser checks should verify both stored values and rendered transforms after reload.
- For performance work, use deterministic synthetic inputs at representative and stress sizes. Measure compilation, pose evaluation, SVG layout, and paint separately; use headless Chromium for browser work, warm up and repeat measurements, and compare against a baseline in the same environment. Keep benchmark paths portable and avoid brittle wall-clock assertions in correctness tests.

## Joint motion architecture

- Use `i-love-urdf` for URDF parsing, validation, source transformations, conversions, and effort-limit parsing. Do not add a second XML parser in viewer or motion code.
- `urdf-loader` owns runtime URDF joints, applies revolute/prismatic limits, and propagates mimic followers from multiplier and offset metadata.
- Keep URDF mimic rendering in `urdf-loader`. Send driver values to its `setJointValue(s)` APIs rather than reproducing those transforms.
- `i-love-urdf/browser` owns the pure joint-pose definition and resolution APIs (`JointPoseDefinition`, `clampJointValue`, and `resolveJointPose`). Studio imports them through `@/shared/lib/urdfBrowser`.
- `jointValueRange.ts` resolves sidebar display ranges and hard bounds, including one-sided limits. `jointMotion.js` owns only browser velocity-limited drag behavior.
- Native MJCF/USD joint values, limits, velocity, and effort edits are owned by `nativeRobotStructure.ts`.
- URDF startup/recovery limits are read through `getJointLimits`. Use `useRobotJointSync` to resolve initial and restored values before applying a pose.
- `useJointDragUndo` records completed edits per store and persists history through the matching local or native draft owner.

## Delivery

When asked to push directly without Actions, run the relevant checks locally, stage only the task files and run `git diff --cached --check`. Include `[skip ci]` in the commit message. Push with `git push origin HEAD:refs/heads/urdf-studio-main` and verify the remote SHA. Check the commit's workflow count with `gh api repos/amtellezfernandez/urdf-studio/actions/runs --method GET -f head_sha="$(git rev-parse HEAD)" --jq '.total_count'`.
