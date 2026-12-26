import * as THREE from "three";
import { resolveVisualMaterial } from "./urdfCore";
import { MATERIAL_APPLY_PARAMS } from "./materialApplyParams";
import { materialHasTextureMaps } from "./meshSceneTemplate";
import {
  resolveSyntheticVisualRgba,
  type ParsedRgba,
} from "./materialPolicy";

const MATERIAL_PARAMS = MATERIAL_APPLY_PARAMS;
const DEFAULT_ALPHA = MATERIAL_PARAMS.defaultAlpha;
const disposeMaterial = (material: THREE.Material) => {
  Object.values(material).forEach((value) => {
    if ((value as THREE.Texture)?.isTexture) {
      (value as THREE.Texture).dispose();
    }
  });
  material.dispose();
};

const applyMaterialRecursively = (
  root: THREE.Object3D,
  material: THREE.Material | THREE.Material[],
  key?: string
) => {
  root.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    if (key && mesh.userData.urdfMaterialKey === key) {
      return;
    }

    const previous = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    // A flat URDF color cannot reproduce the embedded maps on a textured visual.
    if (previous.some(materialHasTextureMaps)) return;
    previous.forEach((entry) => {
      if (entry) {
        disposeMaterial(entry);
      }
    });

    mesh.material = Array.isArray(material)
      ? material.map((mat) => mat.clone())
      : material.clone();
    if (key) {
      mesh.userData.urdfMaterialKey = key;
    }
  });
};

const createPhongMaterialFromRgba = (rgba: ParsedRgba): THREE.MeshPhongMaterial => {
  const [r, g, b, alpha] = rgba;
  const material = new THREE.MeshPhongMaterial();
  material.color.setRGB(r, g, b);
  material.opacity = alpha;
  material.transparent = alpha < DEFAULT_ALPHA;
  material.depthWrite = alpha >= DEFAULT_ALPHA;
  return material;
};

export const applyUrdfVisualMaterials = (root: THREE.Object3D) => {
  root.traverse((obj) => {
    const urdfNode = (obj as { urdfNode?: Element }).urdfNode;
    if (!urdfNode || urdfNode.nodeName.toLowerCase() !== "visual") {
      return;
    }

    const { rgba, texture } = resolveVisualMaterial(urdfNode);
    const filename = urdfNode.querySelector("geometry > mesh")?.getAttribute("filename")?.trim() ?? "";
    // Keep authored mesh finishes when the URDF has no overriding color.
    if (!rgba && (texture || /\.(dae|obj|glb|gltf|fbx)(?:[?#].*)?$/i.test(filename))) return;
    const material = createPhongMaterialFromRgba(rgba ?? resolveSyntheticVisualRgba(urdfNode));

    const key = `rgba:${material.color.r.toFixed(4)}:${material.color.g.toFixed(4)}:${material.color.b.toFixed(4)}:${material.opacity.toFixed(4)}`;
    applyMaterialRecursively(obj, material, key);
    material.dispose();
  });
};
