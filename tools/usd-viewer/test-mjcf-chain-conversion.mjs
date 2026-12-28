import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { expect } from "playwright/test";
import { activeJointStoreModuleUrl, checkDragHistory, dragJointSlider } from "./workspace-actions.mjs";

const origin = process.env.STUDIO_URL ?? "http://127.0.0.1:5173";
const scalarNames = ["shoulder_hinge", "shoulder_slide", "wrist_hinge"];
const ballAxes = ["socket_yaw", "socket_pitch", "socket_roll"];
const jointNames = [...scalarNames, ...ballAxes];

async function nativeMeshPose(page) {
  const frame = page.frameLocator('iframe[title^="MJCF preview"]');
  return frame.locator("canvas").evaluate((_, names) => {
    const viewer = window.viewer;
    if (!viewer?.model || !viewer.state) return null;
    const id = viewer.model.geom("asymmetric_tool").id;
    return {
      position: Array.from(viewer.state.geom_xpos.slice(id * 3, id * 3 + 3)),
      rotation: Array.from(viewer.state.geom_xmat.slice(id * 9, id * 9 + 9)),
      joints: Object.fromEntries(names.map(name => {
        const joint = viewer.structure.joints.find(item => item.name === name);
        return [name, viewer.state.qpos[viewer.model.jnt_qposadr[Number(joint.path.split("/")[1])]]];
      })),
    };
  }, scalarNames);
}

async function urdfSnapshot(page) {
  const storeModuleUrl = await activeJointStoreModuleUrl(page);
  return page.evaluate(async ({ names, storeModuleUrl }) => {
    const { useJointStore } = await import(storeModuleUrl);
    const fiber = performance.getEntriesByType("resource").find(entry => entry.name.includes("/@react-three_fiber.js"));
    if (!fiber) return null;
    const { _roots } = await import(fiber.name);
    for (const root of _roots.values()) {
      let robot;
      root.store.getState().scene.traverseVisible(node => {
        if (node.isURDFRobot && names.every(name => node.joints[name])) robot = node;
      });
      if (!robot) continue;
      robot.updateWorldMatrix(true, true);
      let mesh;
      robot.traverseVisible(visual => {
        if (!visual.isURDFVisual) return;
        const source = visual.urdfNode?.querySelector("geometry > mesh")?.getAttribute("filename");
        if (!source || !source.endsWith(".stl")) return;
        visual.traverseVisible(node => {
          if (node.isMesh && node.geometry?.isBufferGeometry) {
            mesh = node;
          }
        });
      });
      if (!mesh || !mesh.geometry.attributes.position?.count || robot.joints.root_motion?.jointType !== "floating") continue;
      mesh.updateWorldMatrix(true, false);
      const relative = robot.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
      return {
        joints: Object.fromEntries(names.map(name => [name, useJointStore.getState().jointValues[name]])),
        meshMatrix: relative.elements.map(value => Math.round(value * 1e6) / 1e6),
      };
    }
    return null;
  }, { names: jointNames, storeModuleUrl });
}

function nativeMeshMatrix({ rotation: r, position }) {
  return [r[0], r[3], r[6], 0, r[1], r[4], r[7], 0, r[2], r[5], r[8], 0, ...position, 1];
}

async function expectMeshMatchesNative(page, expected, message) {
  await expect.poll(async () => {
    const actual = await urdfSnapshot(page);
    if (!actual) return Infinity;
    const matrixError = Math.max(...actual.meshMatrix.map((value, i) => Math.abs(value - nativeMeshMatrix(expected)[i])));
    const jointError = Math.max(...jointNames.map(name => Math.abs(actual.joints[name] - (expected.joints[name] ?? 0))));
    return Math.max(matrixError, jointError);
  }, { timeout: 60000, message }).toBeLessThan(0.002);
}

