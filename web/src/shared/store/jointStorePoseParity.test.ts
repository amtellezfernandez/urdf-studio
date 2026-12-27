import { JSDOM } from "jsdom";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { JointDragHistory } from "@/features/viewer/useJointDragUndo";
import {
  parseJointLimitsFromDocument,
  parseURDF,
  type JointPoseDefinition,
} from "@/shared/lib/urdfBrowser";
import {
  useNativeRobotStructureStore,
  type NativeRobotStructure,
  type NativeRobotStructureItem,
} from "@/features/layout/page/nativeRobotStructure";
import { useJointStore } from "./useJointStore";

type PoseStoreHarness = {
  reset: () => void;
  install: (joints: readonly JointPoseDefinition[]) => void;
  values: () => Record<string, number>;
  setValues: (values: Record<string, number>) => void;
  setValue: (id: string, value: number) => void;
  setHistory: (history: JointDragHistory) => void;
  history: () => JointDragHistory | undefined;
  changeLimits: (id: string, lower: number, upper: number) => void;
};

const toNativeItem = (joint: JointPoseDefinition): NativeRobotStructureItem => ({
  path: joint.id,
  name: joint.id,
  parentPath: null,
  group: "Joints",
  typeName: "Joint",
  jointType: joint.type === "fixed" ? "fixed" : joint.type === "prismatic" ? "prismatic" : "revolute",
  axis: [0, 0, 1],
  ...(joint.lower != null && { lowerLimit: joint.lower }),
  ...(joint.upper != null && { upperLimit: joint.upper }),
  ...(joint.initial != null && { initialValue: joint.initial }),
});

const toNativeStructure = (joints: readonly JointPoseDefinition[]): NativeRobotStructure => {
  const nativeJoints = joints.map(toNativeItem);
  return { joints: nativeJoints, links: [], hierarchy: nativeJoints };
};

const urdfHarness: PoseStoreHarness = {
  reset: () => useJointStore.setState({
    jointValues: {}, poseJoints: [], initialJointValues: {}, jointUpdateTimes: {}, dragHistory: undefined,
  }),
  install: joints => {
    useJointStore.getState().setPoseJoints(joints);
    useJointStore.setState({ jointValues: {} });
    useJointStore.getState().setJointValues({});
  },
  values: () => useJointStore.getState().jointValues,
  setValues: values => useJointStore.getState().setJointValues(values),
  setValue: (id, value) => { useJointStore.getState().setJointValue(id, value, { enforceVelocity: false }); },
  setHistory: history => useJointStore.getState().setDragHistory(history),
  history: () => useJointStore.getState().dragHistory,
  changeLimits: (id, lower, upper) => {
    const state = useJointStore.getState();
    state.setPoseJoints(state.poseJoints.map(joint => joint.id === id ? { ...joint, lower, upper } : joint));
    state.setJointValues({ [id]: state.jointValues[id] ?? 0 });
  },
};

const nativeHarness: PoseStoreHarness = {
  reset: () => useNativeRobotStructureStore.getState().setStructure(null),
  install: joints => useNativeRobotStructureStore.getState().setStructure(toNativeStructure(joints)),
  values: () => useNativeRobotStructureStore.getState().jointValues,
  setValues: values => useNativeRobotStructureStore.getState().setJointValues(values),
  setValue: (id, value) => useNativeRobotStructureStore.getState().setJointValue(id, value),
  setHistory: history => useNativeRobotStructureStore.getState().setDragHistory(history),
  history: () => useNativeRobotStructureStore.getState().dragHistory,
  changeLimits: (id, lower, upper) => useNativeRobotStructureStore.getState().editJoint(id, {
    lowerLimit: lower,
    upperLimit: upper,
  }),
};

const parityPose: JointPoseDefinition[] = [
  { id: "negative", type: "revolute", lower: -2, initial: -1.5 },
  { id: "positive", type: "revolute", upper: 2, initial: 1.5 },
  { id: "zero", type: "revolute", lower: -1, upper: 1, initial: 0 },
  { id: "fixed", type: "fixed", initial: 0.8 },
];

beforeAll(() => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  globalThis.DOMParser = dom.window.DOMParser as unknown as typeof DOMParser;
  globalThis.XMLSerializer = dom.window.XMLSerializer as unknown as typeof XMLSerializer;
});

