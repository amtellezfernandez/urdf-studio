import { test } from "node:test";
import { chromium } from "playwright";
import { expect } from "playwright/test";

test("built Studio opens GitHub robots and edits their joints through the UI", async t => {
  const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on("pageerror", error => console.error(error.message));
  await page.addInitScript(() => localStorage.setItem("urdf-studio-optional-runtime-onboarding-v1", "seen"));
  const url = process.env.STUDIO_URL ?? "http://127.0.0.1:5173";
  for (const [repo, file, joint] of [
    ["unitreerobotics/unitree_ros", "robots/go2_description/urdf/go2_description.urdf", "FL_hip_joint"],
    ["unitreerobotics/unitree_ros", "robots/a1_description/urdf/a1.urdf", "FL_hip_joint"],
  ]) {
    await page.goto(url);
    await page.getByPlaceholder(/owner\/repository/).fill("https://github.com/" + repo);
    await page.getByRole("button", { name: "Load", exact: true }).first().click();
    const picker = page.getByRole("dialog", { name: "Choose a robot" });
    await picker.getByRole("button", { name: file, exact: true }).click({ timeout: 60000 });
    await picker.getByRole("button", { name: "Load", exact: true }).click();
    await page.locator("canvas").first().waitFor({ timeout: 90000 });
    await page.getByText("Leg1", { exact: true }).waitFor({ timeout: 90000 });
    const row = page.getByText(joint, { exact: true }).first();
    for (const name of ["Leg1", "Leg2", "Leg3", "Leg4"]) {
      if (await row.isVisible()) break;
      await page.getByText(name, { exact: true }).click();
    }
    await row.click();
    const slider = page.getByRole("slider", { name: `Move ${joint}`, exact: true });
    const bounds = await slider.boundingBox();
    const y = bounds.y + bounds.height / 2;
    await page.mouse.move(bounds.x + bounds.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width * 0.8, y, { steps: 12 });
    await page.mouse.up();
    const angle = Number(await slider.getAttribute("aria-valuenow"));
    expect(angle).toBeGreaterThan(0);
    const input = page.locator("label").filter({ hasText: /^Angle$/ }).locator("..").locator("input");
    await expect.poll(async () => Number(await input.inputValue())).toBeCloseTo(angle, 2);
    console.log("Loaded and edited", file, angle);
  }
});

test("the GitHub picker opens URDF and Xacro from a second repository", async t => {
  const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.addInitScript(() => localStorage.setItem("urdf-studio-optional-runtime-onboarding-v1", "seen"));
  for (const [file, links] of [["urdf/01-myfirst.urdf", 1], ["urdf/08-macroed.urdf.xacro", 16]]) {
    await page.goto(process.env.STUDIO_URL ?? "http://127.0.0.1:5173");
    await page.getByPlaceholder(/owner\/repository/).fill("https://github.com/ros/urdf_tutorial");
    await page.getByRole("button", { name: "Load", exact: true }).first().click();
    const picker = page.getByRole("dialog", { name: "Choose a robot" });
    await picker.getByRole("button", { name: file, exact: true }).click({ timeout: 60000 });
    const physics = page.waitForResponse(response => response.url().endsWith("/generate-physics/preflight"), { timeout: 90000 });
    await picker.getByRole("button", { name: "Load", exact: true }).click();
    await page.locator("canvas").first().waitFor({ timeout: 90000 });
    await expect(page.getByText(`Links (${links})`, { exact: true }).first()).toBeVisible({ timeout: 30000 });
    expect((await physics).status()).toBe(200);
  }
});
