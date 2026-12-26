import * as THREE from "three";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { resolveMjcfDependencies } from "./resolveMjcfDependencies.js";

export async function showStaticPreview(viewer, path, files) {
  const entries = new Map(files.map(file => [file.path, file.buffer]));
  const read = key => new TextDecoder().decode(entries.get(key));
  const doc = new DOMParser().parseFromString(read(path), "application/xml");
  if (!doc.querySelector("joint[actuatorfrcrange]")) return false;
  const assets = new Map();
  const loader = new STLLoader();
  await resolveMjcfDependencies(path, read, (key, node) => {
    if (node.tagName !== "mesh" || !key.toLowerCase().endsWith(".stl")) return false;
    const name = node.getAttribute("name") || key.split("/").pop().replace(/\.stl$/i, "");
    const geometry = loader.parse(entries.get(key));
    geometry.userData.mjcfMesh = name;
    assets.set(name, { geometry, node });
    return true;
  });
  const root = new THREE.Group();
  root.name = "MuJoCo Root";
  root.rotation.x = -Math.PI / 2;
  const values = (node, attr, fallback) => node.getAttribute(attr)?.trim().split(/\s+/).map(Number) ?? fallback;
  function addBody(body, parent) {
    const group = new THREE.Group();
    group.position.fromArray(values(body, "pos", [0, 0, 0]));
    const [w, x, y, z] = values(body, "quat", [1, 0, 0, 0]);
    group.quaternion.set(x, y, z, w).normalize();
    parent.add(group);
    for (const child of body.children) {
      if (child.tagName === "body") addBody(child, group);
      if (child.tagName !== "geom" || !child.hasAttribute("mesh")) continue;
      const asset = assets.get(child.getAttribute("mesh"));
      if (!asset) throw new Error("Missing mesh " + child.getAttribute("mesh"));
      const [r, g, b, a] = values(child, "rgba", [0.7, 0.7, 0.7, 1]);
      const mesh = new THREE.Mesh(asset.geometry, new THREE.MeshStandardMaterial({
        color: new THREE.Color(r, g, b), opacity: a, transparent: a < 1,
      }));
      mesh.scale.fromArray(values(asset.node, "scale", [1, 1, 1]));
      mesh.position.fromArray(values(child, "pos", [0, 0, 0]));
      const [qw, qx, qy, qz] = values(child, "quat", [1, 0, 0, 0]);
      mesh.quaternion.set(qx, qy, qz, qw).normalize();
      group.add(mesh);
    }
  }
  for (const world of doc.querySelectorAll("worldbody")) addBody(world, root);
  viewer.scene.add(root);
  const sphere = new THREE.Box3().setFromObject(root).getBoundingSphere(new THREE.Sphere());
  viewer.controls.target.copy(sphere.center);
  viewer.camera.position.copy(sphere.center).addScaledVector(
    new THREE.Vector3(1, 0.5, 1).normalize(), sphere.radius * 3 / Math.min(1, viewer.camera.aspect)
  );
  viewer.controls.update();
  return true;
}
