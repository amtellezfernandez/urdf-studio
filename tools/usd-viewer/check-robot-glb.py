"""Verify joint frames against the source URDF and exercise the imported GLB in Blender."""
import json
from pathlib import Path
import sys
import xml.etree.ElementTree as ET

import numpy as np


def read_visuals(tree):
    nodes = tree["nodes"]
    transforms = {}
    colors = {}

    def visit(index, parent):
        node = nodes[index]
        matrix = np.array(node.get("matrix", np.eye(4).ravel())).reshape(4, 4).T
        world = parent @ matrix
        if "mesh" not in node:
            if "joint_name" in node.get("extras", {}):
                assert len(node["children"]) == 1
                visit(node["children"][0], world)
                return
            transforms[node["name"]] = world
            colors[node["name"]] = {}
            for child in node.get("children", []):
                visual = nodes[child]
                if "mesh" not in visual:
                    visit(child, world)
                    continue
                primitive = tree["meshes"][visual["mesh"]]["primitives"][0]
                assert "COLOR_0" not in primitive["attributes"]
                material = tree["materials"][primitive["material"]]
                colors[node["name"]][visual["name"]] = (
                    material["name"], material["pbrMetallicRoughness"]["baseColorFactor"]
                )

    for index in tree["scenes"][tree["scene"]]["nodes"]:
        visit(index, np.eye(4))
    return transforms, colors


