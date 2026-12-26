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
  return page.evaluate(async () => {
    const { useJointStore } = await import("/src/shared/store/useJointStore.ts");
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
      return {
        shoulder, elbow,
        rendered: [robot.joints.shoulder.angle, robot.joints.elbow.angle],
        arm: robot.links.arm.matrixWorld.elements,
        forearm: robot.links.forearm.matrixWorld.elements,
      };
    }
    return null;
  });
}

test("a folder URDF recovers its edits, mesh and joint pose after reload", async t => {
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
  const group = page.getByText("Arm1", { exact: true });
  await group.waitFor();
  if (!await page.getByText("shoulder", { exact: true }).isVisible()) await group.click();
  for (const [name, value] of [["shoulder", "0.45"], ["elbow", "-0.7"]]) {
    await page.getByText(name, { exact: true }).first().click();
    const input = page.locator("label").filter({ hasText: /^Angle$/ }).locator("..").locator("input");
    await input.fill(value);
    await input.press("Enter");
    await expect.poll(async () => (await pose(page))?.[name]).toBe(Number(value));
  }
  // The viewer eases toward the target and stops updating below its motion threshold.
  await expect.poll(async () => {
    const { rendered } = await pose(page);
    return Math.max(Math.abs(rendered[0] - 0.45), Math.abs(rendered[1] + 0.7));
  }).toBeLessThan(0.001);
  const moved = await pose(page);
  assert.notEqual(moved.shoulder, initial.shoulder);
  assert.notEqual(moved.elbow, initial.elbow);
  assert.notDeepEqual(moved.arm, initial.arm);
  await rm(folder, { recursive: true });
  await page.reload();
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await page.getByText("URDF · arm.urdf", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Recover", exact: true }).click();
  await expect.poll(() => renderedMesh(page, "edited_base"), { timeout: 30000 }).toEqual(vertices);
  await expect.poll(async () => {
    const current = await pose(page);
    return [current?.shoulder, current?.elbow];
  }).toEqual([0.45, -0.7]);
  const recovered = await pose(page);
  for (const key of ["rendered", "arm", "forearm"]) {
    const errors = recovered[key].map((value, i) => Math.abs(value - moved[key][i]));
    assert.ok(Math.max(...errors) < 0.001, `Recovered ${key} differs from the moved pose`);
  }
  assert.match(await (await editUrdf(page)).inputValue(), /name="edited_base"/);
  const usdFolder = await mkdtemp(join(tmpdir(), "native-usd-"));
  t.after(() => rm(usdFolder, { recursive: true, force: true }));
  await copyFile(new URL("./fixtures/sibling-arm.usda", import.meta.url), join(usdFolder, "arm.usda"));
  await page.reload();
  await page.getByLabel("Select robot simulation files folder").setInputFiles(usdFolder);
  await page.getByRole("button", { name: "Load Setup" }).click();
  await page.getByRole("button", { name: "Convert to URDF", exact: true }).waitFor();
  await expect.poll(() => page.evaluate(async () => {
    const { readDraft } = await import("/src/app/pages/index/robotDraftStorage.ts");
    return (await readDraft("source"))?.format;
  })).toBe("USD");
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
