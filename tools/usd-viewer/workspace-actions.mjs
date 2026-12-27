import { expect } from "playwright/test";

export async function workspaceAction(page, action) {
  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: action, exact: true }).click();
  if (action === "Save") await expect(page.getByText("Changes saved", { exact: true })).toBeVisible();
}

const motionLimits = [["Max joint velocity", "1.25"], ["Joint effort limit", "42"]];

export async function editMotionLimits(page) {
  for (const [label, value] of motionLimits) {
    const field = page.getByLabel(label, { exact: true });
    await field.fill(value);
    await field.press("Enter");
  }
}

export async function checkMotionLimits(page) {
  for (const [label, value] of motionLimits) {
    await expect(page.getByLabel(label, { exact: true })).toHaveValue(value);
  }
}

// Measure from the press, including the first rapid pointer jump.
export async function checkLimitedDrag(page, slider, move, target, velocity, begin = true) {
  const angle = async () => Number(await slider.getAttribute("aria-valuenow"));
  const start = await angle();
  const pressed = performance.now();
  if (begin) await page.mouse.down();
  await move();
  await expect.poll(angle, { timeout: 30000 }).toBeCloseTo(target, 5);
  const elapsed = (performance.now() - pressed) / 1000;
  console.log("Limited drag", { start, target, velocity, elapsed });
  expect(elapsed).toBeGreaterThanOrEqual(Math.abs(target - start) / velocity - 0.02);
}


export async function checkViewportDrag(page, slider, box, point, direction, limit) {
  const velocity = Number(await page.getByLabel("Max joint velocity").inputValue());
  expect(velocity).toBeGreaterThan(0);
  await checkLimitedDrag(page, slider, () =>
    page.mouse.move(box.x + point.x, box.y + point.y + direction * box.height),
    limit, velocity, direction === -1);
}

export async function checkDragHistory(page, slider, readPose, dragViewport) {
  const angle = async () => Number(await slider.getAttribute("aria-valuenow"));
  const original = { value: await angle(), pose: await readPose() };
  if (dragViewport) {
    await dragViewport();
    await expect.poll(readPose).not.toEqual(original.pose);
  }
  const before = await angle();
  const viewport = { value: before, pose: await readPose() };
  if (dragViewport) expect(before).not.toBe(original.value);
  const box = await slider.boundingBox();
  const lower = Number(await slider.getAttribute("aria-valuemin"));
  const upper = Number(await slider.getAttribute("aria-valuemax"));
  const x = box.x + box.width * (before - lower) / (upper - lower);
  const y = box.y + box.height / 2;
  const direction = before > (lower + upper) / 2 ? -1 : 1;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + direction * box.width * 0.15, y, { steps: 5 });
  await expect.poll(async () => Math.abs(await angle() - before)).toBeGreaterThan(0.05);
  await page.mouse.up();
  const after = await angle();
  await expect.poll(readPose).not.toEqual(viewport.pose);
  const changed = { value: after, pose: await readPose() };
  const steps = [
    ["Control+z", viewport],
    ...(dragViewport ? [["Control+z", original], ["Control+y", viewport]] : []),
    ["Control+Shift+z", changed],
    ["Control+z", viewport],
  ];
  for (const [shortcut, { value, pose }] of steps) {
    await page.keyboard.press(shortcut);
    await expect.poll(angle).toBeCloseTo(value, 6);
    await expect.poll(readPose, { timeout: 15000 }).toEqual(pose);
  }
}
