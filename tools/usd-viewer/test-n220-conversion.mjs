import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";
import { chromium } from "playwright";
import { expect } from "playwright/test";
import { activeJointStoreModuleUrl, checkDragHistory } from "./workspace-actions.mjs";

async function loadedPose(page) {
  const storeModuleUrl = await activeJointStoreModuleUrl(page);
  return page.evaluate(async storeModuleUrl => {
    const { useJointStore } = await import(storeModuleUrl);
    const { joint_2, joint_3 } = useJointStore.getState().jointValues;
    return [joint_2, joint_3];
  }, storeModuleUrl);
}

async function renderedJointPose(page) {
  return page.evaluate(async () => {
    const fiber = performance.getEntriesByType("resource").find(entry => entry.name.includes("/@react-three_fiber.js"));
    if (!fiber) return null;
    const { _roots } = await import(fiber.name);
    for (const root of _roots.values()) {
      let robot;
      root.store.getState().scene.traverseVisible(node => {
        if (node.isURDFRobot && node.joints.joint_2 && node.joints.joint_3) robot = node;
      });
      if (robot) return [robot.joints.joint_2.angle, robot.joints.joint_3.angle];
    }
    return null;
  });
}

async function expectRenderedJointPose(page, expected) {
  await expect.poll(async () => {
    const actual = await renderedJointPose(page);
    if (!actual) return Infinity;
    return Math.max(...actual.map((value, index) => Math.abs(value - expected[index])));
  }, { timeout: 45000 }).toBeLessThan(0.001);
}

async function linkTransforms(page) {
  return page.evaluate(async () => {
    const fiber = performance.getEntriesByType("resource").find(entry => entry.name.includes("/@react-three_fiber.js"));
    if (!fiber) return null;
    const { _roots } = await import(fiber.name);
    for (const root of _roots.values()) {
      let robot;
      root.store.getState().scene.traverseVisible(node => {
        if (node.isURDFRobot && node.links.tool_flange) robot = node;
      });
      if (!robot) continue;
      robot.updateWorldMatrix(true, true);
      const base = robot.links.base_link.matrixWorld.clone().invert();
      const transforms = {};
      for (const [name, link] of Object.entries(robot.links)) {
        const visuals = link.children.filter(child => child.isURDFVisual);
        if (!visuals.length || visuals.some(visual => !visual.children.length)) return null;
        transforms[name] = base.clone().multiply(link.matrixWorld).elements;
      }
      return transforms;
    }
    return null;
  });
}

async function linkAppearance(text) {
  return text.evaluate(el => {
    const robot = new DOMParser().parseFromString(el.value, "application/xml");
    const colors = new Map(Array.from(robot.querySelectorAll("robot > material"), material =>
      [material.getAttribute("name"), material.querySelector("color").getAttribute("rgba").split(/\s+/).map(Number)]
    ));
    return Object.fromEntries(Array.from(robot.querySelectorAll("robot > link"), link => {
      const visuals = Array.from(link.querySelectorAll("visual"), visual => {
        const name = visual.querySelector("material").getAttribute("name");
        return { name, rgba: colors.get(name), mesh: visual.querySelector("mesh").getAttribute("filename") };
      });
      return [link.getAttribute("name"), { visuals, collision: link.querySelector("collision mesh").getAttribute("filename") }];
    }));
  });
}

async function linkPhysics(text) {
  return text.evaluate(el => {
    const robot = new DOMParser().parseFromString(el.value, "application/xml");
    return Object.fromEntries(Array.from(robot.querySelectorAll("robot > link"), link => {
      const inertial = link.querySelector("inertial");
      const origin = inertial.querySelector("origin");
      const tensor = inertial.querySelector("inertia");
      const values = [
        Number(inertial.querySelector("mass").getAttribute("value")),
        ...origin.getAttribute("xyz").split(/\s+/).map(Number),
        ...origin.getAttribute("rpy").split(/\s+/).map(Number),
        ...["ixx", "ixy", "ixz", "iyy", "iyz", "izz"].map(key => Number(tensor.getAttribute(key))),
      ];
      return [link.getAttribute("name"), values];
    }));
  });
}

function waitForPreflight(page) {
  const endpoints = ["frame-preflight", "generate-physics/preflight"];
  return Promise.all(endpoints.map(async endpoint => {
    const response = await page.waitForResponse(
      r => r.url().endsWith("/robot-mastering/" + endpoint),
      { timeout: 150000 }
    );
    assert.ok(response.ok(), endpoint + " returned HTTP " + response.status());
  }));
}

