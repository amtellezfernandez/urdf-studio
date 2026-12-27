import { afterEach, describe, expect, it } from "vitest";
import {
  useNativeRobotStructureStore,
  type NativeRobotStructure,
  type NativeRobotStructureItem,
} from "@/features/layout/page/nativeRobotStructure";

const joint = (
  path: string,
  lowerLimit: number,
  upperLimit: number,
  initialValue: number,
  jointType: NativeRobotStructureItem["jointType"] = "revolute",
): NativeRobotStructureItem => ({
  path,
  name: path,
  parentPath: null,
  group: "Joints",
  typeName: "Joint",
  jointType,
  axis: [0, 0, 1],
  lowerLimit,
  upperLimit,
  initialValue,
});

const structure = (...joints: NativeRobotStructureItem[]): NativeRobotStructure => ({
  joints,
  links: [],
  hierarchy: [],
});

afterEach(() => {
  useNativeRobotStructureStore.getState().setStructure(null);
});

describe("native robot initial joint values", () => {
  it("loads in-range model values and clamps zero into one-sided ranges", () => {
    const negative = "joint/negative";
    const positive = "joint/positive";
    const ordinary = "joint/ordinary";
    const fixed = "joint/fixed";

    useNativeRobotStructureStore.getState().setStructure(
      structure(
        joint(negative, -2, -1, -1.5),
        joint(positive, 1, 2, 1.5),
        joint(ordinary, -1, 1, 0.4),
        joint(fixed, -Infinity, Infinity, 0.7, "fixed"),
      ),
    );

    const state = useNativeRobotStructureStore.getState();
    expect(state.initialJointValues).toEqual({
      [negative]: -1.5,
      [positive]: 1.5,
      [ordinary]: 0.4,
      [fixed]: 0,
    });
    expect(state.jointValues).toEqual(state.initialJointValues);
  });

  it("merges partial recovery over model defaults and ignores invalid recovered values", () => {
    const negative = "joint/negative";
    const positive = "joint/positive";
    const ordinary = "joint/ordinary";
    useNativeRobotStructureStore.getState().setStructure(
      structure(
        joint(negative, -2, -1, -1.5),
        joint(positive, 1, 2, 1.5),
        joint(ordinary, -1, 1, 0.4),
        joint("joint/fixed", -Infinity, Infinity, 0.7, "fixed"),
      ),
    );

    useNativeRobotStructureStore.getState().setJointValues({
      [negative]: -1.25,
      ["joint/fixed"]: 0.9,
      [ordinary]: Number.NaN,
    });

    const state = useNativeRobotStructureStore.getState();
    expect(state.jointValues).toEqual({
      [negative]: -1.25,
      [positive]: 1.5,
      ["joint/fixed"]: 0,
      [ordinary]: 0.4,
    });
    expect(state.initialJointValues).toEqual({
      [negative]: -1.5,
      [positive]: 1.5,
      ["joint/fixed"]: 0,
      [ordinary]: 0.4,
    });
  });

  it("applies edited limits before restoring a valid recovered value", () => {
    const path = "joint/negative";
    useNativeRobotStructureStore.getState().setStructure(
      structure(joint(path, -1, 1, 0.25)),
    );

    useNativeRobotStructureStore.getState().editJoint(path, {
      lowerLimit: -2,
      upperLimit: 2,
      axis: [0, 0, 1],
    });
    useNativeRobotStructureStore.getState().setJointValues({ [path]: -1.5 });

    const state = useNativeRobotStructureStore.getState();
    expect(state.jointValues[path]).toBe(-1.5);
    expect(state.initialJointValues[path]).toBe(0.25);

    state.resetJointValues();
    expect(useNativeRobotStructureStore.getState().jointValues[path]).toBe(0.25);
  });
});
