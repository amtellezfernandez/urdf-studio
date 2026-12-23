import { create } from "zustand";

export type NativeRobotStructureItem = {
  path: string;
  name: string;
  parentPath: string | null;
  group: string;
  typeName: string;
  jointType?: "revolute" | "prismatic" | "fixed";
  axis?: [number, number, number];
  lowerLimit?: number;
  upperLimit?: number;
  body0Path?: string | null;
  body1Path?: string | null;
  localPosition?: [number, number, number];
  localRotation?: [number, number, number, number];
};

export type NativeRobotStructure = {
  joints: NativeRobotStructureItem[];
  links: NativeRobotStructureItem[];
  hierarchy: NativeRobotStructureItem[];
};

type NativeRobotStructureState = {
  structure: NativeRobotStructure | null;
  selectedPath: string | null;
  hiddenPaths: Set<string>;
  jointValues: Record<string, number>;
  initialJointValues: Record<string, number>;
  setStructure: (structure: NativeRobotStructure | null) => void;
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
  setStructure: (structure) => {
    const initialJointValues = Object.fromEntries(
      (structure?.joints ?? []).map((joint) => [joint.path, 0])
    );
    set({ structure, selectedPath: null, hiddenPaths: new Set<string>(), jointValues: initialJointValues, initialJointValues });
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
