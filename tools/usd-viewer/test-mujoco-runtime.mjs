import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { expect } from "playwright/test";

test("the released browser MuJoCo runtime loads an MJCF and steps the simulation", async t => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.on("console", msg => { if (msg.type() === "error") console.error(msg.text().slice(0,200)); });
  await page.goto(process.env.STUDIO_URL ?? "http://127.0.0.1:5173");
  const result = await page.evaluate(async () => {
    const { default: loadMujoco } = await import("/mujoco/modules/mujoco/mujoco.js");
    const mujoco = await loadMujoco();
    const model = mujoco.MjModel.from_xml_string('<mujoco><worldbody><body><joint type="slide"/><geom type="sphere" size="0.1" mass="1"/></body></worldbody></mujoco>');
    const state = new mujoco.MjData(model);
    mujoco.mj_step(model, state);
    return { loaded: model.njnt === 1, stepped: state.time > 0 };
  });
  assert.deepEqual(result, { loaded: true, stepped: true });
});


test("local MJCF exposes an unnamed slide without assuming a robot layout", async t => {
  const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route("**/mujoco/main.js", async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace("let viewer = new Mujoco();", "let viewer = new Mujoco(); window.viewer = viewer;");
    await route.fulfill({ response, body });
  });
  page.on("console", msg => { if (msg.type() === "error") console.error(msg.text().slice(0,200)); });
  await page.addInitScript(() => localStorage.setItem("urdf-studio-optional-runtime-onboarding-v1", "seen"));
  await page.goto(process.env.STUDIO_URL ?? "http://127.0.0.1:5173");
  await page.getByLabel("Select robot simulation files folder").evaluate(input => {
    const data = new DataTransfer();
    data.items.add(new File([`<mujoco><worldbody>
      <body><joint type="slide" range="-0.2 0.3"/><geom type="box" size="0.1 0.1 0.1"/>
        <geom type="box" pos="0.2 0 0" size="0.08 0.08 0.08"/></body>
      <body pos="0 0 0.6"><geom type="box" size="0.1 0.1 0.1"/></body>
    </worldbody></mujoco>`], "slider.xml"));
    input.files = data.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.getByRole("button", { name: "Load Setup" }).click();
  await page.getByRole("button", { name: /joints \(1\)/i }).waitFor({ timeout: 10000 });
  const canvas = page.frameLocator('iframe[title^="MJCF preview"]').locator("canvas");
  const point = await canvas.evaluate(element => {
    const { camera, bodies } = window.viewer;
    camera.updateMatrixWorld();
    const center = bodies[1].getWorldPosition(bodies[1].position.clone()).project(camera);
    return { x: (center.x + 1) * element.clientWidth / 2, y: (1 - center.y) * element.clientHeight / 2 };
  });
  const colors = () => canvas.evaluate(() => [1, 2].map(id =>
    window.viewer.bodies[id].children.map(mesh => mesh.material.emissive.getHex())));
  await canvas.hover({ position: point });
  await expect.poll(colors).toEqual([[0xfbe651, 0xfbe651], [0]]);
  await canvas.click({ position: point });
  await page.mouse.move(0, 0);
  await expect.poll(colors).toEqual([[0x23aaff, 0x23aaff], [0]]);
  const slider = page.getByRole("slider", { name: "Move joint_0" });
  await slider.press("End");
  assert.equal(await slider.getAttribute("aria-valuenow"), "0.3");
  assert.equal(await slider.getAttribute("aria-valuemin"), "-0.2");
  await page.getByRole("button", { name: /links \(/i }).click();
  await page.getByText("body_2", { exact: true }).click();
  await expect.poll(colors).toEqual([[0, 0], [0x23aaff]]);
});
