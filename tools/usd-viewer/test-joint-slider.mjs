import { test } from "node:test";
import { chromium } from "playwright";
import { expect } from "playwright/test";

test("continuous joint slider stays anchored during a drag and settles at the released angle", async t => {
  const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.addInitScript(() => {
    localStorage.setItem("urdf-studio-optional-runtime-onboarding-v1", "seen");
    performance.setResourceTimingBufferSize(5000);
  });
  await page.goto(process.env.STUDIO_URL ?? "http://127.0.0.1:5173");
  await page.getByLabel("Select robot simulation files folder").evaluate(input => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([`<robot name="arm">
      <link name="base"/><link name="arm"><visual><geometry><box size="1 0.1 0.1"/></geometry></visual></link>
      <joint name="shoulder" type="continuous"><parent link="base"/><child link="arm"/><axis xyz="0 0 1"/></joint>
    </robot>`], "arm.urdf"));
    input.files = transfer.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.getByRole("button", { name: "Load Setup" }).click();
  await page.getByText("Arm1", { exact: true }).waitFor();
  const joint = page.getByText("shoulder", { exact: true }).first();
  if (!await joint.isVisible()) await page.getByText("Arm1", { exact: true }).click();
  await joint.click();
  const slider = page.locator('[role="slider"][aria-valuenow]').first();
  await slider.waitFor();
  const box = await slider.boundingBox();
  const lower = Number(await slider.getAttribute("aria-valuemin"));
  const upper = Number(await slider.getAttribute("aria-valuemax"));
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 2, y);
  const renderedAngle = () => page.evaluate(async () => {
    const fiber = performance.getEntriesByType("resource").find(entry => entry.name.includes("/@react-three_fiber.js"));
    const { _roots } = await import(fiber.name);
    let angle;
    for (const root of _roots.values()) root.store.getState().scene.traverseVisible(node => {
      if (node.isURDFRobot) angle = node.joints.shoulder.angle;
    });
    return angle;
  });
  await expect.poll(renderedAngle).toBeCloseTo(0, 2);
  await page.mouse.down();
  for (const fraction of [0.6, 0.7, 0.8, 0.9]) {
    await page.mouse.move(box.x + box.width * fraction, y, { steps: 4 });
    expect(Number(await slider.getAttribute("aria-valuemin"))).toBe(lower);
    expect(Number(await slider.getAttribute("aria-valuemax"))).toBe(upper);
    expect(Number(await slider.getAttribute("aria-valuenow"))).toBeCloseTo(lower + (upper - lower) * fraction, 1);
    const target = Number(await slider.getAttribute("aria-valuenow"));
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect(await renderedAngle()).toBeCloseTo(target, 2);
  }
  await page.mouse.up();
  const target = Number(await slider.getAttribute("aria-valuenow"));
  await expect.poll(renderedAngle).toBeCloseTo(target, 2);
});
