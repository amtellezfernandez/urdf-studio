"""Conservative OpenUSD articulation to URDF conversion.

This intentionally converts only stages with a UsdPhysics articulation root and
rigid-body links connected by supported Physics joints. Generic USD scenes are
not treated as robots.
"""

from __future__ import annotations

import base64
from collections import defaultdict
import hashlib
import math
from xml.etree import ElementTree as ET
from pathlib import Path
from typing import Any

import numpy as np

from backend.services.world_usd_interchange import WorldUsdInterchangeError, _require_pxr, _triangulate
from backend.services.usd_textures import texture_inputs, textured_glb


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


def _joint_frame(gf, position, rotation):
    frame = gf.Matrix4d(1).SetRotate(gf.Quatd(rotation))
    frame.SetTranslateOnly(gf.Vec3d(position))
    return frame


def _add_inertial(link, body, body_to_link, meters, kilograms, gf, physics):
    if not body.HasAPI(physics.MassAPI):
        return False
    properties = physics.MassAPI(body)
    mass = properties.GetMassAttr().Get()
    diagonal = np.asarray(properties.GetDiagonalInertiaAttr().Get(), dtype=float)
    center = np.asarray(properties.GetCenterOfMassAttr().Get(), dtype=float)
    axes = properties.GetPrincipalAxesAttr().Get()
    # OpenUSD uses zero mass/diagonal and an infinite center for unspecified values.
    if (not math.isfinite(mass) or mass <= 0 or not np.isfinite(center).all()
            or not np.isfinite(diagonal).all() or np.any(diagonal < 0) or not diagonal.any()
            or not math.isfinite(axes.GetLength()) or axes.GetLength() == 0):
        return False

    com = body_to_link.Transform(gf.Vec3d(*center)) * meters
    # Gf uses row vectors. Rotate principal moments into the URDF link axes,
    # keeping the tensor about the center of mass.
    principal_to_body = gf.Matrix4d(1).SetRotate(gf.Quatd(axes).GetNormalized())
    rotation = np.asarray(principal_to_body * body_to_link)[:3, :3]
    tensor = rotation.T @ np.diag(diagonal) @ rotation * (kilograms * meters**2)
    inertial = ET.SubElement(link, "inertial")
    ET.SubElement(inertial, "origin", xyz=_vector_text(com), rpy="0 0 0")
    ET.SubElement(inertial, "mass", value=f"{mass * kilograms:.9g}")
    ET.SubElement(inertial, "inertia", {
        f"i{axis}{other}": f"{tensor[i, j]:.9g}"
        for i, axis in enumerate("xyz")
        for j, other in enumerate("xyz") if j >= i
    })
    return True


def _mesh_triangles(mesh, transform, scale):
    points = np.asarray(mesh.GetPointsAttr().Get(), dtype=np.float64)
    counts = mesh.GetFaceVertexCountsAttr().Get()
    indices = mesh.GetFaceVertexIndicesAttr().Get()
    if not counts or not indices or sum(counts) != len(indices) or min(indices) < 0 or max(indices) >= len(points):
        raise UsdToUrdfError(f"Invalid mesh topology at {mesh.GetPath()}.")
    corners = np.asarray(_triangulate(counts, range(len(indices))), dtype=np.int64)
    if not len(corners):
        raise UsdToUrdfError(f"Empty mesh at {mesh.GetPath()}.")
    matrix = np.asarray(transform)
    vertices = (points @ matrix[:3, :3] + matrix[3, :3]) * scale
    if not np.isfinite(vertices).all():
        raise UsdToUrdfError(f"Invalid mesh coordinates at {mesh.GetPath()}.")
    if (mesh.GetOrientationAttr().Get() == "leftHanded") != (np.linalg.det(matrix[:3, :3]) < 0):
        corners = corners[:, ::-1]
    face_ids = np.repeat(np.arange(len(counts)), np.maximum(np.asarray(counts) - 2, 0))
    return vertices[np.asarray(indices)[corners]], corners, face_ids


def _mesh_bytes(triangles):
    normals = np.cross(triangles[:, 1] - triangles[:, 0], triangles[:, 2] - triangles[:, 0])
    lengths = np.linalg.norm(normals, axis=1, keepdims=True)
    # Binary STL stores one normal, three vertices and a two-byte attribute per face.
    records = np.zeros(len(triangles), dtype=[("normal", "<f4", 3), ("vertices", "<f4", (3, 3)), ("attribute", "<u2")])
    records["normal"] = normals / np.where(lengths == 0, 1, lengths)
    records["vertices"] = triangles
    return bytes(80) + len(triangles).to_bytes(4, "little") + records.tobytes()


