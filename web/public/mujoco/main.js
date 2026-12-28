
import { configureStudioViewport, bindNativeJointDrag } from "../studioViewport.js";
import * as THREE from "three";

import {
  loadSceneFromURL,
  getPosition,
  getQuaternion,
  toMujocoPos,
  standardNormal,
  stageMjcfSceneToVfs,
  removeAllMujocoRoots,
} from "./mujocoUtils.js";
import { DragStateManager } from "./utils/DragStateManager.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

import load_mujoco from "./modules/mujoco/mujoco.js";

// Load the MuJoCo Module
const mujoco = await load_mujoco();

export class Mujoco {
  constructor() {
    this.mujoco = mujoco;
    this.model = null;
    this.state = null;
    this.simulation = null;

    // Define parameters
    this.params = {
      scene: null,
      paused: true,
      help: false,
      ctrlnoiserate: 0.0,
      ctrlnoisestd: 0.0,
      keyframeNumber: 0,
    };
    this.mujoco_time = 0.0;
    this.bodies = {};
    this.lights = [];
    this.tmpVec = new THREE.Vector3();
    this.tmpQuat = new THREE.Quaternion();

    this.container = document.createElement("div");
    document.body.appendChild(this.container);

    this.scene = new THREE.Scene();
    this.scene.name = "scene";

    this.camera = new THREE.PerspectiveCamera(
      45,
      window.innerWidth / window.innerHeight,
      0.001,
      100
    );
    this.camera.name = "PerspectiveCamera";
    this.camera.position.set(2.0, 1.7, 1.7);
    this.scene.add(this.camera);

    this.scene.background = new THREE.Color(0x141414);
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.7));
    for (const [x, y, z, intensity] of [[5, 5, -5, 1], [-5, -5, -3, 0.4]]) {
      const light = new THREE.DirectionalLight(0xffffff, intensity);
      light.position.set(x, y, z);
      this.scene.add(light);
    }

    // TODO: Might need high-performence powerPreference
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "default",
    });

    // Cap device pixel ratio for performance on high-DPI displays
    const MAX_PIXEL_RATIO = 1.5;
    this.renderer.setPixelRatio(
      Math.min(MAX_PIXEL_RATIO, window.devicePixelRatio)
    );

    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setAnimationLoop(this.render.bind(this));
    this.container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, 0.7, 0);
    this.controls.update();

    window.addEventListener("resize", this.onWindowResize.bind(this));

    this.dragStateManager = new DragStateManager(
      this.scene,
      this.renderer,
      this.camera,
      this.container.parentElement,
      this.controls
    );

    this.dragStateManager.disable();

    this.hoverRaycaster = new THREE.Raycaster();
    this.mousePos = new THREE.Vector2();
    this.originalMaterials = new Map();
    this.hoveredBody = null;
    this.selectedBody = null;
    const address = joint => this.model.jnt_qposadr[Number(joint.path.split("/")[1])];
    this.drag = bindNativeJointDrag({
      controls: this.controls,
      enabled: () => Boolean(this.structure && this.params.paused),
      hover: event => this.setHover(event ? this.pickBody(event) : null),
      pick: event => {
        const body = this.pickBody(event);
        const path = body ? `body/${body.bodyID}` : null;
        return { path, joint: this.structure.joints.find(item => item.body1Path === path) };
      },
      select: path => {
        this.selectPath(path);
        window.parent.postMessage({ type: "NATIVE_SELECT", path }, window.location.origin);
      },
      read: joint => this.state.qpos[address(joint)],
      write: (joint, value) => {
        this.state.qpos[address(joint)] = value;
        this.simulation.forward();
      },
    });
  }

  pickBody(event) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.mousePos.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.mousePos.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    this.hoverRaycaster.setFromCamera(this.mousePos, this.camera);
    const bodies = Object.values(this.bodies).filter(body => body.bodyID > 0 && body.visible);
    const hit = this.hoverRaycaster.intersectObjects(bodies, true).find(({ object }) => object.visible);
    return hit ? this.bodies[hit.object.bodyID] : null;
  }

  setHover(body) {
    if (this.hoveredBody === body) return;
    this.hoveredBody = body;
    this.refreshHighlights();
  }

  selectPath(path) {
    const joint = this.structure?.joints.find(item => item.path === path);
    const bodyPath = joint?.body1Path ?? path;
    this.selectedBody = bodyPath?.startsWith("body/") ? this.bodies[bodyPath.split("/")[1]] : null;
    this.refreshHighlights();
  }

  refreshHighlights() {
    for (const [mesh, original] of this.originalMaterials) {
      for (const material of [mesh.material].flat()) material.dispose();
      mesh.material = original;
    }
    this.originalMaterials.clear();
    for (const body of new Set([this.selectedBody, this.hoveredBody])) {
      if (!body?.visible) continue;
      body.traverse(mesh => {
        if (!mesh.isMesh || !mesh.material || mesh.bodyID !== body.bodyID) return;
        this.originalMaterials.set(mesh, mesh.material);
        const tint = material => {
          const clone = material.clone();
          clone.emissive.setHex(body === this.selectedBody ? 0x23aaff : 0xfbe651);
          clone.emissiveIntensity = 0.8;
          return clone;
        };
        mesh.material = Array.isArray(mesh.material) ? mesh.material.map(tint) : tint(mesh.material);
      });
    }
  }

  updateDragMode() {
    // Switch between joint drag manager (when paused) and physics drag manager (when simulating)
    if (this.params["paused"]) {
      this.dragStateManager.disable();
    } else {
      this.drag.end();
      this.dragStateManager.enable();
    }
  }

  onWindowResize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    const MAX_PIXEL_RATIO = 1.5;
    this.renderer.setPixelRatio(
      Math.min(MAX_PIXEL_RATIO, window.devicePixelRatio)
    );
  }

  render(timeMS) {
    if (!this.model || !this.simulation) {
      // Nothing loaded yet; still render background/empty scene
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
      return;
    }
    this.controls.update();

    if (!this.params["paused"]) {
      // If not paused, simulate the physics
      let timestep = this.model.opt.timestep;
      if (timeMS - this.mujoco_time > 35.0) {
        this.mujoco_time = timeMS;
      }
      while (this.mujoco_time < timeMS) {
        if (this.params["ctrlnoisestd"] > 0.0) {
          let rate = Math.exp(
            -timestep / Math.max(1e-10, this.params["ctrlnoiserate"])
          );
          let scale = this.params["ctrlnoisestd"] * Math.sqrt(1 - rate * rate);
          let currentCtrl = this.simulation.ctrl;
          for (let i = 0; i < currentCtrl.length; i++) {
            currentCtrl[i] = rate * currentCtrl[i] + scale * standardNormal();
            this.params["Actuator " + i] = currentCtrl[i];
          }
        }

        for (let i = 0; i < this.simulation.qfrc_applied.length; i++) {
          this.simulation.qfrc_applied[i] = 0.0;
        }
        let dragged = this.dragStateManager.physicsObject;
        if (dragged && dragged.bodyID) {
          for (let b = 0; b < this.model.nbody; b++) {
            if (this.bodies[b]) {
              getPosition(this.simulation.xpos, b, this.bodies[b].position);
              getQuaternion(
                this.simulation.xquat,
                b,
                this.bodies[b].quaternion
              );
              this.bodies[b].updateWorldMatrix();
            }
          }
          let bodyID = dragged.bodyID;
          this.dragStateManager.update();
          let force = toMujocoPos(
            this.dragStateManager.currentWorld
              .clone()
              .sub(this.dragStateManager.worldHit)
              .multiplyScalar(this.model.body_mass[bodyID] * 250)
          );
          let point = toMujocoPos(this.dragStateManager.worldHit.clone());
          this.simulation.applyForce(
            force.x,
            force.y,
            force.z,
            0,
            0,
            0,
            point.x,
            point.y,
            point.z,
            bodyID
          );
        }

        this.simulation.step();
        this.mujoco_time += timestep * 1000.0;
      }
    } else if (this.params["paused"]) {
      if (!this.drag.active) this.simulation.forward();
    }

    // Update body transforms from current simulation state
    for (let b = 0; b < this.model.nbody; b++) {
      if (this.bodies[b]) {
        getPosition(this.simulation.xpos, b, this.bodies[b].position);
        getQuaternion(this.simulation.xquat, b, this.bodies[b].quaternion);
        this.bodies[b].updateWorldMatrix();
      }
    }

    // Update light transforms.
    for (let l = 0; l < this.model.nlight; l++) {
      if (this.lights[l]) {
        getPosition(this.simulation.light_xpos, l, this.lights[l].position);
        getPosition(this.simulation.light_xdir, l, this.tmpVec);
        this.lights[l].lookAt(this.tmpVec.add(this.lights[l].position));
      }
    }

    // Render the scene
    this.renderer.render(this.scene, this.camera);
  }
}

