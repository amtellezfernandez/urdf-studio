import * as THREE from "three";
import { createJointDrag } from "./jointMotion.js";

export function jointHistoryCommand(event) {
  if (event.defaultPrevented || event.repeat || event.altKey || !(event.ctrlKey || event.metaKey)) return;
  const key = event.key.toLowerCase();
  if (key === "z") return event.shiftKey ? "redo" : "undo";
  if (key === "y") return "redo";
}

// Measure from the initial press so the result is independent of pointer event frequency.
export function jointDragValue(start, clientY, height, wheelOffset = 0) {
  const { lower, upper, angle, y } = start;
  const range = Number.isFinite(lower) && Number.isFinite(upper) ? upper - lower : 4 * Math.PI;
  const value = angle + (y - clientY + wheelOffset) * range / Math.max(1, height);
  return Math.min(upper, Math.max(lower, value));
}

// A native joint gesture owns the pointer until release. Empty space remains available to orbit.
export function bindNativeJointDrag({ controls, pick, select, read, write, enabled = () => true, hover }) {
  const canvas = controls.domElement;
  let press = null;
  const post = (type, payload = {}) => window.parent.postMessage({ type, ...payload }, window.location.origin);
  const end = () => {
    if (press?.joint) {
      press.motion.stop();
      controls.enabled = true;
      const { joint, angle } = press;
      const after = read(joint);
      if (after !== angle) post("NATIVE_DRAG_END", { path: joint.path, before: angle, after });
    }
    press = null;
  };
  window.addEventListener("keydown", event => {
    const command = jointHistoryCommand(event);
    if (!command || press || !enabled()) return;
    event.preventDefault();
    post("NATIVE_DRAG_HISTORY", { command });
  });
  canvas.addEventListener("pointerdown", event => {
    if (event.button !== 0 || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey ||
        !enabled() || press) return;
    const { path, joint } = pick(event);
    press = { x: event.clientX, y: event.clientY, id: event.pointerId, path, joint };
    if (!joint) return;
    Object.assign(press, {
      angle: read(joint),
      lower: joint.lowerLimit ?? -Infinity,
      upper: joint.upperLimit ?? Infinity,
    });
    press.motion = createJointDrag(press.angle, joint.velocity, value => {
      write(joint, value);
      post("NATIVE_JOINT_CHANGE", { path: joint.path, value });
    });
    controls.enabled = false;
    canvas.setPointerCapture(event.pointerId);
    select(joint.path);
  }, true);
  canvas.addEventListener("pointermove", event => {
    if (!event.buttons) hover?.(event);
    if (!press?.joint || press.id !== event.pointerId) return;
    press.motion.move(jointDragValue(press, event.clientY, canvas.clientHeight));
  });
  canvas.addEventListener("pointerleave", () => hover?.(null));
  canvas.addEventListener("pointerup", event => {
    if (!press || press.id !== event.pointerId) return;
    const { path, joint, x, y } = press;
    end();
    if (!joint && Math.hypot(event.clientX - x, event.clientY - y) <= 4) select(path);
  }, true);
  const cancel = event => {
    if (press?.id === event.pointerId) end();
  };
  canvas.addEventListener("pointercancel", cancel);
  canvas.addEventListener("lostpointercapture", cancel);
  return { end, get active() { return Boolean(press?.joint); } };
}

export function bindStudioOrbit(controls) {
  const { domElement, mouseButtons } = controls;
  const syncButtons = event => {
    // OrbitControls already swaps rotation and pan for Ctrl, Meta and Shift.
    const modifier = event.ctrlKey || event.metaKey || event.shiftKey;
    mouseButtons.LEFT = event.altKey && !modifier ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
    mouseButtons.RIGHT = modifier ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN;
    mouseButtons.MIDDLE = event.shiftKey ? THREE.MOUSE.PAN : THREE.MOUSE.DOLLY;
  };
  domElement.addEventListener("pointerdown", syncButtons, true);
  return () => domElement.removeEventListener("pointerdown", syncButtons, true);
}

export function disposeStudioBackground(root) {
  root.traverse(item => {
    item.geometry?.dispose();
    item.material?.dispose();
  });
}

export function configureStudioViewport(scene, controls, settings, yUp = false) {
  Object.assign(controls, settings.orbit);
  const previous = scene.getObjectByName("Studio viewport");
  if (previous) {
    disposeStudioBackground(previous);
    scene.remove(previous);
  } else {
    bindStudioOrbit(controls);
  }
  scene.add(createStudioBackground(scene, settings, yUp));
}

export function createStudioBackground(scene, settings, yUp = false) {
  scene.background = new THREE.Color(settings.background);
  const { grid, floor, gpuMode, axes } = settings;
  const low = gpuMode === "low";
  const root = new THREE.Group();
  root.name = "Studio viewport";
  if (yUp) root.rotation.x = -Math.PI / 2;

  const span = low ? grid.lowSpanMeters : grid.highSpanMeters;
  const helper = new THREE.Mesh(new THREE.PlaneGeometry(span, span), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: {
      spacing: { value: grid.spacingMeters },
      alpha: { value: low ? grid.lowOpacity : grid.highOpacity },
      lineColor: { value: new THREE.Color(grid.minorLineColor) },
    },
    vertexShader: `
      varying vec2 worldXY;
      void main() {
        worldXY = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }
    `,
    fragmentShader: `
      varying vec2 worldXY;
      uniform float spacing, alpha;
      uniform vec3 lineColor;
      void main() {
        vec2 cell = worldXY / spacing;
        vec2 width = max(fwidth(cell), vec2(0.00001));
        vec2 distance = abs(fract(cell + 0.5) - 0.5) / width;
        float line = 1.0 - smoothstep(0.0, 1.0, min(distance.x, distance.y));
        float fade = 1.0 - smoothstep(0.15, 0.6, max(width.x, width.y));
        gl_FragColor = vec4(lineColor, alpha * line * fade);
        #include <${THREE.REVISION === "150" ? "encodings_fragment" : "colorspace_fragment"}>
      }
    `,
  }));
  helper.name = "URDF Studio Grid";
  helper.renderOrder = grid.renderOrder;
  helper.position.z = grid.planeZMeters;
  root.add(helper);

  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(floor.sizeMeters, floor.sizeMeters),
    new THREE.ShadowMaterial({
      opacity: floor.opacity, side: THREE.DoubleSide, transparent: true, depthWrite: false,
    })
  );
  plane.position.fromArray(floor.position);
  plane.rotation.set(...floor.rotationRad);
  plane.receiveShadow = !low;
  plane.renderOrder = floor.renderOrder;
  root.add(plane);

  const guides = new THREE.Group();
  guides.name = "URDF Studio Axes";
  for (const { color, direction } of axes) {
    const point = distance => new THREE.Vector3().fromArray(direction).multiplyScalar(distance);
    guides.add(new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([point(0), point(settings.axisLength)]),
      new THREE.LineBasicMaterial({ color })
    ));
    guides.add(new THREE.Points(
      new THREE.BufferGeometry().setFromPoints(settings.dots.map(point)),
      new THREE.PointsMaterial({ color, size: settings.dotSize })
    ));
  }
  root.add(guides);
  return root;
}
