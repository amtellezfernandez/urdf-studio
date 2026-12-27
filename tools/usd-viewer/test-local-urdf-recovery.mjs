import { activeJointStoreModuleUrl, checkDragHistory, workspaceAction } from "./workspace-actions.mjs";
import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { expect } from "playwright/test";

async function renderedMesh(page, linkName) {
  return page.evaluate(async name => {
    const fiber = performance.getEntriesByType("resource").find(entry => entry.name.includes("/@react-three_fiber.js"));
    if (!fiber) return null;
    const { _roots } = await import(fiber.name);
    for (const root of _roots.values()) {
      let vertices;
      root.store.getState().scene.traverseVisible(node => {
        if (!node.isURDFRobot || !node.links[name]) return;
        node.links[name].traverse(child => {
          if (child.isMesh) vertices = Array.from(child.geometry.attributes.position.array);
        });
      });
      if (vertices) return vertices;
    }
    return null;
  }, linkName);
}

async function editUrdf(page) {
  await page.getByRole("button", { name: "View", exact: true }).click();
  await page.getByText("URDF File", { exact: true }).hover();
  await page.getByRole("menuitem", { name: "Modified", exact: true }).click();
  await page.getByRole("button", { name: "Edit URDF content" }).click();
  return page.getByPlaceholder("Edit URDF content...");
}

async function pose(page) {
  const storeModuleUrl = await activeJointStoreModuleUrl(page);
  return page.evaluate(async storeModuleUrl => {
    const { useJointStore } = await import(storeModuleUrl);
    const { shoulder, elbow } = useJointStore.getState().jointValues;
    const fiber = performance.getEntriesByType("resource").find(entry => entry.name.includes("/@react-three_fiber.js"));
    if (!fiber) return null;
    const { _roots } = await import(fiber.name);
    for (const root of _roots.values()) {
      let robot;
      root.store.getState().scene.traverseVisible(node => {
        if (node.isURDFRobot && node.links.forearm) robot = node;
      });
      if (!robot) continue;
      robot.updateMatrixWorld(true);
      const arm = robot.links.arm.matrixWorld;
      const forearm = robot.links.forearm.matrixWorld;
      return {
        shoulder, elbow,
        rendered: [robot.joints.shoulder.angle, robot.joints.elbow.angle],
        arm: arm.elements,
        forearm: forearm.elements,
        elbowFrame: arm.clone().invert().multiply(forearm).elements,
      };
    }
    return null;
  }, storeModuleUrl);
}

async function moveJoint(page, name, value) {
  const joint = page.getByText(name, { exact: true }).first();
  await page.getByText("Arm1", { exact: true }).waitFor();
  if (!await joint.isVisible()) await page.getByText("Arm1", { exact: true }).click();
  await joint.click();
  const input = page.locator("label").filter({ hasText: /^Angle$/ }).locator("..").locator("input");
  await input.fill(String(value));
  await input.press("Enter");
  await expect.poll(async () => (await pose(page))?.[name]).toBe(value);
}

async function settledPose(page, shoulder, elbow) {
  // The viewer eases toward the target and stops updating below its motion threshold.
  await expect.poll(async () => {
    const current = await pose(page);
    if (!current) return Infinity;
    return Math.max(Math.abs(current.rendered[0] - shoulder), Math.abs(current.rendered[1] - elbow));
  }).toBeLessThan(0.001);
  const current = await pose(page);
  assert.deepEqual([current.shoulder, current.elbow], [shoulder, elbow]);
  return current;
}

function assertFrame(actual, expected, label) {
  const errors = actual.map((value, i) => Math.abs(value - expected[i]));
  assert.ok(Math.max(...errors) < 0.001, `${label} differs from the expected pose`);
}

async function reloadDraft(page, vertices, expected) {
  await page.reload();
  await expect.poll(() => renderedMesh(page, "edited_base"), { timeout: 30000 }).toEqual(vertices);
  const recovered = await settledPose(page, expected.shoulder, expected.elbow);
  for (const key of ["rendered", "arm", "forearm", "elbowFrame"]) {
    assertFrame(recovered[key], expected[key], key);
  }
  return recovered;
}

