import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, normalize } from "node:path";
import { gunzipSync } from "node:zlib";
import { test } from "node:test";
import { unzipSync } from "fflate-usd-viewer";
import { chromium } from "playwright";
import { expect } from "playwright/test";
import { checkRecoveredShoulderKey, readMotionSnapshot, workspaceAction } from "./workspace-actions.mjs";

const origin = process.env.STUDIO_URL ?? "http://127.0.0.1:5173";
const g1Repository = "https://github.com/unitreerobotics/unitree_ros";
const g1Path = "robots/g1_description/g1_dual_arm.xml";
const fixture = new URL("./fixtures/n-220-27-posed.usdz.gz", import.meta.url);

async function extractN220Fixture() {
  const root = await mkdtemp(join(tmpdir(), "studio-native-motion-keys-"));
  const contents = unzipSync(gunzipSync(await readFile(fixture)));
  const stagePath = Object.keys(contents).find(path => path.endsWith("/n-220-27.usd"));
  assert.ok(stagePath, "N-220 fixture stage USD is missing");
  const prefix = stagePath.slice(0, -"n-220-27.usd".length);
  const selected = Object.entries(contents).filter(([path]) =>
    path === stagePath ||
    (path.startsWith(`${prefix}payloads/`) && /\.(?:usd|usda|usdc)$/i.test(path))
  );
  assert.ok(selected.some(([path]) => path.startsWith(`${prefix}payloads/`)), "N-220 fixture payloads are missing");
  for (const [path, data] of selected) {
    const safePath = normalize(path);
    assert.ok(!isAbsolute(safePath) && !safePath.startsWith("../") && safePath !== "..", `Unsafe USDZ entry path: ${path}`);
    const target = join(root, safePath);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, data);
  }
  return { root, folder: root };
}

async function loadG1(page) {
  const repository = page.getByPlaceholder(/owner\/repository/);
  await repository.fill(g1Repository);
  await page.getByRole("button", { name: "Load", exact: true }).first().click();
  const picker = page.getByRole("dialog", { name: "Choose a robot" });
  await picker.getByRole("button", { name: g1Path, exact: true }).click({ timeout: 60000 });
  await picker.getByRole("button", { name: "Load", exact: true }).click();
}

async function loadN220(page, folder) {
  await page.getByLabel("Select robot simulation files folder").setInputFiles(folder);
  await page.getByRole("button", { name: "Load Setup", exact: true }).click();
}

async function waitReady(page, shoulderName) {
  await expect(page.getByRole("button", { name: "Insert or replace pose key" })).toBeVisible({ timeout: 120000 });
  await expect(page.locator(`span[title="${shoulderName}"]`).first()).toBeVisible({ timeout: 120000 });
}

async function setTime(page, seconds) {
  const field = page.getByRole("spinbutton", { name: "Playhead time in seconds" });
  await field.fill(String(seconds));
  await field.press("Enter");
  await expect(field).toHaveValue(String(seconds));
}

async function waitNativeViewerReady(page) {
  const canvas = page.frameLocator('iframe[title^="MJCF preview"], iframe[src*="usd-viewer"]')
    .locator("canvas").first();
  await expect(canvas).toBeVisible({ timeout: 120000 });
}

async function dragJoint(page, name) {
  await page.getByText(name, { exact: true }).first().click();
  const slider = page.getByRole("slider", { name: `Move ${name}`, exact: true });
  await expect(slider).toBeVisible();
  const before = Number(await slider.getAttribute("aria-valuenow"));
  const min = Number(await slider.getAttribute("aria-valuemin"));
  const max = Number(await slider.getAttribute("aria-valuemax"));
  const box = await slider.boundingBox();
  assert.ok(box && max > min, `${name} slider should have usable bounds`);
  const startFraction = Math.min(0.98, Math.max(0.02, (before - min) / (max - min)));
  const x = box.x + box.width * startFraction;
  const y = box.y + box.height / 2;
  const destination = before < (min + max) / 2 ? box.x + box.width * 0.68 : box.x + box.width * 0.32;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(destination, y, { steps: 10 });
  await page.mouse.up();
  await expect.poll(async () => Number(await slider.getAttribute("aria-valuenow"))).not.toBe(before);
  return Number(await slider.getAttribute("aria-valuenow"));
}

