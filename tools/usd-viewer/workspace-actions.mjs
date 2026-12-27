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
  const dragSlider = async (start, fraction) => {
    const box = await slider.boundingBox();
    const lower = Number(await slider.getAttribute("aria-valuemin"));
    const upper = Number(await slider.getAttribute("aria-valuemax"));
    const x = box.x + box.width * (start.value - lower) / (upper - lower);
    const y = box.y + box.height / 2;
    const direction = start.value > (lower + upper) / 2 ? -1 : 1;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + direction * box.width * fraction, y, { steps: 5 });
    await expect.poll(async () => Math.abs(await angle() - start.value)).toBeGreaterThan(0.05);
    await page.mouse.up();
    const after = await angle();
    await expect.poll(readPose).not.toEqual(start.pose);
    return { value: after, pose: await readPose() };
  };
  const changed = await dragSlider(viewport, 0.15);
  const recover = async ({ value, pose }) => {
    await page.reload();
    await page.getByRole("button", { name: "Review", exact: true }).click();
    await page.getByRole("button", { name: "Recover", exact: true }).click();
    await expect(slider).toBeVisible({ timeout: 60000 });
    await expect.poll(angle).toBeCloseTo(value, 6);
    await expect.poll(readPose, { timeout: 45000 }).toEqual(pose);
  };
  const checkStep = async (shortcut, { value, pose }) => {
    await page.keyboard.press(shortcut);
    await expect.poll(angle).toBeCloseTo(value, 6);
    await expect.poll(readPose, { timeout: 15000 }).toEqual(pose);
  };
  if (dragViewport) await recover(changed);
  await checkStep("Control+z", viewport);
  if (dragViewport) {
    await recover(viewport);
    await checkStep("Control+z", original);
    await recover(original);
    await checkStep("Control+y", viewport);
  }
  await checkStep("Control+Shift+z", changed);
  await checkStep("Control+z", viewport);
  if (!dragViewport) return;

  // Branch from the recovered viewport pose while the slider edit is still redoable.
  await recover(viewport);
  await dragViewport(true);
  const branched = { value: await angle(), pose: await readPose() };
  expect(branched.value).not.toBe(viewport.value);
  expect(branched.value).not.toBe(changed.value);
  expect(branched.pose).not.toEqual(viewport.pose);
  await checkStep("Control+y", branched);
  await recover(branched);
  await checkStep("Control+y", branched);
  await checkStep("Control+z", viewport);
  await recover(viewport);
  await checkStep("Control+y", branched);
  await recover(branched);
  await checkStep("Control+Shift+z", branched);
  await checkStep("Control+z", viewport);
  await checkStep("Control+z", original);
  const replacement = await dragSlider(original, 0.08);
  expect(replacement.value).not.toBe(viewport.value);
  await checkStep("Control+y", replacement);
  await checkStep("Control+Shift+z", replacement);
  await checkStep("Control+z", original);
  await checkStep("Control+y", replacement);
  await checkStep("Control+y", replacement);
}
