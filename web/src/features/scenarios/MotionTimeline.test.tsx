/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resolveJointListItemDisplayState } from "@/features/layout/jointListItemDisplayState";
import { useJointStore } from "@/shared/store/useJointStore";
import { MotionTimeline } from "./MotionTimeline";
import { MotionDock } from "./MotionDock";
import { createMotionEngine } from "./useWaypointRecorder";
import { compileMotion } from "./waypointRecording";

const host = document.createElement("div");
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

const modelJoints = [
  { format: "URDF", names: ["base", "fixed", "wrist", "finger", "shoulder", "elbow", "hip"],
    paths: ["base", "joint/fixed", "joint/wrist", "joint/finger", "joint/shoulder", "joint/elbow", "joint/hip"] },
  { format: "MJCF", names: ["base_joint", "fixed_joint", "wrist_joint", "finger_joint", "shoulder_joint", "elbow_joint", "hip_joint"],
    paths: ["world/base", "world/fixed", "world/wrist", "world/finger", "world/shoulder", "world/elbow", "world/hip"] },
  { format: "USD", names: ["baseJoint", "fixedJoint", "wristJoint", "fingerJoint", "shoulderJoint", "elbowJoint", "hipJoint"],
    paths: ["/World/robot/joints/base", "/World/robot/joints/fixed", "/World/robot/joints/wrist",
      "/World/robot/joints/finger", "/World/robot/joints/shoulder", "/World/robot/joints/elbow", "/World/robot/joints/hip"] },
];

it.each(modelJoints)("matches sidebar colors for $format joints", ({ names: jointNames, paths }) => {
  const joints = jointNames.map((name, i) => ({ name, path: paths[i] }));
  const frames = Array.from({ length: 81 }, (_, i) => ({
    time_s: i / 100,
    joints: Object.fromEntries(joints.map(({ path }, j) =>
      [path, j >= 3 && i === 1 ? 0.1 : j === 0 ? i * 1e-12 : 0])),
  }));
  const seek = vi.fn();
  act(() => root.render(<MotionTimeline motion={compileMotion(frames)} joints={joints}
    previewTime={0.4} onSeek={seek} />));
  const lines = [...host.querySelectorAll("polyline")];
  expect(lines).toHaveLength(4);
  lines.forEach((line, i) => {
    const jointName = jointNames[i + 3];
    const state = resolveJointListItemDisplayState({
      jointName, availableJoints: jointNames, angleUnit: "rad", resolvedValue: 0,
    });
    expect(line.parentElement?.getAttribute("aria-label")).toBe(jointName);
    expect(line.getAttribute("stroke")).toBe(state.squareColor);
    expect(line.getAttribute("points")).toContain("1.250,3.00");
    expect(line.getAttribute("points")).toMatch(/100.000,27.00$/);
  });
  host.querySelector<HTMLButtonElement>('[aria-label^="Keyframe 81,"]')!.click();
  expect(seek).toHaveBeenCalledWith(0.8);
});

it("keeps static keys and steps through recorded poses in both directions", () => {
  useJointStore.setState({ jointValues: { shoulder: 0 } });
  const engine = createMotionEngine(useJointStore, `timeline-test-${crypto.randomUUID()}`);
  const context = {
    engine,
    motionJoints: [{ path: "shoulder", name: "shoulder" }],
  };
  act(() => root.render(<><MotionDock context={context} /><MotionDock context={context} /></>));
  const click = (name: string) => act(() => {
    [...host.querySelectorAll("button")].find(button =>
      button.getAttribute("aria-label") === name || button.textContent === name)!.click();
  });
  click("Insert or replace pose key");
  expect(host.querySelectorAll('[aria-label^="Keyframe "]')).toHaveLength(2);
  act(() => engine.seek(1));
  useJointStore.getState().setJointValues({ shoulder: 0.5 });
  click("Insert or replace pose key");
  expect(host.querySelectorAll('[aria-label^="Keyframe "]')).toHaveLength(4);
  click("Previous keyframe");
  expect(useJointStore.getState().jointValues).toMatchObject({ shoulder: 0 });
  click("Next keyframe");
  expect(useJointStore.getState().jointValues).toMatchObject({ shoulder: 0.5 });
  expect(engine.useMotion.getState().motion.frames).toHaveLength(2);
});
