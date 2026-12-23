import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { chromium } from "playwright";
import { expect } from "playwright/test";

const base = {
  name: "sibling-arm.usda",
  text: await readFile(new URL("./fixtures/sibling-arm.usda", import.meta.url), "utf8"),
};

function poseLayer(source, x) {
  return {
    name: source.name.replace(/\.usda$/, ".pose.usda"),
    text: `#usda 1.0
( subLayers = [@./${source.name}@] )
over "Robot" {
  over "Elbow" {
    double3 xformOp:translate = (${x}, 0, 0)
  }
}
`,
  };
}

const inner = poseLayer(base, 3);
const outer = poseLayer(inner, 4);
const orders = [
  [base, inner, outer], [base, outer, inner],
  [inner, base, outer], [inner, outer, base],
  [outer, base, inner], [outer, inner, base],
];

test("Studio opens the outermost USD pose regardless of file order", async t => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
    args: ["--enable-unsafe-swiftshader"],
  });
  t.after(() => browser.close());

  for (const files of orders) {
    await t.test(files.map(file => file.name).join(" → "), async t => {
      const page = await browser.newPage({ ignoreHTTPSErrors: true });
      t.after(() => page.close());
      await page.addInitScript(() => localStorage.setItem("urdf-studio-optional-runtime-onboarding-v1", "seen"));
      await page.goto(process.env.STUDIO_URL ?? "http://127.0.0.1:5173");
      // A real directory picker uses OS enumeration order. Supply the FileList
      // explicitly to exercise each ordering through the same change handler.
      await page.getByLabel("Select robot simulation files folder").evaluate((input, files) => {
        const transfer = new DataTransfer();
        for (const { name, text } of files) transfer.items.add(new File([text], name));
        input.files = transfer.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }, files);
      await page.getByRole("button", { name: "Load Setup" }).click();

      const iframe = await page.locator('iframe[src*="usd-viewer"]').elementHandle();
      const frame = await iframe.contentFrame();
      await expect.poll(() => frame.evaluate(() => {
        const elbow = window.usdRoot?.children.find(obj => obj.userData.usdPath === "/Robot/Elbow");
        return elbow?.matrixWorld.elements.slice(12, 15);
      }), { timeout: 45000, message: "Expected the outer layer's rendered elbow position" }).toEqual([4, 0, 0]);
    });
  }
});