afterEach(() => {
  urdfHarness.reset();
  nativeHarness.reset();
});

describe.each([
  ["URDF joint store", urdfHarness],
  ["native structure store", nativeHarness],
] as const)("%s pose parity", (_label, store) => {
  beforeEach(() => store.reset());

  it("resolves partial poses, finite bounds, one-sided bounds, zero, fixed and invalid values", () => {
    store.install(parityPose);
    expect(store.values()).toEqual({ negative: -1.5, positive: 1.5, zero: 0, fixed: 0 });

    store.setValues({ negative: -9, positive: 9, zero: 0.25, fixed: 7 });
    expect(store.values()).toEqual({ negative: -2, positive: 2, zero: 0.25, fixed: 0 });
    store.setValues({ negative: -1 });
    expect(store.values()).toEqual({ negative: -1, positive: 2, zero: 0.25, fixed: 0 });

    const beforeInvalid = store.values();
    store.setValues({ negative: Number.NaN, positive: Number.POSITIVE_INFINITY, unknown: 99 });
    expect(store.values()).toEqual(beforeInvalid);
    const beforeSingleInvalid = store.values();
    store.setValue("negative", Number.NaN);
    store.setValue("unknown", 3);
    expect(store.values()).toBe(beforeSingleInvalid);
  });

  it("preserves pose identity and redo history on an empty pose update", () => {
    store.install(parityPose);
    const redoHistory: JointDragHistory = {
      entries: [{ joint: "negative", before: -1.5, after: -1 }],
      cursor: 0,
    };
    store.setHistory(redoHistory);
    const values = store.values();

    store.setValues({});

    expect(store.values()).toBe(values);
    expect(store.history()).toBe(redoHistory);
    expect(store.history()!.cursor).toBeLessThan(store.history()!.entries.length);
  });

  it("clamps the live pose when limits change", () => {
    const definition: JointPoseDefinition = {
      id: "joint",
      type: "revolute",
      lower: -2,
      upper: 2,
      initial: 0,
    };
    store.install([definition]);
    store.setValues({ joint: 1.75 });

    store.changeLimits("joint", -1, 1);

    expect(store.values().joint).toBe(1);
  });
});

it("resolves mimic driver/follower values from i-love-urdf parsed URDF in the URDF store", () => {
  const urdf = `<robot name="mimic-parity">
    <link name="base"/><link name="driver_link"/><link name="follower_link"/>
    <joint name="driver" type="revolute">
      <parent link="base"/><child link="driver_link"/><axis xyz="0 0 1"/>
      <limit lower="0" upper="1" effort="4" velocity="2"/>
    </joint>
    <joint name="follower" type="revolute">
      <parent link="driver_link"/><child link="follower_link"/><axis xyz="0 0 1"/>
      <limit lower="-2" upper="2" effort="4" velocity="2"/>
      <mimic joint="driver" multiplier="2" offset="0.1"/>
    </joint>
  </robot>`;
  const parsed = parseURDF(urdf);
  expect(parsed.isValid).toBe(true);
  const limits = parseJointLimitsFromDocument(parsed.document);
  const joints: JointPoseDefinition[] = Array.from(parsed.document.querySelectorAll("joint")).map(element => {
    const id = element.getAttribute("name")!;
    const info = limits[id];
    const mimic = element.querySelector("mimic");
    return {
      id,
      type: info.type,
      lower: info.lower,
      upper: info.upper,
      initial: 0,
      ...(mimic && {
        mimic: {
          joint: mimic.getAttribute("joint")!,
          multiplier: Number(mimic.getAttribute("multiplier")),
          offset: Number(mimic.getAttribute("offset")),
        },
      }),
    };
  });

  useJointStore.getState().setPoseJoints(joints);
  useJointStore.setState({ jointValues: {} });
  useJointStore.getState().setJointValues({ driver: 0.25 });
  expect(useJointStore.getState().jointValues).toEqual({ driver: 0.25, follower: 0.6 });

  useJointStore.getState().setJointValue("driver", 0.4, { enforceVelocity: false });
  expect(useJointStore.getState().jointValues).toEqual({ driver: 0.4, follower: 0.9 });
});
