import { resolveMjcfDependencies } from "./resolveMjcfDependencies.js";
import * as THREE from "three";

export async function loadSceneFromURL(mujoco, filename, parent, files) {
  parent.simulation?.free();
  parent.simulation = parent.model = parent.state = null;
  const vfs = new mujoco.MjVFS();
  try {
    for (const { path, buffer } of files) vfs.addBuffer(path, new Uint8Array(buffer));
    parent.model = mujoco.MjModel.from_xml_path(filename, vfs);
  } finally {
    vfs.delete();
  }
  const model = parent.model;
  const state = parent.state = new mujoco.MjData(model);
  const simulation = parent.simulation = {
    get qpos() { return state.qpos; },
    get ctrl() { return state.ctrl; },
    get qfrc_applied() { return state.qfrc_applied; },
    get xpos() { return state.xpos; },
    get xquat() { return state.xquat; },
    get light_xpos() { return state.light_xpos; },
    get light_xdir() { return state.light_xdir; },
    forward: () => mujoco.mj_forward(model, state),
    step: () => mujoco.mj_step(model, state),
    resetData: () => mujoco.mj_resetData(model, state),
    applyForce: (x, y, z, tx, ty, tz, px, py, pz, body) =>
      mujoco.mj_applyFT(model, state, [x, y, z], [tx, ty, tz], [px, py, pz], body, state.qfrc_applied),
    free() { state.delete(); model.delete(); },
  };
  simulation.forward();
  const bodyName = id => !model.names[model.name_bodyadr[id]] ? `body_${id}` : mujoco.mj_id2name(model, mujoco.mjtObj.mjOBJ_BODY.value, id) || `body_${id}`;

  // Create the root object.
  let mujocoRoot = new THREE.Group();
  mujocoRoot.name = "MuJoCo Root";
  parent.scene.add(mujocoRoot);

  /** @type {Object.<number, THREE.Group>} */
  let bodies = {};
  /** @type {Object.<number, THREE.BufferGeometry>} */
  let meshes = {};
  /** @type {THREE.Light[]} */
  let lights = [];

  // Default material definition.
  let material = new THREE.MeshPhysicalMaterial();
  material.color = new THREE.Color(1, 1, 1);

  // Loop through the MuJoCo geoms and recreate them in three.js.
  for (let g = 0; g < model.ngeom; g++) {
    // Only visualize geom groups up to 2 (same default behavior as simulate).
    if (!(model.geom_group[g] < 3)) {
      continue;
    }

    // Get the body ID and type of the geom.
    let b = model.geom_bodyid[g];
    let type = model.geom_type[g];
    let size = [
      model.geom_size[g * 3 + 0],
      model.geom_size[g * 3 + 1],
      model.geom_size[g * 3 + 2],
    ];

    // Create the body if it doesn't exist.
    if (!(b in bodies)) {
      bodies[b] = new THREE.Group();

      bodies[b].name = bodyName(b);
      bodies[b].bodyID = b;
      bodies[b].has_custom_mesh = false;
    }

    // Set the default geometry. In MuJoCo, this is a sphere.
    let geometry = new THREE.SphereGeometry(size[0] * 0.5);
    if (type == mujoco.mjtGeom.mjGEOM_PLANE.value) {
      // Special handling for plane later.
    } else if (type == mujoco.mjtGeom.mjGEOM_HFIELD.value) {
      // TODO: Implement this.
    } else if (type == mujoco.mjtGeom.mjGEOM_SPHERE.value) {
      geometry = new THREE.SphereGeometry(size[0]);
    } else if (type == mujoco.mjtGeom.mjGEOM_CAPSULE.value) {
      geometry = new THREE.CapsuleGeometry(size[0], size[1] * 2.0, 20, 20);
    } else if (type == mujoco.mjtGeom.mjGEOM_ELLIPSOID.value) {
      geometry = new THREE.SphereGeometry(1); // Stretch this below
    } else if (type == mujoco.mjtGeom.mjGEOM_CYLINDER.value) {
      geometry = new THREE.CylinderGeometry(size[0], size[0], size[1] * 2.0);
    } else if (type == mujoco.mjtGeom.mjGEOM_BOX.value) {
      geometry = new THREE.BoxGeometry(
        size[0] * 2.0,
        size[2] * 2.0,
        size[1] * 2.0
      );
    } else if (type == mujoco.mjtGeom.mjGEOM_MESH.value) {
      let meshID = model.geom_dataid[g];

      if (!(meshID in meshes)) {
        geometry = new THREE.BufferGeometry(); // TODO: Populate the Buffer Geometry with Generic Mesh Data

        let vertex_buffer = model.mesh_vert.slice(
          model.mesh_vertadr[meshID] * 3,
          (model.mesh_vertadr[meshID] + model.mesh_vertnum[meshID]) * 3
        );
        for (let v = 0; v < vertex_buffer.length; v += 3) {
          //vertex_buffer[v + 0] =  vertex_buffer[v + 0];
          let temp = vertex_buffer[v + 1];
          vertex_buffer[v + 1] = vertex_buffer[v + 2];
          vertex_buffer[v + 2] = -temp;
        }

        let normal_buffer = model.mesh_normal.slice(
          model.mesh_vertadr[meshID] * 3,
          (model.mesh_vertadr[meshID] + model.mesh_vertnum[meshID]) * 3
        );
        for (let v = 0; v < normal_buffer.length; v += 3) {
          //normal_buffer[v + 0] =  normal_buffer[v + 0];
          let temp = normal_buffer[v + 1];
          normal_buffer[v + 1] = normal_buffer[v + 2];
          normal_buffer[v + 2] = -temp;
        }

        let uv_buffer = model.mesh_texcoord.subarray(
          model.mesh_texcoordadr[meshID] * 2,
          (model.mesh_texcoordadr[meshID] + model.mesh_vertnum[meshID]) * 2
        );
        let triangle_buffer = model.mesh_face.subarray(
          model.mesh_faceadr[meshID] * 3,
          (model.mesh_faceadr[meshID] + model.mesh_facenum[meshID]) * 3
        );
        geometry.setAttribute(
          "position",
          new THREE.BufferAttribute(vertex_buffer, 3)
        );
        geometry.setAttribute(
          "normal",
          new THREE.BufferAttribute(normal_buffer, 3)
        );
        if (model.mesh_texcoordadr[meshID] >= 0) geometry.setAttribute("uv", new THREE.BufferAttribute(uv_buffer, 2));
        geometry.userData.mjcfMesh = mujoco.mj_id2name(model, mujoco.mjtObj.mjOBJ_MESH.value, meshID) || meshID;
        geometry.setIndex(Array.from(triangle_buffer));
        meshes[meshID] = geometry;
      } else {
        geometry = meshes[meshID];
      }

      bodies[b].has_custom_mesh = true;
    }
    // Done with geometry creation.

    // Set the Material Properties of incoming bodies
    let texture = undefined;
    let color = [
      model.geom_rgba[g * 4 + 0],
      model.geom_rgba[g * 4 + 1],
      model.geom_rgba[g * 4 + 2],
      model.geom_rgba[g * 4 + 3],
    ];
    if (model.geom_matid[g] != -1) {
      let matId = model.geom_matid[g];
      color = [
        model.mat_rgba[matId * 4 + 0],
        model.mat_rgba[matId * 4 + 1],
        model.mat_rgba[matId * 4 + 2],
        model.mat_rgba[matId * 4 + 3],
      ];

      // Construct Texture from model.tex_data
      texture = undefined;
      let texId = model.mat_texid[matId * mujoco.mjtTextureRole.mjNTEXROLE.value + mujoco.mjtTextureRole.mjTEXROLE_RGB.value];
      if (texId != -1) {
        let width = model.tex_width[texId];
        let height = model.tex_height[texId];
        let offset = Number(model.tex_adr[texId]);
        let rgbArray = model.tex_data;
        const channels = model.tex_nchannel[texId];
        let rgbaArray = new Uint8Array(width * height * 4);
        for (let p = 0; p < width * height; p++) {
          rgbaArray[p * 4 + 0] = rgbArray[offset + (p * channels + 0)];
          rgbaArray[p * 4 + 1] = rgbArray[offset + (p * channels + 1)];
          rgbaArray[p * 4 + 2] = rgbArray[offset + (p * channels + 2)];
          rgbaArray[p * 4 + 3] = channels === 4 ? rgbArray[offset + p * channels + 3] : 255;
        }
        texture = new THREE.DataTexture(
          rgbaArray,
          width,
          height,
          THREE.RGBAFormat,
          THREE.UnsignedByteType
        );
        if (texId == 2) {
          texture.repeat = new THREE.Vector2(50, 50);
          texture.wrapS = THREE.RepeatWrapping;
          texture.wrapT = THREE.RepeatWrapping;
        } else {
          texture.repeat = new THREE.Vector2(1, 1);
          texture.wrapS = THREE.RepeatWrapping;
          texture.wrapT = THREE.RepeatWrapping;
        }

        texture.needsUpdate = true;
      }
    }

    if (
      material.color.r != color[0] ||
      material.color.g != color[1] ||
      material.color.b != color[2] ||
      material.opacity != color[3] ||
      material.map != texture
    ) {
      const materialProps = {
        color: new THREE.Color(color[0], color[1], color[2]),
        transparent: color[3] < 1.0,
        opacity: color[3],
        ...(texture !== undefined ? { map: texture } : {}),
      };

      // Only add material properties if they exist
      if (model.geom_matid[g] != -1) {
        materialProps.specularIntensity =
          model.mat_specular[model.geom_matid[g]] * 0.5;
        materialProps.reflectivity = model.mat_reflectance[model.geom_matid[g]];
        materialProps.roughness =
          1.0 - model.mat_shininess[model.geom_matid[g]];
        materialProps.metalness = 0.1;
      }

      material = new THREE.MeshPhysicalMaterial(materialProps);
    }

    let mesh = new THREE.Mesh(geometry, material);

    mesh.castShadow = g == 0 ? false : true;
    mesh.receiveShadow = type != 7;
    mesh.bodyID = b;
    bodies[b].add(mesh);
    getPosition(model.geom_pos, g, mesh.position);
    if (type != 0) {
      getQuaternion(model.geom_quat, g, mesh.quaternion);
    }
    if (type == 4) {
      mesh.scale.set(size[0], size[2], size[1]);
    } // Stretch the Ellipsoid
  }

  // Parse tendons.
  let tendonMat = new THREE.MeshPhongMaterial();
  tendonMat.color = new THREE.Color(0.8, 0.3, 0.3);
  mujocoRoot.cylinders = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(1, 1, 1),
    tendonMat,
    1023
  );
  mujocoRoot.cylinders.receiveShadow = true;
  mujocoRoot.cylinders.castShadow = true;
  mujocoRoot.cylinders.count = 0; // Hide by default
  mujocoRoot.add(mujocoRoot.cylinders);
  mujocoRoot.spheres = new THREE.InstancedMesh(
    new THREE.SphereGeometry(1, 10, 10),
    tendonMat,
    1023
  );
  mujocoRoot.spheres.receiveShadow = true;
  mujocoRoot.spheres.castShadow = true;
  mujocoRoot.spheres.count = 0; // Hide by default
  mujocoRoot.add(mujocoRoot.spheres);

  // Parse lights.
  for (let l = 0; l < model.nlight; l++) {
    let light = new THREE.SpotLight();
    if (model.light_type[l] === mujoco.mjtLightType.mjLIGHT_DIRECTIONAL.value) {
      light = new THREE.DirectionalLight();
    } else {
      light = new THREE.SpotLight();
    }
    light.decay = model.light_attenuation[l] * 100;
    light.penumbra = 0.5;
    light.castShadow = true; // default false

    light.shadow.mapSize.width = 1024; // default
    light.shadow.mapSize.height = 1024; // default
    light.shadow.camera.near = 1; // default
    light.shadow.camera.far = 10; // default
    //bodies[model.light_bodyid()].add(light);
    if (bodies[0]) {
      bodies[0].add(light);
    } else {
      mujocoRoot.add(light);
    }
    lights.push(light);
  }
  if (model.nlight == 0) {
    let light = new THREE.DirectionalLight();
    mujocoRoot.add(light);
  }

  for (let b = 0; b < model.nbody; b++) {
    // Ensure a THREE.Group exists for every body index before attaching
    if (!bodies[b]) {
      bodies[b] = new THREE.Group();
      bodies[b].name = bodyName(b);
      bodies[b].bodyID = b;
      bodies[b].has_custom_mesh = false;
    }

    // Attach all bodies directly under the root. We update with world transforms,
    // so nesting would double-apply transforms and scramble the initial pose.
    mujocoRoot.add(bodies[b]);
  }

  parent.mujocoRoot = mujocoRoot;

  return [model, state, simulation, bodies, lights];
}

