import { resolveJointPose, type JointPoseDefinition } from "@/shared/lib/urdfBrowser";

export type JointPoseIndex = {
  byId: ReadonlyMap<string, JointPoseDefinition>;
  mimicSourceIds: ReadonlySet<string>;
  hasMimics: boolean;
  validPoses: WeakSet<object>;
};

const poseIndexCache = new WeakMap<readonly JointPoseDefinition[], JointPoseIndex>();
const hasOwn = (value: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(value, key);

export const getJointPoseIndex = (joints: readonly JointPoseDefinition[]): JointPoseIndex => {
  const cached = poseIndexCache.get(joints);
  if (cached) return cached;

  const byId = new Map<string, JointPoseDefinition>();
  const mimicSourceIds = new Set<string>();
  let hasMimics = false;
  for (const joint of joints) {
    byId.set(joint.id, joint);
    if (joint.mimic) {
      hasMimics = true;
      if (joint.mimic.joint) mimicSourceIds.add(joint.mimic.joint);
    }
  }
  const index = { byId, mimicSourceIds, hasMimics, validPoses: new WeakSet<object>() };
  poseIndexCache.set(joints, index);
  return index;
};

export const jointPoseValuesEqual = (
  first: Readonly<Record<string, number>>,
  second: Readonly<Record<string, number>>,
): boolean => {
  const firstKeys = Object.keys(first);
  const secondKeys = Object.keys(second);
  return firstKeys.length === secondKeys.length &&
    firstKeys.every((key) => hasOwn(second, key) && Object.is(first[key], second[key]));
};

export const resolveJointPoseUpdate = (
  joints: readonly JointPoseDefinition[],
  values: Readonly<Record<string, number>>,
  previous: Readonly<Record<string, number>>,
): Record<string, number> => {
  const index = getJointPoseIndex(joints);
  if (index.hasMimics || !index.validPoses.has(previous as object)) {
    const resolved = resolveJointPose(joints, values, previous);
    const result = jointPoseValuesEqual(previous, resolved) ? previous as Record<string, number> : resolved;
    if (Object.keys(result).length === joints.length) index.validPoses.add(result);
    return result;
  }

  const subset: JointPoseDefinition[] = [];
  for (const id of Object.keys(values)) {
    const joint = index.byId.get(id);
    if (joint) subset.push(joint);
  }
  if (subset.length === 0) return previous as Record<string, number>;

  const resolvedSubset = resolveJointPose(subset, values, previous);
  let next: Record<string, number> | null = null;
  for (const joint of subset) {
    const value = resolvedSubset[joint.id];
    if (!Object.is(previous[joint.id], value)) {
      next ??= { ...previous };
      next[joint.id] = value;
    }
  }
  const result = next ?? previous as Record<string, number>;
  if (next) index.validPoses.add(next);
  return result;
};
