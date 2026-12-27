import { expect } from "playwright/test";

export async function workspaceAction(page, action) {
  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: action, exact: true }).click();
  if (action === "Save") await expect(page.getByText("Changes saved", { exact: true })).toBeVisible();
}
