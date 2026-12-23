"""Conservative OpenUSD articulation to URDF conversion.

This intentionally converts only stages with a UsdPhysics articulation root and
rigid-body links connected by supported Physics joints. Generic USD scenes are
not treated as robots.
"""

from __future__ import annotations

from collections import defaultdict
import math
from xml.etree import ElementTree as ET
from pathlib import Path
from typing import Any

from backend.services.world_usd_interchange import WorldUsdInterchangeError, _require_pxr


class UsdToUrdfError(ValueError):
    """Raised when a USD stage cannot be converted safely to URDF."""


def _number(value: Any, default: float = 0.0) -> float:
    try:
        result = float(value)
    except (TypeError, ValueError):
        return default
    return result if math.isfinite(result) else default


def _safe_name(raw: str, fallback: str) -> str:
    value = "".join(character if character.isalnum() or character in "_-" else "_" for character in raw)
    return value.strip("_") or fallback


def _vector_text(values) -> str:
    return " ".join(f"{value:.9g}" for value in values)


def _vec3(value: Any) -> tuple[float, float, float]:
    return (_number(value[0]), _number(value[1]), _number(value[2]))


def _quaternion_to_rpy(quaternion: Any) -> tuple[float, float, float]:
    w = _number(quaternion.GetReal(), 1.0)
    imaginary = quaternion.GetImaginary()
    x, y, z = _number(imaginary[0]), _number(imaginary[1]), _number(imaginary[2])
    norm = max(w * w + x * x + y * y + z * z, 1e-12)
    w, x, y, z = w / math.sqrt(norm), x / math.sqrt(norm), y / math.sqrt(norm), z / math.sqrt(norm)
    roll = math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y))
    pitch_term = max(-1.0, min(1.0, 2 * (w * y - z * x)))
    pitch = math.asin(pitch_term)
    yaw = math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z))
    return roll, pitch, yaw


def _joint_targets(joint: Any) -> tuple[str, str] | None:
    body0 = [str(path) for path in joint.GetBody0Rel().GetForwardedTargets()]
    body1 = [str(path) for path in joint.GetBody1Rel().GetForwardedTargets()]
    if len(body0) != 1 or len(body1) != 1:
        return None
    return body0[0], body1[0]


