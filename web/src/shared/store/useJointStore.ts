import { limitJointDelta } from "../../../public/jointMotion.js";
import type { JointDragHistory } from "@/features/viewer/useJointDragUndo";
import { create } from "zustand";
import { clampNumberToMin, isFinitePositiveNumber } from "@/shared/lib/numeric";
import {
  clampJointValue,
  resolveJointPose,
  type JointPoseDefinition,
} from "@/shared/lib/urdfBrowser";

type JointValues = Record<string, number>;

export type DataZeroJointSource = "auto" | "imported";

export type JointTopology = {
  name: string;
  type: string;
  parentLinkName: string | null;
  childLinkNames: string[];
};

interface SetJointValueOptions {
  enforceVelocity?: boolean;
  timestamp?: number;
}
export type { SetJointValueOptions };

interface JointParameter {
  name: string;
  value: number;
}

interface TransitionOptions {
  smooth: boolean;
  smoothness: number; // Controls FPS and transition speed (0-100)
}

interface NodeState {
  id: string;
  type: "joint" | "transition";
  joints?: JointParameter[];
  transition?: TransitionOptions;
}

interface JointStore {
  dragHistory?: JointDragHistory;
  setDragHistory: (dragHistory: JointDragHistory) => void;
  sliderDragging: boolean;
  jointValues: JointValues;
  poseJoints: readonly JointPoseDefinition[];
  initialJointValues: JointValues;
  dataZeroJointValues: JointValues;
  importedDataZeroJointValues: JointValues;
  dataZeroJointSource: DataZeroJointSource;
  jointUpdateTimes: Record<string, number>;
  availableJoints: string[];
  jointTopologyByName: Record<string, JointTopology>;
  nodeStates: Record<string, NodeState>;
  isAnimating: boolean;
  activeNodeId: string | null;
  velocityLimitEnabled: boolean;
  globalMaxJointVelocity: number;
  jointVelocityLimits: Record<string, number | undefined>;
  setVelocityLimitEnabled: (enabled: boolean) => void;
  setGlobalMaxJointVelocity: (velocity: number) => void;
  setJointMaxVelocity: (jointName: string, velocity: number | null) => void;
  applyGlobalVelocityToAll: () => void;
  previewJointValue: (name: string, target: number, timestamp?: number) => number;
  setJointValue: (name: string, value: number, options?: SetJointValueOptions) => number;
  setJointValues: (values: JointValues) => void;
  setPoseJoints: (joints: readonly JointPoseDefinition[]) => void;
  setInitialJointValues: (values: JointValues) => void;
  setDataZeroJointValues: (values: JointValues) => void;
  setImportedDataZeroJointValues: (values: JointValues) => void;
  setDataZeroJointSource: (source: DataZeroJointSource) => void;
  getActiveDataZeroJointValues: () => JointValues;
  setAvailableJoints: (joints: string[]) => void;
  setJointTopology: (topology: Record<string, JointTopology>) => void;
  setNodeState: (nodeId: string, state: NodeState) => void;
  getNodeState: (nodeId: string) => NodeState | undefined;
  updateNodeJoints: (nodeId: string, joints: JointParameter[]) => void;
  updateNodeTransition: (nodeId: string, transition: TransitionOptions) => void;
  setIsAnimating: (isAnimating: boolean) => void;
  setActiveNodeId: (nodeId: string | null) => void;
}

const nowMs = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

let cachedPoseJoints: readonly JointPoseDefinition[] | undefined;
let poseJointById = new Map<string, JointPoseDefinition>();
let mimicSourceIds = new Set<string>();

const getPoseJointIndex = (joints: readonly JointPoseDefinition[]) => {
  if (cachedPoseJoints !== joints) {
    cachedPoseJoints = joints;
    poseJointById = new Map(joints.map((joint) => [joint.id, joint]));
    mimicSourceIds = new Set(
      joints.flatMap((joint) => joint.mimic?.joint ? [joint.mimic.joint] : [])
    );
  }
  return { byId: poseJointById, mimicSourceIds };
};

const clampPoseValue = (joint: JointPoseDefinition, value: number, fallback: number): number => {
  if (joint.type === "fixed") return 0;
  if (joint.type === "continuous") return value;
  return clampJointValue(value, joint.lower, joint.upper, fallback);
};

const MIN_VELOCITY = 1e-4;
const normalizeStoredVelocityLimit = (velocity: number): number | null =>
  isFinitePositiveNumber(velocity) ? clampNumberToMin(velocity, MIN_VELOCITY) : null;

const resolveEffectiveMaxVelocity = (state: JointStore, jointName: string): number | null => {
  const override = state.jointVelocityLimits[jointName];
  const candidate =
    override !== undefined && override !== null ? override : state.globalMaxJointVelocity;

  if (!isFinitePositiveNumber(candidate)) {
    return null;
  }

  return candidate;
};

