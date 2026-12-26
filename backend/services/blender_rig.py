"""Build a self-contained Blender file from a Studio GLB in a background process."""
import math
import sys
from pathlib import Path

import bpy
from mathutils import Matrix


def driver_input(driver, name, source, path):
    variable = driver.variables.new()
    variable.name = name
    variable.type = "SINGLE_PROP"
    target = variable.targets[0]
    target.id = source
    target.data_path = path


def drive_z(obj, channel, source, source_channel, expression):
    driver = obj.driver_add(channel, 2).driver
    driver_input(driver, "travel", source, f"{source_channel}[2]")
    driver.expression = expression
    return driver


def limit_rotation(control):
    control["urdf_studio_bounded_rotation"] = True
    control["urdf_studio_absolute_rotation"] = True
    position = control["joint_position"]
    lower = control.get("lower", -math.inf)
    upper = control.get("upper", math.inf)
    # Make the editable Euler channel the absolute URDF coordinate.
    # Counter-rotate its parent so the saved pose remains unchanged.
    control.parent.matrix_basis = control.parent.matrix_basis @ Matrix.Rotation(-position, 4, "Z")
    control.rotation_euler.z = position
    control["Angle"] = position
    control.id_properties_ui("Angle").update(
        subtype="ANGLE", min=lower, max=upper, default=position, precision=5,
        description="Actual URDF joint angle. Edit Rotation Z or use Rotate around local Z.",
    )
    # Blender's Limit Rotation wraps at pi. Use the unwrapped Euler input
    # and correct only excess travel on the child to avoid a dependency cycle.
    expression = "travel"
    if math.isfinite(lower):
        expression = f"max({expression},{lower!r})"
    if math.isfinite(upper):
        expression = f"min({expression},{upper!r})"
    readout = control.driver_add('["Angle"]').driver
    driver_input(readout, "travel", control, "rotation_euler[2]")
    readout.expression = expression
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
        pivot.rotation_mode = "QUATERNION"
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
        multiplier = float(mimic["multiplier"])
        if source in bounded and source not in followers:
            driver = controls[name].driver_add(channels[name], 2).driver
            driver_input(driver, "angle", controls[source], '["Angle"]')
            driver.expression = f"(angle-({controls[source]['joint_position']!r}))*{multiplier!r}"
        else:
            drive_z(controls[name], channels[name], controls[source], channels[source], f"travel * {multiplier!r}")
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