async function runNativeMotionKeyFlow(page, { label, load, shoulderName, elbowName }) {
  await page.addInitScript(() => localStorage.setItem("urdf-studio-optional-runtime-onboarding-v1", "seen"));
  await page.goto(origin, { waitUntil: "domcontentloaded", timeout: 60000 });
  await load(page);
  await waitReady(page, shoulderName);
  await waitNativeViewerReady(page);

  const dock = page.getByRole("region", { name: "Motion dock" }).first();
  await dock.getByRole("button", { name: "Insert or replace pose key" }).click();
  await expect(dock.getByText("1 keys", { exact: true })).toBeVisible();
  const autoKey = dock.getByRole("button", { name: "Auto Key" });
  await autoKey.click();
  await expect(autoKey).toHaveAttribute("aria-pressed", "true");

  await setTime(page, 1);
  const shoulderValue = await dragJoint(page, shoulderName);
  await expect(dock.getByText("2 keys", { exact: true })).toBeVisible();
  await setTime(page, 2);
  const elbowValue = await dragJoint(page, elbowName);
  await expect(dock.getByText("3 keys", { exact: true })).toBeVisible();

  const session = await readMotionSnapshot(page);
  assert.equal(session.autoKey, true, "Auto Key preference should be persisted");
  assert.deepEqual(session.frames.map(frame => frame.time_s), [0, 1, 2]);
  const shoulderIds = Object.keys(session.frames[1].joints);
  const elbowIds = Object.keys(session.frames[2].joints);
  assert.equal(shoulderIds.length, 1, "Shoulder auto-key should remain sparse");
  assert.equal(elbowIds.length, 1, "Elbow auto-key should remain sparse");
  assert.notEqual(shoulderIds[0], elbowIds[0], "Shoulder and elbow keys should use distinct native joint ids");
  assert.deepEqual(Object.values(session.frames[1].joints), [shoulderValue]);
  assert.deepEqual(Object.values(session.frames[2].joints), [elbowValue]);

  await workspaceAction(page, "Save");
  await page.reload({ waitUntil: "domcontentloaded", timeout: 60000 });
  await waitReady(page, shoulderName);
  const readSidebarAngle = async name => {
    await page.locator(`span[title="${name}"]`).first().click();
    const slider = page.getByRole("slider", { name: `Move ${name}`, exact: true });
    await expect(slider).toBeVisible();
    return Number(await slider.getAttribute("aria-valuenow"));
  };

  const onRecoveredStep = async (action, time) => {
    assert.ok(["recovered", "undo", "redo"].includes(action), `Unexpected recovered motion action: ${action}`);
    await waitReady(page, shoulderName);
    await waitNativeViewerReady(page);
    assert.ok(Math.abs(await readSidebarAngle(shoulderName) - shoulderValue) < 1e-5,
      `${label} ${action}: ${shoulderName} native angle should match its recovered key`);
    const elbowExpected = elbowValue * time / 2;
    assert.ok(Math.abs(await readSidebarAngle(elbowName) - elbowExpected) < 1e-5,
      `${label} ${action}: ${elbowName} native angle should match interpolation at ${time}s`);

    const screenshotDir = process.env.MOTION_SCREENSHOT_DIR;
    if (screenshotDir && (action === "undo" || action === "redo")) {
      await mkdir(screenshotDir, { recursive: true });
      await page.screenshot({ path: join(screenshotDir, `${label}-${action}.png`), fullPage: true });
    }
  };
  await checkRecoveredShoulderKey(page, shoulderName, elbowName, onRecoveredStep);
}

async function withPage(browser, body) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, ignoreHTTPSErrors: true });
  page.on("pageerror", error => console.error("PAGEERROR", error.message));
  try { await body(page); } finally { await page.close(); }
}

test("G1 and N-220 native shoulder and elbow motion keys recover through Save and reload", async t => {
  const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
  t.after(() => browser.close());
  const extracted = await extractN220Fixture();
  t.after(() => rm(extracted.root, { recursive: true, force: true }));
  for (const scenario of [{
    label: "G1",
    load: loadG1,
    shoulderName: "left_shoulder_pitch_joint",
    elbowName: "left_elbow_joint",
  }, {
    label: "N-220",
    load: target => loadN220(target, extracted.folder),
    shoulderName: "joint_2",
    elbowName: "joint_3",
  }]) {
    await t.test(scenario.label, () => withPage(browser, page => runNativeMotionKeyFlow(page, scenario)));
  }
});
