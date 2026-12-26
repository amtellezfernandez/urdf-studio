"""Verify exported robot frames against the URDF and exercise the controls in Blender."""
import json
from pathlib import Path
import sys
import xml.etree.ElementTree as ET

import numpy as np


def node_matrix(node):
    if "matrix" in node:
        return np.array(node["matrix"]).reshape(4, 4).T
    matrix = np.eye(4)
    if "rotation" in node:
        x, y, z, w = node["rotation"]
        vector = np.array([x, y, z])
        cross = np.cross(vector, np.eye(3)).T
        matrix[:3, :3] += 2 * (w * cross + cross @ cross)
    matrix[:3, 3] = node.get("translation", [0, 0, 0])
    return matrix


def read_visuals(tree):
    nodes = tree["nodes"]
    transforms = {}
    colors = {}

    def visit(index, parent):
        node = nodes[index]
        matrix = node_matrix(node)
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
        if link.type != "EMPTY" or "joint_name" in link or link.hide_select:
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
    mimics = {}
    for joint in root.findall("joint"):
        mimic = joint.find("mimic")
        if mimic is not None:
            mimics[joint.get("name")] = {
                "joint": mimic.get("joint"),
                "multiplier": float(mimic.get("multiplier", 1)),
                "offset": float(mimic.get("offset", 0)),
            }

    def position(name):
        if name not in mimics:
            return positions.get(name, 0)
        mimic = mimics[name]
        return position(mimic["joint"]) * mimic["multiplier"] + mimic["offset"]

    for joint in root.findall("joint"):
        kind = joint.get("type")
        if kind not in ("revolute", "continuous", "prismatic"):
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
        value = position(name)
        if kind == "prismatic":
            frame[:3, 3] += value * (frame[:3, :3] @ axis)
        else:
            frame[:3, :3] = frame[:3, :3] @ rotation(axis, value)
        joints[name] = (parent, child, kind, value, frame, axis)
    return joints, mimics


def read_glb(path):
    data = path.read_bytes()
    assert data[:4] == b"glTF"
    tree = json.loads(data[20:20 + int.from_bytes(data[12:16], "little")])
    return tree, data[28 + int.from_bytes(data[12:16], "little"):]


def check_file(tree, joints, mimics):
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
        assert node["extras"].get("mimic") == mimics.get(name)
        np.testing.assert_allclose(node["extras"]["joint_position"], value, atol=1e-6)
        matrix = node_matrix(node)
        np.testing.assert_allclose(matrix[:3, 3], frame[:3, 3], atol=1e-6, err_msg=name)
        np.testing.assert_allclose(matrix[:3, 1], frame[:3, :3] @ axis, atol=1e-6, err_msg=name)
        child_matrix = np.array(link["matrix"]).reshape(4, 4).T
        np.testing.assert_allclose(matrix @ child_matrix, frame, atol=1e-6, err_msg=name)
    print(f"Verified {len(joints)} GLB joint frames against URDF")


