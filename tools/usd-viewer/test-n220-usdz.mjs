import { checkDragHistory, workspaceAction, editMotionLimits, checkMotionLimits, checkViewportDrag } from "./workspace-actions.mjs";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { test } from "node:test";
import { chromium } from "playwright";
import { expect } from "playwright/test";
import { Matrix4, Quaternion, Vector3 } from "three";

const fixture = new URL("./fixtures/n-220-27-posed.usdz.gz", import.meta.url);

// Runs in the viewer frame. Each link has one visible instance in this fixture.
// Instance matrices alone omit the transform applied by the pose controls.
function readPose() {
  const pose = {};
  window.usdRoot?.traverse(object => {
    if (!object.isInstancedMesh || !object.visible || object.count !== 1) return;
    for (const [joint, link] of [["shoulder", "link_2"], ["elbow", "link_3"]]) {
      if (object.userData.usdPath !== `/n_220_27/${link}/visuals/proto_mesh_id0`) continue;
      const matrix = object.matrix.clone();
      object.getMatrixAt(0, matrix);
      pose[joint] = matrix.premultiply(object.matrixWorld).toArray();
    }
  });
  return pose.shoulder && pose.elbow ? pose : null;
}

function relativeElbow({ shoulder, elbow }) {
  return new Matrix4().fromArray(shoulder).invert().multiply(new Matrix4().fromArray(elbow)).elements;
}

function error(a, b) {
  return Math.max(...a.map((value, i) => Math.abs(value - b[i])));
}

async function openPackage(browser, directory) {
  // newPage creates an isolated context, including a fresh recovery store.
  const page = await browser.newPage({ ignoreHTTPSErrors: true });
  await page.addInitScript(() => localStorage.setItem("urdf-studio-optional-runtime-onboarding-v1", "seen"));
  await page.goto(process.env.STUDIO_URL ?? "http://127.0.0.1:5173");
  await page.getByLabel("Select robot simulation files folder").setInputFiles(directory);
  await page.getByRole("button", { name: "Load Setup" }).click();
  const iframe = await page.locator('iframe[src*="usd-viewer"]').elementHandle();
  const frame = await iframe.contentFrame();
  const ready = await frame.waitForFunction(readPose, null, { timeout: 45000 });
  return { page, frame, pose: await ready.jsonValue() };
}

