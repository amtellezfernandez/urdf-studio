import { expect } from "playwright/test";

export async function activeJointStoreModuleUrl(page) {
  const resolve = () => page.evaluate(() => {
    const modulePath = "/src/shared/store/useJointStore.ts";
    const entry = performance.getEntriesByType("resource").findLast(resource => {
      try { return new URL(resource.name).pathname === modulePath; }
      catch { return false; }
    });
    return entry?.name ?? null;
  });
  await expect.poll(resolve, { timeout: 60000 }).not.toBeNull();
  return resolve();
}

export async function workspaceAction(page, action) {
  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: action, exact: true }).click();
  if (action === "Save") await expect(page.getByText("Changes saved", { exact: true })).toBeVisible();
}

const motionLimits = [["Max joint velocity", "1.25"], ["Joint effort limit", "42"]];

export async function editMotionLimits(page) {
  for (const [label, value] of motionLimits) {
    const field = page.getByLabel(label, { exact: true });
    await field.fill(value);
    await field.press("Enter");
  }
}

export async function checkMotionLimits(page) {
  for (const [label, value] of motionLimits) {
    await expect(page.getByLabel(label, { exact: true })).toHaveValue(value);
  }
}

// Measure from the press, including the first rapid pointer jump.
export async function checkLimitedDrag(page, slider, move, target, velocity, begin = true) {
  const angle = async () => Number(await slider.getAttribute("aria-valuenow"));
  const start = await angle();
  const pressed = performance.now();
  if (begin) await page.mouse.down();
  await move();
  await expect.poll(angle, { timeout: 30000 }).toBeCloseTo(target, 5);
  const elapsed = (performance.now() - pressed) / 1000;
  console.log("Limited drag", { start, target, velocity, elapsed });
  expect(elapsed).toBeGreaterThanOrEqual(Math.abs(target - start) / velocity - 0.02);
}


export async function checkViewportDrag(page, slider, box, point, direction, limit) {
  const velocity = Number(await page.getByLabel("Max joint velocity").inputValue());
  expect(velocity).toBeGreaterThan(0);
  await checkLimitedDrag(page, slider, () =>
    page.mouse.move(box.x + point.x, box.y + point.y + direction * box.height),
    limit, velocity, direction === -1);
}

export async function dragJointSlider(page, slider, fraction) {
  const angle = async () => Number(await slider.getAttribute("aria-valuenow"));
  const start = await angle();
  const box = await slider.boundingBox();
  const lower = Number(await slider.getAttribute("aria-valuemin"));
  const upper = Number(await slider.getAttribute("aria-valuemax"));
  const x = box.x + box.width * (start - lower) / (upper - lower);
  const y = box.y + box.height / 2;
  const direction = start > (lower + upper) / 2 ? -1 : 1;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + direction * box.width * fraction, y, { steps: 5 });
  await expect.poll(async () => Math.abs(await angle() - start)).toBeGreaterThan(0.05);
  await page.mouse.up();
  return angle();
}

export async function checkDragHistory(page, slider, readPose, dragViewport) {
  const angle = async () => Number(await slider.getAttribute("aria-valuenow"));
  const original = { value: await angle(), pose: await readPose() };
  if (dragViewport) {
    await dragViewport();
    await expect.poll(readPose).not.toEqual(original.pose);
  }
  const before = await angle();
  const viewport = { value: before, pose: await readPose() };
  if (dragViewport) expect(before).not.toBe(original.value);
  const dragSlider = async (start, fraction) => {
    const after = await dragJointSlider(page, slider, fraction);
    await expect.poll(readPose).not.toEqual(start.pose);
    return { value: after, pose: await readPose() };
  };
  const changed = await dragSlider(viewport, 0.15);
  const recover = async ({ value, pose }) => {
    await page.reload();
    await expect(slider).toBeVisible({ timeout: 60000 });
    await expect.poll(angle).toBeCloseTo(value, 6);
    await expect.poll(readPose, { timeout: 45000 }).toEqual(pose);
  };
  const checkStep = async (shortcut, { value, pose }) => {
    await page.keyboard.press(shortcut);
    await expect.poll(angle).toBeCloseTo(value, 6);
    await expect.poll(readPose, { timeout: 15000 }).toEqual(pose);
  };
  if (dragViewport) await recover(changed);
  await checkStep("Control+z", viewport);
  if (dragViewport) {
    await recover(viewport);
    await checkStep("Control+z", original);
    await recover(original);
    await checkStep("Control+y", viewport);
  }
  await checkStep("Control+Shift+z", changed);
  await checkStep("Control+z", viewport);
  await recover(viewport);
  await checkStep("Control+y", changed);
  await recover(changed);
  await checkStep("Control+z", viewport);
  if (!dragViewport) {
    await checkStep("Control+y", changed);
    return;
  }

  // Branch from the recovered viewport pose while the slider edit is still redoable.
  await recover(viewport);
  await dragViewport(true);
  const branched = { value: await angle(), pose: await readPose() };
  expect(branched.value).not.toBe(viewport.value);
  expect(branched.value).not.toBe(changed.value);
  expect(branched.pose).not.toEqual(viewport.pose);
  await checkStep("Control+y", branched);
  await recover(branched);
  await checkStep("Control+y", branched);
  await checkStep("Control+z", viewport);
  await recover(viewport);
  await checkStep("Control+y", branched);
  await recover(branched);
  await checkStep("Control+Shift+z", branched);
  await checkStep("Control+z", viewport);
  await checkStep("Control+z", original);
  const replacement = await dragSlider(original, 0.08);
  expect(replacement.value).not.toBe(viewport.value);
  await checkStep("Control+y", replacement);
  await checkStep("Control+Shift+z", replacement);
  await checkStep("Control+z", original);
  await checkStep("Control+y", replacement);
  await checkStep("Control+y", replacement);
}

