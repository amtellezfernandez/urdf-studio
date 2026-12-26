import { test } from "node:test";
import { chromium } from "playwright";
import { expect } from "playwright/test";

test("H2 Plus loads from GitHub with its embedded pelvis materials", async t => {
  const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.addInitScript(() => {
    localStorage.setItem("urdf-studio-optional-runtime-onboarding-v1", "seen");
    performance.setResourceTimingBufferSize(5000);
  });
  const downloaded = new Set();
  page.on("response", response => {
    const url = new URL(response.url());
    if (response.ok() && url.pathname.endsWith("/ilu/file")) downloaded.add(url.searchParams.get("path"));
  });
  await page.goto(process.env.STUDIO_URL ?? "http://127.0.0.1:5173");
  await page.getByPlaceholder(/owner\/repository/).fill("https://github.com/unitreerobotics/unitree_ros");
  await page.getByRole("button", { name: "Load", exact: true }).first().click();
  const picker = page.getByRole("dialog", { name: "Choose a robot" });
  await picker.getByRole("button", { name: "robots/h2_plus/H2_Plus.urdf", exact: true }).click({ timeout: 60000 });
  await picker.getByRole("button", { name: "Load", exact: true }).click();
  await page.locator("canvas").first().waitFor({ timeout: 150000 });
  await expect(page.getByText("Links (98)", { exact: true }).first()).toBeVisible({ timeout: 30000 });
  await expect(page.getByText("Joints (97)", { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/Mesh refs OK/).first()).toBeVisible({ timeout: 30000 });
  expect(downloaded.size).toBe(94);
  // Run against the development server to inspect the loaded scene.
  await expect.poll(() => page.evaluate(async () => {
    const fiber = performance.getEntriesByType("resource").find(entry => entry.name.includes("/@react-three_fiber.js"));
    if (!fiber) throw new Error("Run Studio with npm start -- --debug");
    const { _roots } = await import(fiber.name);
    const colors = [];
    for (const root of _roots.values()) root.store.getState().scene.traverseVisible(node => {
      if (!node.isURDFRobot) return;
      for (const visual of node.links.pelvis.children.filter(child => child.isURDFVisual)) {
        visual.traverseVisible(mesh => {
          if (mesh.isMesh) for (const material of [mesh.material].flat()) colors.push(material.color.toArray());
        });
      }
    });
    return colors.map(rgb => rgb.map(value => Number(value.toFixed(5))));
  }), { timeout: 30000 }).toEqual(expect.arrayContaining([[0, 0, 0], [0.79216, 0.81961, 0.93333]]));

  const wrist = page.locator('[title="left_wrist_yaw_joint"]').first();
  await page.getByPlaceholder("Search joints...").fill("left_wrist");
  await page.getByTitle("Expand joint section").first().click();
  await expect(wrist).toBeVisible();
  const pieces = await page.evaluate(async () => {
    const fiber = performance.getEntriesByType("resource").find(entry => entry.name.includes("/@react-three_fiber.js"));
    const { _roots } = await import(fiber.name);
    const meshes = [];
    for (const root of _roots.values()) root.store.getState().scene.traverseVisible(node => {
      if (!node.isURDFRobot) return;
      for (const [name, link] of Object.entries(node.links)) {
        for (const visual of link.children.filter(child => child.isURDFVisual)) {
          visual.traverseVisible(mesh => {
            if (mesh.isMesh) meshes.push({ name, mesh, original: mesh.material });
          });
        }
      }
    });
    window.highlighted = () => meshes.filter(({ mesh, original }) => mesh.material !== original)
      .map(({ name, mesh }) => [name, ...[mesh.material].flat().map(material => material.emissive?.getHex())]);
    return meshes.map(({ name }) => name);
  });
  const expected = pieces.filter(name => ["left_wrist_yaw_link", "left_hand_C_MC"].includes(name));
  expect(expected).toEqual(expect.arrayContaining(["left_wrist_yaw_link", "left_hand_C_MC"]));
  await wrist.click();
  await page.mouse.move(0, 0);
  const highlighted = () => page.evaluate(() => window.highlighted());
  await expect.poll(async () => (await highlighted()).map(([name]) => name)).toEqual(expected);
  expect((await highlighted()).every(([, ...colors]) => colors.every(Boolean))).toBe(true);
  await page.locator('[title="left_wrist_pitch_joint"]').first().click();
  await page.mouse.move(0, 0);
  await expect.poll(async () => (await highlighted()).map(([name]) => name))
    .toEqual(pieces.filter(name => name === "left_wrist_pitch_link"));
});
