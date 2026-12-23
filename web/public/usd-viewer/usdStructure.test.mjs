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
  assert.deepEqual(structure.joints[0].localPosition, [0.1, 0.2, 0.3]);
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
