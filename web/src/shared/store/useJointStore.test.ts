import { beforeEach, describe, expect, it, vi } from "vitest";
import { createJointDrag } from "../../../public/jointMotion.js";
import type { JointPoseDefinition } from "@/shared/lib/urdfBrowser";
import { useJointStore } from "./useJointStore";

const TEST_JOINT_STORE_POSES = {
  initialShoulderRad: 0.4,
  mutatedInitialShoulderRad: 3,
  liveShoulderRad: 0.8,
} as const;

const resetStore = () => {
  useJointStore.setState({
    jointValues: {},
    poseJoints: [],
    initialJointValues: {},
    dataZeroJointValues: {},
    importedDataZeroJointValues: {},
    dataZeroJointSource: "auto",
    jointUpdateTimes: {},
    availableJoints: [],
    jointTopologyByName: {},
    velocityLimitEnabled: true,
    globalMaxJointVelocity: 1,
    jointVelocityLimits: {},
  });
};

describe("useJointStore velocity limiting", () => {
  beforeEach(() => {
    resetStore();
  });

  it("uses a strict fallback dt when timestamps are identical", () => {
    useJointStore.setState({
      jointValues: { j1: 0 },
      jointUpdateTimes: { j1: 1000 },
      velocityLimitEnabled: true,
      globalMaxJointVelocity: 1,
    });

    useJointStore.getState().setJointValue("j1", 1, { timestamp: 1000 });
    const next = useJointStore.getState().jointValues.j1;
    expect(next).toBeCloseTo(0.001, 6);
  });

  it("keeps strict mode enabled when disable is requested", () => {
    useJointStore.getState().setVelocityLimitEnabled(false);
    expect(useJointStore.getState().velocityLimitEnabled).toBe(true);
  });

  it("limits delta by velocity * dt for positive dt updates", () => {
    useJointStore.setState({
      jointValues: { j1: 0 },
      jointUpdateTimes: { j1: 1000 },
      velocityLimitEnabled: true,
      globalMaxJointVelocity: 2,
    });

    useJointStore.getState().setJointValue("j1", 10, { timestamp: 1100 });
    const next = useJointStore.getState().jointValues.j1;
    expect(next).toBeCloseTo(0.2, 6);
  });

  it("normalizes global and per-joint velocity limits", () => {
    useJointStore.getState().setGlobalMaxJointVelocity(0);
    expect(useJointStore.getState().globalMaxJointVelocity).toBe(1);

    useJointStore.getState().setGlobalMaxJointVelocity(1e-8);
    expect(useJointStore.getState().globalMaxJointVelocity).toBe(1e-4);

    useJointStore.getState().setJointMaxVelocity("j1", 1e-8);
    expect(useJointStore.getState().jointVelocityLimits.j1).toBe(1e-4);

    useJointStore.getState().setJointMaxVelocity("j1", null);
    expect(useJointStore.getState().jointVelocityLimits.j1).toBeUndefined();
  });

  it("stores loaded URDF reset joint values separately from live joint values", () => {
    const initialJointValues: Record<string, number> = {
      shoulder: TEST_JOINT_STORE_POSES.initialShoulderRad,
    };
    useJointStore.getState().setJointValues({
      shoulder: TEST_JOINT_STORE_POSES.liveShoulderRad,
    });

    useJointStore.getState().setInitialJointValues(initialJointValues);
    initialJointValues.shoulder =
      TEST_JOINT_STORE_POSES.mutatedInitialShoulderRad;

    expect(useJointStore.getState().initialJointValues).toEqual({
      shoulder: TEST_JOINT_STORE_POSES.initialShoulderRad,
    });
    expect(useJointStore.getState().jointValues).toEqual({
      shoulder: TEST_JOINT_STORE_POSES.liveShoulderRad,
    });
  });

  it("stores captured data-zero joint values separately from live joint values", () => {
    const zeroJointValues: Record<string, number> = {
      shoulder: TEST_JOINT_STORE_POSES.initialShoulderRad,
    };
    useJointStore.getState().setJointValues({
      shoulder: TEST_JOINT_STORE_POSES.liveShoulderRad,
    });

    useJointStore.getState().setDataZeroJointValues(zeroJointValues);
    zeroJointValues.shoulder =
      TEST_JOINT_STORE_POSES.mutatedInitialShoulderRad;

    expect(useJointStore.getState().dataZeroJointValues).toEqual({
      shoulder: TEST_JOINT_STORE_POSES.initialShoulderRad,
    });
    expect(useJointStore.getState().jointValues).toEqual({
      shoulder: TEST_JOINT_STORE_POSES.liveShoulderRad,
    });
  });

  it("switches the active data-zero joint values by source", () => {
    useJointStore.getState().setDataZeroJointValues({
      shoulder: TEST_JOINT_STORE_POSES.initialShoulderRad,
    });
    useJointStore.getState().setImportedDataZeroJointValues({
      shoulder: TEST_JOINT_STORE_POSES.liveShoulderRad,
    });

    expect(useJointStore.getState().getActiveDataZeroJointValues()).toEqual({
      shoulder: TEST_JOINT_STORE_POSES.initialShoulderRad,
    });

    useJointStore.getState().setDataZeroJointSource("imported");

    expect(useJointStore.getState().getActiveDataZeroJointValues()).toEqual({
      shoulder: TEST_JOINT_STORE_POSES.liveShoulderRad,
    });
  });

  it("clamps finite single writes, rejects invalid and unknown joints, and keeps continuous and fixed semantics", () => {
    const poseJoints: JointPoseDefinition[] = [
      { id: "negative", type: "revolute", lower: -2, upper: -0.8, initial: -1 },
      { id: "slide", type: "prismatic", lower: 0.1, upper: 2, initial: 0.5 },
      { id: "continuous", type: "continuous", lower: -1, upper: 1 },
      { id: "fixed", type: "fixed", initial: 4 },
    ];
    useJointStore.getState().setPoseJoints(poseJoints);
    useJointStore.setState({ jointValues: { negative: -1, slide: 0.5, continuous: 0, fixed: 0 } });

    expect(useJointStore.getState().setJointValue("negative", 5, { enforceVelocity: false })).toBe(-0.8);
    expect(useJointStore.getState().setJointValue("slide", -5, { enforceVelocity: false })).toBe(0.1);
    expect(useJointStore.getState().setJointValue("continuous", 8, { enforceVelocity: false })).toBe(8);
    expect(useJointStore.getState().setJointValue("fixed", 4, { enforceVelocity: false })).toBe(0);
    expect(Number.isNaN(useJointStore.getState().setJointValue("negative", Number.NaN, { enforceVelocity: false }))).toBe(true);
    expect(Number.isNaN(useJointStore.getState().setJointValue("unknown", 3, { enforceVelocity: false }))).toBe(true);
    expect(useJointStore.getState().jointValues).toEqual({
      negative: -0.8,
      slide: 0.1,
      continuous: 8,
      fixed: 0,
    });
  });

  it("keeps preview and single-write bounds consistent", () => {
    useJointStore.getState().setPoseJoints([
      { id: "bounded", type: "revolute", lower: -2, upper: -0.8 },
    ]);
    const timestamp = (typeof performance !== "undefined" ? performance.now() : Date.now()) + 10_000;
    useJointStore.setState({
      jointValues: { bounded: -1 },
      jointUpdateTimes: { bounded: timestamp - 10_000 },
      globalMaxJointVelocity: 100,
      jointVelocityLimits: {},
    });
    expect(useJointStore.getState().previewJointValue("bounded", 5, timestamp)).toBe(-0.8);
    expect(useJointStore.getState().setJointValue("bounded", 5, { timestamp })).toBe(-0.8);
  });

  it("resolves bulk poses and driver writes through mimic chains while preserving prior values", () => {
    useJointStore.getState().setPoseJoints([
      { id: "driver", type: "revolute", lower: 0, upper: 1, initial: 0.25 },
      { id: "follower", type: "prismatic", lower: 0, upper: 1,
        mimic: { joint: "driver", multiplier: 2, offset: 0.1 } },
      { id: "tip", type: "revolute", lower: -5, upper: 5,
        mimic: { joint: "follower", multiplier: -1, offset: 0.2 } },
      { id: "fixed", type: "fixed", initial: 9 },
      { id: "untouched", type: "continuous" },
    ]);
    useJointStore.setState({ jointValues: { driver: 0.25, follower: 0.6, tip: -0.4, fixed: 3, untouched: 7 } });

    useJointStore.getState().setJointValues({ driver: 0.4, unknown: 99 });
    expect(useJointStore.getState().jointValues).toEqual({
      driver: 0.4,
      follower: 0.9,
      tip: -0.7,
      fixed: 0,
      untouched: 7,
    });

    expect(useJointStore.getState().setJointValue("driver", 0.2, { enforceVelocity: false })).toBe(0.2);
    expect(useJointStore.getState().jointValues).toEqual({
      driver: 0.2,
      follower: 0.5,
      tip: -0.3,
      fixed: 0,
      untouched: 7,
    });
    useJointStore.getState().setJointValues({});
    expect(useJointStore.getState().jointValues).toEqual({
      driver: 0.2,
      follower: 0.5,
      tip: -0.3,
      fixed: 0,
      untouched: 7,
    });
  });

  it("clears pose metadata for empty reset and preserves legacy writes without definitions", () => {
    useJointStore.getState().setPoseJoints([
      { id: "j1", type: "revolute", lower: -1, upper: 1 },
    ]);
    useJointStore.getState().setPoseJoints([]);
    useJointStore.getState().setJointValue("legacy", Number.POSITIVE_INFINITY, { enforceVelocity: false });
    expect(useJointStore.getState().poseJoints).toEqual([]);
    expect(useJointStore.getState().jointValues.legacy).toBe(Number.POSITIVE_INFINITY);
    useJointStore.getState().setJointValues({});
    expect(useJointStore.getState().jointValues).toEqual({});
  });
});


describe("joint drag velocity", () => {
  it("limits a jump, follows a held target, reverses and stops on release", () => {
    let now = 1000;
    let frame: (() => void) | undefined;
    const values: number[] = [];
    vi.spyOn(performance, "now").mockImplementation(() => now);
    vi.stubGlobal("requestAnimationFrame", (callback: () => void) => {
      frame = callback;
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", () => { frame = undefined; });
    try {
      const drag = createJointDrag(0.5, 1.25, (value: number) => values.push(value));
      now += 20;
      drag.move(1.3);
      expect(values.at(-1)).toBeCloseTo(0.525);
      now += 40;
      frame!();
      expect(values.at(-1)).toBeCloseTo(0.575);
      drag.move(-1.2);
      now += 40;
      frame!();
      expect(values.at(-1)).toBeCloseTo(0.525);
      drag.stop();
      expect(frame).toBeUndefined();
      drag.move(-1.2);
      expect(values).toHaveLength(3);
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  });
});