def check_mimic_motion(tree, binary, joints, mimics):
    def samples(index):
        accessor = tree["accessors"][index]
        view = tree["bufferViews"][accessor["bufferView"]]
        assert accessor["componentType"] == 5126
        data = np.frombuffer(binary, dtype="<f4", count=view["byteLength"] // 4, offset=view["byteOffset"])
        return data.reshape(accessor["count"], -1)

    covered = set()
    for clip in tree["animations"]:
        tracks = {}
        for channel in clip["channels"]:
            target = channel["target"]
            node = tree["nodes"][target["node"]]
            name = node["extras"]["joint_name"]
            sampler = clip["samplers"][channel["sampler"]]
            times = samples(sampler["input"]).ravel()
            np.testing.assert_allclose(times[[0, -1]], [0, 2])
            assert sampler["interpolation"] == "LINEAR"
            values = samples(sampler["output"])
            path = target["path"]
            np.testing.assert_allclose(values[[0, -1]], [node[path], node[path]], atol=1e-6)
            tracks[name] = (times, values)

        def verify(motion):
            for name, mimic in mimics.items():
                if name in motion:
                    source = mimic["joint"]
                    np.testing.assert_allclose(motion[name], motion[source] * mimic["multiplier"], atol=1e-6)
                    covered.add(name)
            assert any(np.max(np.abs(delta)) > 1e-6 for delta in motion.values())

        def displacement(name, matrices):
            initial = matrices[0]
            if joints[name][2] == "prismatic":
                return (matrices[:, :3, 3] - initial[:3, 3]) @ initial[:3, 1]
            relative = initial[:3, :3].T @ matrices[:, :3, :3]
            return np.unwrap(np.arctan2(relative[:, 0, 2], relative[:, 0, 0]))

        motion = {}
        for name, (times, values) in tracks.items():
            np.testing.assert_array_equal(times, next(iter(tracks.values()))[0])
            path = "translation" if joints[name][2] == "prismatic" else "rotation"
            node = next(n for n in tree["nodes"] if n.get("extras", {}).get("joint_name") == name)
            motion[name] = displacement(name, np.array([node_matrix({**node, path: v}) for v in values]))
        verify(motion)
        if "bpy" in sys.modules:
            import bpy

            scene = bpy.context.scene
            controls = {obj["joint_name"]: obj for obj in scene.objects if "joint_name" in obj}
            poses = {name: [] for name in tracks}
            for frame in range(0, 2 * scene.render.fps + 1, scene.render.fps // 2):
                scene.frame_set(frame)
                for name in tracks:
                    poses[name].append(np.array(controls[name].matrix_local))
            # Blender converts glTF Y to local Z.
            basis = np.array([[1, 0, 0, 0], [0, 0, -1, 0], [0, 1, 0, 0], [0, 0, 0, 1]])
            measured = {name: displacement(name, basis.T @ np.array(pose) @ basis)
                        for name, pose in poses.items()}
            verify(measured)
            for name in tracks:
                np.testing.assert_allclose(measured[name][::2], motion[name][[0, len(times) // 2, -1]], atol=1e-6)
            print("Blender playback:", {name: delta.round(6).tolist() for name, delta in measured.items()})
    assert covered == set(mimics)


def check_rig(path, joints, mimics):
    import bpy

    def controls():
        return {obj["joint_name"]: obj for obj in bpy.context.scene.objects if "joint_name" in obj}

    def channel(name):
        return "location" if joints[name][2] == "prismatic" else "rotation_euler"

    def move(objects, amount, *, use_move_tool=False):
        for name, obj in objects.items():
            if name in mimics:
                continue
            if use_move_tool and channel(name) == "location":
                bpy.ops.object.select_all(action="DESELECT")
                obj.select_set(True)
                bpy.context.view_layer.objects.active = obj
                result = bpy.ops.transform.translate(
                    value=(0, 0, amount), orient_type="LOCAL", constraint_axis=(False, False, True)
                )
                assert result == {"FINISHED"}
            else:
                getattr(obj, channel(name)).z = amount
            np.testing.assert_allclose(getattr(obj, channel(name)).z, amount, atol=1e-6)
        bpy.context.view_layer.update()
        for name, mimic in mimics.items():
            source = mimic["joint"]
            travel = getattr(objects[source], channel(source)).z - baseline[source]
            expected = travel * mimic["multiplier"]
            np.testing.assert_allclose(getattr(objects[name], channel(name)).z, expected, atol=1e-6)
            assert objects[name].animation_data.drivers[0].is_valid
        for name, (_, child, kind, _, _, _) in joints.items():
            obj = objects[name]
            link = bpy.context.scene.objects[child]
            delta = getattr(obj, channel(name)).z
            if kind == "prismatic":
                shift = link.matrix_world.translation - initial[child].translation
                np.testing.assert_allclose(shift, obj.matrix_world.to_3x3().col[2] * delta, atol=1e-6)
        print("Manual joint motion:", {name: getattr(obj, channel(name)).z for name, obj in objects.items()})

    objects = controls()
    assert set(objects) == set(joints)
    baseline = {name: getattr(obj, channel(name)).z for name, obj in objects.items()}
    active = bpy.context.view_layer.objects.active
    active_name = active["joint_name"]
    assert active["joint_name"] not in mimics and active.select_get()
    assert bpy.context.scene.transform_orientation_slots[0].type == "LOCAL"
    assert all(image.packed_file for image in bpy.data.images if image.source == "FILE")
    initial = {obj.name: obj.matrix_world.copy() for obj in bpy.context.scene.objects}
    for name, (parent, child, _, _, frame, _) in joints.items():
        basis = np.array([[1, 0, 0, 0], [0, 0, -1, 0], [0, 1, 0, 0], [0, 0, 0, 1]])
        local = initial[parent].inverted() @ initial[child]
        np.testing.assert_allclose(basis.T @ np.array(local) @ basis, frame, atol=1e-6)
    move(objects, baseline[active_name] + 0.01, use_move_tool=True)
    saved = str(path.with_name("edited.blend"))
    bpy.ops.wm.save_as_mainfile(filepath=saved)
    bpy.ops.wm.open_mainfile(filepath=saved, use_scripts=False)
    move(controls(), baseline[active_name] - 0.005)
    move(controls(), baseline[active_name])
    for name, matrix in initial.items():
        np.testing.assert_allclose(bpy.context.scene.objects[name].matrix_world, matrix, atol=1e-6)
    print("Mimic drivers survived reopening the Blender file")


def check_limits(urdf, joints):
    import bpy
    from mathutils import Matrix

    objects = bpy.context.scene.objects
    for joint in ET.fromstring(urdf).findall("joint"):
        if joint.get("type") != "revolute":
            continue
        name = joint.get("name")
        _, child, _, value, _, _ = joints[name]
        control = objects[name]
        limit = joint.find("limit")
        assert control.lock_rotation[:] == (True, True, False)
        np.testing.assert_allclose(control.rotation_euler.z, value, atol=1e-6)
        ui = control.id_properties_ui("Angle").as_dict()
        assert ui["subtype"] == "ANGLE"
        np.testing.assert_allclose(control["Angle"], value, atol=1e-6)
        initial = objects[child].matrix_world.copy()
        pivot = control.matrix_world.copy()
        for key, direction in (("lower", -1), ("upper", 1)):
            bound = float(limit.get(key))
            assert control[key] == bound
            assert ui["min" if key == "lower" else "max"] == bound
            travel = bound - value
            target = pivot @ Matrix.Rotation(travel, 4, "Z") @ pivot.inverted() @ initial
            control.rotation_euler.z = bound
            bpy.context.view_layer.update()
            np.testing.assert_allclose(control["Angle"], bound, atol=1e-6)
            np.testing.assert_allclose(objects[child].matrix_world, target, atol=1e-5, err_msg=f"{name} Angle")
            control.rotation_euler.z = bound + direction * 0.25
            bpy.context.view_layer.update()
            np.testing.assert_allclose(control["Angle"], bound, atol=1e-6)
            if "--live-limits" in sys.argv:
                np.testing.assert_allclose(control.rotation_euler.z, bound, atol=1e-6, err_msg=f"{name} field")
            np.testing.assert_allclose(objects[child].matrix_world, target, atol=1e-5, err_msg=f"{name} {key}")
            control.rotation_euler.z = bound - direction * 0.05
            bpy.context.view_layer.update()
            bpy.ops.object.select_all(action="DESELECT")
            control.select_set(True)
            bpy.context.view_layer.objects.active = control
            bpy.ops.transform.rotate(value=-direction * 0.1, orient_axis="Z", orient_type="LOCAL")
            bpy.context.view_layer.update()
            np.testing.assert_allclose(control["Angle"], bound, atol=1e-6)
            if "--live-limits" in sys.argv:
                np.testing.assert_allclose(control.rotation_euler.z, bound, atol=1e-6, err_msg=f"{name} Rotate")
            np.testing.assert_allclose(objects[child].matrix_world, target, atol=1e-5, err_msg=f"{name} {key} tool")
            control.rotation_euler.z = value
            bpy.context.view_layer.update()
        np.testing.assert_allclose(objects[child].matrix_world, initial, atol=1e-5)
        print(f"{name}: verified stops at {limit.get('lower')} and {limit.get('upper')} rad")


def rotate_control(control, step):
    import bpy

    bpy.ops.object.select_all(action="DESELECT")
    control.select_set(True)
    bpy.context.view_layer.objects.active = control
    # Blender's Rotate operator uses the view-facing sign convention.
    result = bpy.ops.transform.rotate(value=-step, orient_axis="Z", orient_type="LOCAL")
    assert result == {"FINISHED"}
    bpy.context.view_layer.update()


def check_saved_angles(path, expected, joints, *, reopen):
    import bpy

    objects = bpy.context.scene.objects
    controls = {obj["joint_name"]: obj for obj in objects if "joint_name" in obj}
    assert len(controls) == 6 and set(controls) == set(joints)
    assert not bpy.app.autoexec_fail and not any(block.use_module for block in bpy.data.texts)
    assert not any(fn.__name__ == "clamp_angle_fields" for fn in bpy.app.handlers.depsgraph_update_post)
    # Keep every edit in place while moving the next joint.
    targets = {}
    for i, (name, (_, _, kind, start, _, _)) in enumerate(joints.items(), 1):
        assert kind == "revolute"
        control = controls[name]
        target = (-1) ** i * i * 0.1
        assert control["lower"] < target < control["upper"]
        targets[name] = target
        if not reopen:
            rotate_control(control, target - start)

    frames, _ = joint_frames(expected["urdf"], targets)
    links, _ = read_blender()
    for name, (parent, child, _, angle, frame, _) in frames.items():
        control = controls[name]
        np.testing.assert_allclose(control.rotation_euler.z, angle, atol=1e-6, err_msg=name)
        np.testing.assert_allclose(control["Angle"], angle, atol=1e-6, err_msg=name)
        local = np.linalg.inv(links[parent]) @ links[child]
        np.testing.assert_allclose(local, frame, atol=1e-5, rtol=0, err_msg=child)
        print(f"{name}: Rotation Z and Angle agree at {angle:+.1f} rad")

    if not reopen:
        bpy.ops.wm.save_as_mainfile(filepath=str(path), check_existing=False)
    else:
        # A stale saved value alone could pass. Check that the driver still responds.
        for name, target in targets.items():
            rotate_control(controls[name], 0.05)
            np.testing.assert_allclose(controls[name]["Angle"], target + 0.05, atol=1e-6, err_msg=name)
        print("All six Angle drivers responded after reopening with scripts disabled")


def check_motion(joints, follow, *, use_rotate_tool=False):
    import bpy
    from mathutils import Matrix

    objects = bpy.context.scene.objects
    controls = {obj["joint_name"]: obj for obj in objects if "joint_name" in obj}
    assert set(controls) == set(joints)
    for name, (parent, child, kind, value, _, _) in joints.items():
        control = controls[name]
        assert control.type == "EMPTY" and control in objects[parent].children_recursive
        assert objects[child] in control.children_recursive
        assert not control.hide_select and control.visible_get()
        np.testing.assert_allclose(control["joint_position"], value, atol=1e-6)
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
        if use_rotate_tool and kind != "prismatic":
            rotate_control(control, step)
        else:
            control.matrix_basis = original @ turn
            bpy.context.view_layer.update()
        motion = pivot @ turn @ pivot.inverted()
        if use_rotate_tool and "Angle" in control:
            np.testing.assert_allclose(control["Angle"], value + step, atol=1e-6, err_msg=name)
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
        if use_rotate_tool and "Angle" in control:
            # Enter an absolute value immediately after Rotate, without resetting.
            entered = value + step / 2
            control.rotation_euler.z = entered
            bpy.context.view_layer.update()
            np.testing.assert_allclose(control["Angle"], entered, atol=1e-6, err_msg=name)
            target = pivot @ Matrix.Rotation(step / 2, 4, "Z") @ pivot.inverted() @ before[objects[child]]
            np.testing.assert_allclose(objects[child].matrix_world, target, atol=1e-5, err_msg=name)
            control.rotation_euler.z = value
            bpy.context.view_layer.update()
            np.testing.assert_allclose(control["Angle"], value, atol=1e-6, err_msg=name)
            np.testing.assert_allclose(objects[child].matrix_world, before[objects[child]], atol=1e-5)
        else:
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
    joints, mimics = joint_frames(expected["urdf"], expected["positions"])
    if "--rig" in sys.argv:
        check_rig(path, joints, mimics)
        sys.exit(0)
    if "--save-angles" in sys.argv or "--reopen-angles" in sys.argv:
        check_saved_angles(path, expected, joints, reopen="--reopen-angles" in sys.argv)
        sys.exit(0)
    if "--blend" in sys.argv:
        print(f"Checking native Blender file {path.name}")
        if "--live-limits" in sys.argv:
            import bpy

            assert not bpy.app.autoexec_fail, bpy.app.autoexec_fail_message
            assert sum(fn.__name__ == "clamp_angle_fields" for fn in bpy.app.handlers.depsgraph_update_post) == 1
            print("Checking Studio-launched Rotation Z limits")
        else:
            import bpy

            assert not bpy.app.autoexec_fail
            assert not any(block.use_module for block in bpy.data.texts)
            print("Checking absolute Rotation Z and Angle readouts with scripts disabled")
        check_appearance(None, expected)
        check_limits(expected["urdf"], joints)
        check_motion(joints, expected.get("follow"), use_rotate_tool=True)
        sys.exit(0)
    tree, binary = read_glb(path)
    check_file(tree, joints, mimics)
    if "bpy" in sys.modules:
        import bpy

        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.ops.import_scene.gltf(filepath=str(path.resolve()))
        bpy.context.view_layer.update()
        if not mimics:
            check_motion(joints, expected.get("follow"))
    if mimics:
        check_mimic_motion(tree, binary, joints, mimics)
    if "appearance" in expected:
        check_appearance(tree, expected)