const motionStoragePrefix = "studio-motion-v1:";

export async function readMotionSnapshot(page) {
  return page.evaluate(prefix => {
    const keys = Array.from({ length: sessionStorage.length }, (_, i) => sessionStorage.key(i))
      .filter(key => key?.startsWith(prefix));
    if (keys.length !== 1) throw new Error(`Expected one motion recovery entry, found ${keys.length}`);
    const saved = JSON.parse(sessionStorage.getItem(keys[0]));
    return { frames: saved.frames, time: saved.time, autoKey: saved.autoKey };
  }, motionStoragePrefix);
}

async function readCurveButtons(page, name) {
  return page.locator("button[aria-label]").evaluateAll((buttons, jointName) =>
    buttons.map(button => button.getAttribute("aria-label"))
      .filter(label => label?.startsWith(`${jointName} key at `)), name);
}

async function readCurvePolyline(page, name) {
  return page.locator("svg").evaluateAll((svgs, jointName) =>
    svgs.find(svg => svg.getAttribute("aria-label") === jointName)?.querySelector("polyline")?.getAttribute("points") ?? null, name);
}

export async function checkRecoveredShoulderKey(page, shoulderName, elbowName, onRecoveredStep) {
  const dock = page.getByRole("region", { name: "Motion dock" });
  const autoKey = dock.getByRole("button", { name: "Auto Key", exact: true });
  const playhead = dock.getByRole("spinbutton", { name: "Playhead time in seconds" });
  const original = await readMotionSnapshot(page);
  expect(original.autoKey).toBe(true);
  await expect(autoKey).toHaveAttribute("aria-pressed", "true");
  expect(original.frames.map(key => key.time_s)).toEqual([0, 1, 2]);
  const elbowKeys = await readCurveButtons(page, elbowName);
  expect(elbowKeys).toHaveLength(2);
  const elbowPolyline = await readCurvePolyline(page, elbowName);
  const shoulderKeys = await readCurveButtons(page, shoulderName);
  const shoulderLabel = shoulderKeys.find(label => label.startsWith(`${shoulderName} key at 1.00 seconds, value `));
  expect(shoulderLabel).toBeDefined();
  expect(elbowPolyline).not.toBeNull();
  const shoulderPoint = page.getByRole("button", { name: shoulderLabel, exact: true });
  await shoulderPoint.scrollIntoViewIfNeeded();
  const pointBox = await shoulderPoint.boundingBox();
  const trackWidth = await shoulderPoint.evaluate(button => button.closest("[data-timeline-track]").getBoundingClientRect().width);
  expect(pointBox).not.toBeNull();
  expect(trackWidth).toBeGreaterThan(0);
  await page.mouse.move(pointBox.x + pointBox.width / 2, pointBox.y + pointBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(pointBox.x + pointBox.width / 2 + trackWidth * 0.2, pointBox.y + pointBox.height / 2, { steps: 6 });
  await page.mouse.up();
  const expectedTime = 1.4;
  const pixelTolerance = (original.frames.at(-1).time_s / trackWidth) + 0.001;
  await expect.poll(async () => {
    const snapshot = await readMotionSnapshot(page);
    return Math.abs(snapshot.frames[1].time_s - expectedTime) <= pixelTolerance;
  }, { timeout: 15000 }).toBe(true);
  const edited = await readMotionSnapshot(page);
  const observedTime = edited.frames[1].time_s;
  const originalFrame = original.frames[1];
  const exactEdited = { ...original, time: observedTime, frames: original.frames.map(key =>
    key === originalFrame ? { ...key, time_s: observedTime } : key) };
  expect(edited).toEqual(exactEdited);
  const expectedShoulderLabels = shoulderKeys.map(label => label === shoulderLabel
    ? label.replace("at 1.00 seconds,", `at ${observedTime.toFixed(2)} seconds,`) : label);

  const assertState = async (expected, displayedShoulderLabels) => {
    await expect.poll(() => readMotionSnapshot(page)).toEqual(expected);
    await expect.poll(() => readCurveButtons(page, elbowName)).toEqual(elbowKeys);
    await expect.poll(() => readCurvePolyline(page, elbowName)).toBe(elbowPolyline);
    await expect.poll(() => readCurveButtons(page, shoulderName)).toEqual(displayedShoulderLabels);
    await expect.poll(async () => Number(await playhead.inputValue())).toBe(expected.time);
    await expect(autoKey).toHaveAttribute("aria-pressed", "true");
  };
  const checkUndoRedo = async onStep => {
    const undo = dock.getByRole("button", { name: "Undo motion", exact: true });
    await expect(undo).toBeEnabled();
    await undo.click();
    await assertState(original, shoulderKeys);
    await onStep?.("undo", original.time);
    const redo = dock.getByRole("button", { name: "Redo motion", exact: true });
    await expect(redo).toBeEnabled();
    await redo.click();
    await assertState(exactEdited, expectedShoulderLabels);
    await onStep?.("redo", exactEdited.time);
  };
  await assertState(exactEdited, expectedShoulderLabels);
  await checkUndoRedo();
  await page.reload();
  await expect(dock).toBeVisible({ timeout: 60000 });
  await expect(page.locator("span[title]").filter({ hasText: shoulderName }).first()).toBeVisible({ timeout: 60000 });
  await expect.poll(() => readCurveButtons(page, shoulderName), { timeout: 60000 }).toEqual(expectedShoulderLabels);
  await assertState(exactEdited, expectedShoulderLabels);
  await onRecoveredStep?.("recovered", exactEdited.time);
  await checkUndoRedo(onRecoveredStep);
}
