import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { expect } from "playwright/test";
import { activeJointStoreModuleUrl, checkLimitedDrag } from "./workspace-actions.mjs";

const joint = "FL_hip_joint";
const calfJoints = ["FL_calf_joint", "FR_calf_joint", "RL_calf_joint", "RR_calf_joint"];
const go2Joints = [
  "FL_hip_joint", "FL_thigh_joint", "FL_calf_joint",
  "FR_hip_joint", "FR_thigh_joint", "FR_calf_joint",
  "RL_hip_joint", "RL_thigh_joint", "RL_calf_joint",
  "RR_hip_joint", "RR_thigh_joint", "RR_calf_joint",
];
const repo = "https://github.com/unitreerobotics/unitree_ros";
const path = "robots/go2_description/urdf/go2_description.urdf";
const a1Path = "robots/a1_description/urdf/a1.urdf";

async function snapshot(page, names = [joint], includeMeshes = true) {
  const storeModuleUrl = await activeJointStoreModuleUrl(page);
  return page.evaluate(async ({ jointNames, includeMeshes, storeModuleUrl }) => {
    const { useJointStore } = await import(storeModuleUrl);
    const fiber = performance.getEntriesByType("resource").find(entry => entry.name.includes("/@react-three_fiber.js"));
    if (!fiber) return null;
    const { _roots } = await import(fiber.name);
    for (const root of _roots.values()) {
      let robot;
      root.store.getState().scene.traverseVisible(node => {
        if (node.isURDFRobot && jointNames.every(name => node.joints[name])) robot = node;
      });
      if (!robot) continue;
      window.__go2Robot = robot;
      robot.updateMatrixWorld(true);
      const store = useJointStore.getState().jointValues;
      const joints = Object.fromEntries(jointNames.map(name => [name, {
        limit: { lower: robot.joints[name].limit.lower, upper: robot.joints[name].limit.upper },
        store: store[name], rendered: robot.joints[name].angle,
        frame: Array.from(robot.joints[name].matrixWorld.elements),
      }]));
      let meshes;
      if (includeMeshes) {
        meshes = {};
        for (const [link, object] of Object.entries(robot.links)) {
          const visuals = object.children.filter(child => child.isURDFVisual);
          for (const visual of visuals) {
            if (!visual.children.length) return null;
            visual.traverse(child => {
              if (!child.isMesh) return;
              const positions = child.geometry.attributes.position;
              (meshes[link] ??= []).push([positions.count, ...positions.array.slice(0, 9)]);
            });
          }
        }
      }
      const primary = joints[jointNames[0]];
      return {
        angle: primary.store,
        rendered: primary.rendered,
        frame: primary.frame,
        joints,
        meshes,
      };
    }
    return null;
  }, { jointNames: names, includeMeshes, storeModuleUrl });
}

async function startCalfMonitor(page, bounds) {
  const storeModuleUrl = await activeJointStoreModuleUrl(page);
  await page.evaluate(async ({ jointBounds, storeModuleUrl }) => {
    const { useJointStore } = await import(storeModuleUrl);
    const robot = window.__go2Robot;
    const monitor = {
      samples: { store: 0, rendered: 0, slider: 0 },
      changes: { store: 0, rendered: 0, slider: 0 }, violations: [],
    };
    const previous = { store: {}, rendered: {}, slider: {} };
    const sample = (source, name, value) => {
      monitor.samples[source]++;
      if (previous[source][name] !== undefined && previous[source][name] !== value) monitor.changes[source]++;
      previous[source][name] = value;
      const { lower, upper } = jointBounds[name];
      if (!Number.isFinite(value) || value < lower - 1e-8 || value > upper + 1e-8 || Math.abs(value) < 1e-8) {
        monitor.violations.push({ source, name, value, lower, upper });
      }
    };
    const names = Object.keys(jointBounds);
    const unsubscribe = useJointStore.subscribe(state => {
      for (const name of names) sample("store", name, state.jointValues[name]);
    });
    let raf;
    const sampleRendered = () => {
      for (const name of names) sample("rendered", name, robot.joints[name].angle);
      for (const slider of document.querySelectorAll('[role="slider"]')) {
        const label = slider.getAttribute("aria-label") ?? "";
        const name = names.find(candidate => label === `Move ${candidate}`);
        if (name) sample("slider", name, Number(slider.getAttribute("aria-valuenow")));
      }
      raf = requestAnimationFrame(sampleRendered);
    };
    sampleRendered();
    window.__go2CalfMonitor = { monitor, stop: () => {
      unsubscribe();
      cancelAnimationFrame(raf);
      delete window.__go2CalfMonitor;
      delete window.__go2Robot;
      return monitor;
    } };
  }, { jointBounds: bounds, storeModuleUrl });
}

