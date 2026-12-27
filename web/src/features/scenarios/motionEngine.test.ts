// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import urdf from "../../../public/demo/robot.urdf?raw";
import { createMotionEngine } from "@/features/scenarios/useWaypointRecorder";
import { buildWaypointsDocument, type RecordedKeyframe } from "@/features/scenarios/waypointRecording";
import { useNativeRobotStructureStore } from "@/features/layout/page/nativeRobotStructure";
import { useJointStore } from "@/shared/store/useJointStore";

const jointIds = [...urdf.matchAll(/<joint\b(?=[^>]*\btype="(?:revolute|continuous|prismatic)")[^>]*\bname="([^"]+)"/g)]
  .map((match) => match[1]);
const [jointA, jointB] = jointIds;

const frames: RecordedKeyframe[] = [
  { time_s: 0, joints: { [jointA]: 0, [jointB]: 10 } },
  { time_s: 1, joints: { [jointA]: 1, [jointB]: 20 }, attach: "box" },
  { time_s: 2, joints: { [jointA]: 2, [jointB]: 30 }, detach: true },
];

function initializeStores() {
  useJointStore.getState().setAvailableJoints(jointIds);
  useJointStore.getState().setJointValues(Object.fromEntries(jointIds.map((id) => [id, 0])));
  const items = jointIds.map((path) => ({
    path, name: path, parentPath: null, group: "demo", typeName: "RevoluteJoint" as const,
    jointType: "revolute" as const,
  }));
  useNativeRobotStructureStore.getState().setStructure({ joints: items, links: [], hierarchy: items });
}

beforeEach(() => {
  sessionStorage.clear();
  initializeStores();
});

describe("createMotionEngine", () => {
  it("inserts keys and merges a replacement at the same time", () => {
    const engine = createMotionEngine(useJointStore, "insert-replace");
    engine.loadKeyframes([{ time_s: 0, joints: { [jointA]: 0 } }]);
    engine.seek(1);
    engine.addKeyframe();
    engine.seek(1);
    useJointStore.getState().setJointValues({ [jointA]: 4, [jointB]: 8 });
    engine.addKeyframe();
    expect(engine.useMotion.getState().motion.frames).toEqual([
      { time_s: 0, joints: { [jointA]: 0 } },
      { time_s: 1, joints: Object.fromEntries(jointIds.map((id) => [id, id === jointA ? 4 : id === jointB ? 8 : 0])) },
    ]);
  });

  it("moves and removes one joint curve without changing other curves", () => {
    const engine = createMotionEngine(useJointStore, "sparse-edit");
    engine.loadKeyframes(frames);
    engine.move(1, 1.5, jointA, 4);
    expect(engine.useMotion.getState().motion.frames).toEqual([
      { time_s: 0, joints: { [jointA]: 0, [jointB]: 10 } },
      { time_s: 1, joints: { [jointB]: 20 }, attach: "box" },
      { time_s: 1.5, joints: { [jointA]: 4 } },
      { time_s: 2, joints: { [jointA]: 2, [jointB]: 30 }, detach: true },
    ]);
    engine.remove(1, jointB);
    expect(engine.useMotion.getState().motion.frames[1]).toEqual({ time_s: 1, joints: {}, attach: "box" });
    expect(engine.useMotion.getState().motion.curves.get(jointA)?.keys.map((key) => key.time_s)).toEqual([0, 1.5, 2]);
  });

  it("undoes and redoes edits while previewing the restored pose", () => {
    const engine = createMotionEngine(useJointStore, "history");
    engine.loadKeyframes(frames);
    engine.seek(1);
    engine.move(1, 1.5, jointA, 4);
    engine.undo();
    expect(engine.useMotion.getState().motion.frames).toEqual(frames);
    expect(useJointStore.getState().jointValues[jointA]).toBeCloseTo(1);
    engine.redo();
    expect(engine.useMotion.getState().motion.frames[2].time_s).toBe(1.5);
    expect(useJointStore.getState().jointValues[jointA]).toBe(4);
  });

  it("shares one timeline session across engines and isolates identities", () => {
    const first = createMotionEngine(useNativeRobotStructureStore, "shared");
    first.loadKeyframes(frames);
    first.move(1, 0.5, jointA, 0.5);
    const recovered = createMotionEngine(useNativeRobotStructureStore, "shared");
    expect(recovered.useMotion.getState().time).toBe(0.5);
    expect(recovered.useMotion.getState().motion.frames[1].time_s).toBe(0.5);
    const other = createMotionEngine(useNativeRobotStructureStore, "isolated");
    expect(other.useMotion.getState().motion.frames).toEqual([]);
    expect(useNativeRobotStructureStore.getState().jointValues[jointA]).toBeCloseTo(0.5);
  });

  it("exports dense waypoint poses from sparse curves", () => {
    const engine = createMotionEngine(useJointStore, "dense-export");
    engine.loadKeyframes([
      { time_s: 0, joints: { [jointA]: 0 } },
      { time_s: 1, joints: { [jointB]: 10 }, attach: "box" },
    ]);
    expect(buildWaypointsDocument(engine.useMotion.getState().motion.frames).waypoints).toEqual([
      { time_s: 0, joints: { [jointA]: 0, [jointB]: 10 } },
      { time_s: 1, joints: { [jointA]: 0, [jointB]: 10 }, attach: "box" },
    ]);
  });
});
