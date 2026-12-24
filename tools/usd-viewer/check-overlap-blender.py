"""Check the material and UVs on the downloaded GLB using Blender's importer."""

import sys
from pathlib import Path

import bpy
import numpy as np


bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(Path(sys.argv[-1]).resolve()))
arm = next(obj for obj in bpy.context.scene.objects if obj.type == "MESH" and len(obj.data.polygons) > 2)
assert len(arm.data.polygons) == 147456
material = arm.material_slots[0].material
shader = next(node for node in material.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
assert material.surface_render_method == "BLENDED"
assert shader.inputs["Alpha"].links[0].from_socket.name == "Alpha"
assert shader.inputs["Metallic"].links[0].from_socket.name == "Blue"
uv = np.empty(len(arm.data.loops) * 2, dtype="f")
arm.data.uv_layers.active.data.foreach_get("uv", uv)
uv = uv.reshape(-1, 2)
positions = np.empty(len(arm.data.vertices) * 3, dtype="f")
arm.data.vertices.foreach_get("co", positions)
indices = np.empty(len(arm.data.loops), dtype="i")
arm.data.loops.foreach_get("vertex_index", indices)
x = positions.reshape(-1, 3)[indices, 0].reshape(-1, 3).mean(axis=1)
for key, channel in (("Alpha", 3), ("Metallic", 2)):
    node = shader.inputs[key].links[0].from_node
    if key == "Metallic":
        node = node.inputs[0].links[0].from_node
    image = node.image
    width, height = image.size
    pixels = np.empty(len(image.pixels), dtype="f")
    image.pixels.foreach_get(pixels)
    pixels = pixels.reshape(height, width, 4)[::-1, :, channel]
    for side in (0, 1):
        coords = uv[np.repeat(x > 0 if side else x < 0, 3)]
        low, high = np.rint(np.array([coords.min(0), coords.max(0)]) * [width, height]).astype(int)
        region = pixels[height - high[1]:height - low[1], low[0]:high[0]]
        line = region[len(region) // 2] if key == "Alpha" else region[:, region.shape[1] // 2]
        expected = (np.floor((np.arange(len(line)) + 0.5) / len(line) * 512) % 2).astype(bool) ^ bool(side)
        transitions = np.count_nonzero(np.diff(line > 0.5))
        print(f"{key} panel {side}: {transitions} transitions, {np.mean((line > 0.5) == expected):.2%} match")
        assert transitions == 511 and np.array_equal(line > 0.5, expected)
