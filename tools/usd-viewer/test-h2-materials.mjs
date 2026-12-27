import { test } from "node:test";
import { chromium } from "playwright";
import { expect } from "playwright/test";
import { activeJointStoreModuleUrl } from "./workspace-actions.mjs";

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
  const dismissLoadIssues = page.getByRole("button", { name: "Dismiss load issues", exact: true });
  if (await dismissLoadIssues.count()) await dismissLoadIssues.click();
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
  const section = page.getByRole("button", { name: "Arm1", exact: true });
  await expect(section.locator("../span")).toHaveText("3");
  if (await section.getAttribute("title") === "Expand joint section") await section.click();
  await expect(wrist).toBeVisible();
  const inspectWrist = () => page.evaluate(async () => {
    const fiber = performance.getEntriesByType("resource").find(entry => entry.name.includes("/@react-three_fiber.js"));
    const { _roots } = await import(fiber.name);
    const meshes = [];
    let point;
    for (const root of _roots.values()) root.store.getState().scene.traverseVisible(node => {
      if (!node.isURDFRobot) return;
      for (const [name, link] of Object.entries(node.links)) {
        for (const visual of link.children.filter(child => child.isURDFVisual)) {
          visual.traverseVisible(mesh => {
            if (mesh.isMesh) meshes.push({ name, mesh, original: mesh.material });
          });
        }
      }
      const { camera, gl, raycaster } = root.store.getState();
      const wrist = node.links.left_wrist_yaw_link;
      const center = wrist.getWorldPosition(wrist.position.clone()).project(camera);
      const box = gl.domElement.getBoundingClientRect();
      const pixel = center.clone();
      // Find an exposed part of the wrist, accounting for the hand and forearm.
      for (let radius = 0; radius <= 40 && !point; radius += 2) {
        for (let dx = -radius; dx <= radius && !point; dx += 2) {
          for (let dy = -radius; dy <= radius; dy += 2) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
            pixel.set(center.x + 2 * dx / box.width, center.y + 2 * dy / box.height, 0);
            raycaster.setFromCamera(pixel, camera);
            let hit = raycaster.intersectObject(node, true).find(h => h.object.visible)?.object;
            while (hit && !hit.isURDFLink) hit = hit.parent;
            if (hit === wrist) {
              point = { x: box.x + (pixel.x + 1) * box.width / 2, y: box.y + (1 - pixel.y) * box.height / 2 };
              break;
            }
          }
        }
      }
      window.wristAngle = () => node.joints.left_wrist_yaw_joint.angle;
    });
    window.highlighted = () => meshes.filter(({ mesh, original }) => mesh.material !== original)
      .map(({ name, mesh }) => [name, ...[mesh.material].flat().map(material => material.emissive?.getHex())]);
    return { pieces: meshes.map(({ name }) => name), point };
  });
  const { pieces, point } = await inspectWrist();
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
  expect(point).toBeDefined();
  await page.mouse.click(point.x, point.y);
  await page.mouse.move(0, 0);
  await expect.poll(async () => (await highlighted()).map(([name]) => name)).toEqual(expected);
  const slider = page.getByRole("slider", { name: "Move left_wrist_yaw_joint", exact: true }).first();
  await expect(slider).toBeVisible();
  const before = await page.evaluate(() => window.wristAngle());
  expect(before).toBeCloseTo(0, 5);
  await slider.press("ArrowRight");
  await expect.poll(() => page.evaluate(() => window.wristAngle())).toBeGreaterThan(before);
  const drag = async (point, start, direction = 1) => {
    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    const angles = [];
    for (let step = 1; step <= (direction === 1 ? 8 : 4); step++) {
      await page.mouse.move(point.x, point.y - direction * step * 6);
      const target = start + direction * step * 6 * 2.44 / 900;
      await expect.poll(async () => Number(await slider.getAttribute("aria-valuenow"))).toBeCloseTo(target, 5);
      angles.push(Number(await slider.getAttribute("aria-valuenow")));
    }
    await page.mouse.up();
    await page.mouse.move(0, 0);
    console.log("Wrist angles", angles);
    await expect.poll(() => page.evaluate(() => window.wristAngle())).toBeCloseTo(angles.at(-1), 5);
  };
  const wristPose = async () => {
    const storeModuleUrl = await activeJointStoreModuleUrl(page);
    return page.evaluate(async storeModuleUrl => {
      const { useJointStore } = await import(storeModuleUrl);
      const fiber = performance.getEntriesByType("resource").find(entry => entry.name.includes("/@react-three_fiber.js"));
      if (!fiber) return null;
      const { _roots } = await import(fiber.name);
      let pose;
      for (const root of _roots.values()) root.store.getState().scene.traverseVisible(node => {
        if (!node.isURDFRobot) return;
        const joint = node.joints.left_wrist_yaw_joint;
        joint.updateWorldMatrix(true, false);
        const { lower, upper } = joint.limit;
        pose = {
          angle: joint.angle, lower, upper,
          store: useJointStore.getState().jointValues.left_wrist_yaw_joint,
          matrix: joint.matrixWorld.toArray(), meshes: 0,
        };
        node.traverseVisible(mesh => { if (mesh.isMesh) pose.meshes++; });
      });
      return pose;
    }, storeModuleUrl);
  };
  const recover = async saved => {
    expect(saved.store).toBeCloseTo(saved.angle, 5);
    expect(saved.angle).toBeGreaterThanOrEqual(saved.lower);
    expect(saved.angle).toBeLessThanOrEqual(saved.upper);
    expect(saved.store).toBeGreaterThanOrEqual(saved.lower);
    expect(saved.store).toBeLessThanOrEqual(saved.upper);
    await page.reload();
    await expect(page.getByText("Links (98)", { exact: true }).first()).toBeVisible({ timeout: 60000 });
    await expect(slider).toBeVisible({ timeout: 30000 });
    await expect.poll(wristPose, { timeout: 90000 }).toEqual(saved);
    await expect.poll(async () => Number(await slider.getAttribute("aria-valuenow"))).toBeCloseTo(saved.angle, 5);
  };
  await drag(point, Number(await slider.getAttribute("aria-valuenow")));
  const saved = await wristPose();
  await recover(saved);
  const recoveredPoint = (await inspectWrist()).point;
  expect(recoveredPoint).toBeDefined();
  await drag(recoveredPoint, saved.angle, -1);
  const updated = await wristPose();
  expect(updated.angle).toBeLessThan(saved.angle);
  expect(updated.angle).toBeGreaterThan(0);
  await page.keyboard.press("Control+z");
  await expect.poll(wristPose).toEqual(saved);
  await expect.poll(async () => Number(await slider.getAttribute("aria-valuenow"))).toBeCloseTo(saved.angle, 5);
  await page.keyboard.press("Control+Shift+z");
  await expect.poll(wristPose).toEqual(updated);
  await expect.poll(async () => Number(await slider.getAttribute("aria-valuenow"))).toBeCloseTo(updated.angle, 5);
  await recover(updated);
  const editor = page.getByTitle("Joint Editor (left_wrist_yaw_joint)");
  await expect(editor).toBeVisible();
  await page.getByRole("button", { name: "Close editor", exact: true }).click();
  await expect(slider).toHaveCount(0);
});