let viewer = new Mujoco();
window.getCompiledMJCFModel = () => viewer.structure ? viewer.model : null;
window.getLiveQposSnapshot = () => viewer.structure && viewer.state?.qpos ? viewer.state.qpos.slice() : null;
// MJCF has no joint speed attribute. Keep the speed in a named custom numeric,
// separate from actuator control ranges and user-owned joint data.
function velocityKey(id) {
  return `urdfstudio_joint_velocity_${id}`;
}

function serializedModel(model) {
  const path = "/studio-edited.xml";
  if (!mujoco.mj_saveLastXML(path, model)) throw new Error("Could not save MJCF");
  const bytes = mujoco.FS.readFile(path);
  mujoco.FS.unlink(path);
  return new DOMParser().parseFromString(new TextDecoder().decode(bytes), "application/xml");
}

function writeMotionLimits(document, joints, edits) {
  const root = document.documentElement;
  const elements = root.querySelectorAll("worldbody joint, worldbody freejoint");
  for (const joint of joints) {
    const edit = edits[joint.path];
    if (!edit) continue;
    const id = Number(joint.path.split("/")[1]);
    const element = elements[id];
    if (!element || (element.hasAttribute("name") && element.getAttribute("name") !== joint.name)) {
      throw new Error(`Could not match joint ${joint.name} in exported XML`);
    }
    if ("effort" in edit) {
      element.setAttribute("actuatorfrclimited", String(edit.effort != null));
      if (edit.effort == null) element.removeAttribute("actuatorfrcrange");
      else element.setAttribute("actuatorfrcrange", `${-edit.effort} ${edit.effort}`);
    }
    if ("velocity" in edit) {
      const key = velocityKey(id);
      let custom = root.querySelector("custom");
      let numeric = custom?.querySelector(`numeric[name="${key}"]`);
      if (edit.velocity == null) {
        numeric?.remove();
        continue;
      }
      if (!custom) custom = root.appendChild(document.createElement("custom"));
      if (!numeric) numeric = custom.appendChild(document.createElement("numeric"));
      numeric.setAttribute("name", key);
      numeric.setAttribute("data", String(edit.velocity));
    }
  }
  return new XMLSerializer().serializeToString(document);
}