async function assertCalfValues(page, expected, slider, activeName) {
  await expect.poll(async () => {
    const state = await snapshot(page, go2Joints, false);
    if (!state) return Infinity;
    return Math.max(...calfJoints.flatMap(name => [
      Math.abs(state.joints[name].store - expected[name]),
      Math.abs(state.joints[name].rendered - expected[name]),
    ]));
  }, { timeout: 30000 }).toBeLessThan(0.001);
  const state = await snapshot(page, go2Joints, false);
  for (const name of calfJoints) {
    assert.ok(Math.abs(state.joints[name].store - expected[name]) < 0.001, `${name} store value is ${expected[name]}`);
    assert.ok(Math.abs(state.joints[name].rendered - expected[name]) < 0.001, `${name} rendered value is ${expected[name]}`);
  }
  assert.equal(Number(await slider.getAttribute("aria-valuenow")), expected[activeName]);
}

async function openLegGroups(page) {
  for (const group of ["Leg1", "Leg2", "Leg3", "Leg4"]) {
    const toggle = page.getByRole("button", { name: group, exact: true });
    if (await toggle.getAttribute("title") === "Expand joint section") await toggle.click();
  }
}

async function dragCalfEndpoint(page, name, endpoint, prior, expected, velocity) {
  const slider = page.getByRole("slider", { name: `Move ${name}`, exact: true });
  await expect(slider).toBeVisible();
  assert.equal(Number(await slider.getAttribute("aria-valuenow")), prior, `${name} starts at the expected prior angle`);
  const lower = Number(await slider.getAttribute("aria-valuemin"));
  const upper = Number(await slider.getAttribute("aria-valuemax"));
  const box = await slider.boundingBox();
  assert.ok(box?.width, `${name} slider has a nonzero width`);
  const fraction = Math.min(1, Math.max(0, (prior - lower) / (upper - lower)));
  const startX = box.x + box.width * fraction;
  const endX = endpoint === lower ? box.x - 12 : box.x + box.width + 12;
  const y = box.y + box.height / 2;
  await page.mouse.move(startX, y);
  await checkLimitedDrag(page, slider, () => page.mouse.move(endX, y, { steps: 12 }), endpoint, velocity);
  await page.mouse.up();
  const atEndpoint = { ...expected, [name]: endpoint };
  await assertCalfValues(page, atEndpoint, slider, name);
  await page.keyboard.press("Control+z");
  await assertCalfValues(page, expected, slider, name);
  await page.keyboard.press("Control+y");
  await assertCalfValues(page, atEndpoint, slider, name);
  return atEndpoint;
}