test("a folder URDF recovers its edits, mesh and joint pose across two reloads", async t => {
  const folder = await mkdtemp(join(tmpdir(), "local-urdf-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await mkdir(join(folder, "meshes"));
  await writeFile(join(folder, "meshes", "plate.stl"), `solid plate
facet normal 0 0 1
outer loop
vertex 0 0 0
vertex 0.3 0 0
vertex 0 0.2 0
endloop
endfacet
endsolid plate`);
  await writeFile(join(folder, "arm.urdf"), `<robot name="arm">
    <link name="base"><visual><geometry><mesh filename="meshes/plate.stl"/></geometry></visual></link>
    <link name="arm"><visual><geometry><box size="1 0.1 0.1"/></geometry></visual></link>
    <link name="forearm"><visual><geometry><box size="0.5 0.1 0.1"/></geometry></visual></link>
    <joint name="shoulder" type="revolute">
      <parent link="base"/><child link="arm"/><axis xyz="0 0 1"/>
      <limit lower="-2" upper="2" effort="1" velocity="1"/>
    </joint>
    <joint name="elbow" type="revolute">
      <parent link="arm"/><child link="forearm"/><origin xyz="1 0 0"/><axis xyz="0 1 0"/>
      <limit lower="-2" upper="2" effort="1" velocity="1"/>
    </joint>
  </robot>`);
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
  await expect.poll(() => renderedMesh(page, "base"), { timeout: 30000 }).not.toBeNull();
  const vertices = await renderedMesh(page, "base");
  const editor = await editUrdf(page);
  const edited = (await editor.inputValue()).replaceAll('"base"', '"edited_base"');
  await editor.fill(edited);
  await page.getByRole("button", { name: "Save", exact: true }).last().click();
  await expect.poll(() => page.evaluate(async () => {
    const { readDraft } = await import("/src/app/pages/index/robotDraftStorage.ts");
    return (await readDraft("local-urdf"))?.content;
  })).toContain("edited_base");
  await page.getByRole("button", { name: "Close URDF editor" }).click();
  await expect.poll(() => renderedMesh(page, "edited_base")).toEqual(vertices);
  const initial = await pose(page);
  await moveJoint(page, "shoulder", 0.45);
  await moveJoint(page, "elbow", -0.7);
  const moved = await settledPose(page, 0.45, -0.7);
  assert.notEqual(moved.shoulder, initial.shoulder);
  assert.notEqual(moved.elbow, initial.elbow);
  assert.notDeepEqual(moved.arm, initial.arm);
  await workspaceAction(page, "Save");
  await rm(folder, { recursive: true });
  const recovered = await reloadDraft(page, vertices, moved);
  await page.getByText("shoulder", { exact: true }).first().click();
  await checkDragHistory(page, page.getByRole("slider", { name: "Move shoulder" }), async () => {
    const current = await pose(page);
    return current.rendered.map(value => Math.round(value * 1000));
  });
  const slider = page.getByRole("slider", { name: "Move shoulder" });
  const shifted = Number(await slider.getAttribute("aria-valuenow"));
  await page.reload();
  await expect(slider).toBeVisible({ timeout: 30000 });
  await expect.poll(async () => Number(await slider.getAttribute("aria-valuenow"))).toBeCloseTo(shifted, 6);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => Number(await slider.getAttribute("aria-valuenow"))).toBeCloseTo(0.45, 6);
  await page.keyboard.press("Control+y");
  await expect.poll(async () => Number(await slider.getAttribute("aria-valuenow"))).toBeCloseTo(shifted, 6);
  await moveJoint(page, "shoulder", 1.1);
  const updated = await settledPose(page, 1.1, -0.7);
  assertFrame(updated.elbowFrame, recovered.elbowFrame, "Elbow relative to the arm");
  // The elbow pivot is one metre along the arm's local X axis.
  const travel = Math.hypot(...updated.forearm.slice(12, 15).map((v, i) => v - recovered.forearm[12 + i]));
  assert.ok(Math.abs(travel - 2 * Math.sin((1.1 - 0.45) / 2)) < 0.001);
  await reloadDraft(page, vertices, updated);
  await workspaceAction(page, "Revert");
  const reverted = await settledPose(page, moved.shoulder, moved.elbow);
  assertFrame(reverted.forearm, moved.forearm, "Reverted forearm");
  assert.match(await (await editUrdf(page)).inputValue(), /name="edited_base"/);
  const usdFolder = await mkdtemp(join(tmpdir(), "native-usd-"));
  t.after(() => rm(usdFolder, { recursive: true, force: true }));
  await copyFile(new URL("./fixtures/sibling-arm.usda", import.meta.url), join(usdFolder, "arm.usda"));
  await page.getByRole("link", { name: "Go to home page" }).click();
  await page.getByLabel("Select robot simulation files folder").setInputFiles(usdFolder);
  await page.getByRole("button", { name: "Load Setup" }).click();
  await page.getByRole("button", { name: "Convert to URDF", exact: true }).waitFor();
  await expect.poll(() => page.evaluate(async () => {
    const { readDraft } = await import("/src/app/pages/index/robotDraftStorage.ts");
    return (await readDraft("source"))?.format;
  })).toBe("USD");
  await page.getByRole("link", { name: "Go to home page" }).click();
  await page.reload();
  await page.getByRole("button", { name: "Review", exact: true }).click();
  const usd = page.getByText("USD · arm.usda", { exact: true });
  const urdf = page.getByText("URDF · arm.urdf", { exact: true });
  await expect(usd).toBeVisible();
  await urdf.locator("..").getByRole("button", { name: "Discard", exact: true }).click();
  await expect(urdf).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await expect(usd).toBeVisible();
  await expect(urdf).toHaveCount(0);
});
