import * as THREE from "three";
import type { URDFJoint, URDFRobot } from "urdf-loader";
import {
  createIdentityRigidFrame,
  updateRigidFrameFromMatrixWorld,
  worldToLocalPositionInFrame,
  worldToLocalQuaternionInFrame,
} from "@/shared/lib/spatialFrame";
import { safeDecode } from "@/features/viewer/uri";

const tempRobotBaseFrame = createIdentityRigidFrame();

export type DragMode = "move-joints" | "drag-handle";

export type LinkPose = {
  position: [number, number, number];
  quaternion: [number, number, number, number]; // w, x, y, z
};
export type IkTargetPose = {
  position: [number, number, number];
  quaternion: [number, number, number, number];
};

export { safeDecode };

export const getDragModeDisplayName = (mode: DragMode) => {
  switch (mode) {
    case "move-joints":
      return "Move Joints";
    case "drag-handle":
      return "Drag Handle";
    default:
      return "Move Joints";
  }
};

export const setEmissiveColor = (material: THREE.Material, color: number) => {
  const emissiveMaterial = material as
    | THREE.MeshStandardMaterial
    | THREE.MeshLambertMaterial
    | THREE.MeshPhongMaterial;
  if (emissiveMaterial.emissive) {
    emissiveMaterial.emissive.setHex(color);
  }
};

export const resolveJointScalarValue = (joint?: URDFJoint | null) => {
  if (!joint || joint.jointType === "floating" || joint.jointType === "planar") return undefined;
  if (typeof joint.angle === "number") {
    return joint.angle;
  }
  const value = joint.jointValue;
  if (Array.isArray(value)) {
    const first = value[0];
    return typeof first === "number" ? first : undefined;
  }
  return typeof value === "number" ? value : undefined;
};

export const resolveRobotObjectByName = (
  robot: URDFRobot | null | undefined,
  objectName: string
): THREE.Object3D | null => {
  if (!robot || !objectName) return null;
  const robotAny = robot as URDFRobot & {
    links?: Record<string, THREE.Object3D>;
    getObjectByName?: (name: string) => THREE.Object3D | undefined;
  };
  return (
    robotAny.links?.[objectName] ??
    robotAny.getObjectByName?.(objectName) ??
    robotAny.getObjectByName?.(safeDecode(objectName)) ??
    null
  );
};

export const extractLinkPose = (robot: URDFRobot | null, linkName: string): LinkPose | null => {
  const link = resolveRobotObjectByName(robot, linkName);

  if (!link || !link.matrixWorld) return null;
  if (typeof link.updateMatrixWorld === "function") {
    link.updateMatrixWorld(true);
  }

  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  link.matrixWorld.decompose(pos, quat, scale);

  return {
    position: [pos.x, pos.y, pos.z],
    quaternion: [quat.w, quat.x, quat.y, quat.z],
  };
};

export const normalizeIkTargetPoseForRobotBase = (
  robot: URDFRobot | null,
  pose: IkTargetPose
): IkTargetPose => {
  if (!robot) {
    return pose;
  }

  robot.updateMatrixWorld?.(true);
  updateRigidFrameFromMatrixWorld(robot.matrixWorld, tempRobotBaseFrame);

  const worldTargetPosition = new THREE.Vector3(
    pose.position[0],
    pose.position[1],
    pose.position[2]
  );
  const normalizedPosition = worldToLocalPositionInFrame(
    tempRobotBaseFrame,
    worldTargetPosition,
    new THREE.Vector3()
  );

  const worldTargetQuaternion = new THREE.Quaternion(
    pose.quaternion[1],
    pose.quaternion[2],
    pose.quaternion[3],
    pose.quaternion[0]
  );
  const normalizedQuaternion = worldToLocalQuaternionInFrame(
    tempRobotBaseFrame,
    worldTargetQuaternion,
    new THREE.Quaternion()
  );

  return {
    position: [normalizedPosition.x, normalizedPosition.y, normalizedPosition.z],
    quaternion: [
      normalizedQuaternion.w,
      normalizedQuaternion.x,
      normalizedQuaternion.y,
      normalizedQuaternion.z,
    ],
  };
};

const normalizeIkQuaternion = (quat: THREE.Quaternion) => {
  const normalized = quat.clone().normalize();
  if (normalized.w < 0) {
    normalized.w *= -1;
    normalized.x *= -1;
    normalized.y *= -1;
    normalized.z *= -1;
  }
  return normalized;
};

export const buildIkOrientationPayload = (quat: THREE.Quaternion) => {
  const normalized = normalizeIkQuaternion(quat);
  const { w, x, y, z } = normalized;
  if (![w, x, y, z].every(Number.isFinite)) {
    return null;
  }

  const rotation = [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ];

  return {
    wxyz: [w, x, y, z] as [number, number, number, number],
    rotation,
  };
};

export const getLiveRobotJoints = (
  robot: URDFRobot | null,
  fallback: Record<string, number>
) => {
  if (!robot) return fallback;
  const joints = robot.joints || {};
  const result: Record<string, number> = {};
  for (const name of Object.keys(joints)) {
    const joint = joints[name];
    const scalarValue = resolveJointScalarValue(joint);
    if (typeof scalarValue === "number" && !Number.isNaN(scalarValue)) {
      result[name] = scalarValue;
    }
  }
  // Fallback to provided map if we missed anything
  return Object.keys(result).length > 0 ? result : fallback;
};

export const hasJointMapChanged = (
  next: Record<string, number>,
  prev: Record<string, number> | null
) => {
  if (!prev) return true;
  const nextKeys = Object.keys(next);
  const prevKeys = Object.keys(prev);
  if (nextKeys.length !== prevKeys.length) return true;
  for (const key of nextKeys) {
    if (prev[key] !== next[key]) return true;
  }
  return false;
};
