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
      const shaders = gl.info.programs.flatMap(({ program }) =>
        context.getAttachedShaders(program)?.map(shader => context.getShaderSource(shader)) ?? []
      );
      const usesUv = (name, uv) => shaders.some(source => source.includes(`#define ${name}_UV ${uv}\n`));
      return {
        color: readMap(painted.material.map),
        normal: readMap(painted.material.normalMap),
        opacity: readMap(painted.material.alphaMap),
        metallic: readMap(painted.material.metalnessMap),
        roughness: readMap(painted.material.roughnessMap),
        usesNormalUv: usesUv("NORMALMAP", "uv1"),
        usesSplitUvs: shaders.some(source => ["ALPHAMAP_UV uv1", "METALNESSMAP_UV uv2",
          "ROUGHNESSMAP_UV uv", "MAP_UV uv"].every(def => source.includes(`#define ${def}\n`))),
        transparent: painted.material.transparent,
        metalness: painted.material.metalness,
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
    const counts = [0, 0, 0, 0, 0];
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
      if (r > 120 && g < 50 && b < 50) counts[0]++;
      if (g > 120 && r < 80 && b < 80) counts[1]++;
      if (b > 100 && r < 60 && g < 60) counts[2]++;
      if (r > 120 && g > 120 && b < 70) counts[3]++;
      if (r > 70 && r < 130 && r === g && g === b) counts[4]++;
    }
    return counts;
  }, Array.from(screenshot));
}

async function checkViewport(page, split) {
  await expect.poll(async () => {
    const [red, green, blue, yellow, gray] = await viewportColors(page);
    // The mask reveals the gray base through the red and green half of the arm.
    if (split) return yellow > 1000 && gray > 1000 && red < 1000 && green < 1000;
    return Math.min(red, green, blue, yellow) > 1000;
  }).toBe(true);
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
  const split = robot === "split-maps-arm";
  const hasNormal = robot !== "painted-arm";
  await expect.poll(() => renderedPaint(page), { timeout: 45000 }).toMatchObject({
    drawn: true, color: { channel: 0 }, normal: hasNormal ? { channel: 1 } : null,
    usesNormalUv: hasNormal, usesSplitUvs: split,
    ...(split && { opacity: { channel: 1 }, metallic: { channel: 2 }, roughness: { channel: 0 },
      transparent: true, metalness: 1 }),
  });
  const first = await renderedPaint(page);
  await checkViewport(page, split);
  assert.deepEqual(first.color.uv, [0, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0, 0]);
  if (first.normal) {
    assert.deepEqual(first.normal.uv, [0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 1, 1]);
    assert.deepEqual(first.normal.pixels.slice(0, 3), [128, 128, 255]);
    assert.deepEqual(first.normal.pixels.slice(32, 35), [175, 128, 246]);
  }
  if (split) {
    assert.deepEqual(first.opacity.uv, first.normal.uv);
    assert.deepEqual(first.roughness.uv, first.color.uv);
    assert.deepEqual(first.metallic.uv, [1, 1, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
    assert.deepEqual([first.opacity.pixels[1], first.opacity.pixels[33]], [255, 0]);
    assert.deepEqual([first.roughness.pixels[1], first.roughness.pixels[33]], [180, 240]);
    assert.deepEqual([first.metallic.pixels[2], first.metallic.pixels[34]], [0, 220]);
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
  await checkViewport(page, split);
}

test("USDZ paint renders on the URDF arm after save and recovery", t => checkRecovery(t, "painted-arm"));
test("color and normal maps retain separate UVs after recovery", t => checkRecovery(t, "dual-uv-arm"));
test("opacity and metallic maps retain independent UVs after recovery", t => checkRecovery(t, "split-maps-arm"));