test("MJCF free base, compound joints and ball preserve mesh pose and history after conversion", async t => {
  const folder = await mkdtemp(join(tmpdir(), "mjcf-chain-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await mkdir(join(folder, "assets"));
  await writeFile(join(folder, "assets", "tool.obj"), `o asymmetric_tool
v 0 0 0
v 0.31 0 0
v 0 0.17 0
v 0 0 0.09
f 1 2 3
f 1 3 4
f 1 4 2
f 2 4 3
`);
  await writeFile(join(folder, "chain.xml"), `<mujoco model="synthetic_chain">
    <compiler angle="radian" meshdir="assets"/>
    <asset><mesh name="tool_mesh" file="tool.obj"/></asset>
    <worldbody>
      <body name="floating_root" pos="0.43 -0.28 0.61" quat="0.9238795325 0.10227645 -0.2045529 0.30682935">
        <freejoint name="root_motion"/>
        <geom type="box" size="0.05 0.04 0.03" mass="1"/>
        <body name="shoulder_link" pos="0.12 0.03 0.08" quat="0.9659258263 0 0.2588190451 0">
          <joint name="shoulder_hinge" type="hinge" axis="0 0 1" pos="0.02 0.01 0" range="-1.2 1.2"/>
          <joint name="shoulder_slide" type="slide" axis="0 1 0" pos="0.08 -0.03 0.02" range="-0.12 0.19" ref="0.05"/>
          <geom type="capsule" fromto="0 0 0 0.22 0 0" size="0.025" mass="0.4"/>
          <body name="tool_link" pos="0.24 0.02 0.01" quat="0.9659258263 0 0 0.2588190451">
            <joint name="wrist_hinge" type="hinge" axis="0 1 0" pos="0.03 0.02 -0.01" range="-1.4 1.4"/>
            <geom type="box" size="0.02 0.02 0.02" mass="0.1"/>
            <body name="hand" pos="0.05 0.03 -0.02" quat="0.9659258263 0.2588190451 0 0">
              <joint name="socket" type="ball" pos="-0.02 0.04 0.01"/>
              <geom name="asymmetric_tool" type="mesh" mesh="tool_mesh" pos="0.07 -0.01 0.025" quat="0.984807753 0.173648178 0 0" mass="0.1"/>
            </body>
          </body>
        </body>
      </body>
    </worldbody>
  </mujoco>`);

  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ["--enable-unsafe-swiftshader"] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  page.setDefaultTimeout(60000);
  page.on("pageerror", error => console.error("[MJCF chain page error]", error.message));
  await page.addInitScript(() => performance.setResourceTimingBufferSize(5000));
  await page.addInitScript(() => localStorage.setItem("urdf-studio-optional-runtime-onboarding-v1", "seen"));
  await page.route("**/mujoco/main.js", async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace("let viewer = new Mujoco();", "let viewer = new Mujoco(); window.viewer = viewer;");
    await route.fulfill({ response, body });
  });
  await page.goto(origin, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.getByLabel("Select robot simulation files folder").setInputFiles(folder);
  await page.getByRole("button", { name: "Load Setup" }).click();
  const canvas = page.frameLocator('iframe[title^="MJCF preview"]').locator("canvas");
  await expect(canvas).toBeVisible({ timeout: 120000 });
  await expect.poll(() => nativeMeshPose(page), { timeout: 60000 }).not.toBeNull();
  // Change both quaternion poses after compilation to catch accidental qpos0 fallback.
  await canvas.evaluate(() => {
    const { model, state, simulation } = window.viewer;
    state.qpos.set([0.63, -0.21, 0.77, Math.SQRT1_2, 0, 0, Math.SQRT1_2]);
    const socket = model.jnt("socket").id;
    state.qpos.set([0.5, 0.5, -0.5, 0.5], model.jnt_qposadr[socket]);
    simulation.forward();
  });
  const initial = await nativeMeshPose(page);
  assert.ok(Math.abs(initial.position[0]) > 0.2 && Math.hypot(...initial.position) > 0.8,
    `native mesh pose includes the nonzero translated and rotated root: ${JSON.stringify(initial)}`);

  await page.getByText("shoulder_hinge", { exact: true }).first().click();
  const slider = page.getByRole("slider", { name: "Move shoulder_hinge", exact: true });
  const box = await slider.boundingBox();
  const min = Number(await slider.getAttribute("aria-valuemin"));
  const max = Number(await slider.getAttribute("aria-valuemax"));
  const start = Number(await slider.getAttribute("aria-valuenow"));
  assert.ok(box && max > min);
  const fraction = (start - min) / (max - min);
  const target = fraction < 0.5 ? 0.72 : 0.28;
  await page.mouse.move(box.x + box.width * fraction, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * target, box.y + box.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect.poll(async () => (await nativeMeshPose(page)).joints.shoulder_hinge).not.toBe(initial.joints.shoulder_hinge);
  const changed = await nativeMeshPose(page);
  await page.keyboard.press("Control+z");
  await expect.poll(() => nativeMeshPose(page)).toEqual(initial);

  await page.getByRole("button", { name: "Convert to URDF", exact: true }).click();
  await expect.poll(() => urdfSnapshot(page), { timeout: 180000 }).not.toBeNull();
  await expectMeshMatchesNative(page, initial, "Converted asymmetric mesh world pose must match MuJoCo");
  await page.keyboard.press("Control+y");
  await expectMeshMatchesNative(page, changed, "Pending native Redo must restore the converted mesh world pose");
  await page.keyboard.press("Control+z");
  await expectMeshMatchesNative(page, initial, "Converted Undo must restore the native baseline mesh pose");

  await page.reload({ waitUntil: "domcontentloaded", timeout: 60000 });
  await expectMeshMatchesNative(page, initial, "Reload must recover the converted mesh world pose");
  await page.keyboard.press("Control+y");
  await expectMeshMatchesNative(page, changed, "Reloaded Redo must restore the converted mesh world pose");
  await page.keyboard.press("Control+z");
  await expectMeshMatchesNative(page, initial, "Reloaded Undo must restore the converted mesh world pose");

  const readPose = () => urdfSnapshot(page);
  const shoulder = page.getByRole("slider", { name: "Move shoulder_hinge", exact: true });
  await expect(shoulder).toBeVisible();
  await checkDragHistory(page, shoulder, readPose);

  const poses = [await readPose()];
  for (const [index, axis] of ballAxes.entries()) {
    await page.getByText(axis, { exact: true }).first().click();
    const slider = page.getByRole("slider", { name: `Move ${axis}`, exact: true });
    await expect(slider).toBeVisible();
    const before = poses[index];
    const value = await dragJointSlider(page, slider, 0.06 + index * 0.025);
    const joints = { ...before.joints, [axis]: value };
    await expect.poll(async () => (await readPose())?.joints).toEqual(joints);
    await expect.poll(async () => (await readPose())?.meshMatrix).not.toEqual(before.meshMatrix);
    poses.push(await readPose());
  }

  const recover = async expected => {
    await page.reload();
    await expect.poll(readPose, { timeout: 45000 }).toEqual(expected);
  };
  const replay = async (shortcut, indices) => {
    for (const index of indices) {
      await page.keyboard.press(shortcut);
      await expect.poll(readPose, { timeout: 15000, message: `${shortcut} to pose ${index}` }).toEqual(poses[index]);
    }
  };
  await recover(poses[3]);
  await replay("Control+z", [2, 1, 0]);
  await recover(poses[0]);
  await replay("Control+y", [1, 2, 3]);
  await recover(poses[3]);
});
