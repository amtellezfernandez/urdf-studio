// Each generated distribution is reconstructed exclusively from npm ci.
// SHA-256 covers sorted relative paths and file content, not filesystem metadata.
export const VIEWER_ASSETS = [
  {
    dependency: "@mujoco/mujoco",
    packageName: "@mujoco/mujoco",
    version: "3.12.0",
    destination: "web/public/mujoco/modules/mujoco",
    copies: [[".", "."]],
    required: ["mujoco.js", "mujoco.wasm"],
    treeSha256: "ea201833b7f6daf966a09d53accaee644ec2f4aa3b5ea5786b59e14d7608b15a",
  },
  {
    dependency: "three-mujoco-viewer",
    packageName: "three",
    version: "0.150.1",
    destination: "web/public/mujoco/modules/three",
    copies: [[".", "."]],
    required: ["LICENSE", "build/three.module.js", "examples/jsm/controls/OrbitControls.js"],
    treeSha256: "2311189bd9c645b6a650f4db531059e95da4c6cb1e55f667f7fe8cc4d70264be",
  },
  {
    dependency: "three-usd-viewer",
    packageName: "three",
    version: "0.163.0",
    destination: "web/public/usd-viewer/vendor/three",
    copies: [["build", "build"], ["examples/jsm", "examples/jsm"], ["LICENSE", "LICENSE"], ["package.json", "package.json"]],
    required: ["LICENSE", "build/three.module.js", "examples/jsm/controls/OrbitControls.js"],
    treeSha256: "fe4b8f9caeae8df26a2bbae132c49ff64c30fbdd3d56c57cab435c31ab5988ad",
  },
  {
    dependency: "fflate-usd-viewer",
    packageName: "fflate",
    version: "0.8.3",
    destination: "web/public/usd-viewer/vendor/fflate",
    copies: [["esm/browser.js", "fflate.js"], ["LICENSE", "LICENSE.txt"]],
    required: ["fflate.js", "LICENSE.txt"],
    treeSha256: "1bf7561b1bc5f556f5262ac5ae122df2932ae337df55e76e01cedb47fe5e34a5",
  },
  {
    dependency: "@needle-tools/materialx",
    packageName: "@needle-tools/materialx",
    version: "1.9.0",
    destination: "web/public/usd-viewer/vendor/materialx/npm",
    copies: [[".", "."]],
    required: ["LICENSE.txt", "index.js", "bin/JsMaterialXCore.wasm", "bin/JsMaterialXGenShader.wasm", "bin/JsMaterialXGenShader.data.txt"],
    treeSha256: "f0a3f6634f071dd67868037a4b22368d703d5277cf34b8e8852d125d18429910",
  },
];
