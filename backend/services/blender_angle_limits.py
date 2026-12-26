"""Clamp the Rotation Z field on bounded URDF Studio controls."""
import math

import bpy


@bpy.app.handlers.persistent
def clamp_angle_fields(scene, depsgraph):
    """Keep the editable Euler field in sync with the standalone rig's stop driver."""
    for update in depsgraph.updates:
        control = update.id.original
        if not isinstance(control, bpy.types.Object) or not update.is_updated_transform:
            continue
        if not control.get("urdf_studio_bounded_rotation") or control.rotation_mode != "XYZ":
            continue
        position = 0 if control.get("urdf_studio_absolute_rotation") else control.get("Angle", control.get("joint_position"))
        if not isinstance(position, (int, float)):
            continue
        angle = control.rotation_euler.z
        lower = control.get("lower", -math.inf) - position
        upper = control.get("upper", math.inf) - position
        bounded = min(max(angle, lower), upper)
        if abs(bounded - angle) > 1e-6:
            control.rotation_euler.z = bounded


def register():
    handlers = bpy.app.handlers.depsgraph_update_post
    if not any(fn.__name__ == "clamp_angle_fields" for fn in handlers):
        handlers.append(clamp_angle_fields)


register()
