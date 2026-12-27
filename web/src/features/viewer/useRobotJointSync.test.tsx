/** @vitest-environment jsdom */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { URDFRobot } from "urdf-loader";

import { useRobotJointSync } from "@/features/viewer/useRobotJointSync";
import type { AnimationController } from "@/features/viewer/useAnimationController";
import { useJointStore } from "@/shared/store/useJointStore";

const createAnimationControllerMock = (): AnimationController =>
  ({
    manualFrameTimeRef: { current: null },
    preserveFrameTimeRef: { current: null },
    currentFrameIndexRef: { current: 0 },
    resetAnimationStartRef: { current: false },
    isPausedRef: { current: true },
    hasManualJointChangesRef: { current: false },
    isManualDragActiveRef: { current: false },
    skipFrameUpdateRef: { current: false },
    setManualFrameTime: vi.fn(),
    setPreserveFrameTime: vi.fn(),
    setCurrentFrameIndex: vi.fn(),
    setResetAnimationStart: vi.fn(),
    setPaused: vi.fn(),
    setManualDragActive: vi.fn(),
    setSkipFrameUpdate: vi.fn(),
    markManualJointChange: vi.fn(),
    clearManualJointChange: vi.fn(),
  }) as AnimationController;

const createRobot = (
  jointAngles: Record<string, number>
): URDFRobot & {
  setJointValues: ReturnType<typeof vi.fn>;
  updateMatrixWorld: ReturnType<typeof vi.fn>;
} =>
  ({
    joints: Object.fromEntries(
      Object.entries(jointAngles).map(([jointName, angle]) => [
        jointName,
        {
          jointType: "revolute",
          angle,
          parent: { name: `${jointName}_parent` },
          children: [{ name: `${jointName}_child` }],
        },
      ])
    ),
    setJointValues: vi.fn(),
    updateMatrixWorld: vi.fn(),
  }) as unknown as URDFRobot & {
    setJointValues: ReturnType<typeof vi.fn>;
    updateMatrixWorld: ReturnType<typeof vi.fn>;
  };

const resetJointStore = () => {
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
  });
};

