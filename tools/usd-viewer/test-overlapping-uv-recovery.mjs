import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { chromium } from "playwright";
import { expect } from "playwright/test";

const size = 1024;
const subdivisions = 192;

test("both panels preserve opacity and metallic stripes after Studio recovery and GLB export", async t => {
  const folder = await mkdtemp(join(tmpdir(), "overlapping-uv-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  execFileSync(process.env.PYTHON ?? "python", ["-c", `
from pathlib import Path
import sys
from backend.tests.overlap_fixture import write_overlapping_robot
write_overlapping_robot(Path(sys.argv[1]), ${subdivisions}, ${size})
`, folder]);
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH, args: ["--enable-unsafe-swiftshader"],
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.addInitScript(() => performance.setResourceTimingBufferSize(5000));
  await page.addInitScript(() => localStorage.setItem("urdf-studio-optional-runtime-onboarding-v1", "seen"));
  await page.goto(process.env.STUDIO_URL ?? "http://127.0.0.1:5173");
  page.setDefaultTimeout(120000);
  await page.getByLabel("Select robot simulation files folder").setInputFiles(folder);
  await page.getByRole("button", { name: "Load Setup" }).click();
  const response = page.waitForResponse(r => r.url().endsWith("/usd/convert-urdf"), { timeout: 120000 });
  await page.getByRole("button", { name: "Convert to URDF", exact: true }).click();
  const converted = await response;
  assert.ok(converted.ok(), "Conversion failed "+converted.status());
  await page.getByRole("button", { name: "Close URDF editor" }).click();
  const first = await waitForDetail(page);
  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: "Save", exact: true }).click();
  await page.getByText("Changes saved", { exact: true }).first().waitFor();
  await page.reload();
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await page.getByText("URDF · painted.urdf", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Recover", exact: true }).click();
  await page.getByRole("button", { name: "Close URDF editor" }).click();
  assert.deepEqual(await waitForDetail(page), first);
  await page.getByRole("button", { name: "File", exact: true }).click();
  const download = page.waitForEvent("download", { timeout: 90000 });
  await page.getByRole("menuitem", { name: "Export GLB", exact: true }).click();
  const file = await download;
  assert.match(file.suggestedFilename(), /\.glb$/);
  const exported = join(folder, "recovered.glb");
  await file.saveAs(exported);
  const glb = await readFile(exported);
  assert.equal(glb.toString("ascii", 0, 4), "glTF");
  const header = JSON.parse(glb.toString("utf8", 20, 20 + glb.readUInt32LE(12)));
  const paint = header.materials.find(material => material.name === "Paint");
  assert.equal(paint.alphaMode, "BLEND");
  assert.ok(paint.pbrMetallicRoughness.baseColorTexture);
  assert.ok(paint.pbrMetallicRoughness.metallicRoughnessTexture);
  if (process.env.BLENDER_PATH) {
    execFileSync(process.env.BLENDER_PATH, [
      "--background", "--factory-startup", "--python-exit-code", "1",
      "--python", "tools/usd-viewer/check-overlap-blender.py", "--", exported,
    ], { stdio: "inherit" });
  }
});

async function panelDetail(page, size) {
  return page.evaluate(async size => {
    const fiber = performance.getEntriesByType("resource").find(entry => entry.name.includes("/@react-three_fiber.js"));
    if (!fiber) return null;
    const { _roots } = await import(fiber.name);
    for (const root of _roots.values()) {
      const { scene, gl } = root.store.getState();
      let arm;
      scene.traverseVisible(node => {
        if (node.isMesh && node.material.alphaMap && node.material.metalnessMap) arm = node;
      });
      if (!arm || !gl.info.render.calls) continue;
      const { geometry, material } = arm;
      const context = gl.getContext();
      const programs = gl.info.programs.flatMap(({ program }) =>
        context.getAttachedShaders(program)?.map(shader => context.getShaderSource(shader)) ?? []);
      const maps = [material.alphaMap, material.metalnessMap];
      const defines = maps.map((map, i) => {
        const channel = map.channel || "";
        return `#define ${i ? "METALNESS" : "ALPHA"}MAP_UV uv${channel}\n`;
      });
      if (!programs.some(code => defines.every(def => code.includes(def)))) continue;
      const position = geometry.attributes.position;
      const panels = [];
      for (const [index, texture] of maps.entries()) {
        const uv = geometry.attributes[texture.channel ? "uv" + texture.channel : "uv"];
        const image = texture.image;
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = size;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(image, 0, 0);
        const pixels = ctx.getImageData(0, 0, size, size).data;
        const bounds = [[Infinity, -Infinity], [Infinity, -Infinity]];
        for (let i = 0; i < position.count; i += 3) {
          const side = position.getX(i) + position.getX(i + 1) + position.getX(i + 2) < 0 ? 0 : 1;
          for (let j = i; j < i + 3; j++) {
            const value = index ? uv.getY(j) : uv.getX(j);
            bounds[side][0] = Math.min(bounds[side][0], value);
            bounds[side][1] = Math.max(bounds[side][1], value);
          }
        }
        for (const [side, [low, high]] of bounds.entries()) {
          let matches = 0, transitions = 0, last;
          for (let i = 0; i < size; i++) {
            const coord = low + (high - low) * (i + 0.5) / size;
            // Repeat wrapping also applies to the second panel’s negative V coordinates.
            const texel = ((Math.floor(coord * size) % size) + size) % size;
            const pixel = index ? texel * size + size / 2 : size / 2 * size + texel;
            const value = pixels[pixel * 4 + index + 1] > 127;
            if (value === Boolean((Math.floor(i / 2) % 2) ^ side)) matches++;
            if (i && last !== value) transitions++;
            last = value;
          }
          panels.push({ matches, transitions, low, high });
        }
      }
      return { triangles: position.count / 3, panels, channels: maps.map(map => map.channel) };
    }
    return null;
  }, size);
}

async function waitForDetail(page) {
  let data;
  await expect.poll(async () => {
    data = await panelDetail(page, size);
    return data;
  }, { timeout: 90000 }).not.toBeNull();
  assert.equal(data.triangles, 4 * subdivisions ** 2);
  assert.equal(data.panels.length, 4);
  for (const panel of data.panels) {
    assert.equal(panel.matches, size);
    assert.equal(panel.transitions, size / 2 - 1);
  }
  return data;
}
