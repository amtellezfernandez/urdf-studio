// Reviewed legacy release: these exact bytes were shipped at 6097fd9.
// The original compiler provenance was not recorded. Do not infer it from
// the source candidate pins in tools/usd-viewer/build-bindings.mjs.
export const VIEWER_RUNTIME_RELEASE = {
  sourceRevision: "6097fd9243139b76cccdcb7ba4fc94a671df8c16",
  url: "https://github.com/amtellezfernandez/urdf-studio/releases/download/viewer-runtimes-v1/",
  files: [
    { path: "web/public/mujoco/wasm/mujoco_wasm.js", bytes: 160901, sha256: "4f186f0ddea17a7dd04a7056887acd5ae4be1852ce5698e9aeb232429a69f91c" },
    { path: "web/public/mujoco/wasm/mujoco_wasm.wasm", bytes: 1624824, sha256: "71e4a8aae21305d204b086291b8cd9ea58a7981d87aff6f2977ad0d339e936bf" },
    { path: "web/public/usd-viewer/bindings/emHdBindings.js", bytes: 174029, sha256: "1f02b37cef65bd7932ac1ef2d18b56ef4436ce87bad37ee189e66060e0993718" },
    { path: "web/public/usd-viewer/bindings/emHdBindings.wasm", bytes: 36374986, sha256: "133a679370f8a931ef82d0d4b0607d643ef8837f6b533b4777f05aeb5dc5bcf4" },
    { path: "web/public/usd-viewer/bindings/emHdBindings.data", bytes: 849069, sha256: "5e3f4f81d4c69b29fcdd45307d05523a019e216bc396a9ee8bd64fc506562bf8" },
    { path: "web/public/usd-viewer/bindings/emHdBindings.worker.js", bytes: 3979, sha256: "574792f94e5b0499563ce40d0fc77087ae599f92515b040ce3e4eb2e2b8afbfb" },
  ],
};

export const VIEWER_ADAPTERS = [
  { source: "viewer-adapters/materialx", destination: "web/public/usd-viewer/vendor/materialx",
    treeSha256: "500bd296ae7afdfa5e866877bcb891851adfee52f4803ad5a8da497472f2def3", nestedGenerated: ["npm"] },
  { source: "viewer-adapters/gaussian", destination: "web/public/usd-viewer/vendor/gaussian",
    treeSha256: "fbc1325a357abee1830e0b5efea01fd99da3513e36607e308de4a6d49cd3a8ea", nestedGenerated: [] },
  { source: "viewer-adapters/vdb", destination: "web/public/usd-viewer/vendor/vdb",
    treeSha256: "585230205cff5b359f261a85ef4ee916fdcd8a8b4025a529f10a3c77328ad891", nestedGenerated: [] },
];

export const GENERATED_VIEWER_RUNTIME_DIRS = [
  "web/public/mujoco/wasm",
  "web/public/usd-viewer/bindings",
  ...VIEWER_ADAPTERS.map(adapter => adapter.destination),
];
