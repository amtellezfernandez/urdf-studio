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