test("n-220-27 shoulder carries the saved elbow through a second standalone USDZ export", async t => {
  const tolerance = 1e-4;
  const root = await mkdtemp(join(tmpdir(), "studio-n220-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const first = join(root, "first");
  const second = join(root, "second");
  await mkdir(first);
  await mkdir(second);
  await writeFile(join(first, "n-220-27.usdz"), gunzipSync(await readFile(fixture)));

  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
    args: ["--enable-unsafe-swiftshader"],
  });
  t.after(() => browser.close());
  const { page, frame, pose: saved } = await openPackage(browser, first);
  await page.getByText("joint_2", { exact: true }).first().click();
  const slider = page.getByRole("slider", { name: "Move joint_2" });
  const editor = page.getByTitle("Joint Editor (joint_2)");
  await expect(editor).toBeVisible();
  await page.getByRole("button", { name: "Close editor", exact: true }).click();
  await expect(slider).toHaveCount(0);
  await page.getByText("joint_2", { exact: true }).first().click();
  await expect(page.getByLabel("Max joint velocity")).toHaveValue("1.744");
  await editMotionLimits(page);
  const axis = page.getByRole("combobox", { name: "Joint axis" });
  const newAxis = (await axis.innerText()).trim() === "X-axis" ? "Y-axis" : "X-axis";
  await axis.click();
  await page.getByRole("option", { name: newAxis, exact: true }).click();
  for (const [label, value] of [["Lower joint limit", "-1.2"], ["Upper joint limit", "1.3"]]) {
    const input = page.getByLabel(label);
    await input.fill(value);
    await input.press("Enter");
  }
  await expect(slider).toHaveAttribute("aria-valuemin", "-1.2");
  await expect(slider).toHaveAttribute("aria-valuemax", "1.3");
  await slider.focus();
  await slider.press("PageDown");

  let edited;
  await expect.poll(async () => {
    edited = await frame.evaluate(readPose);
    return edited ? error(saved.shoulder, edited.shoulder) : 0;
  }, { message: "The shoulder control must move the rendered link" }).toBeGreaterThan(0.01);

  const pivot = page.getByLabel("Pivot X", { exact: true });
  const newPivot = Number(await pivot.inputValue()) + 0.05;
  const beforePivot = edited;
  await pivot.fill(String(newPivot));
  await pivot.press("Enter");
  await expect.poll(async () => {
    edited = await frame.evaluate(readPose);
    return error(beforePivot.shoulder, edited.shoulder);
  }, { message: "Changing the pivot must move the rotated shoulder" }).toBeGreaterThan(0.001);
  assert.ok(error(saved.elbow, edited.elbow) > 0.01, "Elbow stayed behind the moving shoulder");
  const bendError = error(relativeElbow(saved), relativeElbow(edited));
  assert.ok(bendError < tolerance, `Elbow shifted relative to shoulder by ${bendError}`);

  await page.getByText("joint_3", { exact: true }).first().click();
  await page.getByRole("slider", { name: "Move joint_3" }).press("PageUp");
  const shoulderOnly = edited;
  await expect.poll(async () => {
    edited = await frame.evaluate(readPose);
    return edited ? error(shoulderOnly.elbow, edited.elbow) : 0;
  }).toBeGreaterThan(0.01);
  assert.ok(error(shoulderOnly.shoulder, edited.shoulder) < tolerance);

  await workspaceAction(page, "Save");
  const elbow = page.getByRole("slider", { name: "Move joint_3" });
  await elbow.press("PageDown");
  await expect.poll(async () => error((await frame.evaluate(readPose)).elbow, edited.elbow)).toBeGreaterThan(0.01);
  const latest = await frame.evaluate(readPose);
  await page.reload();
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await page.getByRole("button", { name: "Recover", exact: true }).click();
  const recoveredViewer = await page.locator('iframe[src*="usd-viewer"]').elementHandle();
  const recoveredFrame = await recoveredViewer.contentFrame();
  await expect.poll(async () => {
    const pose = await recoveredFrame.evaluate(readPose);
    return pose ? error(latest.elbow, pose.elbow) : Infinity;
  }, { timeout: 45000 }).toBeLessThan(tolerance);
  await page.getByText("joint_2", { exact: true }).first().click();
  await checkMotionLimits(page);
  await expect.poll(async () => Number(await pivot.inputValue())).toBeCloseTo(newPivot, 6);
  await workspaceAction(page, "Revert");
  const revertedViewer = await page.locator('iframe[src*="usd-viewer"]').elementHandle();
  const revertedFrame = await revertedViewer.contentFrame();
  await expect.poll(async () => {
    const pose = await revertedFrame.evaluate(readPose);
    return pose ? Math.max(error(edited.shoulder, pose.shoulder), error(edited.elbow, pose.elbow)) : Infinity;
  }, { timeout: 45000, message: "Revert both world transforms after reload" }).toBeLessThan(tolerance);

  const download = page.waitForEvent("download");
  await workspaceAction(page, "Export USDZ");
  const packageFile = await download;
  assert.match(packageFile.suggestedFilename(), /\.usdz$/i);
  await packageFile.saveAs(join(second, "second.usdz"));
  await page.close();

  const { page: reopenedPage, frame: reopenedFrame, pose: reopened } = await openPackage(browser, second);
  await reopenedPage.getByText("joint_2", { exact: true }).first().click();
  await expect(reopenedPage.getByRole("combobox", { name: "Joint axis" })).toHaveText(newAxis);
  await checkMotionLimits(reopenedPage);
  const reopenedPivot = reopenedPage.getByLabel("Pivot X", { exact: true });
  await expect.poll(async () => Number(await reopenedPivot.inputValue())).toBeCloseTo(newPivot, 6);
  const reopenedSlider = reopenedPage.getByRole("slider", { name: "Move joint_2" });
  assert.ok(Math.abs(Number(await reopenedSlider.getAttribute("aria-valuemin")) + 1.2) < 1e-6);
  assert.ok(Math.abs(Number(await reopenedSlider.getAttribute("aria-valuemax")) - 1.3) < 1e-6);
  for (const joint of ["shoulder", "elbow"]) {
    const delta = error(edited[joint], reopened[joint]);
    assert.ok(delta < tolerance, `${joint} world transform changed by ${delta} after reopen`);
    t.diagnostic(`${joint} maximum world-transform error: ${delta}`);
  }
  const canvas = reopenedPage.frameLocator('iframe[src*="usd-viewer"]').locator("canvas");
  const shoulder = await reopenedFrame.evaluate(() => window.usdStructure.joints.find(item => item.name === "joint_2"));
  assert.ok(Math.abs(shoulder.pivot[0] - newPivot) < 1e-6);
  const parentFrame = await reopenedFrame.evaluate(async path => {
    const { Matrix4 } = await import("three");
    const body = window.usdStage.GetPrimAtPath(path);
    const frame = new Matrix4();
    for (const op of body.GetAttribute("xformOpOrder").Get()) {
      const value = body.GetAttribute(op).Get();
      if (op.startsWith("xformOp:transform")) frame.multiply(new Matrix4().fromArray(Array.from(value).flat()));
      if (op.startsWith("xformOp:orient")) frame.multiply(new Matrix4().makeRotationFromQuaternion(
        new (await import("three")).Quaternion(value[1], value[2], value[3], value[0])
      ));
    }
    return frame.premultiply(window.usdRoot.matrixWorld).toArray();
  }, shoulder.body0Path);
  const worldAxis = new Vector3(...shoulder.axis).applyQuaternion(new Quaternion(...shoulder.localRotation))
    .transformDirection(new Matrix4().fromArray(parentFrame));
  const worldPivot = new Vector3(...shoulder.pivot).applyMatrix4(new Matrix4().fromArray(parentFrame));
  const shoulderPoint = () => canvas.evaluate(async (element, body) => {
    const { Box3, Vector3, Raycaster, Vector2 } = await import("three");
    const meshes = [];
    window.usdRoot.traverseVisible(mesh => { if (mesh.isMesh) meshes.push(mesh); });
    const target = meshes.find(mesh => mesh.userData.usdPath?.startsWith(body + "/"));
    const center = new Box3().setFromObject(target).getCenter(new Vector3()).project(window.camera);
    const ray = new Raycaster();
    for (let radius = 0; radius <= 90; radius += 3) {
      for (let dx = -radius; dx <= radius; dx += 3) {
        for (let dy = -radius; dy <= radius; dy += 3) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
          const x = Math.round((center.x + 1) * element.clientWidth / 2 + dx);
          const y = Math.round((1 - center.y) * element.clientHeight / 2 + dy);
          ray.setFromCamera(new Vector2(2 * x / element.clientWidth - 1, 1 - 2 * y / element.clientHeight), window.camera);
          if (ray.intersectObjects(meshes, false)[0]?.object.userData.usdPath?.startsWith(body + "/")) return { x, y };
        }
      }
    }
  }, shoulder.body1Path);
  const currentPose = async () => {
    const viewer = await reopenedPage.locator('iframe[src*="usd-viewer"]').elementHandle();
    const frame = await viewer.contentFrame();
    return frame.evaluate(readPose);
  };
  await checkDragHistory(reopenedPage, reopenedSlider, currentPose, async (replacement) => {
    const point = await shoulderPoint();
    assert.ok(point);
    const box = await canvas.boundingBox();
    await reopenedPage.mouse.move(box.x + point.x, box.y + point.y);
    const targets = [[-1, shoulder.upperLimit], [1, shoulder.lowerLimit]];
    if (replacement) targets.pop();
    for (const [direction, limit] of targets) {
      await checkViewportDrag(reopenedPage, reopenedSlider, box, point, direction, limit);
      const moved = await currentPose();
      const delta = new Matrix4().fromArray(moved.shoulder).multiply(new Matrix4().fromArray(reopened.shoulder).invert());
      const rotation = new Matrix4().makeRotationAxis(worldAxis, limit);
      assert.ok(worldPivot.clone().applyMatrix4(delta).distanceTo(worldPivot) < tolerance,
        "The reopened shoulder must rotate around the edited pivot");
      assert.ok(error(delta.elements.slice(0, 12), rotation.elements.slice(0, 12)) < tolerance,
        `Axis ${worldAxis.toArray()} at ${limit}, actual rotation ${delta.elements.slice(0, 12)}`);
      assert.ok(error(relativeElbow(moved), relativeElbow(reopened)) < tolerance);
    }
    await reopenedPage.mouse.up();
  });
  t.diagnostic(`Elbow transform error relative to shoulder: ${bendError}`);
});
