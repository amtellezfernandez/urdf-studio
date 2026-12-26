import { chromium } from "playwright";
import { expect } from "playwright/test";
import { test } from "node:test";

test("G1 dual arm renders all 22 distinct meshes from GitHub", async t => {
  const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:900,height:650}});
  page.on("crash", () => console.error("crash"));
  page.on("pageerror", error => console.error(error.message));
  await page.addInitScript(() => {
    localStorage.setItem("urdf-studio-optional-runtime-onboarding-v1", "seen");
  });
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
  page.on("console", msg => { if (msg.type() === "error" || /^\d+$/.test(msg.text())) console.error(msg.text().slice(0, 900)); });
  page.on("response", r => { if (r.status() >= 400) console.log(r.status(), r.url().slice(0,90)); });
  await page.goto(process.env.STUDIO_URL ?? "http://127.0.0.1:5173");
  await page.getByPlaceholder(/owner\/repository/).fill("https://github.com/unitreerobotics/unitree_ros");
  await page.getByRole("button", { name: "Load", exact: true }).first().click();
  const picker = page.getByRole("dialog", { name: "Choose a robot" });
  await picker.getByRole("button", { name: "robots/g1_description/g1_dual_arm.xml", exact: true }).click({ timeout: 60000 });
  await picker.getByRole("button", { name: "Load", exact: true }).click();

  const frame = page.frameLocator('iframe[title^="MJCF preview"]');
  await frame.locator("canvas").waitFor({ timeout: 120000 }).catch(async error => {
    console.error((await page.locator("body").innerText()).slice(-400));
    throw error;
  });
  await expect.poll(() => frame.locator("canvas").evaluate(() => { return window.rendered.size; }), { timeout: 30000 }).toBe(22);
  await expect(page.getByRole("button", { name: /joints \(14\)/i })).toBeVisible({ timeout: 30000 });
  const shoulder = page.getByText("left_shoulder_pitch_joint", { exact: true }).first();
  const canvas = frame.locator("canvas");
  const pieces = await canvas.evaluate(() => {
    const { bodies, structure } = window.viewer;
    const meshes = [];
    for (const body of Object.values(bodies)) {
      body.traverseVisible(mesh => {
        if (mesh.isMesh && mesh.bodyID === body.bodyID) meshes.push({ mesh, original: mesh.material });
      });
    }
    return structure.joints.map(joint => ({
      name: joint.name,
      body: Number(joint.body1Path.split("/")[1]),
      count: meshes.filter(({ mesh }) => joint.body1Path === `body/${mesh.bodyID}`).length,
    }));
  });
  const checkHighlight = async name => {
    const { body, count } = pieces.find(joint => joint.name === name);
    expect(count).toBeGreaterThan(0);
    await page.mouse.move(0, 0);
    await expect.poll(() => canvas.evaluate(() =>
      Array.from(window.viewer.originalMaterials.keys(), mesh =>
        [mesh.bodyID, ...[mesh.material].flat().map(material => material.emissive.getHex())]
      )
    )).toEqual(
      Array.from({ length: count }, () => [body, 0x23aaff])
    );
  };
  await shoulder.click();
  await checkHighlight("left_shoulder_pitch_joint");
  const slider = page.getByRole("slider", { name: "Move left_shoulder_pitch_joint" });
  const pose = () => frame.locator("canvas").evaluate(() => {
    const { model, state, bodies } = window.viewer;
    const elbow = window.viewer.structure.joints.find(j => j.name === "left_elbow_joint");
    const id = Number(elbow.path.split("/")[1]);
    return {
      shoulder: state.qpos[model.jnt_qposadr[0]],
      position: bodies[model.jnt_bodyid[id]].position.toArray(),
      angle: state.qpos[model.jnt_qposadr[id]],
    };
  });
  const field = page.getByLabel("left_shoulder_pitch_joint angle (rad)");
  await expect(field).toBeVisible();
  const track = await slider.boundingBox();
  const midY = track.y + track.height / 2;
  await page.mouse.move(track.x + track.width * 0.4, midY);
  await page.mouse.down();
  await page.mouse.move(track.x + track.width * 0.6, midY, { steps: 6 });
  await page.mouse.up();
  const dragged = Number(await slider.getAttribute("aria-valuenow"));
  await expect.poll(async () => (await pose()).shoulder).toBeCloseTo(dragged, 5);
  await expect.poll(async () => Number(await field.inputValue())).toBeCloseTo(dragged, 3);
  await field.fill("0");
  await field.press("Enter");
  await expect.poll(async () => (await pose()).shoulder).toBeCloseTo(0, 5);
  const before = await pose();
  await slider.press("ArrowRight");
  await expect.poll(async () => (await pose()).position).not.toEqual(before.position);
  const after = await pose();
  console.log("Elbow", before, after);
  expect(after.shoulder).not.toBe(before.shoulder);
  expect(after.angle).toBe(before.angle);
  await page.getByText("left_elbow_joint", { exact: true }).first().click();
  await checkHighlight("left_elbow_joint");
  const shoulderPoint = () => canvas.evaluate(element => {
    const viewer = window.viewer;
    const joint = viewer.structure.joints.find(item => item.name === "left_shoulder_pitch_joint");
    const body = viewer.bodies[joint.body1Path.split("/")[1]];
    const center = body.getWorldPosition(body.position.clone()).project(viewer.camera);
    const box = element.getBoundingClientRect();
    for (let radius = 0; radius <= 40; radius += 2) {
      for (let dx = -radius; dx <= radius; dx += 2) {
        for (let dy = -radius; dy <= radius; dy += 2) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
          const x = Math.round((center.x + 1) * box.width / 2 + dx);
          const y = Math.round((1 - center.y) * box.height / 2 + dy);
          if (viewer.pickBody({ clientX: box.x + x, clientY: box.y + y }) === body) return { x, y };
        }
      }
    }
  });
  const point = await shoulderPoint();
  expect(point).toBeDefined();
  await canvas.click({ position: point });
  await checkHighlight("left_shoulder_pitch_joint");
  await expect(slider).toBeVisible();
  await slider.press("ArrowRight");
  await expect.poll(async () => (await pose()).shoulder).toBeGreaterThan(after.shoulder);
  expect((await pose()).position).not.toEqual(after.position);
  const drag = async (point, start, direction = 1) => {
    const box = await canvas.boundingBox();
    const x = box.x + point.x;
    const y = box.y + point.y;
    await page.mouse.move(x, y);
    await page.mouse.down();
    const angles = [];
    const range = Number(await slider.getAttribute("aria-valuemax")) - Number(await slider.getAttribute("aria-valuemin"));
    for (let step = 1; step <= (direction === 1 ? 8 : 4); step++) {
      await page.mouse.move(x, y - direction * step * 6);
      const target = start + direction * step * 6 * range / box.height;
      await expect.poll(async () => Number(await slider.getAttribute("aria-valuenow"))).toBeCloseTo(target, 5);
      await expect.poll(async () => (await pose()).shoulder).toBeCloseTo(target, 5);
      angles.push(Number(await slider.getAttribute("aria-valuenow")));
    }
    await page.mouse.up();
    await page.mouse.move(0, 0);
    console.log("Shoulder angles", angles);
    await expect.poll(async () => (await pose()).shoulder).toBeCloseTo(angles.at(-1), 5);
  };
  const recover = async saved => {
    await page.reload();
    await page.getByRole("button", { name: "Review", exact: true }).click({ timeout: 15000 });
    await page.getByText("MJCF · g1_dual_arm.xml", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Recover", exact: true }).click();
    await expect.poll(() => canvas.evaluate(() => window.rendered.size), { timeout: 60000 }).toBe(22);
    await expect(slider).toBeVisible({ timeout: 30000 });
    await expect.poll(async () => Number(await slider.getAttribute("aria-valuenow"))).toBeCloseTo(saved.shoulder, 5);
    await expect.poll(async () => (await pose()).shoulder).toBeCloseTo(saved.shoulder, 5);
    await expect.poll(async () => (await pose()).position).toEqual(saved.position);
    await checkHighlight("left_shoulder_pitch_joint");
  };
  await drag(point, (await pose()).shoulder);
  const saved = await pose();
  await recover(saved);
  const recoveredPoint = await shoulderPoint();
  expect(recoveredPoint).toBeDefined();
  await drag(recoveredPoint, saved.shoulder, -1);
  const updated = await pose();
  expect(updated.shoulder).toBeLessThan(saved.shoulder);
  expect(updated.shoulder).toBeGreaterThan(0);
  await page.keyboard.press("Control+z");
  await expect.poll(pose).toEqual(saved);
  await expect.poll(async () => Number(await slider.getAttribute("aria-valuenow"))).toBeCloseTo(saved.shoulder, 5);
  await page.keyboard.press("Control+y");
  await expect.poll(pose).toEqual(updated);
  await expect.poll(async () => Number(await slider.getAttribute("aria-valuenow"))).toBeCloseTo(updated.shoulder, 5);
  await recover(updated);
  const editor = page.getByTitle("Joint Editor (left_shoulder_pitch_joint)");
  await expect(editor).toBeVisible();
  await page.getByRole("button", { name: "Close editor", exact: true }).click();
  await expect(slider).toHaveCount(0);
});
