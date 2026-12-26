import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";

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
  page.on("console", msg => { if (msg.type() === "error") console.error(msg.text().slice(0,200)); });
  await page.addInitScript(() => localStorage.setItem("urdf-studio-optional-runtime-onboarding-v1", "seen"));
  await page.goto(process.env.STUDIO_URL ?? "http://127.0.0.1:5173");
  await page.getByLabel("Select robot simulation files folder").evaluate(input => {
    const data = new DataTransfer();
    data.items.add(new File(['<mujoco><worldbody><body><joint type="slide" range="-0.2 0.3"/><geom type="box" size="0.1 0.1 0.1"/></body></worldbody></mujoco>'], "slider.xml"));
    input.files = data.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.getByRole("button", { name: "Load Setup" }).click();
  await page.getByRole("button", { name: /joints \(1\)/i }).waitFor({ timeout: 10000 });
  await page.getByText("joint_0", { exact: true }).click();
  const slider = page.getByRole("slider", { name: "Move joint_0" });
  await slider.press("End");
  assert.equal(await slider.inputValue(), "0.3");
  assert.equal(await slider.getAttribute("min"), "-0.2");
});
