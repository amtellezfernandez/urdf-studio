function collectionItems(collection) {
  if (!collection) return [];
  if (typeof collection[Symbol.iterator] === "function") return Array.from(collection);
  const size = typeof collection.size === "function" ? collection.size() : 0;
  const items = [];
  for (let index = 0; index < size; index += 1) {
    const item = typeof collection.get === "function" ? collection.get(index) : null;
    if (item) items.push(item);
  }
  return items;
}

const finiteAttributeNumber = (value) => {
  if (value === null || value === undefined || value === "") return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
};

export function collectUsdStructure(stage) {
  const joints = [];
  const links = [];
  const hierarchy = [];
  const referencedBodyPaths = new Set();
  const seen = new Set();
  const visit = (prim) => {
    if (!prim) return;
    const path = String(prim.GetPath?.() || "");
    if (!path || path === "/" || seen.has(path)) return;
    seen.add(path);
    const name = path.split("/").pop() || path;
    const parentPath = path.slice(0, path.lastIndexOf("/")) || null;
    const typeName = String(prim.GetTypeName?.() || "");
    const group = path.split("/").filter(Boolean)[0] || name;
    const item = { path, name, parentPath, group, typeName };
    hierarchy.push(item);
    const body0 = collectionItems(prim.GetRelationship?.("physics:body0")?.GetTargets?.())[0];
    const body1 = collectionItems(prim.GetRelationship?.("physics:body1")?.GetTargets?.())[0];
    const hasJointBodies = Boolean(body0 || body1);
    const isJoint = /joint$/i.test(typeName) || (/joint/i.test(name) && hasJointBodies);
    let isRigidBody = /rigidbody|articulationroot/i.test(typeName);
    try {
      isRigidBody = isRigidBody || Boolean(prim.HasAPI?.("UsdPhysicsRigidBodyAPI"));
    } catch {}
    try {
      const appliedSchemas = collectionItems(prim.GetAppliedSchemas?.()).join(" ");
      isRigidBody = isRigidBody || /RigidBodyAPI|ArticulationRootAPI/i.test(appliedSchemas);
    } catch {}
    if (isJoint) {
      const revolute = /revolute/i.test(typeName);
      const prismatic = /prismatic/i.test(typeName);
      const readAttribute = (attributeName) => {
        try { return prim.GetAttribute?.(attributeName)?.Get?.(); } catch { return null; }
      };
      const vector = readAttribute("physics:axis");
      const lower = readAttribute("physics:lowerLimit");
      const upper = readAttribute("physics:upperLimit");
      const velocity = readAttribute("physxJoint:maxJointVelocity");
      const drive = revolute ? "angular" : "linear";
      const driveType = readAttribute(`drive:${drive}:physics:type`);
      const effort = driveType === "force"
        ? readAttribute(`drive:${drive}:physics:maxForce`)
        : readAttribute("urdfstudio:effort");
      if (Number.isFinite(velocity) && velocity > 0) item.velocity = revolute ? velocity * Math.PI / 180 : velocity;
      if (Number.isFinite(effort) && effort > 0) item.effort = effort;
      const localPos0 = readAttribute("physics:localPos0");
      const localRot0 = readAttribute("physics:localRot0");
      const axis = typeof vector === "string"
        ? ({ x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }[vector.toLowerCase()] || [1, 0, 0])
        : [Number(vector?.[0] ?? 1), Number(vector?.[1] ?? 0), Number(vector?.[2] ?? 0)];
      item.jointType = revolute ? "revolute" : prismatic ? "prismatic" : "fixed";
      item.axis = axis;
      const lowerLimit = finiteAttributeNumber(lower);
      const upperLimit = finiteAttributeNumber(upper);
      if (lowerLimit !== undefined) item.lowerLimit = revolute ? lowerLimit * Math.PI / 180 : lowerLimit;
      if (upperLimit !== undefined) item.upperLimit = revolute ? upperLimit * Math.PI / 180 : upperLimit;
      item.body0Path = body0 ? String(body0) : null;
      item.body1Path = body1 ? String(body1) : null;
      if (item.body0Path) referencedBodyPaths.add(item.body0Path);
      if (item.body1Path) referencedBodyPaths.add(item.body1Path);
      if (revolute || prismatic) item.pivot = localPos0
        ? [Number(localPos0[0] ?? 0), Number(localPos0[1] ?? 0), Number(localPos0[2] ?? 0)]
        : [0, 0, 0];
      if (localRot0) {
        const real = Number(localRot0.real ?? localRot0.GetReal?.() ?? localRot0[0] ?? 1);
        const imaginary = localRot0.imaginary ?? localRot0.GetImaginary?.() ?? [localRot0[1], localRot0[2], localRot0[3]];
        item.localRotation = [
          Number(imaginary[0] ?? 0),
          Number(imaginary[1] ?? 0),
          Number(imaginary[2] ?? 0),
          real,
        ];
      }
      joints.push(item);
    }
    if (isRigidBody) links.push(item);
    collectionItems(prim.GetChildren?.()).forEach(visit);
  };
  try {
    collectionItems(stage?.GetPseudoRoot?.()?.GetChildren?.()).forEach(visit);
  } catch (error) {
    console.warn("[USD Iframe] structure inspection failed", error);
  }
  const hierarchyByPath = new Map(hierarchy.map((item) => [item.path, item]));
  const knownLinkPaths = new Set(links.map((item) => item.path));
  for (const bodyPath of referencedBodyPaths) {
    const body = hierarchyByPath.get(bodyPath);
    if (body && !knownLinkPaths.has(body.path)) {
      links.push(body);
      knownLinkPaths.add(body.path);
    }
  }
  return { joints, links, hierarchy };
}
