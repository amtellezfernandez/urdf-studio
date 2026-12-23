#!/usr/bin/env node
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const recipe = fileURLToPath(new URL(".", import.meta.url));
const lock = JSON.parse(readFileSync(resolve(recipe, "wasm-build-lock.json"), "utf8"));
const { image, platform } = lock.toolchain;
if (!/^emscripten\/emsdk@sha256:[a-f0-9]{64}$/.test(image) || platform !== "linux/amd64") {
  throw new Error("Unpinned WASM toolchain");
}
const engine = process.argv.includes("--mujoco") ? "mujoco" : "openusd";
const cache = resolve(recipe, "../../.cache/wasm-cpp");
mkdirSync(cache, { recursive: true });
const out = mkdtempSync(resolve(cache, engine + "-"));
function run(args) {
  const result = spawnSync("docker", args, { stdio: "inherit" });
  if (result.status !== 0) throw new Error(result.error?.message ?? "Docker build failed");
}
run(["pull", "--platform", platform, image]);
run(["run", "--rm", "--platform", platform,
  "--mount", `type=bind,src=${recipe},dst=/recipe,readonly`,
  "--mount", `type=bind,src=${out},dst=/output`,
  image, "python3", "/recipe/build-cpp-runtime.py", engine]);
console.log(`Candidate only: ${out}. Independently reproduce hashes and pass both browser tests before publishing.`);