function describeModel(model) {
  const name = (type, id) => mujoco.mj_id2name(model, type, id) || `body_${id}`;
  const links = Array.from({ length: model.nbody }, (_, id) => ({
    path: `body/${id}`, name: !model.names[model.name_bodyadr[id]] ? `body_${id}` : name(mujoco.mjtObj.mjOBJ_BODY.value, id),
    parentPath: id ? `body/${model.body_parentid[id]}` : null, group: "Bodies", typeName: "Body",
  }));
  const joints = [];
  const freeJointNames = {};
  const ballJointNames = {};
  // The WASM boolean array is unbound. The writer exposes the compiled flags.
  const effortFlags = model.jnt_actfrcrange.some(value => value !== 0)
    ? serializedModel(model).querySelectorAll("worldbody joint, worldbody freejoint")
    : null;
  for (let id = 0; id < model.njnt; id++) {
    const type = model.jnt_type[id];
    const path = `joint/${id}`;
    const name = !model.names[model.name_jntadr[id]] ? `joint_${id}` : mujoco.mj_id2name(model, mujoco.mjtObj.mjOBJ_JOINT.value, id);
    if (type === 0 || type === 1) {
      (type === 0 ? freeJointNames : ballJointNames)[path] = name;
      continue;
    }
    if (type !== 2 && type !== 3) continue;
    const body = links[model.jnt_bodyid[id]];
    const joint = {
      path, name,
      parentPath: body.parentPath, body1Path: body.path, group: "Joints", typeName: "Joint",
      jointType: type === 3 ? "revolute" : "prismatic",
      initialValue: model.qpos0[model.jnt_qposadr[id]],
      axis: Array.from(model.jnt_axis.slice(id * 3, id * 3 + 3)),
      pivot: Array.from(model.jnt_pos.slice(id * 3, id * 3 + 3)),
    };
    const accessor = model.jnt(id);
    const limited = accessor.limited;
    if (effortFlags?.[id]?.getAttribute("actuatorfrclimited") === "true") {
      const [lower, upper] = model.jnt_actfrcrange.slice(id * 2, id * 2 + 2);
      if (upper > 0 && upper === -lower) joint.effort = upper;
    }
    const numeric = mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_NUMERIC.value, velocityKey(id));
    if (numeric >= 0 && model.numeric_size[numeric] === 1) {
      const value = model.numeric_data[model.numeric_adr[numeric]];
      if (Number.isFinite(value) && value > 0) joint.velocity = value;
    }
    accessor.delete();
    if (limited) {
      joint.lowerLimit = model.jnt_range[id * 2];
      joint.upperLimit = model.jnt_range[id * 2 + 1];
    }
    joints.push(joint);
  }
  return { joints, links, hierarchy: links, freeJointNames, ballJointNames };
}
// Signal readiness to the parent so it can send initial scene messages safely
window.parent.postMessage({ type: "IFRAME_READY" }, "*");

