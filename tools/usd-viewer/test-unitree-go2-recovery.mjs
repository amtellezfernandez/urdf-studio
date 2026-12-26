import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { expect } from "playwright/test";

const joint = "FL_hip_joint";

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

test("Unitree Go2 retains its edited hip and rendered meshes after URDF recovery", async t => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH, args: ["--enable-unsafe-swiftshader"],
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.addInitScript(() => performance.setResourceTimingBufferSize(5000));
  await page.addInitScript(() => localStorage.setItem("urdf-studio-optional-runtime-onboarding-v1", "seen"));
  await page.goto(process.env.STUDIO_URL ?? "http://127.0.0.1:5173");
  const input = page.getByPlaceholder(/owner\/repository/);
  await input.fill("https://github.com/unitreerobotics/unitree_ros");
  await input.press("Enter");
  await page.getByRole("combobox", { name: /Robot files/ }).selectOption(
    "robots/go2_description/urdf/go2_description.urdf", { timeout: 60000 }
  );
  await page.getByRole("button", { name: "Load Setup" }).click();
  await expect.poll(() => snapshot(page), { timeout: 120000 }).not.toBeNull();
  const original = await snapshot(page);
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
});