def convert_usd_to_urdf(usd_path: str | Path) -> dict[str, Any]:
    try:
        _Gf, _Sdf, Usd, UsdGeom, UsdPhysics, _UsdShade, _Vt = _require_pxr()
    except WorldUsdInterchangeError as exc:
        raise UsdToUrdfError(str(exc)) from exc

    stage = Usd.Stage.Open(str(usd_path))
    if stage is None:
        raise UsdToUrdfError(f"Failed to open USD stage: {usd_path}")

    articulation_roots = [
        prim for prim in stage.Traverse()
        if prim.HasAPI(UsdPhysics.ArticulationRootAPI)
    ]
    if len(articulation_roots) != 1:
        if not articulation_roots:
            raise UsdToUrdfError("No UsdPhysics articulation root was found; this USD is a scene, not an articulated robot.")
        raise UsdToUrdfError("Multiple articulation roots were found; load one robot at a time.")

    meters_per_unit = UsdGeom.GetStageMetersPerUnit(stage)
    root = articulation_roots[0]
    root_path = str(root.GetPath())
    bodies = {str(p.GetPath()): p for p in stage.Traverse() if p.HasAPI(UsdPhysics.RigidBodyAPI)}
    neighbors = defaultdict(set)
    for prim in stage.Traverse():
        if prim.IsA(UsdPhysics.Joint):
            targets = _joint_targets(UsdPhysics.Joint(prim))
            if targets and all(path in bodies for path in targets):
                parent, child = targets
                neighbors[parent].add(child)
                neighbors[child].add(parent)

    # USD permits the root API on a world joint, a body, or a containing prim.
    if root.IsA(UsdPhysics.Joint):
        anchor = UsdPhysics.Joint(root)
        seeds = [str(path) for rel in (anchor.GetBody0Rel(), anchor.GetBody1Rel())
                 for path in rel.GetForwardedTargets() if str(path) in bodies]
    elif root_path in bodies:
        seeds = [root_path]
    else:
        seeds = [path for path in bodies if path.startswith(root_path + "/")]
    connected = set(seeds)
    while seeds:
        for path in neighbors[seeds.pop()] - connected:
            connected.add(path)
            seeds.append(path)
    links_by_path = {path: prim for path, prim in bodies.items() if path in connected}
    if not links_by_path:
        raise UsdToUrdfError("The articulation root has no rigid-body links.")

    joints: list[dict[str, Any]] = []
    unsupported_joint_types: list[str] = []
    for prim in stage.Traverse():
        if not prim.IsA(UsdPhysics.Joint):
            continue
        targets = _joint_targets(UsdPhysics.Joint(prim))
        if targets is None or targets[0] not in links_by_path or targets[1] not in links_by_path:
            continue
        joint_type = "fixed"
        joint_api: Any = UsdPhysics.Joint(prim)
        if prim.IsA(UsdPhysics.RevoluteJoint):
            joint_type, joint_api = "revolute", UsdPhysics.RevoluteJoint(prim)
        elif prim.IsA(UsdPhysics.PrismaticJoint):
            joint_type, joint_api = "prismatic", UsdPhysics.PrismaticJoint(prim)
        elif not prim.IsA(UsdPhysics.FixedJoint):
            unsupported_joint_types.append(str(prim.GetTypeName()))
            continue
        axis = str(joint_api.GetAxisAttr().Get() or "X") if joint_type != "fixed" else "X"
        axis_vector = {"X": (1.0, 0.0, 0.0), "Y": (0.0, 1.0, 0.0), "Z": (0.0, 0.0, 1.0)}.get(axis.upper(), (1.0, 0.0, 0.0))
        local_pos = tuple(v * meters_per_unit for v in _vec3(joint_api.GetLocalPos0Attr().Get()))
        local_rot = joint_api.GetLocalRot0Attr().Get()
        if local_rot:
            origin_xyz, origin_rpy = local_pos, _quaternion_to_rpy(local_rot)
        else:
            origin_xyz, origin_rpy = local_pos, (0.0, 0.0, 0.0)
        lower = joint_api.GetLowerLimitAttr().Get() if joint_type != "fixed" else None
        upper = joint_api.GetUpperLimitAttr().Get() if joint_type != "fixed" else None
        if joint_type != "fixed":
            finite_lower = lower is not None and math.isfinite(lower)
            finite_upper = upper is not None and math.isfinite(upper)
            if joint_type == "revolute" and not finite_lower and not finite_upper:
                joint_type = "continuous"
            elif not (finite_lower and finite_upper):
                raise UsdToUrdfError(f"Cannot represent the joint limits on {prim.GetPath()} in URDF.")
            else:
                scale = math.pi / 180 if joint_type == "revolute" else meters_per_unit
                lower, upper = lower * scale, upper * scale
        joints.append({
            "name": _safe_name(str(prim.GetName()), "joint"),
            "parent": targets[0],
            "child": targets[1],
            "type": joint_type,
            "axis": axis_vector,
            "origin_xyz": origin_xyz,
            "origin_rpy": origin_rpy,
            "lower": lower,
            "upper": upper,
        })

    if not joints and len(links_by_path) > 1:
        raise UsdToUrdfError("No supported USD joints connected the articulation links.")

    child_paths = {joint["child"] for joint in joints}
    root_links = [path for path in links_by_path if path not in child_paths]
    if len(root_links) != 1:
        raise UsdToUrdfError("The USD articulation does not form one URDF tree.")

    children = defaultdict(list)
    for joint in joints:
        children[joint["parent"]].append(joint["child"])
    visited = set()
    pending = root_links.copy()
    while pending:
        path = pending.pop()
        if path in visited:
            raise UsdToUrdfError("The USD articulation has a cycle or multiple parents.")
        visited.add(path)
        pending.extend(children[path])
    if len(visited) != len(links_by_path):
        raise UsdToUrdfError("The USD articulation contains disconnected links.")

    robot_name = _safe_name(root.GetName(), "usd_robot")
    link_names = {path: _safe_name(path.rsplit("/", 1)[-1], "link") for path in links_by_path}
    robot = ET.Element("robot", name=robot_name)
    if len(set(link_names.values())) != len(link_names):
        raise UsdToUrdfError("USD link names must be unique after conversion.")
    for name in link_names.values():
        ET.SubElement(robot, "link", name=name)
    for joint in joints:
        node = ET.SubElement(robot, "joint", name=joint["name"], type=joint["type"])
        ET.SubElement(node, "parent", link=link_names[joint["parent"]])
        ET.SubElement(node, "child", link=link_names[joint["child"]])
        ET.SubElement(node, "origin", xyz=_vector_text(joint["origin_xyz"]), rpy=_vector_text(joint["origin_rpy"]))
        if joint["type"] != "fixed":
            ET.SubElement(node, "axis", xyz=_vector_text(joint["axis"]))
        if joint["type"] in ("prismatic", "revolute"):
            ET.SubElement(node, "limit", lower=f'{joint["lower"]:.9g}', upper=f'{joint["upper"]:.9g}',
                          effort="0", velocity="0")
    ET.indent(robot)
    urdf = ET.tostring(robot, encoding="unicode")

    warnings = [
        "Visual and collision geometry is not yet emitted into URDF; links were preserved so kinematics can be edited.",
        "Mass, inertia, materials, USD variants, and payload composition were not converted.",
    ]
    if unsupported_joint_types:
        warnings.append(f"Skipped unsupported joint types: {', '.join(sorted(set(unsupported_joint_types)))}.")
    return {
        "urdf": urdf,
        "report": {
            "linksConverted": len(links_by_path),
            "jointsConverted": len(joints),
            "warnings": warnings,
            "source": str(usd_path),
        },
    }