def _surface_value(shader, name):
    if not shader:
        return None
    attribute = shader.GetInput(name)
    if not attribute:
        return None
    for source in attribute.GetValueProducingAttributes():
        value = source.Get()
        if value is not None:
            return value
    return None


def _visual_material(prim, mesh, shade, warnings):
    material, _ = shade.MaterialBindingAPI(prim).ComputeBoundMaterial()
    shader = material.ComputeSurfaceSource()[0] if material else None
    maps = texture_inputs(shader, shade)
    color = _surface_value(shader, "diffuseColor")
    opacity = _surface_value(shader, "opacity")
    if "diffuseColor" in maps:
        color = (1, 1, 1)
    elif color is None:
        color = _surface_value(shader, "diffuse_color_constant")
    if opacity is None:
        opacity = _surface_value(shader, "opacity_constant")
    if color is None:
        colors = mesh.GetDisplayColorPrimvar().ComputeFlattened()
        if colors and len(colors) == 1:
            color = colors[0]
        elif material or colors:
            warnings.add(f"No constant color for {prim.GetPath()}.")
    if opacity is None:
        opacities = mesh.GetDisplayOpacityPrimvar().ComputeFlattened()
        opacity = opacities[0] if opacities and len(opacities) == 1 else 1.0
    if color is None and opacity == 1.0 and not maps:
        return None
    rgba = (*color, opacity) if color is not None else (1, 1, 1, opacity)
    if not all(math.isfinite(v) and 0 <= v <= 1 for v in rgba):
        warnings.add(f"Invalid material color for {prim.GetPath()}.")
        return None
    name = material.GetPrim().GetName() if material else "displayColor"
    return name, _vector_text(rgba), tuple(maps.items())


def _visual_groups(mesh, face_ids, shade, warnings):
    # Subset indices refer to original polygon faces, before triangulation.
    subsets = shade.MaterialBindingAPI(mesh.GetPrim()).GetMaterialBindSubsets()
    assignments = np.full(len(mesh.GetFaceVertexCountsAttr().Get()), -1, dtype=int)
    groups = {}
    for index, subset in enumerate(subsets):
        indices = np.asarray(subset.GetIndicesAttr().Get(), dtype=int)
        if np.any(indices < 0) or np.any(indices >= len(assignments)) or np.any(assignments[indices] != -1):
            raise UsdToUrdfError(f"Invalid or overlapping material faces at {subset.GetPath()}.")
        assignments[indices] = index
    for index in np.unique(assignments):
        prim = mesh.GetPrim() if index == -1 else subsets[index].GetPrim()
        key = _visual_material(prim, mesh, shade, warnings)
        groups.setdefault(key, []).append(index)
    for key, indices in groups.items():
        yield key, np.isin(assignments[face_ids], indices)


def _attach_geometry(urdf, bodies, names, frames, scale, usd, geom, physics, shade, root):
    robot = ET.fromstring(urdf)
    links = {link.get("name"): link for link in robot.findall("link")}
    cache = geom.XformCache()
    assets = {}
    filenames = {}
    materials = {}
    warnings = set()

    def add_mesh(link, kind, triangles, glb=None):
        data = glb if glb is not None else _mesh_bytes(triangles)
        digest = hashlib.sha256(data).digest()
        if digest not in filenames:
            extension = "glb" if glb is not None else "stl"
            filename = f"meshes/{link.get('name')}_{len(assets)}.{extension}"
            filenames[digest] = filename
            assets[filename] = base64.b64encode(data).decode("ascii")
        element = ET.SubElement(link, kind)
        ET.SubElement(ET.SubElement(element, "geometry"), "mesh", filename=filenames[digest])
        return element

    for path, body in bodies.items():
        link = links[names[path]]
        body_inverse = cache.GetLocalToWorldTransform(body).GetInverse()
        for prim in usd.PrimRange(body, usd.TraverseInstanceProxies()):
            if prim != body and prim.HasAPI(physics.RigidBodyAPI):
                continue
            if not prim.IsA(geom.Mesh):
                continue
            owner = prim
            while owner != body and not owner.HasAPI(physics.RigidBodyAPI):
                owner = owner.GetParent()
            if owner != body:
                continue
            transform = cache.GetLocalToWorldTransform(prim) * body_inverse * frames[path].GetInverse()
            mesh = geom.Mesh(prim)
            triangles, corners, face_ids = _mesh_triangles(mesh, transform, scale)
            if prim.HasAPI(physics.CollisionAPI):
                add_mesh(link, "collision", triangles)
            if geom.Imageable(prim).ComputePurpose() != "guide" and geom.Imageable(prim).ComputeVisibility() != "invisible":
                for key, mask in _visual_groups(mesh, face_ids, shade, warnings):
                    if not mask.any():
                        continue
                    glb = None
                    if key and key[2]:
                        name, rgba, maps = key
                        glb = textured_glb(mesh, triangles[mask], corners[mask], face_ids[mask],
                                           dict(maps), root, name, list(map(float, rgba.split())), warnings)
                    visual = add_mesh(link, "visual", triangles[mask], glb)
                    if key is None:
                        continue
                    if key not in materials:
                        name, rgba, _ = key
                        unique = name
                        suffix = 2
                        while unique in materials.values():
                            unique = f"{name}_{suffix}"
                            suffix += 1
                        materials[key] = unique
                        definition = ET.Element("material", name=unique)
                        ET.SubElement(definition, "color", rgba=rgba)
                        robot.insert(len(materials) - 1, definition)
                    ET.SubElement(visual, "material", name=materials[key])
    if assets:
        ET.indent(robot)
        urdf = ET.tostring(robot, encoding="unicode")
    return urdf, assets, sorted(warnings)


