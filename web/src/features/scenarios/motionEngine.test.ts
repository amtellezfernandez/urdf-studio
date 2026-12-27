// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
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
  useJointStore.getState().setPoseJoints([]);
  useJointStore.getState().setJointValues(Object.fromEntries(jointIds.map((id) => [id, 0])));
  const items = jointIds.map((path) => ({
    path, name: path, parentPath: null, group: "demo", typeName: "RevoluteJoint" as const,
    jointType: "revolute" as const, axis: [0, 0, 1] as [number, number, number],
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

  it("recovers sparse shoulder retime history and evaluates undo and redo poses", () => {
    const identity = "recovered-sparse-retime-history";
    const first = createMotionEngine(useJointStore, identity);
    first.loadKeyframes(frames);
    first.seek(1);
    first.move(1, 1.4, jointA, 1);

    const editedFrames = first.useMotion.getState().motion.frames;
    const elbowKeys = first.useMotion.getState().motion.curves.get(jointB)?.keys;
    expect(editedFrames.map((frame) => frame.time_s)).toEqual([0, 1, 1.4, 2]);
    expect(elbowKeys).toEqual([
      { time_s: 0, value: 10 },
      { time_s: 1, value: 20 },
      { time_s: 2, value: 30 },
    ]);

    const recovered = createMotionEngine(useJointStore, identity);
    expect(recovered.useMotion.getState().canUndo).toBe(true);
    recovered.undo();
    expect(recovered.useMotion.getState().motion.frames).toEqual(frames);
    expect(recovered.useMotion.getState().canRedo).toBe(true);
    expect(recovered.useMotion.getState().motion.curves.get(jointB)?.keys).toEqual(elbowKeys);
    expect(recovered.useMotion.getState().motion.evaluate(recovered.useMotion.getState().time)).toMatchObject({
      [jointA]: 1,
      [jointB]: 20,
    });
    expect(useJointStore.getState().jointValues[jointA]).toBeCloseTo(1);
    expect(useJointStore.getState().jointValues[jointB]).toBeCloseTo(20);

    const recoveredFuture = createMotionEngine(useJointStore, identity);
    expect(recoveredFuture.useMotion.getState().canRedo).toBe(true);
    recoveredFuture.redo();
    expect(recoveredFuture.useMotion.getState().motion.frames).toEqual(editedFrames);
    expect(recoveredFuture.useMotion.getState().motion.curves.get(jointB)?.keys).toEqual(elbowKeys);
    expect(recoveredFuture.useMotion.getState().time).toBe(1.4);
    expect(recoveredFuture.useMotion.getState().motion.evaluate(1.4)).toMatchObject({
      [jointA]: 1,
      [jointB]: 24,
    });
    expect(useJointStore.getState().jointValues[jointA]).toBeCloseTo(1);
    expect(useJointStore.getState().jointValues[jointB]).toBeCloseTo(24);
  });

  it("persists redo after undo-to-empty, clears it on a branch, and opens old sessions", () => {
    const identity = "recovered-empty-branch-history";
    const first = createMotionEngine(useJointStore, identity);
    first.addKeyframe();
    const keyedFrames = first.useMotion.getState().motion.frames;

    const recovered = createMotionEngine(useJointStore, identity);
    expect(recovered.useMotion.getState().canUndo).toBe(true);
    recovered.undo();
    expect(recovered.useMotion.getState().motion.frames).toEqual([]);
    expect(recovered.useMotion.getState().canRedo).toBe(true);

    const recoveredFuture = createMotionEngine(useJointStore, identity);
    expect(recoveredFuture.useMotion.getState().motion.frames).toEqual([]);
    expect(recoveredFuture.useMotion.getState().canRedo).toBe(true);
    recoveredFuture.redo();
    expect(recoveredFuture.useMotion.getState().motion.frames).toEqual(keyedFrames);

    recoveredFuture.undo();
    expect(recoveredFuture.useMotion.getState().motion.frames).toEqual([]);
    expect(recoveredFuture.useMotion.getState().canRedo).toBe(true);
    recoveredFuture.seek(0.5);
    useJointStore.getState().setJointValues({ [jointA]: 7, [jointB]: 8 });
    recoveredFuture.addKeyframe();
    const branchedFrames = recoveredFuture.useMotion.getState().motion.frames;
    expect(branchedFrames).toEqual([{ time_s: 0.5, joints: { [jointA]: 7, [jointB]: 8 } }]);
    expect(recoveredFuture.useMotion.getState().canRedo).toBe(false);

    const recoveredBranch = createMotionEngine(useJointStore, identity);
    expect(recoveredBranch.useMotion.getState().motion.frames).toEqual(branchedFrames);
    expect(recoveredBranch.useMotion.getState().canRedo).toBe(false);
    recoveredBranch.redo();
    expect(recoveredBranch.useMotion.getState().motion.frames).toEqual(branchedFrames);

    const legacyIdentity = "legacy-session-format";
    sessionStorage.setItem(`studio-motion-v1:${legacyIdentity}`, JSON.stringify({ frames, time: 1 }));
    const legacy = createMotionEngine(useJointStore, legacyIdentity);
    expect(legacy.useMotion.getState().motion.frames).toEqual(frames);
    expect(legacy.useMotion.getState().time).toBe(1);
    expect(legacy.useMotion.getState().autoKey).toBe(false);
  });

  it.each(["URDF", "native"] as const)("keeps %s recorded keys intact while seek, play, undo, redo, and reload apply edited bounds", (kind) => {
    const identity = `motion-edited-limits-${kind}`;
    const robot = kind === "URDF" ? useJointStore : useNativeRobotStructureStore;
    const originalFrames: RecordedKeyframe[] = [
      { time_s: 0, joints: { [jointA]: -2 } },
      { time_s: 2, joints: { [jointA]: 2 } },
    ];
    robot.getState().setJointValues({ ...robot.getState().jointValues, [jointB]: 10 });
    const engine = createMotionEngine(robot, identity);
    engine.loadKeyframes(originalFrames);
    if (kind === "URDF") {
      useJointStore.getState().setPoseJoints(jointIds.map((id) => ({
        id,
        type: "revolute" as const,
        ...(id === jointA ? { lower: -0.25, upper: 0.25 } : {}),
      })));
    } else {
      useNativeRobotStructureStore.getState().editJoint(jointA, {
        lowerLimit: -0.25,
        upperLimit: 0.25,
      });
    }
    const untouchedJointTimestamp = kind === "URDF"
      ? useJointStore.getState().jointUpdateTimes[jointB]
      : undefined;
    engine.toggleAuto();

    let clock = 1000;
    const now = vi.spyOn(performance, "now").mockImplementation(() => clock);
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
    engine.seek(0);
    expect(robot.getState().jointValues[jointA]).toBe(-0.25);
    expect(robot.getState().jointValues[jointB]).toBe(10);
    if (kind === "URDF") {
      expect(useJointStore.getState().jointUpdateTimes[jointB]).toBe(untouchedJointTimestamp);
    }
    expect(engine.useMotion.getState().motion.frames).toEqual(originalFrames);
    engine.seek(2);
    expect(robot.getState().jointValues[jointA]).toBe(0.25);
    engine.replay();
    expect(engine.useMotion.getState().mode).toBe("play");
    expect(robot.getState().jointValues[jointA]).toBe(-0.25);
    clock += 500;
    vi.advanceTimersByTime(40);
    expect(engine.useMotion.getState().time).toBe(0.5);
    expect(robot.getState().jointValues[jointA]).toBe(-0.25);
    expect(engine.useMotion.getState().motion.frames).toEqual(originalFrames);
    engine.stop();

    engine.move(1, 1.5, jointA, 2);
    const editedFrames = engine.useMotion.getState().motion.frames;
    expect(editedFrames[1].joints[jointA]).toBe(2);
    expect(robot.getState().jointValues[jointA]).toBe(0.25);
    engine.undo();
    expect(engine.useMotion.getState().motion.frames).toEqual(originalFrames);
    expect(robot.getState().jointValues[jointA]).toBe(-0.25);
    engine.redo();
    expect(engine.useMotion.getState().motion.frames).toEqual(editedFrames);
    expect(robot.getState().jointValues[jointA]).toBe(0.25);

    const recovered = createMotionEngine(robot, identity);
    expect(recovered.useMotion.getState().autoKey).toBe(true);
    recovered.undo();
    expect(recovered.useMotion.getState().motion.frames).toEqual(originalFrames);
    expect(robot.getState().jointValues[jointA]).toBe(-0.25);
    } finally {
      engine.stop();
      vi.useRealTimers();
      now.mockRestore();
    }
  });

  it("falls back to a compact current-motion session when history exceeds storage quota", () => {
    const identity = "motion-history-quota-fallback";
    const key = `studio-motion-v1:${identity}`;
    const storage = window.sessionStorage;
    const originalSetItem = storage.setItem.bind(storage);
    let rejectedHistoryWrite = false;
    const setItem = vi.spyOn(window.Storage.prototype, "setItem").mockImplementation((storageKey, value) => {
      const saved = JSON.parse(value);
      if (storageKey === key && saved.past.length > 0 && !rejectedHistoryWrite) {
        rejectedHistoryWrite = true;
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      }
      originalSetItem(storageKey, value);
    });
    try {
      const engine = createMotionEngine(useJointStore, identity);
      engine.loadKeyframes(frames);
    } finally {
      setItem.mockRestore();
    }

    expect(rejectedHistoryWrite).toBe(true);
    const saved = JSON.parse(storage.getItem(key) ?? "null");
    expect(saved.frames).toEqual(frames);
    expect(saved.past).toEqual([]);
    expect(saved.future).toEqual([]);
    const recovered = createMotionEngine(useJointStore, identity);
    expect(recovered.useMotion.getState().motion.frames).toEqual(frames);
    expect(recovered.useMotion.getState().canUndo).toBe(false);
    expect(recovered.useMotion.getState().canRedo).toBe(false);
  });

  it("reuses cached history serialization and byte size across session saves", () => {
    const identity = "cached-history-encoding";
    const historySnapshot = JSON.stringify({ frames: [], time: 0, autoKey: false });
    const encode = vi.spyOn(TextEncoder.prototype, "encode");
    const stringify = vi.spyOn(JSON, "stringify");
    try {
      const engine = createMotionEngine(useJointStore, identity);
      engine.loadKeyframes(frames);
      engine.toggleAuto();
      engine.toggleAuto();

      expect(encode.mock.calls.filter(([value]) => value === historySnapshot)).toHaveLength(1);
      expect(stringify.mock.calls.filter(([value]) => value &&
        typeof value === "object" && "frames" in value && Array.isArray(value.frames) &&
        value.frames.length === 0 && value.time === 0 && value.autoKey === false)).toHaveLength(1);
      expect(JSON.parse(sessionStorage.getItem(`studio-motion-v1:${identity}`) ?? "null").frames).toEqual(frames);
    } finally {
      encode.mockRestore();
      stringify.mockRestore();
    }
  });

  it("skips malformed history entries while recovering valid history and current motion", () => {
    const identity = "motion-malformed-history";
    const earlier = { frames: frames.slice(0, 2), time: 1, autoKey: false };
    const malformed = { frames: [{ time_s: "broken", joints: {} }], time: 0, autoKey: false };
    sessionStorage.setItem(`studio-motion-v1:${identity}`, JSON.stringify({
      frames, time: 2, autoKey: true,
      past: [malformed, earlier],
      future: [malformed, { frames, time: 2, autoKey: true }],
    }));

    const recovered = createMotionEngine(useJointStore, identity);
    expect(recovered.useMotion.getState().motion.frames).toEqual(frames);
    expect(recovered.useMotion.getState().time).toBe(2);
    expect(recovered.useMotion.getState().autoKey).toBe(true);
    expect(recovered.useMotion.getState().canUndo).toBe(true);
    expect(recovered.useMotion.getState().canRedo).toBe(true);

    recovered.undo();
    expect(recovered.useMotion.getState().motion.frames).toEqual(earlier.frames);
    recovered.redo();
    expect(recovered.useMotion.getState().motion.frames).toEqual(frames);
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
