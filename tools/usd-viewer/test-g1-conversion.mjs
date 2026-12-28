import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { expect } from "playwright/test";
import { activeJointStoreModuleUrl, checkDragHistory } from "./workspace-actions.mjs";

const origin = process.env.STUDIO_URL ?? "http://127.0.0.1:5173";
const repository = "https://github.com/unitreerobotics/unitree_ros";
const sourcePath = "robots/g1_description/g1_dual_arm.xml";
const shoulderName = "left_shoulder_pitch_joint";
const elbowName = "left_elbow_joint";
const jointNames = [shoulderName, elbowName];

async function loadG1(page) {
  await page.getByPlaceholder(/owner\/repository/).fill(repository);
  await page.getByRole("button", { name: "Load", exact: true }).first().click();
  const picker = page.getByRole("dialog", { name: "Choose a robot" });
  await picker.getByRole("button", { name: sourcePath, exact: true }).click({ timeout: 60000 });
  await picker.getByRole("button", { name: "Load", exact: true }).click();
}

async function nativeSnapshot(page) {
  const frame = page.frameLocator('iframe[title^="MJCF preview"]');
  return frame.locator("canvas").evaluate(() => {
    const viewer = window.viewer;
    const joints = Object.fromEntries(["left_shoulder_pitch_joint", "left_elbow_joint"].map(name => {
      const joint = viewer.structure.joints.find(item => item.name === name);
      const bodyId = joint.body1Path.split("/")[1];
      const jointId = Number(joint.path.split("/")[1]);
      const qposIndex = viewer.model.jnt_qposadr[jointId];
      return [name, {
        value: viewer.state.qpos[qposIndex],
        position: Array.from(viewer.state.xpos.slice(Number(bodyId) * 3, Number(bodyId) * 3 + 3)),
        quaternion: Array.from(viewer.state.xquat.slice(Number(bodyId) * 4, Number(bodyId) * 4 + 4)),
      }];
    }));
    return { joints, meshes: window.rendered.size };
  });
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
      const base = (robot.links.base_link ?? robot).matrixWorld.clone().invert();
      const store = useJointStore.getState().jointValues;
      const joints = Object.fromEntries(names.map(name => {
        const joint = robot.joints[name];
        const childLink = joint.children.find(child => child.isURDFLink) ?? joint.children[0] ?? joint;
        childLink.updateWorldMatrix(true, true);
        const frame = base.clone().multiply(childLink.matrixWorld).elements;
        return [name, {
          value: store[name],
          rendered: joint.angle,
          frame: frame.map(value => Math.round(value * 1e6) / 1e6),
        }];
      }));
      const meshGeometries = new Map();
      robot.traverseVisible(node => {
        if (!node.isURDFVisual) return;
        const meshId = node.urdfNode?.querySelector("geometry > mesh")?.getAttribute("filename");
        if (!meshId) return;
        node.traverseVisible(mesh => {
          if (!mesh.isMesh || !mesh.geometry?.isBufferGeometry) return;
          const key = `${meshId}\u0000${mesh.geometry.uuid}`;
          meshGeometries.set(key, { meshId, geometryId: mesh.geometry.uuid, vertices: mesh.geometry.attributes.position?.count ?? 0 });
        });
      });
      const meshes = Array.from(meshGeometries.values());
      return {
        joints,
        meshes: meshes.length,
        meshIds: Array.from(new Set(meshes.map(mesh => mesh.meshId))).sort(),
        geometryIds: Array.from(new Set(meshes.map(mesh => mesh.geometryId))).sort(),
      };
    }
    return null;
  }, { names: jointNames, storeModuleUrl });
}

function nativeWorldFrame(joint) {
  const [w, x, y, z] = joint.quaternion;
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0,
    2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0,
    2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0,
    ...joint.position, 1,
  ];
}

async function expectUrdfMatchesNative(page, expectedNative, message) {
  await expect.poll(async () => {
    const actual = await urdfSnapshot(page);
    if (!actual || actual.meshes !== 22 || actual.meshIds.length !== 22 || actual.geometryIds.length !== 22) return Infinity;
    return Math.max(...jointNames.flatMap(name => {
      const expected = expectedNative.joints[name];
      const frame = nativeWorldFrame(expected);
      return [
        Math.abs(actual.joints[name].value - expected.value),
        Math.abs(actual.joints[name].rendered - expected.value),
        ...actual.joints[name].frame.map((value, index) => Math.abs(value - frame[index])),
      ];
    }));
  }, { timeout: 60000, message }).toBeLessThan(0.001);
}

