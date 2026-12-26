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
  await shoulder.click();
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
  const before = await pose();
  await slider.press("ArrowRight");
  await expect.poll(async () => (await pose()).position).not.toEqual(before.position);
  const after = await pose();
  console.log("Elbow", before, after);
  expect(after.shoulder).not.toBe(before.shoulder);
  expect(after.angle).toBe(before.angle);
});