def read_blender():
    import bpy

    # Blender imports glTF's Y-up frame into its Z-up frame.
    basis = np.array([[1, 0, 0, 0], [0, 0, -1, 0], [0, 1, 0, 0], [0, 0, 0, 1]])
    transforms = {}
    colors = {}
    for link in bpy.context.scene.objects:
        if link.type != "EMPTY" or "joint_name" in link:
            continue
        transforms[link.name] = basis.T @ np.array(link.matrix_world) @ basis
        colors[link.name] = {}
        for visual in link.children:
            if visual.type != "MESH":
                continue
            material = visual.material_slots[0].material
            shader = next(node for node in material.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
            rgba = list(shader.inputs["Base Color"].default_value)
            rgba[3] = shader.inputs["Alpha"].default_value
            colors[link.name][visual.name] = (material.name, rgba)
    return transforms, colors


def rotation(axis, angle):
    cross = np.cross(axis, np.eye(3)).T
    return np.eye(3) + np.sin(angle) * cross + (1 - np.cos(angle)) * cross @ cross


def joint_frames(urdf, positions):
    root = ET.fromstring(urdf)
    joints = {}
    for joint in root.findall("joint"):
        kind = joint.get("type")
        if kind not in ("revolute", "continuous", "prismatic") or joint.find("mimic") is not None:
            continue
        name = joint.get("name")
        parent = joint.find("parent").get("link")
        child = joint.find("child").get("link")
        axis_node = joint.find("axis")
        axis = np.fromstring(axis_node.get("xyz", "1 0 0") if axis_node is not None else "1 0 0", sep=" ")
        axis /= np.linalg.norm(axis)
        origin = joint.find("origin")
        frame = np.eye(4)
        if origin is not None:
            frame[:3, 3] = np.fromstring(origin.get("xyz", "0 0 0"), sep=" ")
            angles = np.fromstring(origin.get("rpy", "0 0 0"), sep=" ")
            for direction, angle in zip(np.eye(3), angles):
                frame[:3, :3] = rotation(direction, angle) @ frame[:3, :3]
        value = positions.get(name, 0)
        if kind == "prismatic":
            frame[:3, 3] += value * (frame[:3, :3] @ axis)
        else:
            frame[:3, :3] = frame[:3, :3] @ rotation(axis, value)
        joints[name] = (parent, child, kind, value, frame, axis)
    return joints


def read_glb(path):
    data = path.read_bytes()
    assert data[:4] == b"glTF"
    tree = json.loads(data[20:20 + int.from_bytes(data[12:16], "little")])
    return tree


def check_file(tree, joints):
    nodes = tree["nodes"]
    controls = {node["extras"]["joint_name"]: i for i, node in enumerate(nodes)
                if "joint_name" in node.get("extras", {})}
    assert set(controls) == set(joints)
    parents = {child: i for i, node in enumerate(nodes) for child in node.get("children", [])}
    for name, (parent, child, kind, value, frame, axis) in joints.items():
        index = controls[name]
        node = nodes[index]
        assert nodes[parents[index]]["name"] == parent
        assert len(node["children"]) == 1
        link = nodes[node["children"][0]]
        assert link["name"] == child
        assert node["extras"]["joint_type"] == kind
        np.testing.assert_allclose(node["extras"]["joint_position"], value, atol=1e-6)
        matrix = np.array(node["matrix"]).reshape(4, 4).T
        np.testing.assert_allclose(matrix[:3, 3], frame[:3, 3], atol=1e-6, err_msg=name)
        np.testing.assert_allclose(matrix[:3, 1], frame[:3, :3] @ axis, atol=1e-6, err_msg=name)
        child_matrix = np.array(link["matrix"]).reshape(4, 4).T
        np.testing.assert_allclose(matrix @ child_matrix, frame, atol=1e-6, err_msg=name)
    print(f"Verified {len(joints)} GLB joint frames against URDF")


def check_motion(joints, follow):
    import bpy
    from mathutils import Matrix

    objects = bpy.context.scene.objects
    controls = {obj["joint_name"]: obj for obj in objects if "joint_name" in obj}
    assert set(controls) == set(joints)
    for name, (parent, child, kind, value, _, _) in joints.items():
        control = controls[name]
        assert control.type == "EMPTY" and control.parent == objects[parent]
        assert objects[child].parent == control
        original = control.matrix_basis.copy()
        pivot = control.matrix_world.copy()
        before = {obj: obj.matrix_world.copy() for obj in objects}
        local = {obj: obj.matrix_local.copy() for obj in control.children_recursive}
        step = 0.01 if kind == "prismatic" else 0.15
        if value + step > control.get("upper", np.inf):
            step = -step
        if kind == "prismatic":
            assert not control.lock_location[2]
            turn = Matrix.Translation((0, 0, step))
        else:
            assert not control.lock_rotation[2]
            turn = Matrix.Rotation(step, 4, "Z")
        control.matrix_basis = original @ turn
        bpy.context.view_layer.update()
        motion = pivot @ turn @ pivot.inverted()
        for obj, initial in before.items():
            target = motion @ initial if obj in local or obj == control else initial
            np.testing.assert_allclose(obj.matrix_world, target, atol=1e-5, rtol=0, err_msg=obj.name)
        for obj, initial in local.items():
            np.testing.assert_allclose(obj.matrix_local, initial, atol=1e-5, rtol=0, err_msg=obj.name)
        if follow and name == follow[0]:
            follower = controls[follow[1]]
            assert follower in local
            distance = (follower.matrix_world.translation - before[follower].translation).length
            assert distance > 0.01
            print(f"{name} moved {follow[1]} {distance:.4f} m with unchanged local pose")
        control.matrix_basis = original
        bpy.context.view_layer.update()
    print(f"Moved {len(controls)} independent joints in Blender")


def check_appearance(tree, expected):
    transforms, colors = read_blender() if "bpy" in sys.modules else read_visuals(tree)
    assert len(transforms) == 7 and set(transforms) == set(expected["transforms"])
    base = np.linalg.inv(transforms["base_link"])
    for name, matrix in expected["transforms"].items():
        actual = base @ transforms[name]
        target = np.array(matrix).reshape(4, 4).T
        np.testing.assert_allclose(actual, target, atol=1e-5, rtol=0, err_msg=name)
        visuals = expected["appearance"][name]["visuals"]
        assert len(colors[name]) == len(visuals)
        for visual in visuals:
            filename = Path(visual["mesh"]).name
            finish, rgba = colors[name][filename]
            assert finish == visual["name"], (name, filename, finish)
            np.testing.assert_allclose(rgba, visual["rgba"], atol=1e-6, rtol=0, err_msg=filename)
        print(f"{name}: {len(visuals)} visuals, pose error {np.max(np.abs(actual - target)):.2g}")


if __name__ == "__main__":
    path = Path(sys.argv[-2])
    expected = json.loads(Path(sys.argv[-1]).read_text())
    joints = joint_frames(expected["urdf"], expected["positions"])
    tree = read_glb(path)
    check_file(tree, joints)
    if "bpy" in sys.modules:
        import bpy

        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.ops.import_scene.gltf(filepath=str(path.resolve()))
        bpy.context.view_layer.update()
        check_motion(joints, expected.get("follow"))
    if "appearance" in expected:
        check_appearance(tree, expected)