const calculateJointValue = (
  state: JointStore,
  name: string,
  target: number,
  options: SetJointValueOptions = {},
) => {
  const now = options.timestamp ?? nowMs();
  let poseJoint: JointPoseDefinition | undefined;
  if (state.poseJoints.length > 0) {
    poseJoint = getPoseJointIndex(state.poseJoints).byId.get(name);
    if (!poseJoint || !Number.isFinite(target)) {
      return { value: Number.NaN, now, poseJoint, resolveMimics: false };
    }
    target = clampPoseValue(poseJoint, target, state.jointValues[name] ?? poseJoint.initial ?? 0);
  }

  const current = state.jointValues[name] ?? target;
  const last = state.jointUpdateTimes[name] ?? now;
  const enforce = options.enforceVelocity ?? true;
  const maxVelocity = enforce ? resolveEffectiveMaxVelocity(state, name) : null;
  let value = enforce && maxVelocity !== null
    ? limitJointDelta(target, current, maxVelocity, last, now)
    : target;
  if (poseJoint) value = clampPoseValue(poseJoint, value, current);

  const { mimicSourceIds: sourcesWithMimics } = getPoseJointIndex(state.poseJoints);
  return {
    value,
    now,
    poseJoint,
    resolveMimics: Boolean(poseJoint && (poseJoint.mimic || sourcesWithMimics.has(name))),
  };
};

export const useJointStore = create<JointStore>((set, get) => ({
  setDragHistory: (dragHistory) => set({ dragHistory }),
  sliderDragging: false,
  jointValues: {},
  poseJoints: [],
  initialJointValues: {},
  dataZeroJointValues: {},
  importedDataZeroJointValues: {},
  dataZeroJointSource: "auto",
  jointUpdateTimes: {},
  availableJoints: [],
  jointTopologyByName: {},
  nodeStates: {},
  isAnimating: false,
  activeNodeId: null,
  velocityLimitEnabled: true,
  globalMaxJointVelocity: 1,
  jointVelocityLimits: {},
  setVelocityLimitEnabled: () => set({ velocityLimitEnabled: true }),
  setGlobalMaxJointVelocity: (velocity) =>
    set(() => ({
      globalMaxJointVelocity: normalizeStoredVelocityLimit(velocity) ?? 1,
    })),
  setJointMaxVelocity: (jointName, velocity) =>
    set((state) => {
      const next = { ...state.jointVelocityLimits };
      const normalizedVelocity =
        velocity === null ? null : normalizeStoredVelocityLimit(velocity);
      if (normalizedVelocity === null) {
        delete next[jointName];
      } else {
        next[jointName] = normalizedVelocity;
      }
      return { jointVelocityLimits: next };
    }),
  applyGlobalVelocityToAll: () => set(() => ({ jointVelocityLimits: {} })),
  previewJointValue: (name, target, timestamp) => {
    const state = get();
    return calculateJointValue(state, name, target, { timestamp }).value;
  },
  setJointValue: (name, value, options) => {
    const state = get();
    const calculation = calculateJointValue(state, name, value, options);
    if (state.poseJoints.length > 0 && !Number.isFinite(calculation.value)) {
      return Number.NaN;
    }
    const jointValues = calculation.resolveMimics
      ? resolveJointPose(state.poseJoints, { [name]: calculation.value }, state.jointValues)
      : { ...state.jointValues, [name]: calculation.value };

    set({
      jointValues,
      jointUpdateTimes: { ...state.jointUpdateTimes, [name]: calculation.now },
    });

    return jointValues[name];
  },
  setJointValues: (values) =>
    set((state) => {
      const now = nowMs();
      const nextTimes = { ...state.jointUpdateTimes };
      Object.keys(values).forEach((key) => {
        nextTimes[key] = now;
      });
      return {
        jointValues: state.poseJoints.length > 0
          ? resolveJointPose(state.poseJoints, values, state.jointValues)
          : { ...values },
        jointUpdateTimes: nextTimes,
      };
    }),
  setPoseJoints: (joints) => set({ poseJoints: [...joints] }),
  setInitialJointValues: (values) => set({ initialJointValues: { ...values } }),
  setDataZeroJointValues: (values) => set({ dataZeroJointValues: { ...values } }),
  setImportedDataZeroJointValues: (values) =>
    set({ importedDataZeroJointValues: { ...values } }),
  setDataZeroJointSource: (source) => set({ dataZeroJointSource: source }),
  getActiveDataZeroJointValues: () => {
    const state = get();
    return state.dataZeroJointSource === "imported"
      ? state.importedDataZeroJointValues
      : state.dataZeroJointValues;
  },
  setAvailableJoints: (joints) => set({ availableJoints: [...joints] }),
  setJointTopology: (topology) => set({ jointTopologyByName: { ...topology } }),
  setNodeState: (nodeId, state) =>
    set((s) => ({
      nodeStates: { ...s.nodeStates, [nodeId]: state },
    })),
  getNodeState: (nodeId) => get().nodeStates[nodeId],
  updateNodeJoints: (nodeId, joints) =>
    set((s) => {
      const existing = s.nodeStates[nodeId];
      if (!existing) return s;
      return {
        nodeStates: {
          ...s.nodeStates,
          [nodeId]: { ...existing, joints },
        },
      };
    }),
  updateNodeTransition: (nodeId, transition) =>
    set((s) => {
      const existing = s.nodeStates[nodeId];
      if (!existing) return s;
      return {
        nodeStates: {
          ...s.nodeStates,
          [nodeId]: { ...existing, transition },
        },
      };
    }),
  setIsAnimating: (isAnimating) => set({ isAnimating }),
  setActiveNodeId: (nodeId) => set({ activeNodeId: nodeId }),
}));
