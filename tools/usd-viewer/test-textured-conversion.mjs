import assert from "node:assert/strict";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { chromium } from "playwright";
import { expect } from "playwright/test";

async function renderedPaint(page) {
  return page.evaluate(async () => {
    const fiber = performance.getEntriesByType("resource").find(entry =>
      entry.name.includes("/@react-three_fiber.js")
    );
    if (!fiber) return null;
    const { _roots } = await import(fiber.name);
    for (const root of _roots.values()) {
      const { scene, gl } = root.store.getState();
      let painted;
      scene.traverseVisible(node => {
        if (!node.isMesh || !node.material.map || !node.geometry.attributes.uv) return;
        for (let parent = node.parent; parent; parent = parent.parent) {
          if (parent.isURDFVisual) painted = node;
        }
      });
      if (!painted) continue;
      function readMap(texture) {
        if (!texture) return null;
        const { image, channel } = texture;
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(image, 0, 0);
        const pixels = Array.from(ctx.getImageData(0, 0, image.width, image.height).data);
        const attribute = painted.geometry.attributes[channel ? "uv" + channel : "uv"];
        return { channel, pixels, uv: Array.from(attribute.array) };
      }
      const context = gl.getContext();
      const usesNormalUv = gl.info.programs.some(({ program }) =>
        context.getAttachedShaders(program)?.some(shader =>
          context.getShaderSource(shader).includes("#define NORMALMAP_UV uv1")
        )
      );
      return {
        color: readMap(painted.material.map),
        normal: readMap(painted.material.normalMap),
        usesNormalUv,
        drawn: gl.info.render.calls > 0,
      };
    }
    return null;
  });
}

async function viewportColors(page) {
  const screenshot = await page.screenshot();
  return page.evaluate(async data => {
    const image = await createImageBitmap(new Blob([new Uint8Array(data)], { type: "image/png" }));
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, image.width, image.height).data;
    const counts = [0, 0, 0, 0];
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
      if (r > 120 && g < 50 && b < 50) counts[0]++;
      if (g > 120 && r < 80 && b < 80) counts[1]++;
      if (b > 100 && r < 60 && g < 60) counts[2]++;
      if (r > 120 && g > 120 && b < 70) counts[3]++;
    }
    return counts;
  }, Array.from(screenshot));
}

async function checkRecovery(t, robot) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH, args: ["--enable-unsafe-swiftshader"],
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.addInitScript(() => performance.setResourceTimingBufferSize(5000));
  await page.addInitScript(() => localStorage.setItem("urdf-studio-optional-runtime-onboarding-v1", "seen"));
  await page.goto(process.env.STUDIO_URL ?? "http://127.0.0.1:5173");
  const fixture = fileURLToPath(new URL(`./fixtures/${robot}.usdz`, import.meta.url));
  const folder = await mkdtemp(join(tmpdir(), "painted-arm-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await copyFile(fixture, join(folder, `${robot}.usdz`));
  await page.getByLabel("Select robot simulation files folder").setInputFiles(folder);
  await page.getByRole("button", { name: "Load Setup" }).click();
  const response = page.waitForResponse(r => r.url().endsWith("/usd/convert-urdf"));
  await page.getByRole("button", { name: "Convert to URDF", exact: true }).click();
  assert.ok((await response).ok());
  await page.getByRole("button", { name: "Close URDF editor" }).click();
  await expect.poll(() => renderedPaint(page), { timeout: 45000 }).toMatchObject({
    drawn: true, color: { channel: 0 }, normal: robot === "dual-uv-arm" ? { channel: 1 } : null,
    usesNormalUv: robot === "dual-uv-arm",
  });
  const first = await renderedPaint(page);
  await expect.poll(async () => Math.min(...await viewportColors(page))).toBeGreaterThan(1000);
  assert.deepEqual(first.color.uv, [0, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0, 0]);
  if (first.normal) {
    assert.deepEqual(first.normal.uv, [0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 1, 1]);
    assert.deepEqual(first.normal.pixels.slice(0, 3), [128, 128, 255]);
    assert.deepEqual(first.normal.pixels.slice(32, 35), [175, 128, 246]);
  }
  for (const [index, color] of [[0, [255, 0, 0]], [8, [0, 255, 0]], [128, [0, 0, 255]], [136, [255, 255, 0]]]) {
    assert.deepEqual(first.color.pixels.slice(index * 4, index * 4 + 3), color);
  }
  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: "Save", exact: true }).click();
  await page.getByText("Changes saved", { exact: true }).first().waitFor();
  await page.reload();
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await page.getByText(`URDF · ${robot}.urdf`, { exact: true }).waitFor();
  await page.getByRole("button", { name: "Recover", exact: true }).click();
  await page.getByRole("button", { name: "Close URDF editor" }).click();
  await expect.poll(() => renderedPaint(page), { timeout: 45000 }).toEqual(first);
  await expect.poll(async () => Math.min(...await viewportColors(page))).toBeGreaterThan(1000);
}

test("USDZ paint renders on the URDF arm after save and recovery", t => checkRecovery(t, "painted-arm"));
test("color and normal maps retain separate UVs after recovery", t => checkRecovery(t, "dual-uv-arm"));
