#!/usr/bin/env node
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
const { openUsdCandidate: pin } = JSON.parse(readFileSync(new URL("./wasm-build-lock.json", import.meta.url)));
const cache = resolve(repoRoot, ".cache/usd-wasm");
const output = resolve(cache, "candidate");

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: "inherit", ...options });
  if (result.status !== 0) throw new Error(`${command} failed (${result.status})`);
  return result.stdout?.trim();
}

function verifyCheckout(directory, revision) {
  const actual = run("git", ["rev-parse", "HEAD"], { cwd: directory, stdio: "pipe", encoding: "utf8" });
  if (actual !== revision) throw new Error(`Expected source ${revision}, got ${actual} at ${directory}`);
  const changes = run("git", ["status", "--porcelain", "--untracked-files=no"], { cwd: directory, stdio: "pipe", encoding: "utf8" });
  if (changes) throw new Error(`Modified tracked source in ${directory}`);
}

function checkout(directory, repository, revision) {
  if (!existsSync(directory)) {
    mkdirSync(directory, { recursive: true });
    run("git", ["init"], { cwd: directory });
    run("git", ["fetch", "--depth=1", repository, revision], { cwd: directory });
    run("git", ["checkout", "--detach", "FETCH_HEAD"], { cwd: directory });
  }
  verifyCheckout(directory, revision);
}

const bootstrap = process.argv.includes("--bootstrap");
const source = bootstrap ? resolve(cache, "OpenUSD-" + pin.revision) : process.env.OPENUSD_EMSCRIPTEN_SOURCE;
const emsdk = bootstrap ? resolve(cache, "emsdk-" + pin.emsdkRevision) : process.env.EMSDK;
if (!source || !emsdk) throw new Error("Specify OPENUSD_EMSCRIPTEN_SOURCE and EMSDK or use --bootstrap.");

if (bootstrap) {
  checkout(source, pin.repository, pin.revision);
  checkout(emsdk, pin.emsdkRepository, pin.emsdkRevision);
  run("./emsdk", ["install", pin.emscriptenVersion], { cwd: emsdk });
  run("./emsdk", ["activate", pin.emscriptenVersion], { cwd: emsdk });
} else {
  verifyCheckout(source, pin.revision);
  verifyCheckout(emsdk, pin.emsdkRevision);
}

const buildDir = resolve(cache, "build-" + pin.revision);
const epoch = run("git", ["show", "-s", "--format=%ct", "HEAD"], { cwd: source, stdio: "pipe", encoding: "utf8" });
// Positional arguments avoid shell interpolation. The source checkout is the
// working directory, whereas the SDK activation script lives in EMSDK.
run("bash", ["-c", 'set -e; source "$1/emsdk_env.sh" >/dev/null; emcc --version; python3 ./build_scripts/build_usd.py --build-target "$2" --build-variant "$3" "$4"', "build", emsdk, pin.buildTarget, pin.buildVariant, buildDir], {
  cwd: source,
  env: { ...process.env, EMSDK: emsdk, SOURCE_DATE_EPOCH: epoch, TZ: "UTC", LC_ALL: "C", PYTHONHASHSEED: "0" },
});
mkdirSync(output, { recursive: true });
for (const name of ["emHdBindings.js", "emHdBindings.wasm", "emHdBindings.data", "emHdBindings.worker.js"]) {
  const file = resolve(output, name);
  copyFileSync(resolve(buildDir, "bin", name), file);
  console.log(createHash("sha256").update(readFileSync(file)).digest("hex"), name);
}
console.log(`Candidate only: ${output}. Validate it and publish a new checksum-pinned release before promoting it.`);
