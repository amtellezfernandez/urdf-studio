import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";
import { chromium } from "playwright";

test("the top-bar action opens an editable seven-link N-220-27 URDF", async t => {
  const folder = await mkdtemp(join(tmpdir(), "n220-conversion-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const fixture = new URL("./fixtures/n-220-27-posed.usdz.gz", import.meta.url);
  await writeFile(join(folder, "n-220-27.usdz"), gunzipSync(await readFile(fixture)));
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH, args: ["--enable-unsafe-swiftshader"],
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.addInitScript(() => localStorage.setItem("urdf-studio-optional-runtime-onboarding-v1", "seen"));
  await page.goto(process.env.STUDIO_URL ?? "http://127.0.0.1:5173");
  await page.getByLabel("Select robot simulation files folder").setInputFiles(folder);
  await page.getByRole("button", { name: "Load Setup" }).click();
  const convert = page.getByRole("button", { name: "Convert to URDF", exact: true });
  await convert.waitFor();
  assert.equal(await convert.count(), 1);
  assert.ok(await convert.evaluate(el => el.closest(".fixed.top-0") !== null));
  const pending = page.waitForResponse(r => r.url().endsWith("/usd/convert-urdf"));
  await convert.click();
  const response = await pending;
  assert.ok(response.ok(), await response.text());
  const edit = page.getByRole("button", { name: "Edit URDF content" });
  await edit.click();
  const text = page.getByPlaceholder("Edit URDF content...");
  const links = await text.evaluate(el => {
    const xml = new DOMParser().parseFromString(el.value, "application/xml");
    return Array.from(xml.querySelectorAll("robot > link"), link => link.getAttribute("name")).sort();
  });
  assert.deepEqual(links, ["base_link", "link_1", "link_2", "link_3", "link_4", "link_5", "link_6"]);
  const xml = await text.inputValue();
  await text.fill(xml.replaceAll('"link_6"', '"tool_flange"'));
  await page.getByRole("button", { name: "Save", exact: true }).last().click();
  await edit.click();
  assert.match(await text.inputValue(), /<link name="tool_flange"/);
});
