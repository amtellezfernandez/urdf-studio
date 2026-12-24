"""URDF joint frames and synchronized motion for standalone glTF exports."""
from __future__ import annotations

from collections import defaultdict
from typing import TYPE_CHECKING

import numpy as np
from scipy.spatial.transform import Rotation

if TYPE_CHECKING:
    import yourdfpy


def _resolve_drives(robot):
    """Express each joint as scale * independent position + offset, even for nested mimics."""
    drives = {}
    for joint in robot.robot.joints:
        if joint.type not in ("revolute", "continuous", "prismatic"):
            continue
        source = joint
        scale, offset = 1.0, 0.0
        seen = set()
        while source.mimic is not None:
            if source.name in seen:
                raise ValueError(f"Cyclic mimic joint: {joint.name}")
            seen.add(source.name)
            mimic = source.mimic
            offset += scale * mimic.offset
            scale *= mimic.multiplier
            source = robot.joint_map.get(mimic.joint)
            if source is None or source.type not in ("revolute", "continuous", "prismatic"):
                raise ValueError(f"Invalid mimic source: {mimic.joint}")
        drives[joint.name] = (source.name, scale, offset)
    return drives


def add_joint_controls(robot: yourdfpy.URDF, buffers: dict, tree: dict) -> None:
    nodes = tree["nodes"]
    indices = {node["name"]: i for i, node in enumerate(nodes)}
    positions = {
        name: float(robot.cfg[dofs[0]])
        for name, dofs in zip(robot.actuated_joint_names, robot.actuated_dof_indices)
    }
    groups = defaultdict(list)
    for name, (source, scale, offset) in _resolve_drives(robot).items():
        joint = robot.joint_map[name]
        parent = nodes[indices[joint.parent]]
        child_index = indices[joint.child]
        child = nodes[child_index]
        axis = np.asarray(joint.axis, dtype=float)
        length = np.linalg.norm(axis)
        if not np.isfinite(length) or length == 0:
            raise ValueError(f"Invalid joint axis: {name}")
        axis = axis / length
        # Local glTF Y becomes local Z in Blender. Undo the basis on the link
        # so the control can move without changing the saved visual pose.
        basis = np.eye(4)
        basis[:3, :3] = Rotation.align_vectors([axis], [[0, 1, 0]])[0].as_matrix()
        value = positions[source] * scale + offset
        local = robot.scene.graph.get(joint.child, joint.parent)[0]
        if joint.mimic is not None:
            # yourdfpy only resolves direct mimics. Use the composed position
            # for chains and ignore any stale follower value sent by the UI.
            local = np.eye(4) if joint.origin is None else joint.origin.copy()
            if joint.type == "prismatic":
                local[:3, 3] += value * (local[:3, :3] @ axis)
            else:
                local[:3, :3] = local[:3, :3] @ Rotation.from_rotvec(value * axis).as_matrix()
        extras = {
            "joint_type": joint.type,
            "joint_name": name,
            "joint_position": value,
            "joint_axis": axis.tolist(),
        }
        if joint.mimic is not None:
            extras["mimic"] = {
                "joint": joint.mimic.joint,
                "multiplier": joint.mimic.multiplier,
                "offset": joint.mimic.offset,
            }
        if joint.limit and joint.type != "continuous":
            for key in ("lower", "upper"):
                limit = getattr(joint.limit, key)
                if limit is not None and np.isfinite(limit):
                    extras[key] = float(limit)
        control = {
            "name": name if name not in indices else f"joint:{name}",
            "matrix": (local @ basis).T.ravel().tolist(),
            "children": [child_index],
            "extras": extras,
        }
        child["matrix"] = basis.ravel().tolist()
        parent["children"][parent["children"].index(child_index)] = len(nodes)
        groups[source].append((len(nodes), scale, offset))
        nodes.append(control)

    for source, members in groups.items():
        if len(members) > 1:
            _animate_group(tree, buffers, robot.joint_map[source], positions[source], members)


def _accessor(tree, buffers, values, kind):
    data = np.asarray(values, dtype="<f4")
    index = len(tree["accessors"])
    key = f"joint-motion-{index}"
    accessor = {"bufferView": len(buffers), "componentType": 5126, "count": len(data), "type": kind}
    if kind == "SCALAR":
        accessor.update(min=[float(data.min())], max=[float(data.max())])
    buffers[key] = data.tobytes()
    tree["accessors"][key] = accessor
    return index


def _animate_group(tree, buffers, source, start, members):
    """Animate only the coupled joints, starting and ending at the exported pose."""
    low, high = -np.inf, np.inf
    for index, scale, offset in members:
        if not scale:
            continue
        extras = tree["nodes"][index]["extras"]
        bounds = sorted((extras.get(key, default) - offset) / scale
                        for key, default in (("lower", -np.inf), ("upper", np.inf)))
        low, high = max(low, bounds[0]), min(high, bounds[1])
    if low > high or not low - 1e-9 <= start <= high + 1e-9:
        return
    step = 0.01 if source.type == "prismatic" else 0.25
    end = high if high - start >= start - low else low
    if not np.isfinite(end):
        end = start + step if high == np.inf else start - step
    if end == start:
        return
    # Keep quaternion arcs shorter than pi even for geared followers.
    rotation_scale = max(
        (abs(scale) for i, scale, _ in members if tree["nodes"][i]["extras"]["joint_type"] != "prismatic"),
        default=0,
    )
    segments = max(1, int(np.ceil(abs(end - start) * rotation_scale / 1.5)))
    if segments > 1024:
        raise ValueError(f"Excessive mimic motion: {source.name}")
    times = np.linspace(0, 2, 2 * segments + 1)
    delta = (end - start) * (1 - np.abs(times - 1))
    clock = _accessor(tree, buffers, times, "SCALAR")
    clip = {"name": f"{source.name} mimic", "channels": [], "samplers": []}
    for index, scale, _ in members:
        node = tree["nodes"][index]
        matrix = np.array(node.pop("matrix")).reshape(4, 4).T
        rotation = Rotation.from_matrix(matrix[:3, :3])
        node["translation"] = matrix[:3, 3].tolist()
        node["rotation"] = rotation.as_quat().tolist()
        if node["extras"]["joint_type"] == "prismatic":
            path, kind = "translation", "VEC3"
            values = matrix[:3, 3] + np.outer(delta * scale, matrix[:3, 1])
        else:
            path, kind = "rotation", "VEC4"
            values = (rotation * Rotation.from_rotvec(np.outer(delta * scale, [0, 1, 0]))).as_quat()
        output = _accessor(tree, buffers, values, kind)
        clip["channels"].append({"sampler": len(clip["samplers"]), "target": {"node": index, "path": path}})
        clip["samplers"].append({"input": clock, "output": output, "interpolation": "LINEAR"})
    tree.setdefault("animations", []).append(clip)
