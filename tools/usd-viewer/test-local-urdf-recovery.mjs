import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { expect } from "playwright/test";

async function renderedMesh(page, linkName) {
  return page.evaluate(async name => {
    const fiber = performance.getEntriesByType("resource").find(entry => entry.name.includes("/@react-three_fiber.js"));
    if (!fiber) return null;
    const { _roots } = await import(fiber.name);
    for (const root of _roots.values()) {
      let vertices;
      root.store.getState().scene.traverseVisible(node => {
        if (!node.isURDFRobot || !node.links[name]) return;
        node.links[name].traverse(child => {
          if (child.isMesh) vertices = Array.from(child.geometry.attributes.position.array);
        });
      });
      if (vertices) return vertices;
    }
    return null;
  }, linkName);
}

async function editUrdf(page) {
  await page.getByRole("button", { name: "View", exact: true }).click();
  await page.getByText("URDF File", { exact: true }).hover();
  await page.getByRole("menuitem", { name: "Modified", exact: true }).click();
  await page.getByRole("button", { name: "Edit URDF content" }).click();
  return page.getByPlaceholder("Edit URDF content...");
}

test("a folder URDF recovers its edited XML and rendered mesh after reload", async t => {
  const folder = await mkdtemp(join(tmpdir(), "local-urdf-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await mkdir(join(folder, "meshes"));
  await writeFile(join(folder, "meshes", "plate.stl"), `solid plate
facet normal 0 0 1
outer loop
vertex 0 0 0
vertex 0.3 0 0
vertex 0 0.2 0
endloop
endfacet
endsolid plate`);
  await writeFile(join(folder, "arm.urdf"), `<robot name="arm">
    <link name="base"><visual><geometry><mesh filename="meshes/plate.stl"/></geometry></visual></link>
  </robot>`);
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH, args: ["--enable-unsafe-swiftshader"],
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.addInitScript(() => performance.setResourceTimingBufferSize(5000));
  await page.addInitScript(() => localStorage.setItem("urdf-studio-optional-runtime-onboarding-v1", "seen"));
  await page.goto(process.env.STUDIO_URL ?? "http://127.0.0.1:5173");
  await page.getByLabel("Select robot simulation files folder").setInputFiles(folder);
  await page.getByRole("button", { name: "Load Setup" }).click();
  await expect.poll(() => renderedMesh(page, "base"), { timeout: 30000 }).not.toBeNull();
  const vertices = await renderedMesh(page, "base");
  const editor = await editUrdf(page);
  const edited = (await editor.inputValue()).replace('name="base"', 'name="edited_base"');
  await editor.fill(edited);
  await page.getByRole("button", { name: "Save", exact: true }).last().click();
  await expect.poll(() => page.evaluate(async () => {
    const { readDraft } = await import("/src/app/pages/index/robotDraftStorage.ts");
    return (await readDraft("local-urdf"))?.content;
  })).toContain("edited_base");
  await rm(folder, { recursive: true });
  await page.reload();
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await page.getByText("URDF · arm.urdf", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Recover", exact: true }).click();
  await expect.poll(() => renderedMesh(page, "edited_base"), { timeout: 30000 }).toEqual(vertices);
  assert.match(await (await editUrdf(page)).inputValue(), /name="edited_base"/);
  const usdFolder = await mkdtemp(join(tmpdir(), "native-usd-"));
  t.after(() => rm(usdFolder, { recursive: true, force: true }));
  await copyFile(new URL("./fixtures/sibling-arm.usda", import.meta.url), join(usdFolder, "arm.usda"));
  await page.reload();
  await page.getByLabel("Select robot simulation files folder").setInputFiles(usdFolder);
  await page.getByRole("button", { name: "Load Setup" }).click();
  await page.getByRole("button", { name: "Convert to URDF", exact: true }).waitFor();
  await expect.poll(() => page.evaluate(async () => {
    const { readDraft } = await import("/src/app/pages/index/robotDraftStorage.ts");
    return (await readDraft("source"))?.format;
  })).toBe("USD");
  await page.reload();
  await page.getByRole("button", { name: "Review", exact: true }).click();
  const usd = page.getByText("USD · arm.usda", { exact: true });
  const urdf = page.getByText("URDF · arm.urdf", { exact: true });
  await expect(usd).toBeVisible();
  await urdf.locator("..").getByRole("button", { name: "Discard", exact: true }).click();
  await expect(urdf).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await expect(usd).toBeVisible();
  await expect(urdf).toHaveCount(0);
});
