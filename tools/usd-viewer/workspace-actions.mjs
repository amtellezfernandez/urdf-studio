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
