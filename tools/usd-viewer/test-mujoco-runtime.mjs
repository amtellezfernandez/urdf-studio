import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";

test("the released browser MuJoCo runtime loads an MJCF and steps the simulation", async t => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(process.env.STUDIO_URL ?? "http://127.0.0.1:5173");
  const result = await page.evaluate(async () => {
    const { default: loadMujoco } = await import("/mujoco/wasm/mujoco_wasm.js");
    const mujoco = await loadMujoco();
    const file = "/runtime-smoke.xml";
    mujoco.FS.writeFile(file, '<mujoco><worldbody><body><joint type="slide"/><geom type="sphere" size="0.1" mass="1"/></body></worldbody></mujoco>');
    const model = mujoco.Model.load_from_xml(file);
    const state = new mujoco.State(model);
    const simulation = new mujoco.Simulation(model, state);
    simulation.step();
    return { loaded: Boolean(model), stepped: Boolean(simulation) };
  });
  assert.deepEqual(result, { loaded: true, stepped: true });
});
