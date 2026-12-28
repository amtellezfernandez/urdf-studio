import type { JointDragHistory } from "@/features/viewer/useJointDragUndo";
import { clampJointValue, resolveJointPose, type JointPoseDefinition } from "@/shared/lib/urdfBrowser";
import { resolveJointPoseUpdate } from "@/shared/lib/resolveJointPoseUpdate";
import { create } from "zustand";
import type { MjModel } from "@mujoco/mujoco";

export type NativeRobotStructureItem = {
  path: string;
  name: string;
  parentPath: string | null;
  group: string;
  typeName: string;
  jointType?: "revolute" | "prismatic" | "fixed";
  axis?: [number, number, number];
  pivot?: [number, number, number];
  lowerLimit?: number;
  upperLimit?: number;
  initialValue?: number;
  velocity?: number | null;
  effort?: number | null;
  body0Path?: string | null;
  body1Path?: string | null;
  localRotation?: [number, number, number, number];
};

export type NativeRobotStructure = {
  /** Non-scalar joint names are retained for conversion and never exposed as scalar controls. */
  freeJointNames?: Record<string, string>;
  ballJointNames?: Record<string, string>;
  joints: NativeRobotStructureItem[];
  links: NativeRobotStructureItem[];
  hierarchy: NativeRobotStructureItem[];
};

export type JointEdit = Pick<NativeRobotStructureItem, "axis" | "pivot" | "lowerLimit" | "upperLimit" | "velocity" | "effort">;

const poseJointCache = new WeakMap<NativeRobotStructure, JointPoseDefinition[]>();

const poseJoints = (structure: NativeRobotStructure | null): JointPoseDefinition[] => {
  if (!structure) return [];
  const cached = poseJointCache.get(structure);
  if (cached) return cached;
  const joints = structure.joints.map(({ path, jointType, lowerLimit, upperLimit, initialValue }) => ({
    id: path,
    type: jointType ?? "fixed" as const,
    lower: lowerLimit,
    upper: upperLimit,
    initial: initialValue,
  }));
  poseJointCache.set(structure, joints);
  return joints;
};

type NativeRobotStructureState = {
  structure: NativeRobotStructure | null;
  compiledMJCFModel: MjModel | null;
  liveQposGetter: (() => Float64Array | null) | null;
  setCompiledMJCFModel: (model: MjModel | null, getter?: (() => Float64Array | null) | null) => void;
  selectedPath: string | null;
  hiddenPaths: Set<string>;
  jointValues: Record<string, number>;
  initialJointValues: Record<string, number>;
  jointEdits: Record<string, JointEdit>;
  editJoint: (path: string, edit: JointEdit) => void;
  dragHistory?: JointDragHistory;
  setDragHistory: (dragHistory: JointDragHistory) => void;
  setStructure: (structure: NativeRobotStructure | null) => void;
  selectPath: (path: string | null) => void;
  togglePathVisibility: (path: string) => void;
  setJointValue: (path: string, value: number) => void;
  setJointValues: (values: Record<string, number>) => void;
  resetJointValues: () => void;
};

export const useNativeRobotStructureStore = create<NativeRobotStructureState>((set) => ({
  structure: null,
  compiledMJCFModel: null,
  selectedPath: null,
  hiddenPaths: new Set<string>(),
  jointValues: {},
  initialJointValues: {},
  jointEdits: {},
  editJoint: (path, edit) => set(state => {
    const joint = state.structure?.joints.find(item => item.path === path);
    if (!joint || !state.structure || joint.jointType === "fixed") return state;
    if (edit.pivot && (!joint.pivot || edit.pivot.length !== 3 || !edit.pivot.every(Number.isFinite))) return state;
    if ([edit.velocity, edit.effort].some(value => value != null && (!Number.isFinite(value) || value <= 0))) return state;
    const updated = { ...joint, ...edit };
    const { lowerLimit, upperLimit, axis } = updated;
    if (!axis || axis.length !== 3 || !axis.every(Number.isFinite) || Math.hypot(...axis) < 1e-6) return state;
    const editsLimits = "lowerLimit" in edit || "upperLimit" in edit;
    if (editsLimits && (edit.lowerLimit === undefined || edit.upperLimit === undefined ||
        !Number.isFinite(edit.lowerLimit) || !Number.isFinite(edit.upperLimit) ||
        edit.lowerLimit >= edit.upperLimit)) return state;
    return {
      structure: { ...state.structure, joints: state.structure.joints.map(item => item === joint ? updated : item) },
      jointEdits: { ...state.jointEdits, [path]: { ...state.jointEdits[path], ...edit } },
      jointValues: { ...state.jointValues, [path]: clampJointValue(state.jointValues[path] ?? 0, lowerLimit ?? -Infinity, upperLimit ?? Infinity) },
      initialJointValues: { ...state.initialJointValues, [path]: clampJointValue(joint.initialValue ?? 0, lowerLimit ?? -Infinity, upperLimit ?? Infinity) },
    };
  }),
  setDragHistory: (dragHistory) => set({ dragHistory }),
  liveQposGetter: null,
  setCompiledMJCFModel: (model, liveQposGetter = null) => set({ compiledMJCFModel: model, liveQposGetter }),
  setStructure: (structure) => {
    const initialJointValues = resolveJointPose(poseJoints(structure), {}, {});
    set({ structure, compiledMJCFModel: null, liveQposGetter: null, dragHistory: undefined, selectedPath: null, hiddenPaths: new Set<string>(), jointValues: initialJointValues, initialJointValues, jointEdits: {} });
  },
  selectPath: (path) => set({ selectedPath: path }),
  togglePathVisibility: (path) =>
    set((state) => {
      const hiddenPaths = new Set(state.hiddenPaths);
      if (hiddenPaths.has(path)) hiddenPaths.delete(path);
      else hiddenPaths.add(path);
      return { hiddenPaths };
    }),
  setJointValue: (path, value) => set((state) => {
    const joint = state.structure?.joints.find(item => item.path === path);
    if (!joint || joint.jointType === "fixed" || !Number.isFinite(value)) return state;
    const nextValue = clampJointValue(value, joint.lowerLimit ?? -Infinity, joint.upperLimit ?? Infinity);
    if (Object.is(state.jointValues[path], nextValue)) return state;
    return { jointValues: { ...state.jointValues, [path]: nextValue } };
  }),
  setJointValues: (values) => set((state) => {
    const jointValues = resolveJointPoseUpdate(poseJoints(state.structure), values, state.jointValues);
    return jointValues === state.jointValues ? state : { jointValues };
  }),
  resetJointValues: () =>
    set((state) => ({ jointValues: { ...state.initialJointValues } })),
}));
