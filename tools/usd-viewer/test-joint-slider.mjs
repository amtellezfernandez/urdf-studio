import { checkLimitedDrag } from "./workspace-actions.mjs";
import { test } from "node:test";
import { chromium } from "playwright";
import { expect } from "playwright/test";

test("joint edits survive viewer startup, dragging, unit changes and switching robots", async t => {
  const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  let releaseViewer;
  const viewerReady = new Promise(resolve => { releaseViewer = resolve; });
  t.after(() => releaseViewer());
  await page.route("**/Viewer3D.tsx*", async route => {
    await viewerReady;
    await route.continue();
  });
  await page.addInitScript(() => {
    localStorage.setItem("urdf-studio-optional-runtime-onboarding-v1", "seen");
    performance.setResourceTimingBufferSize(5000);
  });
  await page.goto(process.env.STUDIO_URL ?? "http://127.0.0.1:5173");
  const loadArm = async name => {
    await page.getByLabel("Select robot simulation files folder").evaluate((input, name) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([`<robot name="arm">
        <link name="base"/><link name="arm"><visual><geometry><box size="1 0.1 0.1"/></geometry></visual></link>
        <link name="tool"><visual><geometry><box size="0.1 0.1 0.1"/></geometry></visual></link>
        <link name="cap"><visual name="tool"><geometry><sphere radius="0.1"/></geometry></visual></link>
        <joint name="cap_mount" type="fixed"><parent link="arm"/><child link="cap"/></joint>
        <joint name="shoulder" type="continuous"><parent link="base"/><child link="arm"/><axis xyz="0 0 1"/></joint>
        <joint name="slide" type="prismatic"><parent link="arm"/><child link="tool"/><axis xyz="1 0 0"/>
          <limit lower="-1" upper="1" velocity="2" effort="4"/></joint>
      </robot>`], name));
      input.files = transfer.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }, name);
    await page.getByRole("button", { name: "Load Setup" }).click();
    await page.getByText("Arm1", { exact: true }).waitFor();
  };
  await loadArm("arm.urdf");
  const joint = page.getByText("shoulder", { exact: true }).first();
  if (!await joint.isVisible()) await page.getByText("Arm1", { exact: true }).click();
  await joint.click();
  const slider = page.locator('[role="slider"][aria-valuenow]').first();
  await slider.waitFor();
  const box = await slider.boundingBox();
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
  const field = page.getByLabel("shoulder angle (rad)");
  await field.fill("0.25");
  await field.press("Enter");
  releaseViewer();
  await expect.poll(renderedAngle, { timeout: 15000 }).toBeCloseTo(0.25, 2);
  const highlighted = () => page.evaluate(async () => {
    const fiber = performance.getEntriesByType("resource").find(entry => entry.name.includes("/@react-three_fiber.js"));
    const { _roots } = await import(fiber.name);
    const names = [];
    for (const root of _roots.values()) root.store.getState().scene.traverseVisible(node => {
      if (!node.isURDFRobot) return;
      for (const [name, link] of Object.entries(node.links)) {
        for (const visual of link.children.filter(child => child.isURDFVisual)) {
          visual.traverse(mesh => {
            if (mesh.isMesh && mesh.material.emissive?.getHex()) names.push(name);
          });
        }
      }
    });
    return names.sort();
  });
  await expect.poll(highlighted).toEqual(["arm", "cap"]);
  const lower = Number(await slider.getAttribute("aria-valuemin"));
  const upper = Number(await slider.getAttribute("aria-valuemax"));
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

  await field.fill("0,75");
  await field.press("Enter");
  await field.press("ArrowUp");
  await expect(field).toHaveValue("0.76");
  await field.fill("1.2");
  await field.press("Escape");
  await expect(field).toHaveValue("0.76");
  await expect.poll(renderedAngle).toBeCloseTo(0.76, 3);

  const row = page.locator('[role="spinbutton"][title^="shoulder:"]');
  const valueBox = await row.boundingBox();
  await page.mouse.move(valueBox.x + 5, valueBox.y + 5);
  await page.mouse.down();
  await page.mouse.move(valueBox.x + 65, valueBox.y + 5, { steps: 12 });
  await page.mouse.up();
  const dragged = Number(await row.getAttribute("aria-valuenow"));
  expect(dragged).toBeGreaterThan(0.9);
  await expect.poll(renderedAngle).toBeCloseTo(dragged, 3);
  await row.press("Alt+r");
  await expect.poll(renderedAngle).toBeCloseTo(0, 3);

  await page.getByText("View", { exact: true }).first().click();
  await page.getByText("Angle Unit", { exact: true }).hover();
  await page.getByText("Degrees", { exact: true }).click();
  const degrees = page.getByLabel("shoulder angle (deg)");
  await degrees.fill("30");
  await degrees.press("Enter");
  await expect.poll(renderedAngle).toBeCloseTo(Math.PI / 6, 3);
  await page.getByText("slide", { exact: true }).first().click();
  const position = page.getByLabel("slide position (m)");
  await position.fill("0,25");
  await position.press("Enter");
  await position.press("ArrowUp");
  await expect(position).toHaveValue("0.251");
  const dismiss = page.getByRole("button", { name: "Dismiss load issues" });
  if (await dismiss.isVisible()) await dismiss.click();
  const slide = page.getByRole("slider", { name: "Move slide" });
  const track = await slide.boundingBox();
  await page.mouse.move(track.x + track.width * 0.6255, track.y + track.height / 2);
  await checkLimitedDrag(page, slide, () => page.mouse.move(track.x + track.width + 2, track.y + track.height / 2), 1, 2);
  await page.mouse.up();
  await page.getByText("Hierarchy", { exact: true }).first().click();
  await page.getByRole("spinbutton", { name: "Joint position" }).press("End");
  await expect(position).toHaveValue("1");
  await expect.poll(renderedAngle).toBeCloseTo(Math.PI / 6, 3);
  await page.getByRole("link", { name: "Go to home page" }).click();
  await loadArm("another-arm.urdf");
  await expect.poll(renderedAngle).toBeCloseTo(0, 3);
  await expect(page.getByRole("spinbutton", { name: "Joint position" })).toHaveAttribute("aria-valuenow", "0");
});
