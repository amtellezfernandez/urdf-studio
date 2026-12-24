"""Build a self-contained Blender file from a Studio GLB in a background process."""
import sys
from pathlib import Path

import bpy
from mathutils import Matrix


def install_mimic_drivers(objects):
    controls = {obj["joint_name"]: obj for obj in objects if "joint_name" in obj}
    followers = {name: obj["mimic"] for name, obj in controls.items() if "mimic" in obj}
    coupled = set(followers) | {mimic["joint"] for mimic in followers.values()}
    channels = {}
    for name in coupled:
        control = controls[name]
        # Replace the portable playback clip with a zeroed control at the saved
        # pose. The offset is already in that pose, so drivers use only deltas.
        control.animation_data_clear()
        pose = control.matrix_basis.copy()
        pivot = bpy.data.objects.new(f"{name} pose", None)
        control.users_collection[0].objects.link(pivot)
        pivot.parent = control.parent
        pivot.matrix_basis = pose
        pivot.hide_select = True
        pivot.empty_display_size = 0.001
        control.parent = pivot
        control.rotation_mode = "XYZ"
        control.matrix_basis = Matrix.Identity(4)
        sliding = control["joint_type"] == "prismatic"
        channels[name] = "location" if sliding else "rotation_euler"
        control.lock_location = (True, True, not sliding or name in followers)
        control.lock_rotation = (True, True, sliding or name in followers)
        control.lock_scale = (True, True, True)

    for name, mimic in followers.items():
        source = mimic["joint"]
        driver = controls[name].driver_add(channels[name], 2).driver
        variable = driver.variables.new()
        variable.name = "travel"
        variable.type = "SINGLE_PROP"
        target = variable.targets[0]
        target.id = controls[source]
        target.data_path = f"{channels[source]}[2]"
        driver.expression = f"travel * {float(mimic['multiplier'])!r}"
    if followers:
        bpy.ops.object.select_all(action="DESELECT")
        active = next(obj for name, obj in controls.items() if name in coupled and name not in followers)
        active.select_set(True)
        bpy.context.view_layer.objects.active = active
        bpy.context.scene.transform_orientation_slots[0].type = "LOCAL"
    bpy.context.view_layer.update()


def import_robot(path):
    existing = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(path))
    scene = bpy.context.scene
    frame = scene.frame_current
    # glTF time zero is Blender frame zero. The current frame can be mid-clip.
    scene.frame_set(0)
    try:
        install_mimic_drivers([obj for obj in bpy.data.objects if obj not in existing])
    finally:
        scene.frame_set(frame)


if __name__ == "__main__":
    source, destination = map(Path, sys.argv[sys.argv.index("--") + 1:])
    bpy.ops.wm.read_factory_settings(use_empty=True)
    import_robot(source)
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=str(destination), check_existing=False)
