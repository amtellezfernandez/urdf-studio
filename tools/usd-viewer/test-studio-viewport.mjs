import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { chromium } from "playwright";
import { expect } from "playwright/test";

const fixtures = {
  urdf: '<robot name="arm"><link name="base"><visual><geometry><box size="0.5 0.5 0.5"/></geometry></visual></link></robot>',
  xacro: '<robot name="arm" xmlns:xacro="http://www.ros.org/wiki/xacro"><xacro:property name="size" value="0.5"/><link name="base"><visual><geometry><box size="${size} 0.5 0.5"/></geometry></visual></link></robot>',
  xml: '<mujoco><worldbody><body><joint type="hinge"/><geom type="box" size="0.25 0.25 0.25"/></body></worldbody></mujoco>',
  usda: await readFile(new URL("./fixtures/sibling-arm.usda", import.meta.url), "utf8"),
};

test("Studio shares the dark background, grid and camera controls across robot formats", async t => {
  const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
  t.after(() => browser.close());
  for (const [extension, text] of Object.entries(fixtures)) {
    await t.test(extension, async t => {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      t.after(() => page.close());
      page.on("pageerror", error => console.error(error.message));
      await page.addInitScript(() => {
        localStorage.setItem("urdf-studio-optional-runtime-onboarding-v1", "seen");
        performance.setResourceTimingBufferSize(5000);
      });
      await page.route("**/mujoco/main.js", async route => {
        const response = await route.fetch();
        const body = (await response.text()).replace("let viewer = new Mujoco();",
          "let viewer = new Mujoco(); window.scene = viewer.scene; window._controls = viewer.controls;");
        await route.fulfill({ response, body });
      });
      await page.goto(process.env.STUDIO_URL ?? "http://127.0.0.1:5173");
      await page.getByLabel("Select robot simulation files folder").evaluate((input, { extension, text }) => {
        const transfer = new DataTransfer();
        transfer.items.add(new File([text], "arm." + extension));
        input.files = transfer.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }, { extension, text });
      await page.getByRole("button", { name: "Load Setup" }).click();
      const native = extension === "xml" || extension === "usda";
      const canvas = native ? page.frameLocator("iframe").locator("canvas") : page.locator("canvas").first();
      await canvas.waitFor({ timeout: 30000 });
      const state = () => canvas.evaluate(async () => {
        let scene = window.scene;
        let controls = window._controls;
        if (!scene) {
          const fiber = performance.getEntriesByType("resource").find(entry => entry.name.includes("/@react-three_fiber.js"));
          if (!fiber) return null;
          const { _roots } = await import(fiber.name);
          const root = [..._roots.values()].map(item => item.store.getState()).find(item => item.controls);
          if (!root) return null;
          scene = root.scene;
          controls = root.controls;
        }
        let grid;
        scene.traverseVisible(node => { if (node.name === "URDF Studio Grid") grid = node; });
        if (!grid || !controls) return null;
        return {
          background: (scene.background?.getStyle() || getComputedStyle(controls.domElement).backgroundColor).replaceAll(" ", ""),
          grid: grid.material.uniforms.alpha.value, pan: controls.panSpeed, zoom: controls.zoomSpeed,
          damping: controls.enableDamping, target: controls.target.toArray(),
          position: controls.object.position.toArray(),
        };
      });
      await expect.poll(state, { timeout: 20000 }).not.toBeNull();
      await expect(page.getByText(/Loading (MJCF|USD) scene/)).toHaveCount(0, { timeout: 20000 });
      const before = await state();
      expect(before).toMatchObject({ background: "rgb(20,20,20)", grid: 0.58, pan: 1, zoom: 1, damping: false });
      const screenshot = await canvas.screenshot();
      const visibleGrid = await page.evaluate(async png => {
        const image = await createImageBitmap(new Blob([new Uint8Array(png)], { type: "image/png" }));
        const context = new OffscreenCanvas(image.width, image.height).getContext("2d");
        context.drawImage(image, 0, 0);
        const pixels = context.getImageData(20, 100, 160, 300).data;
        let lines = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i] > 45 && pixels[i] < 110 && pixels[i] === pixels[i + 1] && pixels[i] === pixels[i + 2]) lines++;
        }
        return lines;
      }, Array.from(screenshot));
      expect(visibleGrid).toBeGreaterThan(100);
      const box = await canvas.boundingBox();
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.keyboard.down("Control");
      await page.mouse.down();
      await page.mouse.move(x + 35, y + 20, { steps: 5 });
      await page.mouse.up();
      await page.keyboard.up("Control");
      await expect.poll(async () => (await state()).target).not.toEqual(before.target);
      const panned = await state();
      await page.mouse.down({ button: "right" });
      await page.mouse.move(x + 65, y + 50, { steps: 5 });
      await page.mouse.up({ button: "right" });
      await expect.poll(async () => (await state()).position).not.toEqual(panned.position);
      const rotated = await state();
      await page.mouse.wheel(0, -100);
      await expect.poll(async () => (await state()).position).not.toEqual(rotated.position);
    });
  }
});
