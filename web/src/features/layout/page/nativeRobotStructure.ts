import type { JointDragHistory } from "@/features/viewer/useJointDragUndo";
import { create } from "zustand";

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
  velocity?: number | null;
  effort?: number | null;
  body0Path?: string | null;
  body1Path?: string | null;
  localRotation?: [number, number, number, number];
};

export type NativeRobotStructure = {
  joints: NativeRobotStructureItem[];
  links: NativeRobotStructureItem[];
  hierarchy: NativeRobotStructureItem[];
};

export type JointEdit = Pick<NativeRobotStructureItem, "axis" | "pivot" | "lowerLimit" | "upperLimit" | "velocity" | "effort">;

type NativeRobotStructureState = {
  structure: NativeRobotStructure | null;
  selectedPath: string | null;
  hiddenPaths: Set<string>;
  jointValues: Record<string, number>;
  initialJointValues: Record<string, number>;
  jointEdits: Record<string, JointEdit>;
  editJoint: (path: string, edit: JointEdit) => void;
  dragHistory?: JointDragHistory;
  setDragHistory: (dragHistory: JointDragHistory) => void;
  setStructure: (structure: NativeRobotStructure | null, dragHistory?: JointDragHistory) => void;
  selectPath: (path: string | null) => void;
  togglePathVisibility: (path: string) => void;
  setJointValue: (path: string, value: number) => void;
  setJointValues: (values: Record<string, number>) => void;
  resetJointValues: () => void;
};

export const useNativeRobotStructureStore = create<NativeRobotStructureState>((set) => ({
  structure: null,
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
    if (lowerLimit !== undefined || upperLimit !== undefined) {
      if (lowerLimit === undefined || upperLimit === undefined || !Number.isFinite(lowerLimit) ||
          !Number.isFinite(upperLimit) || lowerLimit >= upperLimit) return state;
    }
    const clamp = (value: number) => Math.min(upperLimit ?? Infinity, Math.max(lowerLimit ?? -Infinity, value));
    return {
      structure: { ...state.structure, joints: state.structure.joints.map(item => item === joint ? updated : item) },
      jointEdits: { ...state.jointEdits, [path]: { ...state.jointEdits[path], ...edit } },
      jointValues: { ...state.jointValues, [path]: clamp(state.jointValues[path] ?? 0) },
      initialJointValues: { ...state.initialJointValues, [path]: clamp(state.initialJointValues[path] ?? 0) },
    };
  }),
  setDragHistory: (dragHistory) => set({ dragHistory }),
  setStructure: (structure, dragHistory) => {
    const initialJointValues = Object.fromEntries(
      (structure?.joints ?? []).map((joint) => [joint.path, 0])
    );
    set({ structure, dragHistory, selectedPath: null, hiddenPaths: new Set<string>(), jointValues: initialJointValues, initialJointValues, jointEdits: {} });
  },
  selectPath: (path) => set({ selectedPath: path }),
  togglePathVisibility: (path) =>
    set((state) => {
      const hiddenPaths = new Set(state.hiddenPaths);
      if (hiddenPaths.has(path)) hiddenPaths.delete(path);
      else hiddenPaths.add(path);
      return { hiddenPaths };
    }),
  setJointValue: (path, value) =>
    set((state) => ({ jointValues: { ...state.jointValues, [path]: value } })),
  setJointValues: (values) => set({ jointValues: { ...values } }),
  resetJointValues: () =>
    set((state) => ({ jointValues: { ...state.initialJointValues } })),
}));