describe("useRobotJointSync", () => {
  beforeEach(() => {
    (
      globalThis as typeof globalThis & {
        IS_REACT_ACT_ENVIRONMENT?: boolean;
      }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    resetJointStore();
    vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1));
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("applies the loaded robot initial pose before stale external joint values can move it", async () => {
    const robot = createRobot({ shoulder: 0, elbow: 0.25 });
    const staleJointValues = { shoulder: 1.2, elbow: -0.7 };
    const setStoreJointValues = vi.fn();
    const setAvailableJointsStore = vi.fn();
    const onRobotJointsLoaded = vi.fn();
    const animationController = createAnimationControllerMock();

    const Harness = () => {
      useRobotJointSync({
        robot,
        jointValues: staleJointValues,
        storeJointValues: staleJointValues,
        setStoreJointValues,
        setAvailableJointsStore,
        onRobotJointsLoaded,
        isDraggingJoint: false,
        isIkHandleDragging: false,
        isIkTrajectoryApplying: false,
        isPlaying: false,
        animationController,
      });
      return null;
    };

    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => {
      root.render(createElement(Harness));
      await Promise.resolve();
    });

    const initialJointAngles = { shoulder: 0, elbow: 0.25 };
    expect(robot.setJointValues).toHaveBeenCalledWith(initialJointAngles);
    expect(robot.setJointValues).not.toHaveBeenCalledWith(staleJointValues);
    expect(robot.updateMatrixWorld).toHaveBeenCalledWith(true);
    expect(setStoreJointValues).toHaveBeenCalledWith(initialJointAngles);
    expect(setAvailableJointsStore).toHaveBeenCalledWith(["shoulder", "elbow"]);
    expect(onRobotJointsLoaded).toHaveBeenCalledWith(
      ["shoulder", "elbow"],
      initialJointAngles
    );
    expect(useJointStore.getState().poseJoints.map(({ id, type }) => ({ id, type }))).toEqual([
      { id: "shoulder", type: "revolute" },
      { id: "elbow", type: "revolute" },
    ]);
    expect(animationController.clearManualJointChange).toHaveBeenCalledOnce();

    await act(async () => {
      root.unmount();
    });
    expect(useJointStore.getState().poseJoints).toEqual([]);
  });

  it.each([
    {
      label: "clamps zero startup values to the one-sided limits",
      restoredPose: undefined,
      expectedPose: { go2_calf_joint: -0.83776, positive_slide_joint: 0.1 },
    },
    {
      label: "preserves valid restored values",
      restoredPose: { go2_calf_joint: -1.2, positive_slide_joint: 0.4 },
      expectedPose: { go2_calf_joint: -1.2, positive_slide_joint: 0.4 },
    },
    {
      label: "clamps out-of-range restored values to the one-sided limits",
      restoredPose: { go2_calf_joint: 0, positive_slide_joint: -0.4 },
      expectedPose: { go2_calf_joint: -0.83776, positive_slide_joint: 0.1 },
    },
  ])("uses default robot pose policy and $label", async ({ restoredPose, expectedPose }) => {
    const calf = "go2_calf_joint";
    const slide = "positive_slide_joint";
    const robot = createRobot({ [calf]: 0, [slide]: 0 });
    robot.joints[slide].jointType = "prismatic";
    const startupPose = { [calf]: -0.83776, [slide]: 0.1 };
    const jointLimits = {
      [calf]: { type: "revolute", lower: -2.7, upper: -0.83776 },
      [slide]: { type: "prismatic", lower: 0.1, upper: 0.6 },
    };
    const setStoreJointValues = vi.fn();
    const setAvailableJointsStore = vi.fn();
    let callbackInitialPose: Record<string, number> | undefined;
    let resetModelPose: (() => void) | undefined;
    const onRobotJointsLoaded = vi.fn((_names: string[], initial: Record<string, number>) => {
      callbackInitialPose = { ...initial };
      return restoredPose;
    });
    const animationController = createAnimationControllerMock();
    const Harness = () => {
      const sync = useRobotJointSync({
        robot,
        jointValues: { [calf]: 0, [slide]: 0 },
        storeJointValues: { [calf]: 0, [slide]: 0 },
        setStoreJointValues,
        setAvailableJointsStore,
        onRobotJointsLoaded,
        isDraggingJoint: false,
        isIkHandleDragging: false,
        isIkTrajectoryApplying: false,
        isPlaying: false,
        animationController,
        jointLimits,
      });
      resetModelPose = sync.resetPose;
      return null;
    };

    const root = createRoot(document.createElement("div"));
    await act(async () => {
      root.render(createElement(Harness));
      await Promise.resolve();
    });

    expect(onRobotJointsLoaded).toHaveBeenCalledOnce();
    expect(onRobotJointsLoaded.mock.calls[0][0]).toEqual([calf, slide]);
    expect(callbackInitialPose).toEqual(startupPose);
    expect(robot.setJointValues).toHaveBeenCalledWith(expectedPose);
    expect(setStoreJointValues).toHaveBeenCalledWith(expectedPose);
    expect(useJointStore.getState().initialJointValues).toEqual(startupPose);
    expect(resetModelPose).toBeTypeOf("function");
    await act(async () => resetModelPose?.());
    expect(robot.setJointValues).toHaveBeenLastCalledWith(startupPose);
    expect(setStoreJointValues).toHaveBeenLastCalledWith(startupPose);

    await act(async () => {
      root.unmount();
    });
  });

  it("keeps current edits and the raw model Reset pose when the same robot is resynchronized", async () => {
    const robot = createRobot({ shoulder: 2 });
    const setStoreJointValues = vi.fn();
    const animationController = createAnimationControllerMock();
    let resetModelPose: (() => void) | undefined;
    let callbackPose: Record<string, number> | undefined;
    const Harness = ({ revision }: { revision: number }) => {
      const sync = useRobotJointSync({
        robot,
        jointValues: { shoulder: 2 },
        storeJointValues: { shoulder: 2 },
        setStoreJointValues,
        setAvailableJointsStore: vi.fn(),
        onRobotJointsLoaded: (_names, angles) => {
          callbackPose = { ...angles };
          return undefined;
        },
        isDraggingJoint: false,
        isIkHandleDragging: false,
        isIkTrajectoryApplying: false,
        isPlaying: false,
        animationController,
        jointLimits: { shoulder: { type: "revolute", lower: -1 - revision, upper: 1 + revision } },
      });
      resetModelPose = sync.resetPose;
      return null;
    };

    const root = createRoot(document.createElement("div"));
    await act(async () => {
      root.render(createElement(Harness, { revision: 0 }));
      await Promise.resolve();
    });
    robot.joints.shoulder.angle = 0.9;
    useJointStore.setState({ jointValues: { shoulder: 1.5 } });
    await act(async () => {
      root.render(createElement(Harness, { revision: 1 }));
      await Promise.resolve();
    });

    expect(callbackPose).toEqual({ shoulder: 1.5 });
    expect(setStoreJointValues).toHaveBeenLastCalledWith({ shoulder: 1.5 });
    expect(useJointStore.getState().initialJointValues).toEqual({ shoulder: 2 });
    await act(async () => resetModelPose?.());
    expect(robot.setJointValues).toHaveBeenLastCalledWith({ shoulder: 2 });
    expect(setStoreJointValues).toHaveBeenLastCalledWith({ shoulder: 2 });

    await act(async () => root.unmount());
  });
});