// Set up message handling for parent-iframe communication
window.addEventListener("message", async (event) => {
  // Received message from parent

  try {
    switch (event.data.type) {
      case "STUDIO_VIEWPORT":
        configureStudioViewport(viewer.scene, viewer.controls, event.data, true);
        break;
      case "MJCF_SAVE_XML": {
        if (!viewer.structure) break;
        const xml = writeMotionLimits(serializedModel(viewer.model), viewer.structure.joints, JSON.parse(viewer.edits));
        const link = document.createElement("a");
        link.download = viewer.sourceName;
        link.href = URL.createObjectURL(new Blob([xml], { type: "application/xml" }));
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        break;
      }
      case "MJCF_SET_JOINT_VALUES": {
        if (!viewer.structure) break;
        if (event.data.edits && viewer.edits !== JSON.stringify(event.data.edits)) {
          const { model, state } = viewer;
          const qpos = state.qpos.slice();
          for (const joint of viewer.structure.joints) {
            const edit = event.data.edits[joint.path];
            if (!edit) continue;
            const id = Number(joint.path.split("/")[1]);
            if (edit.axis) model.jnt_axis.set(edit.axis, id * 3);
            if (edit.pivot) model.jnt_pos.set(edit.pivot, id * 3);
            if ("effort" in edit) {
              const effort = edit.effort ?? 0;
              model.jnt_actfrcrange.set([-effort, effort], id * 2);
            }
            if (edit.lowerLimit !== undefined) {
              model.jnt_range.set([edit.lowerLimit, edit.upperLimit], id * 2);
              const accessor = model.jnt(id);
              accessor.limited = true;
              accessor.delete();
            }
            Object.assign(joint, edit);
          }
          mujoco.mj_setConst(model, state);
          state.qpos.set(qpos);
          viewer.edits = JSON.stringify(event.data.edits);
        }
        for (const joint of viewer.structure.joints) {
          const value = event.data.values[joint.path];
          if (!Number.isFinite(value)) continue;
          const id = Number(joint.path.split("/")[1]);
          viewer.state.qpos[viewer.model.jnt_qposadr[id]] = Math.min(
            joint.upperLimit ?? Infinity, Math.max(joint.lowerLimit ?? -Infinity, value)
          );
        }
        viewer.simulation.forward();
        break;
      }
      case "MJCF_SELECT_PATH":
        viewer.selectPath(event.data.path);
        break;
      case "MJCF_SET_HIDDEN": {
        if (!viewer.structure) break;
        const hidden = new Set(event.data.paths);
        for (const [id, body] of Object.entries(viewer.bodies)) body.visible = !hidden.has(`body/${id}`);
        for (const joint of viewer.structure.joints) {
          if (hidden.has(joint.path)) viewer.bodies[joint.body1Path.split("/")[1]].visible = false;
        }
        viewer.refreshHighlights();
        break;
      }
      case "RESET_POSE":
        if (viewer?.simulation) {
          viewer.simulation.resetData();
          viewer.simulation.forward();
        }
        break;
      case "PAUSE_SIMULATION":
        if (viewer?.params) {
          viewer.params.paused = true;
          viewer.updateDragMode();
        }
        break;
      case "RESUME_SIMULATION":
        if (viewer?.params) {
          viewer.params.paused = false;
          viewer.updateDragMode();
        }
        break;
      case "LOAD_SCENE":
        viewer.drag.end();
        viewer.setHover(null);
        viewer.selectPath(null);
        viewer.structure = null;
        removeAllMujocoRoots(viewer);
        // Stage provided scene content (xml/files) only; no public fetching
        const normalizedRoot = event.data.root;
        await stageMjcfSceneToVfs(normalizedRoot, event.data.files);
        [
          viewer.model,
          viewer.state,
          viewer.simulation,
          viewer.bodies,
          viewer.lights,
        ] = await loadSceneFromURL(mujoco, normalizedRoot, viewer, event.data.files);

        viewer.simulation.resetData();
        viewer.simulation.forward();

        // Default to paused when a scene is loaded
        if (viewer?.params) {
          viewer.params.paused = true;
          viewer.updateDragMode();
        }

        viewer.structure = describeModel(viewer.model);
        viewer.sourceName = normalizedRoot.split("/").pop();
        viewer.edits = "{}";
        window.parent.postMessage({ type: "MJCF_STRUCTURE", structure: viewer.structure }, "*");
        window.parent.postMessage(
          { type: "SCENE_LOADED", sceneName: normalizedRoot },
          "*"
        );
        break;
      default:
        // Unknown message type
        console.warn("Unknown message type:", event.data.type);
    }
  } catch (error) {
    // Log the full error object for better debugging of Emscripten exceptions
    console.error("❌ Error handling message:", error);

    // Notify parent of error with a stringified fallback to capture non-Error throws
    window.parent.postMessage(
      {
        type: "ERROR",
        error: String(error),
      },
      "*"
    );
  }
});
