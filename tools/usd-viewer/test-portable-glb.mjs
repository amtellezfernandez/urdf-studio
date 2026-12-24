import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";

// Load the actual converted URDF and its assets using stock loaders on a blank page.
test("standalone Three.js renders the exported robot's opacity and metallic maps", async t => {
  const bundle = JSON.parse(execFileSync(process.env.PYTHON ?? "python", ["-c", `
import json
from backend.services.usd_to_urdf import convert_usd_to_urdf
print(json.dumps(convert_usd_to_urdf("tools/usd-viewer/fixtures/split-maps-arm.usdz")))
`], { encoding: "utf8" }));
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH, args: ["--enable-unsafe-swiftshader"],
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const origin = "http://localhost";
  await page.route("**/*", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/") {
      return route.fulfill({ contentType: "text/html", body: `
        <script type="importmap">{"imports":{"three":"/three/build/three.module.js",
          "three/":"/three/"}}</script>` });
    }
    if (!/^\/(three|urdf-loader)\/[\w./-]+\.js$/.test(path) || path.includes("..")) return route.abort();
    return route.fulfill({ contentType: "text/javascript", body: await readFile(resolve("node_modules", path.slice(1))) });
  });
  await page.goto(origin);
  const result = await page.evaluate(async ({ urdf, meshAssets }) => {
    const THREE = await import("/three/build/three.module.js");
    const { GLTFLoader } = await import("/three/examples/jsm/loaders/GLTFLoader.js");
    const { STLLoader } = await import("/three/examples/jsm/loaders/STLLoader.js");
    const { default: URDFLoader } = await import("/urdf-loader/src/URDFLoader.js");
    const loader = new URDFLoader();
    const pending = [];
    loader.loadMeshCb = (path, manager, done) => {
      const data = Uint8Array.from(atob(meshAssets[path]), c => c.charCodeAt(0)).buffer;
      if (path.endsWith(".glb")) {
        pending.push(new GLTFLoader(manager).parseAsync(data, "").then(gltf => done(gltf.scene)));
      } else {
        done(new THREE.Mesh(new STLLoader().parse(data)));
      }
    };
    const robot = loader.parse(urdf);
    await Promise.all(pending);
    let paint;
    robot.links.arm.traverse(node => { if (node.isMesh) paint = node.material; });
    const scene = new THREE.Scene();
    scene.add(robot, new THREE.AmbientLight(0xffffff, 3));
    const camera = new THREE.OrthographicCamera(-0.5, 0.5, 0.5, -0.5, 0.01, 10);
    camera.position.z = 2;
    const renderer = new THREE.WebGLRenderer({ preserveDrawingBuffer: true });
    renderer.setSize(128, 128);
    document.body.append(renderer.domElement);
    const sample = (x, y) => {
      const pixel = new Uint8Array(4);
      const gl = renderer.getContext();
      gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return Array.from(pixel);
    };
    renderer.render(scene, camera);
    const transparent = sample(32, 96);
    const blue = sample(32, 32);
    const yellow = sample(96, 32);
    // Isolate the metallic contribution under identical lighting.
    paint.metalness = 0;
    renderer.render(scene, camera);
    const dielectric = sample(32, 32);
    const unchanged = sample(96, 32);
    return { transparent, blue, yellow, dielectric, unchanged, blend: paint.transparent,
      packed: paint.roughnessMap === paint.metalnessMap, independent: !!paint.alphaMap };
  }, bundle);
  assert.ok(result.blend && result.packed && !result.independent);
  assert.equal(result.transparent[0], result.transparent[1]);
  assert.equal(result.transparent[1], result.transparent[2]);
  assert.ok(result.transparent[0] > 0);
  assert.ok(result.blue[2] > result.blue[0] && result.yellow[0] > result.yellow[2]);
  assert.ok(result.dielectric[2] > result.blue[2] + 30);
  assert.deepEqual(result.unchanged, result.yellow);
});