test("G1 MJCF shoulder history converts, recovers, and remains editable in URDF", async t => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ["--enable-unsafe-swiftshader"] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1100, height: 760 } });
  page.setDefaultTimeout(60000);
  await page.addInitScript(() => performance.setResourceTimingBufferSize(5000));
  await page.addInitScript(() => localStorage.setItem("urdf-studio-optional-runtime-onboarding-v1", "seen"));
  await page.route("**/mujoco/main.js", async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace("let viewer = new Mujoco();", `
      let viewer = new Mujoco();
      window.viewer = viewer;
      window.rendered = new Set();
      const render = viewer.renderer.renderBufferDirect;
      viewer.renderer.renderBufferDirect = function(camera, scene, geometry, ...args) {
        if (scene === viewer.scene && geometry.userData.mjcfMesh && geometry.attributes.position.count > 0) window.rendered.add(geometry.userData.mjcfMesh);
        return render.call(this, camera, scene, geometry, ...args);
      };
    `);
    await route.fulfill({ response, body });
  });
  await page.goto(origin, { waitUntil: "domcontentloaded", timeout: 60000 });
  await loadG1(page);
  const frame = page.frameLocator('iframe[title^="MJCF preview"]');
  await expect(frame.locator("canvas")).toBeVisible({ timeout: 120000 });
  await expect.poll(() => frame.locator("canvas").evaluate(() => window.rendered.size), { timeout: 60000 }).toBe(22);
  console.log("[G1 conversion] native MJCF rendered 22 distinct meshes");

  await page.getByText(elbowName, { exact: true }).first().click();
  const nativeElbowSlider = page.getByRole("slider", { name: `Move ${elbowName}`, exact: true });
  await expect(nativeElbowSlider).toBeVisible();
  const elbowBox = await nativeElbowSlider.boundingBox();
  const elbowMin = Number(await nativeElbowSlider.getAttribute("aria-valuemin"));
  const elbowMax = Number(await nativeElbowSlider.getAttribute("aria-valuemax"));
  const elbowBefore = Number(await nativeElbowSlider.getAttribute("aria-valuenow"));
  assert.ok(elbowBox && elbowMax > elbowMin, "G1 elbow slider exposes valid limits");
  const elbowFraction = (elbowBefore - elbowMin) / (elbowMax - elbowMin);
  const elbowTarget = elbowFraction < 0.5 ? 0.68 : 0.32;
  await page.mouse.move(elbowBox.x + elbowBox.width * elbowFraction, elbowBox.y + elbowBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(elbowBox.x + elbowBox.width * elbowTarget, elbowBox.y + elbowBox.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => Number(await nativeElbowSlider.getAttribute("aria-valuenow"))).not.toBe(elbowBefore);
  await expect.poll(async () => Math.abs((await nativeSnapshot(page)).joints[elbowName].value) > 0.05).toBe(true);
  console.log("[G1 conversion] set nonzero native elbow pose");

  await page.getByText(shoulderName, { exact: true }).first().click();
  const nativeShoulderSlider = page.getByRole("slider", { name: `Move ${shoulderName}`, exact: true });
  const nativeOriginal = await nativeSnapshot(page);
  assert.equal(nativeOriginal.meshes, 22);
  const sliderBox = await nativeShoulderSlider.boundingBox();
  const lower = Number(await nativeShoulderSlider.getAttribute("aria-valuemin"));
  const upper = Number(await nativeShoulderSlider.getAttribute("aria-valuemax"));
  const start = Number(await nativeShoulderSlider.getAttribute("aria-valuenow"));
  assert.ok(sliderBox && upper > lower, "G1 shoulder slider exposes valid limits");
  const startFraction = (start - lower) / (upper - lower);
  const destinationFraction = startFraction < 0.5 ? 0.72 : 0.28;
  const y = sliderBox.y + sliderBox.height / 2;
  await page.mouse.move(sliderBox.x + sliderBox.width * startFraction, y);
  await page.mouse.down();
  await page.mouse.move(sliderBox.x + sliderBox.width * destinationFraction, y, { steps: 10 });
  await page.mouse.up();
  await expect.poll(() => nativeSnapshot(page)).not.toEqual(nativeOriginal);
  const nativeChanged = await nativeSnapshot(page);
  assert.notEqual(nativeChanged.joints[shoulderName].value, nativeOriginal.joints[shoulderName].value);
  assert.equal(nativeChanged.joints[elbowName].value, nativeOriginal.joints[elbowName].value);
  assert.notDeepEqual(nativeWorldFrame(nativeChanged.joints[shoulderName]), nativeWorldFrame(nativeOriginal.joints[shoulderName]),
    "Native shoulder mesh frame moves with the shoulder angle");
  assert.notDeepEqual(nativeWorldFrame(nativeChanged.joints[elbowName]), nativeWorldFrame(nativeOriginal.joints[elbowName]),
    "Native elbow world frame follows the shoulder motion while its own angle stays fixed");
  await page.keyboard.press("Control+z");
  await expect.poll(() => nativeSnapshot(page)).toEqual(nativeOriginal);
  console.log("[G1 conversion] native shoulder drag undone with Redo pending");

  const convert = page.getByRole("button", { name: "Convert to URDF", exact: true });
  await expect(convert).toBeVisible();
  await convert.click();
  await expect.poll(() => urdfSnapshot(page), { timeout: 180000 }).not.toBeNull();
  await expect(page.getByRole("slider", { name: `Move ${shoulderName}`, exact: true })).toBeVisible({ timeout: 120000 });

  await expectUrdfMatchesNative(page, nativeOriginal, "Converted G1 should match native shoulder and elbow world frames");
  console.log("[G1 conversion] URDF baseline matches native link frames and 22 unique mesh geometries");
  await page.keyboard.press("Control+y");
  await expectUrdfMatchesNative(page, nativeChanged, "Pending native Redo should restore both shoulder and elbow world frames");
  console.log("[G1 conversion] converted native Redo restores both joint frames");
  await page.keyboard.press("Control+z");
  await expectUrdfMatchesNative(page, nativeOriginal, "Converted Undo should restore both shoulder and elbow geometry");

  await page.reload({ waitUntil: "domcontentloaded", timeout: 60000 });
  await expectUrdfMatchesNative(page, nativeOriginal, "Recovered G1 should retain native baseline shoulder and elbow geometry");
  console.log("[G1 conversion] reloaded converted baseline with native Redo pending");
  await page.keyboard.press("Control+y");
  await expectUrdfMatchesNative(page, nativeChanged, "Pending native Redo should survive reload");
  await page.keyboard.press("Control+z");
  await expectUrdfMatchesNative(page, nativeOriginal, "Undo after reload should restore baseline geometry");
  await page.keyboard.press("Control+y");
  await expectUrdfMatchesNative(page, nativeChanged, "Redo after reload should restore both converted joint frames");
  console.log("[G1 conversion] post-reload Undo and Redo verified geometrically");

  const readSettledPose = async () => {
    await expect.poll(async () => {
      const snapshot = await urdfSnapshot(page);
      return Boolean(snapshot && jointNames.every(name => Math.abs(snapshot.joints[name].value - snapshot.joints[name].rendered) < 0.001));
    }, { timeout: 45000 }).toBe(true);
    const snapshot = await urdfSnapshot(page);
    return {
      joints: Object.fromEntries(jointNames.map(name => [name, {
        value: Math.round(snapshot.joints[name].value * 1e6) / 1e6,
        rendered: Math.round(snapshot.joints[name].rendered * 1e6) / 1e6,
      }])),
      meshes: snapshot.meshes,
    };
  };
  const urdfShoulderSlider = page.getByRole("slider", { name: `Move ${shoulderName}`, exact: true });
  await expect(urdfShoulderSlider).toBeVisible();
  await checkDragHistory(page, urdfShoulderSlider, readSettledPose);
  console.log("[G1 conversion] new URDF slider drag history recovered");
  await page.keyboard.press("Control+z");
  await expectUrdfMatchesNative(page, nativeChanged, "Undoing the new URDF slider drag restores converted native geometry");
});
