"""Build a self-contained Blender file from a Studio GLB in a background process."""
import math
import sys
from pathlib import Path

import bpy
from mathutils import Matrix


def drive_z(obj, channel, source, source_channel, expression):
    driver = obj.driver_add(channel, 2).driver
    variable = driver.variables.new()
    variable.name = "travel"
    variable.type = "SINGLE_PROP"
    target = variable.targets[0]
    target.id = source
    target.data_path = f"{source_channel}[2]"
    driver.expression = expression


@bpy.app.handlers.persistent
def clamp_angle_fields(scene, depsgraph):
    """Keep the editable Euler field in sync with the standalone rig's stop driver."""
    for update in depsgraph.updates:
        control = update.id.original
        if not isinstance(control, bpy.types.Object) or not update.is_updated_transform:
            continue
        if not control.get("urdf_studio_bounded_rotation") or control.rotation_mode != "XYZ":
            continue
        position = control.get("joint_position")
        if not isinstance(position, (int, float)):
            continue
        angle = control.rotation_euler.z
        lower = control.get("lower", -math.inf) - position
        upper = control.get("upper", math.inf) - position
        bounded = min(max(angle, lower), upper)
        if abs(bounded - angle) > 1e-6:
            control.rotation_euler.z = bounded


def limit_rotation(control):
    control["urdf_studio_bounded_rotation"] = True
    # Travel is relative to the exported pose, while URDF limits are absolute.
    position = control["joint_position"]
    lower = control.get("lower", -math.inf) - position
    upper = control.get("upper", math.inf) - position
    # Blender's Limit Rotation wraps at pi. Use the unwrapped Euler input
    # and correct only excess travel on the child to avoid a dependency cycle.
    expression = "travel"
    if math.isfinite(lower):
        expression = f"max({expression},{lower!r})"
    if math.isfinite(upper):
        expression = f"min({expression},{upper!r})"
    link = control.children[0]
    stop = bpy.data.objects.new(f"{control.name} stop", None)
    control.users_collection[0].objects.link(stop)
    stop.parent = control
    stop.hide_select = True
    stop.empty_display_size = 0.001
    link.parent = stop
    drive_z(stop, "rotation_euler", control, "rotation_euler", f"{expression}-travel")


def install_joint_controls(objects):
    controls = {obj["joint_name"]: obj for obj in objects if "joint_name" in obj}
    followers = {name: obj["mimic"] for name, obj in controls.items() if "mimic" in obj}
    coupled = set(followers) | {mimic["joint"] for mimic in followers.values()}
    bounded = {name for name, obj in controls.items()
               if obj["joint_type"] == "revolute" and ("lower" in obj or "upper" in obj)}
    channels = {}
    for name in coupled | bounded:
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
        if name in bounded and name not in followers:
            limit_rotation(control)

    for name, mimic in followers.items():
        source = mimic["joint"]
        drive_z(controls[name], channels[name], controls[source], channels[source],
                f"travel * {float(mimic['multiplier'])!r}")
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
        install_joint_controls([obj for obj in bpy.data.objects if obj not in existing])
    finally:
        scene.frame_set(frame)


if __name__ == "__main__":
    if "--build-rig" in sys.argv:
        source, destination = map(Path, sys.argv[sys.argv.index("--build-rig") + 1:])
        bpy.ops.wm.read_factory_settings(use_empty=True)
        import_robot(source)
        bpy.ops.file.pack_all()
        bpy.ops.wm.save_as_mainfile(filepath=str(destination), check_existing=False)
    else:
        bpy.app.handlers.depsgraph_update_post.append(clamp_angle_fields)
