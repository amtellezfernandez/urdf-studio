import { promises as fs } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { VIEWER_RUNTIME_RELEASE, VIEWER_ADAPTERS } from "./viewerRuntimeParams.js";

const sha256 = contents => createHash("sha256").update(contents).digest("hex");

async function matches(file, entry) {
  try {
    const stat = await fs.lstat(file);
    return stat.isFile() && stat.size === entry.bytes && sha256(await fs.readFile(file)) === entry.sha256;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

// Network is used only if a verified local copy is missing. Bound the size
// and request duration; verify bytes before writing or replacing any file.
async function getVerified(url, entry, download) {
  const response = await download(url, { signal: AbortSignal.timeout(120000) });
  if (!response.ok || !response.body) throw new Error(`Runtime download failed: ${url} (${response.status})`);
  const buffers = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > entry.bytes) throw new Error(`Runtime asset exceeds approved size: ${entry.path}`);
    buffers.push(Buffer.from(chunk));
  }
  const bytes = Buffer.concat(buffers);
  if (bytes.length !== entry.bytes || sha256(bytes) !== entry.sha256) {
    throw new Error(`Runtime asset digest mismatch: ${entry.path}`);
  }
  return bytes;
}

export async function materializeRuntimes(repo, {
  release = VIEWER_RUNTIME_RELEASE, download = fetch, offline = false,
} = {}) {
  // Stage all missing or damaged files first, never publish unverified bytes.
  const pending = [];
  for (const entry of release.files) {
    const destination = path.join(repo, entry.path);
    if (await matches(destination, entry)) continue;
    if (offline) throw new Error(`Missing or invalid offline runtime: ${entry.path}`);
    const url = new URL(path.basename(entry.path), release.url);
    if (url.protocol !== "https:") throw new Error("Runtime downloads require HTTPS");
    const bytes = await getVerified(url, entry, download);
    pending.push({ destination, bytes });
  }
  for (const { destination, bytes } of pending) {
    await fs.mkdir(path.dirname(destination), { recursive: true });
    const staging = await fs.mkdtemp(path.join(path.dirname(destination), ".runtime-tmp-"));
    try {
      const file = path.join(staging, path.basename(destination));
      await fs.writeFile(file, bytes, { flag: "wx" });
      await fs.rename(file, destination);
    } finally { await fs.rm(staging, { recursive: true, force: true }); }
  }
  // Do not allow arbitrary content in the dedicated generated runtime roots.
  const directories = new Map();
  for (const entry of release.files) {
    const directory = path.dirname(entry.path);
    if (!directories.has(directory)) directories.set(directory, []);
    directories.get(directory).push(path.basename(entry.path));
  }
  for (const [directory, approved] of directories) {
    const actual = await fs.readdir(path.join(repo, directory));
    if (JSON.stringify(actual.sort()) !== JSON.stringify(approved.sort())) {
      throw new Error(`Unexpected files in generated runtime directory: ${directory}`);
    }
  }
  if (!process.argv.includes("--quiet")) console.log("Viewer runtime release verified");
}

// The checked-in inputs are editable, licensed source snapshots. Copy them
// unchanged to the original public URLs; a new digest requires review.
export async function materializeAdapters(repo, treeDigest, adapters = VIEWER_ADAPTERS) {
  for (const adapter of adapters) {
    const source = path.join(repo, adapter.source);
    const destination = path.join(repo, adapter.destination);
    if (await treeDigest(source) !== adapter.treeSha256) {
      throw new Error(`Unreviewed viewer adapter source: ${adapter.source}`);
    }
    let current;
    try { current = await treeDigest(destination, adapter.nestedGenerated); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    if (current === adapter.treeSha256) continue;
    await fs.mkdir(path.dirname(destination), { recursive: true });
    const stage = await fs.mkdtemp(path.join(path.dirname(destination), ".adapter-tmp-"));
    try {
      await fs.cp(source, stage, { recursive: true });
      if (await treeDigest(stage) !== adapter.treeSha256) throw new Error("Adapter copy digest mismatch");
      // npm dependencies are materialized afterwards (including MaterialX/npm).
      await fs.rm(destination, { recursive: true, force: true });
      await fs.rename(stage, destination);
    } finally { await fs.rm(stage, { recursive: true, force: true }); }
  }
}