test("Unitree Go2 recovers its pose and switching between Go2 and A1 restores each robot's meshes", async t => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH, args: ["--enable-unsafe-swiftshader"],
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.on("pageerror", error => console.error(error.message));
  page.on("response", response => {
    if (response.status() >= 400) console.error(response.status(), response.url().split("?")[0]);
  });
  await page.addInitScript(() => performance.setResourceTimingBufferSize(5000));
  await page.addInitScript(() => localStorage.setItem("urdf-studio-optional-runtime-onboarding-v1", "seen"));
  await page.goto(process.env.STUDIO_URL ?? "http://127.0.0.1:5173");
  const input = page.getByPlaceholder(/owner\/repository/);
  const picker = page.getByRole("dialog", { name: "Choose a robot" });
  const load = page.getByRole("button", { name: "Load", exact: true }).first();
  async function importRobot(file, names = [joint]) {
    await input.fill(repo);
    await input.press("Enter");
    await picker.getByRole("button", { name: file, exact: true }).click({ timeout: 60000 });
    await expect(picker.getByText("Mesh references checked")).toBeVisible({ timeout: 60000 });
    await picker.getByRole("button", { name: "Load", exact: true }).click();
    await expect.poll(() => snapshot(page, names), { timeout: 60000 }).not.toBeNull().catch(async error => {
      console.error((await page.locator("body").innerText()).slice(-500));
      throw error;
    });
    return snapshot(page, names);
  }
  const original = await importRobot(path, go2Joints);
  assert.equal(Object.keys(original.meshes).length, 17);
  const dismissLoadIssues = page.getByRole("button", { name: "Dismiss load issues", exact: true });
  if (await dismissLoadIssues.count()) await dismissLoadIssues.click();
  const startupJoints = original.joints;
  assert.ok(startupJoints, "Go2 joints are available after load");
  for (const name of go2Joints) {
    const state = startupJoints[name];
    assert.ok(Number.isFinite(state.limit.lower) && Number.isFinite(state.limit.upper) && state.limit.lower < state.limit.upper,
      `${name} has valid robot.joints[name].limit bounds`);
    assert.ok(state.store >= state.limit.lower && state.store <= state.limit.upper, `${name} store value is within limits`);
    assert.ok(state.rendered >= state.limit.lower && state.rendered <= state.limit.upper, `${name} rendered value is within limits`);
    assert.ok(Math.abs(state.store - state.rendered) < 0.001, `${name} store and rendered values agree`);
  }
  for (const name of ["FL_calf_joint", "FR_calf_joint", "RL_calf_joint", "RR_calf_joint"]) {
    assert.equal(startupJoints[name].store, startupJoints[name].limit.upper, `${name} starts exactly at its upper limit in the store`);
    assert.equal(startupJoints[name].rendered, startupJoints[name].limit.upper, `${name} starts exactly at its upper limit in the renderer`);
  }
  const targets = {
    FL_hip_joint: 0.4, FR_hip_joint: 0.3, RL_hip_joint: -0.2, RR_hip_joint: -0.1,
    FL_thigh_joint: 0.5, FR_thigh_joint: 0.6, RL_thigh_joint: 0.7, RR_thigh_joint: 0.8,
    FL_calf_joint: -1.1, FR_calf_joint: -1.2, RL_calf_joint: -1.3, RR_calf_joint: -1.4,
  };
  assert.equal(new Set(Object.values(targets)).size, go2Joints.length, "all joint targets are distinct");
  for (const name of go2Joints) {
    const { lower, upper } = startupJoints[name].limit;
    assert.ok(targets[name] >= lower && targets[name] <= upper, `${name} target is within its robot limits`);
  }

  await openLegGroups(page);
  for (const name of go2Joints) {
    const jointText = page.getByText(name, { exact: true }).first();
    await expect(jointText).toBeVisible();
    await jointText.scrollIntoViewIfNeeded();
    await jointText.click();
    const numeric = page.getByLabel(`${name} angle (rad)`, { exact: true });
    await expect(numeric).toBeVisible();
    await numeric.fill(targets[name].toFixed(3));
    await numeric.press("Enter");
    await expect.poll(async () => {
      const current = await snapshot(page, [name], false);
      const state = current?.joints[name];
      return state ? Math.max(Math.abs(state.store - targets[name]), Math.abs(state.rendered - targets[name])) : Infinity;
    }, { timeout: 30000 }).toBeLessThan(0.001);
  }

  async function settled(expectedAngle) {
    await expect.poll(async () => {
      const current = await snapshot(page);
      if (current?.angle !== expectedAngle) return Infinity;
      return Math.abs(current.rendered - expectedAngle);
    }, { timeout: 60000 }).toBeLessThan(0.001);
    return snapshot(page);
  }

  const edited = await settled(targets[joint]);
  const editedJoints = (await snapshot(page, go2Joints, false)).joints;
  for (const name of go2Joints) assert.notDeepEqual(editedJoints[name].frame, startupJoints[name].frame, `${name} world matrix changed`);
  assert.notDeepEqual(edited.frame, original.frame);
  await page.reload();
  const recovered = await settled(targets[joint]);
  await expect.poll(async () => {
    const current = await snapshot(page, go2Joints, false);
    if (!current) return Infinity;
    return Math.max(...go2Joints.flatMap(name => [
      Math.abs(current.joints[name].store - targets[name]), Math.abs(current.joints[name].rendered - targets[name]),
    ]));
  }, { timeout: 60000 }).toBeLessThan(0.001);
  const recoveredJoints = (await snapshot(page, go2Joints, false)).joints;
  for (const name of go2Joints) {
    assert.ok(Math.abs(recoveredJoints[name].store - targets[name]) < 0.001, `${name} store recovered`);
    assert.ok(Math.abs(recoveredJoints[name].rendered - targets[name]) < 0.001, `${name} renderer recovered`);
    assert.ok(recoveredJoints[name].frame.every((value, i) => Math.abs(value - editedJoints[name].frame[i]) < 0.001),
      `${name} world matrix recovered`);
  }
  assert.deepEqual(recovered.meshes, original.meshes);
  assert.ok(recovered.frame.every((value, i) => Math.abs(value - edited.frame[i]) < 0.001));
  console.log("Recovered", go2Joints.length, "Go2 leg joints and meshes on", Object.keys(recovered.meshes).length, "links");

  const dismissRecoveredIssues = page.getByRole("button", { name: "Dismiss load issues", exact: true });
  if (await dismissRecoveredIssues.count()) await dismissRecoveredIssues.click();
  await openLegGroups(page);
  await snapshot(page, go2Joints, false);
  await startCalfMonitor(page, Object.fromEntries(calfJoints.map(name => [name, recoveredJoints[name].limit])));
  const expectedCalves = Object.fromEntries(calfJoints.map(name => [name, recoveredJoints[name].store]));
  for (const name of calfJoints) {
    const jointText = page.getByText(name, { exact: true }).first();
    await jointText.scrollIntoViewIfNeeded();
    await jointText.click();
    const velocityField = page.getByLabel("Max joint velocity", { exact: true });
    await expect(velocityField).toBeVisible();
    const velocity = Number(await velocityField.inputValue());
    assert.ok(Number.isFinite(velocity) && velocity > 0, `${name} has a positive joint velocity limit`);
    const { lower, upper } = recoveredJoints[name].limit;
    let expected = await dragCalfEndpoint(page, name, lower, expectedCalves[name], expectedCalves, velocity);
    expected = await dragCalfEndpoint(page, name, upper, lower, expected, velocity);
    Object.assign(expectedCalves, expected);
  }
  const calfMonitor = await page.evaluate(() => window.__go2CalfMonitor.stop());
  assert.deepEqual(calfMonitor.violations, [], "no calf store, rendered or slider sample went out of bounds or through zero");
  for (const source of ["store", "rendered", "slider"]) {
    assert.ok(calfMonitor.samples[source] > 0 && calfMonitor.changes[source] > 0, `${source} monitor observed calf edits`);
  }
  console.log("Calf endpoint monitor", JSON.stringify(calfMonitor));

  await page.getByRole("link", { name: "Go to home page" }).click();
  const a1 = await importRobot(a1Path);
  // A1 also renders two boxes and four foot spheres alongside its 13 DAE links.
  assert.equal(Object.keys(a1.meshes).length, 19);
  assert.ok(a1.meshes.trunk);
  assert.ok(!original.meshes.trunk);
  assert.notDeepEqual(a1.meshes.FL_hip, original.meshes.FL_hip);
  const go2Recent = page.getByRole("button", { name: "go2_description.urdf", exact: true });
  const a1Recent = page.getByRole("button", { name: "a1.urdf", exact: true });
  for (const [recent, other, file, expected] of [
    [go2Recent, a1Recent, path, original],
    [a1Recent, go2Recent, a1Path, a1],
  ]) {
    await page.getByRole("link", { name: "Go to home page" }).click();
    await page.reload();
    await page.getByText("Recent Robot Sources", { exact: true }).waitFor();
    await expect(recent).toHaveCount(1);
    await expect(other).toHaveCount(1);
    await other.click();
    await recent.click();
    await expect(recent).toHaveAttribute("aria-pressed", "true");
    await expect(other).toHaveAttribute("aria-pressed", "false");
    await expect(input).toHaveValue(repo);
    await expect(page.getByText(file, { exact: true })).toBeVisible();
    await expect(picker).toHaveCount(0);
    const start = performance.now();
    await load.click();
    await expect(page.getByText(/Loading robot…|Downloading files|Preparing robot…/)).toBeVisible();
    await expect.poll(() => snapshot(page), { timeout: 60000 }).not.toBeNull().catch(async error => {
      console.error((await page.locator("body").innerText()).slice(-500));
      throw error;
    });
    const reopened = await snapshot(page);
    const seconds = (performance.now() - start) / 1000;
    assert.deepEqual(reopened.meshes, expected.meshes);
    assert.equal(reopened.angle, expected.angle);
    console.log("Reopened", file, "in", seconds.toFixed(2), "seconds with meshes on", Object.keys(reopened.meshes).length, "links");
  }
});
