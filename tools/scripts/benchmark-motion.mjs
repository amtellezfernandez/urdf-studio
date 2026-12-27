import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { transform } from "esbuild";

const frameCount = 10_000;
const jointCount = 44;
const baselineIndex = process.argv.indexOf("--baseline");
const baselinePath = baselineIndex >= 0 ? process.argv[baselineIndex + 1] : undefined;
const engineSource = await readFile("web/src/features/scenarios/waypointRecording.ts", "utf8");
const engineCode = await transform(engineSource, { loader: "ts", format: "esm" });
let browser;
try {
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1100 }, deviceScaleFactor: 1 });
  await page.setContent("<!doctype html><html><body></body></html>");
  const engineData = Buffer.from(engineCode.code).toString("base64");
  await page.evaluate(async (encoded) => {
    window.motionModule = await import(`data:text/javascript;base64,${encoded}`);
  }, engineData);
  const data = await page.evaluate(({ frameCount, jointCount }) => {
    const frames = Array.from({ length: frameCount }, (_, index) => {
      const joints = Object.create(null);
      for (let joint = 0; joint < jointCount; joint += 1) {
        joints[`joint_${joint}`] = Math.sin(index * 0.002 + joint * 0.17) * (0.25 + joint * 0.01);
      }
      return { time_s: index / 30, joints };
    });
    return frames;
  }, { frameCount, jointCount });

  const currentResult = await page.evaluate(({ frames }) => {
    const compileStart = performance.now();
    const motion = window.motionModule.compileMotion(frames);
    const compileMs = performance.now() - compileStart;
    const queryTimes = Array.from({ length: 20 }, (_, i) => frames[Math.floor(i * (frames.length - 1) / 19)].time_s);
    const queryStart = performance.now();
    for (const time of queryTimes) motion.evaluate(time);
    const evaluate20Ms = performance.now() - queryStart;
    const start = performance.now();
    for (const frame of frames) motion.evaluate(frame.time_s);
    return { compileMs, evaluate20Ms, evaluateAllFramesMs: performance.now() - start };
  }, { frames: data });

  const svgResult = await page.evaluate(({ frames, jointCount }) => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", `0 0 ${frames.length} ${jointCount * 32}`);
    svg.setAttribute("width", "1500");
    svg.setAttribute("height", "1000");
    svg.style.cssText = "display:block;background:#111;color:#444";
    for (let joint = 0; joint < jointCount; joint += 1) {
      const polyline = document.createElementNS(svg.namespaceURI, "polyline");
      const points = new Array(frames.length);
      const id = `joint_${joint}`;
      for (let index = 0; index < frames.length; index += 1) {
        const value = frames[index].joints[id];
        points[index] = `${index},${joint * 32 + 16 - value * 10}`;
      }
      polyline.setAttribute("points", points.join(" "));
      polyline.setAttribute("fill", "none");
      polyline.setAttribute("stroke", `hsl(${joint * 137.5} 65% 58%)`);
      polyline.setAttribute("stroke-width", "1.5");
      svg.append(polyline);
    }
    document.body.replaceChildren(svg);
    const start = performance.now();
    const bounds = svg.getBoundingClientRect();
    void svg.getBBox();
    return { layoutMs: performance.now() - start, bounds: [bounds.width, bounds.height] };
  }, { frames: data, jointCount });
  const paintTimes = [];
  for (let run = 0; run < 3; run += 1) {
    const started = performance.now();
    await page.screenshot({ type: "png" });
    paintTimes.push(performance.now() - started);
  }

  let baseline = null;
  if (baselinePath) {
    const source = await readFile(baselinePath, "utf8");
    const compiled = await transform(source, { loader: "ts", format: "esm" });
    const encoded = Buffer.from(compiled.code).toString("base64");
    const baselineQueries = await page.evaluate(async ({ encoded, frames }) => {
      const module = await import(`data:text/javascript;base64,${encoded}`);
      const queries = Array.from({ length: 20 }, (_, i) => frames[Math.floor(i * (frames.length - 1) / 19)].time_s);
      const start = performance.now();
      let checksum = 0;
      for (const time of queries) checksum += module.interpolateWaypoints(frames, time).joint_0;
      return { evaluate20Ms: performance.now() - start, checksum };
    }, { encoded, frames: data });
    baseline = baselineQueries;
  }

  console.log(JSON.stringify({
    input: { frames: frameCount, movingJoints: jointCount, points: frameCount * jointCount },
    current: {
      compileMs: Number(currentResult.compileMs.toFixed(2)),
      evaluate20Ms: Number(currentResult.evaluate20Ms.toFixed(2)),
      evaluateAllFramesMs: Number(currentResult.evaluateAllFramesMs.toFixed(2)),
    },
    svg: { layoutMs: Number(svgResult.layoutMs.toFixed(2)), screenshotPaintMs: paintTimes.map(value => Number(value.toFixed(2))), bounds: svgResult.bounds },
    baseline,
  }, null, 2));
} finally {
  await browser?.close();
}
