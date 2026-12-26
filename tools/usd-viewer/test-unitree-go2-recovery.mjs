import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { expect } from "playwright/test";

const joint = "FL_hip_joint";
const repo = "https://github.com/unitreerobotics/unitree_ros";
const path = "robots/go2_description/urdf/go2_description.urdf";
const a1Path = "robots/a1_description/urdf/a1.urdf";

async function snapshot(page) {
  return page.evaluate(async name => {
    const { useJointStore } = await import("/src/shared/store/useJointStore.ts");
    const fiber = performance.getEntriesByType("resource").find(entry => entry.name.includes("/@react-three_fiber.js"));
    if (!fiber) return null;
    const { _roots } = await import(fiber.name);
    for (const root of _roots.values()) {
      let robot;
      root.store.getState().scene.traverseVisible(node => {
        if (node.isURDFRobot && node.joints[name]) robot = node;
      });
      if (!robot) continue;
      robot.updateMatrixWorld(true);
      const meshes = {};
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
      return {
        angle: useJointStore.getState().jointValues[name],
        rendered: robot.joints[name].angle,
        frame: robot.joints[name].matrixWorld.elements,
        meshes,
      };
    }
    return null;
  }, joint);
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
  async function importRobot(file) {
    await input.fill(repo);
    await input.press("Enter");
    await picker.getByRole("button", { name: file, exact: true }).click({ timeout: 60000 });
    await expect(picker.getByText("Mesh references checked")).toBeVisible({ timeout: 60000 });
    await picker.getByRole("button", { name: "Load", exact: true }).click();
    await expect.poll(() => snapshot(page), { timeout: 60000 }).not.toBeNull().catch(async error => {
      console.error((await page.locator("body").innerText()).slice(-500));
      throw error;
    });
    return snapshot(page);
  }
  const original = await importRobot(path);
  assert.equal(Object.keys(original.meshes).length, 17);
  for (const group of ["Leg1", "Leg2", "Leg3", "Leg4"]) {
    if (await page.getByText(joint, { exact: true }).first().isVisible()) break;
    await page.getByText(group, { exact: true }).click();
  }
  await page.getByText(joint, { exact: true }).first().click({ timeout: 3000 });
  const angle = page.locator("label").filter({ hasText: /^Angle$/ }).locator("..").locator("input");
  await angle.fill("0.4");
  await angle.press("Enter");

  async function settled() {
    await expect.poll(async () => {
      const current = await snapshot(page);
      if (current?.angle !== 0.4) return Infinity;
      return Math.abs(current.rendered - current.angle);
    }, { timeout: 60000 }).toBeLessThan(0.001);
    return snapshot(page);
  }

  const edited = await settled();
  assert.notDeepEqual(edited.frame, original.frame);
  await page.reload();
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await page.getByText("URDF · go2_description.urdf", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Recover", exact: true }).click();
  const recovered = await settled();
  assert.deepEqual(recovered.meshes, original.meshes);
  assert.ok(recovered.frame.every((value, i) => Math.abs(value - edited.frame[i]) < 0.001));
  console.log("Recovered", recovered.angle, "rad on", joint, "with meshes on", Object.keys(recovered.meshes).length, "links");

  await page.reload();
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