export async function stageMjcfSceneToVfs(path, files) {
  const entries = new Map(files.map(file => [file.path, file.buffer]));
  await resolveMjcfDependencies(path,
    key => entries.has(key) ? new TextDecoder().decode(entries.get(key)) : null,
    key => entries.has(key)
  );
}

/** Access the vector at index, swizzle for three.js, and apply to the target THREE.Vector3
 * @param {Float32Array|Float64Array} buffer
 * @param {number} index
 * @param {THREE.Vector3} target */
export function getPosition(buffer, index, target, swizzle = true) {
  if (swizzle) {
    return target.set(
      buffer[index * 3 + 0],
      buffer[index * 3 + 2],
      -buffer[index * 3 + 1]
    );
  } else {
    return target.set(
      buffer[index * 3 + 0],
      buffer[index * 3 + 1],
      buffer[index * 3 + 2]
    );
  }
}

/** Access the quaternion at index, swizzle for three.js, and apply to the target THREE.Quaternion
 * @param {Float32Array|Float64Array} buffer
 * @param {number} index
 * @param {THREE.Quaternion} target */
export function getQuaternion(buffer, index, target, swizzle = true) {
  if (swizzle) {
    return target.set(
      -buffer[index * 4 + 1],
      -buffer[index * 4 + 3],
      buffer[index * 4 + 2],
      -buffer[index * 4 + 0]
    );
  } else {
    return target.set(
      buffer[index * 4 + 0],
      buffer[index * 4 + 1],
      buffer[index * 4 + 2],
      buffer[index * 4 + 3]
    );
  }
}

/** Converts this Vector3's Handedness to MuJoCo's Coordinate Handedness
 * @param {THREE.Vector3} target */
export function toMujocoPos(target) {
  return target.set(target.x, -target.z, target.y);
}

/** Standard normal random number generator using Box-Muller transform */
export function standardNormal() {
  return (
    Math.sqrt(-2.0 * Math.log(Math.random())) *
    Math.cos(2.0 * Math.PI * Math.random())
  );
}

export function removeAllMujocoRoots(viewer) {
  try {
    let root;
    while ((root = viewer.scene.getObjectByName("MuJoCo Root"))) {
      viewer.scene.remove(root);
    }
  } catch (e) {
    console.warn("Failed to clear MuJoCo roots", e);
  }
}