async function savedMeshes(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("urdfstudio-native-drafts");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const draft = await new Promise((resolve, reject) => {
      const request = db.transaction("latest").objectStore("latest").get("source");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    const meshes = {};
    for (const { path, blob } of draft.files) {
      const data = await blob.arrayBuffer();
      const triangles = new DataView(data).getUint32(80, true);
      if (data.byteLength !== 84 + 50 * triangles) throw new Error("Invalid STL " + path);
      const digest = await crypto.subtle.digest("SHA-256", data);
      meshes[path] = [triangles, Array.from(new Uint8Array(digest))];
    }
    return { meshes, pose: [draft.jointValues.joint_2, draft.jointValues.joint_3] };
  });
}

test("the top-bar action opens an editable seven-link N-220-27 URDF", async t => {
  const folder = await mkdtemp(join(tmpdir(), "n220-conversion-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const fixture = new URL("./fixtures/n-220-27-posed.usdz.gz", import.meta.url);
  await writeFile(join(folder, "n-220-27.usdz"), gunzipSync(await readFile(fixture)));
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH, args: ["--enable-unsafe-swiftshader"],
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.addInitScript(() => performance.setResourceTimingBufferSize(5000));
  await page.addInitScript(() => localStorage.setItem("urdf-studio-optional-runtime-onboarding-v1", "seen"));
  await page.goto(process.env.STUDIO_URL ?? "http://127.0.0.1:5173");
  await page.getByLabel("Select robot simulation files folder").setInputFiles(folder);
  await page.getByRole("button", { name: "Load Setup" }).click();
  const convert = page.getByRole("button", { name: "Convert to URDF", exact: true });
  await convert.waitFor();
  assert.equal(await convert.count(), 1);
  assert.ok(await convert.evaluate(el => el.closest(".fixed.top-0") !== null));
  const pose = [];
  for (const name of ["joint_2", "joint_3"]) {
    await page.getByText(name, { exact: true }).first().click();
    const slider = page.getByRole("slider", { name: "Move " + name });
    const before = Number(await slider.getAttribute("aria-valuenow"));
    await slider.press(name === "joint_2" ? "PageDown" : "PageUp");
    pose.push(Number(await slider.getAttribute("aria-valuenow")));
    assert.notEqual(pose.at(-1), before);
  }
  assert.ok(pose.every(value => value !== 0));
  console.log("[N-220] native USD baseline angles captured");
  await page.getByText("joint_2", { exact: true }).first().click();
  const nativeShoulderSlider = page.getByRole("slider", { name: "Move joint_2", exact: true });
  const readNativeShoulder = async () => Number(await nativeShoulderSlider.getAttribute("aria-valuenow"));
  const shoulderBounds = await nativeShoulderSlider.boundingBox();
  const shoulderMin = Number(await nativeShoulderSlider.getAttribute("aria-valuemin"));
  const shoulderMax = Number(await nativeShoulderSlider.getAttribute("aria-valuemax"));
  assert.ok(shoulderBounds && shoulderMax > shoulderMin, "Native shoulder slider has valid radian bounds");
  const shoulderFraction = (pose[0] - shoulderMin) / (shoulderMax - shoulderMin);
  const shoulderTargetFraction = Math.min(0.9, Math.max(0.1, shoulderFraction + (shoulderFraction > 0.5 ? -0.12 : 0.12)));
  const shoulderY = shoulderBounds.y + shoulderBounds.height / 2;
  await page.mouse.move(shoulderBounds.x + shoulderBounds.width * shoulderFraction, shoulderY);
  await page.mouse.down();
  await page.mouse.move(shoulderBounds.x + shoulderBounds.width * shoulderTargetFraction, shoulderY, { steps: 8 });
  await page.mouse.up();
  await expect.poll(readNativeShoulder).not.toBe(pose[0]);
  const nativeRedoShoulder = await readNativeShoulder();
  assert.notEqual(nativeRedoShoulder, pose[0], "Native shoulder drag records a distinct radian angle");
  await page.getByText("joint_3", { exact: true }).first().click();
  const nativeElbowSlider = page.getByRole("slider", { name: "Move joint_3", exact: true });
  const nativeElbowAfterDrag = Number(await nativeElbowSlider.getAttribute("aria-valuenow"));
  assert.equal(nativeElbowAfterDrag, pose[1], "Native shoulder drag leaves elbow angle unchanged");
  const nativeRedoPose = [nativeRedoShoulder, nativeElbowAfterDrag];
  await page.getByText("joint_2", { exact: true }).first().click();
  await page.keyboard.press("Control+z");
  await expect.poll(readNativeShoulder).toBe(pose[0]);
  await page.getByText("joint_3", { exact: true }).first().click();
  await expect.poll(async () => Number(await nativeElbowSlider.getAttribute("aria-valuenow"))).toBe(pose[1]);
  await page.getByText("joint_2", { exact: true }).first().click();
  console.log("[N-220] native shoulder drag undone with Redo pending");

  const pending = page.waitForResponse(r => r.url().endsWith("/usd/convert-urdf"));
  const preflight = waitForPreflight(page);
  console.log("[N-220] converting USD with pending shoulder Redo");
  await convert.click();
  const response = await pending;
  assert.ok(response.ok(), "Conversion returned HTTP " + response.status());
  await expect.poll(() => loadedPose(page), { timeout: 45000 }).toEqual(pose);
  await preflight;
  const urdfShoulderSlider = page.getByRole("slider", { name: "Move joint_2", exact: true });
  const verifyConvertedRedo = async () => {
    await expect(urdfShoulderSlider).toBeVisible();
    await expect.poll(() => loadedPose(page), { timeout: 45000 }).toEqual(pose);
    await expectRenderedJointPose(page, pose);
    await page.keyboard.press("Control+y");
    await expect.poll(() => loadedPose(page), { timeout: 30000 }).toEqual(nativeRedoPose);
    await expectRenderedJointPose(page, nativeRedoPose);
    await page.keyboard.press("Control+z");
    await expect.poll(() => loadedPose(page), { timeout: 30000 }).toEqual(pose);
    await expectRenderedJointPose(page, pose);
  };
  await verifyConvertedRedo();
  console.log("[N-220] pending native Redo mapped through conversion");
  const edit = page.getByRole("button", { name: "Edit URDF content" });
  await edit.click();
  const text = page.getByPlaceholder("Edit URDF content...");
  const links = await text.evaluate(el => {
    const xml = new DOMParser().parseFromString(el.value, "application/xml");
    return Array.from(xml.querySelectorAll("robot > link"), link => link.getAttribute("name")).sort();
  });
  assert.deepEqual(links, ["base_link", "link_1", "link_2", "link_3", "link_4", "link_5", "link_6"]);
  const xml = await text.inputValue();
  const physics = await linkPhysics(text);
  const masses = [170.233978, 482.102081, 141.404327, 233.697067, 111.515762, 42.6570015, 0.100000001];
  for (const [index, name] of links.entries()) {
    const values = physics[name];
    assert.equal(values.length, 13);
    assert.ok(values.every(Number.isFinite));
    assert.ok(Math.abs(values[0] - masses[index]) < 1e-6);
    assert.ok([7, 10, 12].every(i => values[i] > 0));
  }
  assert.ok(Math.abs(physics.link_4[2] + 0.86462) < 1e-6);
  assert.ok(Math.abs(physics.link_3[9] + 3.169031) < 1e-6);
  const appearance = await linkAppearance(text);
  const red = "Finish_Comau_Red__SatinPaint";
  const satin = "Finish_Comau_Black_001__SatinPaint";
  const polymer = "Finish_Comau_Black_001__Polymer";
  const expected = [
    [red, "S18_Connector_SatinMetal"], [red, "Finish_Comau_Black_006__Polymer", satin],
    [red], [red, satin], [red, polymer, "COMAU_Black_Paint"], [red, polymer], ["Finish_Comau_Gray__MachinedMetal"],
  ];
  const references = new Set();
  for (const [index, name] of links.entries()) {
    const { visuals, collision } = appearance[name];
    assert.deepEqual(visuals.map(v => v.name), expected[index]);
    references.add(collision);
    for (const { rgba, mesh } of visuals) {
      assert.equal(rgba.length, 4);
      assert.ok(rgba.every(Number.isFinite));
      references.add(mesh);
    }
  }
  const { meshes, pose: savedPose } = await savedMeshes(page);
  assert.deepEqual(savedPose, pose);
  assert.deepEqual(new Set(Object.keys(meshes)), references);
  for (const path of references) assert.ok(meshes[path]?.[0] > 0, "Missing mesh " + path);
  await text.fill(xml.replaceAll('"link_6"', '"tool_flange"'));
  await page.getByRole("button", { name: "Save", exact: true }).last().click();
  await edit.click();
  assert.match(await text.inputValue(), /<link name="tool_flange"/);
  await page.getByRole("button", { name: "Cancel", exact: true }).last().click();
  if (!await urdfShoulderSlider.isVisible()) {
    await page.getByText("joint_2", { exact: true }).first().click();
  }
  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: "Save", exact: true }).click();
  await page.getByText("Changes saved", { exact: true }).first().waitFor();
  assert.deepEqual((await savedMeshes(page)).pose, pose);
  await page.reload();
  console.log("[N-220] reloaded renamed URDF; checking pending Redo");
  const recoveredPreflight = waitForPreflight(page);
  await expect.poll(() => loadedPose(page), { timeout: 45000 }).toEqual(pose);
  await edit.click();
  assert.match(await text.inputValue(), /<link name="tool_flange"/);
  assert.deepEqual((await savedMeshes(page)).meshes, meshes);
  const { link_6, ...remaining } = physics;
  assert.deepEqual(await linkPhysics(text), { ...remaining, tool_flange: link_6 });
  const { link_6: flange, ...otherLinks } = appearance;
  assert.deepEqual(await linkAppearance(text), { ...otherLinks, tool_flange: flange });
  await recoveredPreflight;
  const urdf = await text.inputValue();
  await page.getByRole("button", { name: "Cancel", exact: true }).last().click();
  await page.getByRole("button", { name: "Close URDF editor" }).click();
  await verifyConvertedRedo();
  console.log("[N-220] pending Redo survived save and reload");
  const readSettledUrdfPose = async () => {
    const values = await loadedPose(page);
    await expectRenderedJointPose(page, values);
    return values;
  };
  await checkDragHistory(page, urdfShoulderSlider, readSettledUrdfPose);
  await page.keyboard.press("Control+z");
  await expect.poll(() => loadedPose(page), { timeout: 30000 }).toEqual(pose);
  await expectRenderedJointPose(page, pose);
  console.log("[N-220] URDF shoulder drag history verified; returning to baseline pose");
  let transforms;
  await expect.poll(async () => {
    transforms = await linkTransforms(page);
    return transforms && Object.keys(transforms).length;
  }, { timeout: 90000 }).toBe(7);
  const download = page.waitForEvent("download", { timeout: 90000 });
  const storeModuleUrl = await activeJointStoreModuleUrl(page);
  const positions = await page.evaluate(async storeModuleUrl => {
    const { useJointStore } = await import(storeModuleUrl);
    return useJointStore.getState().jointValues;
  }, storeModuleUrl);
  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: "Export GLB", exact: true }).click();
  const file = await download;
  const glb = join(folder, "recovered.glb");
  await file.saveAs(glb);
  const expectedPath = join(folder, "expected.json");
  await writeFile(expectedPath, JSON.stringify({
    transforms, appearance: { ...otherLinks, tool_flange: flange },
    urdf, positions, follow: ["joint_2", "joint_3"],
  }));
  const args = ["tools/usd-viewer/check-robot-glb.py", glb, expectedPath];
  if (process.env.BLENDER_PATH) {
    execFileSync(process.env.BLENDER_PATH, [
      "--background", "--factory-startup", "--python-exit-code", "1", "--python", args[0], "--", ...args.slice(1),
    ], { stdio: "inherit" });
    const rigDownload = page.waitForEvent("download", { timeout: 150000 });
    await page.getByRole("button", { name: "File", exact: true }).click();
    await page.getByRole("menuitem", { name: "Export Blender rig (.blend)", exact: true }).click();
    const rig = await rigDownload;
    assert.match(rig.suggestedFilename(), /\.blend$/);
    const blend = join(folder, "recovered.blend");
    await rig.saveAs(blend);
    const edited = join(folder, "edited.blend");
    for (const [input, mode] of [[blend, "--save-angles"], [edited, "--reopen-angles"]]) {
      execFileSync(process.env.BLENDER_PATH, [
        "--background", "--factory-startup", "--disable-autoexec", input, "--python-exit-code", "1",
        "--python", args[0], "--", mode, edited, expectedPath,
      ], { stdio: "inherit" });
    }
    execFileSync(process.env.BLENDER_PATH, [
      "--background", "--disable-autoexec", blend, "--python-exit-code", "1",
      "--python", args[0], "--", "--blend", blend, expectedPath,
    ], { stdio: "inherit" });
    execFileSync(process.env.BLENDER_PATH, [
      "--background", "--factory-startup", "--disable-autoexec", blend, "--python-exit-code", "1",
      "--python", "backend/services/blender_angle_limits.py", "--python", args[0],
      "--", "--live-limits", "--blend", blend, expectedPath,
    ], { stdio: "inherit" });
  } else {
    execFileSync(process.env.PYTHON ?? "python", args, { stdio: "inherit" });
  }
});
