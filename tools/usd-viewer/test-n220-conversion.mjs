import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";
import { chromium } from "playwright";
import { expect } from "playwright/test";

async function loadedPose(page) {
  return page.evaluate(async () => {
    const { useJointStore } = await import("/src/shared/store/useJointStore.ts");
    const { joint_2, joint_3 } = useJointStore.getState().jointValues;
    return [joint_2, joint_3];
  });
}

function waitForPreflight(page) {
  const endpoints = ["frame-preflight", "generate-physics/preflight"];
  return Promise.all(endpoints.map(async endpoint => {
    const response = await page.waitForResponse(
      r => r.url().endsWith("/robot-mastering/" + endpoint),
      { timeout: 150000 }
    );
    assert.ok(response.ok(), endpoint + " returned HTTP " + response.status());
  }));
}

async function savedMeshes(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("urdfstudio-native-drafts");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const draft = await new Promise((resolve, reject) => {
      const request = db.transaction("latest").objectStore("latest").get("source");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    const meshes = {};
    for (const { path, blob } of draft.files) {
      const data = await blob.arrayBuffer();
      const triangles = new DataView(data).getUint32(80, true);
      if (data.byteLength !== 84 + 50 * triangles) throw new Error("Invalid STL " + path);
      const digest = await crypto.subtle.digest("SHA-256", data);
      meshes[path] = [triangles, Array.from(new Uint8Array(digest))];
    }
    return { meshes, pose: [draft.jointValues.joint_2, draft.jointValues.joint_3] };
  });
}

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
  const pose = [];
  for (const name of ["joint_2", "joint_3"]) {
    await page.getByText(name, { exact: true }).first().click();
    const slider = page.getByRole("slider", { name: "Move " + name });
    await slider.press(name === "joint_2" ? "PageDown" : "PageUp");
    pose.push(Number(await slider.inputValue()));
  }
  assert.ok(pose.every(value => value !== 0));
  const pending = page.waitForResponse(r => r.url().endsWith("/usd/convert-urdf"));
  const preflight = waitForPreflight(page);
  await convert.click();
  const response = await pending;
  assert.ok(response.ok(), "Conversion returned HTTP " + response.status());
  await expect.poll(() => loadedPose(page), { timeout: 45000 }).toEqual(pose);
  await preflight;
  const edit = page.getByRole("button", { name: "Edit URDF content" });
  await edit.click();
  const text = page.getByPlaceholder("Edit URDF content...");
  const links = await text.evaluate(el => {
    const xml = new DOMParser().parseFromString(el.value, "application/xml");
    return Array.from(xml.querySelectorAll("robot > link"), link => link.getAttribute("name")).sort();
  });
  assert.deepEqual(links, ["base_link", "link_1", "link_2", "link_3", "link_4", "link_5", "link_6"]);
  const xml = await text.inputValue();
  const references = await text.evaluate(el => {
    const robot = new DOMParser().parseFromString(el.value, "application/xml");
    return Array.from(robot.querySelectorAll("link"), link =>
      ["visual", "collision"].map(kind => link.querySelector(kind + " geometry mesh")?.getAttribute("filename"))
    );
  });
  const { meshes, pose: savedPose } = await savedMeshes(page);
  assert.deepEqual(savedPose, pose);
  assert.equal(Object.keys(meshes).length, 7);
  for (const path of references.flat()) assert.ok(meshes[path]?.[0] > 0, "Missing mesh " + path);
  await text.fill(xml.replaceAll('"link_6"', '"tool_flange"'));
  await page.getByRole("button", { name: "Save", exact: true }).last().click();
  await edit.click();
  assert.match(await text.inputValue(), /<link name="tool_flange"/);
  await page.getByRole("button", { name: "Cancel", exact: true }).last().click();
  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: "Save", exact: true }).click();
  await page.getByText("Changes saved", { exact: true }).first().waitFor();
  assert.deepEqual((await savedMeshes(page)).pose, pose);
  await page.reload();
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await page.getByText("URDF · n-220-27.urdf", { exact: true }).waitFor();
  const recoveredPreflight = waitForPreflight(page);
  await page.getByRole("button", { name: "Recover", exact: true }).click();
  await expect.poll(() => loadedPose(page), { timeout: 45000 }).toEqual(pose);
  await edit.click();
  assert.match(await text.inputValue(), /<link name="tool_flange"/);
  assert.deepEqual((await savedMeshes(page)).meshes, meshes);
  await recoveredPreflight;
});
