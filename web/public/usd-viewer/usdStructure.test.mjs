import { test } from "vitest";
import assert from "node:assert/strict";
import { collectUsdStructure } from "./usdStructure.js";

const makePrim = ({ path, typeName = "Xform", children = [], relationships = {}, attributes = {}, rigidBody = false }) => ({
  GetPath: () => path,
  GetTypeName: () => typeName,
  GetChildren: () => children,
  GetRelationship: (name) => ({ GetTargets: () => relationships[name] ?? [] }),
  GetAttribute: (name) => ({ Get: () => attributes[name] }),
  HasAPI: () => rigidBody,
  GetAppliedSchemas: () => [],
});

test("collects USD token axes, joint frames, and referenced rigid bodies", () => {
  const basePath = "/World/robot/base";
  const armPath = `${basePath}/arm`;
  const base = makePrim({ path: basePath, rigidBody: true });
  const arm = makePrim({ path: armPath });
  const joint = makePrim({
    path: "/World/robot/shoulder_joint",
    typeName: "PhysicsRevoluteJoint",
    relationships: { "physics:body0": [basePath], "physics:body1": [armPath] },
    attributes: {
      "physics:axis": "Z",
      "physics:localPos0": [0.1, 0.2, 0.3],
      "physics:localRot0": { real: 0.5, imaginary: [0.5, 0, 0] },
      "physics:lowerLimit": -90,
      "physics:upperLimit": 45,
    },
  });
  const robot = makePrim({ path: "/World/robot", children: [base, arm, joint] });
  const structure = collectUsdStructure({ GetPseudoRoot: () => ({ GetChildren: () => [robot] }) });
  assert.equal(structure.joints.length, 1);
  assert.deepEqual(structure.joints[0].axis, [0, 0, 1]);
  assert.deepEqual(structure.joints[0].pivot, [0.1, 0.2, 0.3]);
  assert.deepEqual(structure.joints[0].localRotation, [0.5, 0, 0, 0.5]);
  assert.equal(structure.joints[0].lowerLimit, -Math.PI / 2);
  assert.equal(structure.links.length, 2);
  assert.deepEqual(structure.links.map((item) => item.path).sort(), [basePath, armPath]);
});

test("does not classify an unrelated prim named joint as a joint", () => {
  const prim = makePrim({ path: "/World/not_a_joint_named_mesh" });
  const structure = collectUsdStructure({ GetPseudoRoot: () => ({ GetChildren: () => [prim] }) });
  assert.equal(structure.joints.length, 0);
});

test("keeps missing and one-sided USD joint limits unbounded", () => {
  const makeJoint = (path, attributes) => makePrim({
    path,
    typeName: "PhysicsRevoluteJoint",
    attributes,
  });
  const robot = makePrim({
    path: "/World/robot",
    children: [
      makeJoint("/World/robot/no_limits", {}),
      makeJoint("/World/robot/lower_only", { "physics:lowerLimit": -90 }),
      makeJoint("/World/robot/upper_only", { "physics:upperLimit": 45 }),
    ],
  });
  const joints = collectUsdStructure({
    GetPseudoRoot: () => ({ GetChildren: () => [robot] }),
  }).joints;

  assert.equal(joints[0].lowerLimit, undefined);
  assert.equal(joints[0].upperLimit, undefined);
  assert.equal(joints[1].lowerLimit, -Math.PI / 2);
  assert.equal(joints[1].upperLimit, undefined);
  assert.equal(joints[2].lowerLimit, undefined);
  assert.equal(joints[2].upperLimit, Math.PI / 4);
});
