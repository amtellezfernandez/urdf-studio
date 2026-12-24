"""Compare the recovered Studio robot with its exported GLB, optionally inside Blender."""

import json
from pathlib import Path
import sys

import numpy as np


def read_glb(path):
    data = path.read_bytes()
    assert data[:4] == b"glTF"
    tree = json.loads(data[20:20 + int.from_bytes(data[12:16], "little")])
    nodes = tree["nodes"]
    transforms = {}
    colors = {}

    def visit(index, parent):
        node = nodes[index]
        matrix = np.array(node.get("matrix", np.eye(4).ravel())).reshape(4, 4).T
        world = parent @ matrix
        if "mesh" not in node:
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


def read_blender(path):
    import bpy

    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(path.resolve()))
    bpy.context.view_layer.update()
    # Blender imports glTF's Y-up frame into its Z-up frame.
    basis = np.array([[1, 0, 0, 0], [0, 0, -1, 0], [0, 1, 0, 0], [0, 0, 0, 1]])
    transforms = {}
    colors = {}
    for link in bpy.context.scene.objects:
        if link.type != "EMPTY":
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


def check(path, expected):
    transforms, colors = read_blender(path) if "bpy" in sys.modules else read_glb(path)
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
    check(Path(sys.argv[-2]), json.loads(Path(sys.argv[-1]).read_text()))