def convert_usd_to_urdf(usd_path: str | Path, package_root: Path | None = None) -> dict[str, Any]:
    try:
        Gf, _Sdf, Usd, UsdGeom, UsdPhysics, UsdShade, _Vt = _require_pxr()
    except WorldUsdInterchangeError as exc:
        raise UsdToUrdfError(str(exc)) from exc

    try:
        stage = Usd.Stage.Open(str(usd_path))
    except RuntimeError as exc:
        raise UsdToUrdfError("Could not open the USD stage. Check the file and its referenced layers.") from exc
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

    frames = {path: Gf.Matrix4d(1) for path in links_by_path}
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
        parent_frame = _joint_frame(Gf, joint_api.GetLocalPos0Attr().Get(), joint_api.GetLocalRot0Attr().Get())
        frames[targets[1]] = _joint_frame(Gf, joint_api.GetLocalPos1Attr().Get(), joint_api.GetLocalRot1Attr().Get())
        lower = joint_api.GetLowerLimitAttr().Get() if joint_type != "fixed" else None
        upper = joint_api.GetUpperLimitAttr().Get() if joint_type != "fixed" else None
        if joint_type != "fixed":
            finite_lower = lower is not None and math.isfinite(lower)
            finite_upper = upper is not None and math.isfinite(upper)
            if joint_type == "revolute" and not finite_lower and not finite_upper:
                joint_type = "continuous"
            elif not (finite_lower and finite_upper) or lower > upper:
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
            "path": str(prim.GetPath()),
            "parent_frame": parent_frame,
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
        frame = joint["parent_frame"] * frames[joint["parent"]].GetInverse()
        xyz = _vec3(frame.ExtractTranslation())
        joint["origin_rpy"] = _quaternion_to_rpy(frame.ExtractRotation().GetQuaternion())
        joint["origin_xyz"] = [value * meters_per_unit for value in xyz]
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
    if len({joint["name"] for joint in joints}) != len(joints):
        raise UsdToUrdfError("USD joint names must be unique after conversion.")
    kilograms_per_unit = UsdPhysics.GetStageKilogramsPerUnit(stage)
    missing_inertials = []
    for path, name in link_names.items():
        link = ET.SubElement(robot, "link", name=name)
        if not _add_inertial(link, links_by_path[path], frames[path].GetInverse(),
                             meters_per_unit, kilograms_per_unit, Gf, UsdPhysics):
            missing_inertials.append(name)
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

    urdf, assets, warnings = _attach_geometry(
        urdf, links_by_path, link_names, frames, meters_per_unit, Usd, UsdGeom, UsdPhysics, UsdShade,
        (package_root or Path(usd_path).parent).resolve(),
    )
    if missing_inertials:
        warnings.insert(0, "Incomplete mass or inertia data for: " + ", ".join(missing_inertials))
    if not assets:
        warnings.insert(0, "No supported mesh geometry was found. The URDF contains only links and joints.")
    if unsupported_joint_types:
        warnings.append(f"Skipped unsupported joint types: {', '.join(sorted(set(unsupported_joint_types)))}.")
    return {
        "urdf": urdf,
        "meshAssets": assets,
        "jointNames": {joint["path"]: joint["name"] for joint in joints},
        "jointScales": {joint["path"]: meters_per_unit for joint in joints if joint["type"] == "prismatic"},
        "report": {
            "linksConverted": len(links_by_path),
            "inertialsConverted": len(links_by_path) - len(missing_inertials),
            "jointsConverted": len(joints),
            "warnings": warnings,
            "source": str(usd_path),
        },
    }
