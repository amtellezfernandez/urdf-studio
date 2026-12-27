"""Author a static articulated pose over a sibling USD source layer."""

import math
from pathlib import Path


def export_pose_layer(source: Path, values: dict[str, float], edits: dict | None = None) -> str:
    from pxr import Gf, Sdf, Usd, UsdGeom, UsdPhysics

    stage = Usd.Stage.Open(str(source))
    cache = UsdGeom.XformCache()
    identity = Gf.Matrix4d(1)
    incoming = {}
    found = set()
    edited_pivots = {}
    result = Usd.Stage.CreateInMemory("pose.usda")
    # Stage metadata such as upAxis and defaultPrim is read from the root layer.
    for key in ("defaultPrim", "upAxis", "metersPerUnit", "timeCodesPerSecond", "framesPerSecond"):
        if stage.HasAuthoredMetadata(key):
            result.SetMetadata(key, stage.GetMetadata(key))
    edits = edits or {}
    for prim in stage.Traverse():
        if not prim.IsA(UsdPhysics.Joint):
            continue
        path = str(prim.GetPath())
        found.add(path)
        joint = UsdPhysics.Joint(prim)
        edit = edits.get(path)
        if edit is not None:
            if not isinstance(edit, dict) or not set(edit) <= {"axis", "pivot", "lowerLimit", "upperLimit", "velocity", "effort"}:
                raise ValueError(f"Invalid joint edit for {path}")
            revolute = prim.IsA(UsdPhysics.RevoluteJoint)
            if not revolute and not prim.IsA(UsdPhysics.PrismaticJoint):
                raise ValueError(f"Unsupported joint edit for {path}")
            schema = UsdPhysics.RevoluteJoint if revolute else UsdPhysics.PrismaticJoint
            override = schema(result.OverridePrim(path))
            for field in ("velocity", "effort"):
                if field not in edit:
                    continue
                limit = edit[field]
                if limit is not None and (type(limit) not in (int, float) or not 0 < limit <= 3.4028234e38):
                    raise ValueError(f"Invalid {field} for {path}")
                if field == "velocity":
                    key = "physxJoint:maxJointVelocity"
                    if revolute and limit is not None:
                        limit = math.degrees(limit)
                    if limit is not None and limit > 3.4028234e38:
                        raise ValueError(f"Invalid velocity for {path}")
                else:
                    drive = UsdPhysics.DriveAPI.Get(prim, "angular" if revolute else "linear")
                    if drive and drive.GetTypeAttr().Get() == "force":
                        key = str(drive.GetMaxForceAttr().GetName())
                    else:
                        # A joint budget must not create a drive or change an acceleration drive.
                        key = "urdfstudio:effort"
                attribute = override.GetPrim().CreateAttribute(key, Sdf.ValueTypeNames.Float, custom=key.startswith("urdfstudio:"))
                if limit is None:
                    attribute.Block()
                else:
                    attribute.Set(limit)
            if "pivot" in edit:
                pivot = edit["pivot"]
                if not isinstance(pivot, list) or len(pivot) != 3 or not all(
                    type(v) in (float, int) and math.isfinite(v) and abs(v) <= 3.4028234e38 for v in pivot
                ):
                    raise ValueError(f"Invalid pivot for {path}")
                position = Gf.Vec3f(*pivot)
                override.CreateLocalPos0Attr().Set(position)
                edited_pivots[path] = (override, Gf.Vec3d(position))
            if "axis" in edit:
                axis = edit["axis"]
                if axis not in ([1, 0, 0], [0, 1, 0], [0, 0, 1]):
                    raise ValueError(f"USD requires an X, Y or Z axis for {path}")
                override.CreateAxisAttr().Set("XYZ"[axis.index(1)])
            if "lowerLimit" in edit or "upperLimit" in edit:
                lower, upper = edit.get("lowerLimit"), edit.get("upperLimit")
                if not all(isinstance(v, (int, float)) and math.isfinite(v) for v in (lower, upper)) or lower >= upper:
                    raise ValueError(f"Invalid limits for {path}")
                override.CreateLowerLimitAttr().Set(math.degrees(lower) if revolute else lower)
                override.CreateUpperLimitAttr().Set(math.degrees(upper) if revolute else upper)
        parents = joint.GetBody0Rel().GetForwardedTargets()
        children = joint.GetBody1Rel().GetForwardedTargets()
        value = values.get(path, 0)
        if not children:
            if value or path in edited_pivots:
                raise ValueError(f"{path} has no child body")
            continue
        child = children[0]
        if child in incoming:
            raise ValueError(f"Multiple joints drive {child}")
        parent = parents[0] if parents else None
        motion = Gf.Matrix4d(1)
        if value:
            if not isinstance(value, (float, int)) or not math.isfinite(value):
                raise ValueError(f"Invalid joint value for {path}")
            if prim.IsA(UsdPhysics.RevoluteJoint):
                api = UsdPhysics.RevoluteJoint(prim)
            elif prim.IsA(UsdPhysics.PrismaticJoint):
                api = UsdPhysics.PrismaticJoint(prim)
            else:
                raise ValueError(f"Unsupported motion for {path}")
            token = "XYZ"[edit["axis"].index(1)] if edit and "axis" in edit else api.GetAxisAttr().Get()
            axis = Gf.Vec3d.Axis("XYZ".index(token))
            if prim.IsA(UsdPhysics.RevoluteJoint):
                motion.SetRotate(Gf.Rotation(axis, math.degrees(value)))
            else:
                motion.SetTranslate(axis * value)
            frame = Gf.Matrix4d(1).SetRotate(Gf.Quatd(joint.GetLocalRot0Attr().Get()))
            position = edited_pivots[path][1] if path in edited_pivots else Gf.Vec3d(joint.GetLocalPos0Attr().Get())
            frame.SetTranslateOnly(position)
            if parent:
                frame *= cache.GetLocalToWorldTransform(stage.GetPrimAtPath(parent))
            motion = frame.GetInverse() * motion * frame
        incoming[child] = (parent, motion)
    if (values.keys() | edits.keys()) - found:
        raise ValueError("Pose contains joints outside this stage")

    deltas = {}
    def delta(path, visiting):
        if path not in incoming:
            return identity
        if path in visiting:
            raise ValueError("Cyclic articulation")
        if path not in deltas:
            parent, motion = incoming[path]
            deltas[path] = motion * delta(parent, visiting | {path})
        return deltas[path]

    # The two anchors must coincide in the exported pose, including any ancestor motion.
    for path, (override, position) in edited_pivots.items():
        joint = UsdPhysics.Joint(stage.GetPrimAtPath(path))
        child = joint.GetBody1Rel().GetForwardedTargets()[0]
        parent = incoming[child][0]
        if parent:
            parent_world = cache.GetLocalToWorldTransform(stage.GetPrimAtPath(parent)) * delta(parent, set())
            position = parent_world.Transform(position)
        child_world = cache.GetLocalToWorldTransform(stage.GetPrimAtPath(child)) * delta(child, set())
        override.CreateLocalPos1Attr().Set(Gf.Vec3f(child_world.GetInverse().Transform(position)))

    for path in incoming:
        body = stage.GetPrimAtPath(path)
        if not body:
            raise ValueError(f"Missing body {path}")
        offset = delta(path, set())
        # Express the posed world matrix in its namespace parent's posed frame.
        ancestor = body.GetParent()
        parent_world = cache.GetLocalToWorldTransform(ancestor)
        while ancestor and ancestor.GetPath() not in incoming:
            ancestor = ancestor.GetParent()
        inherited = delta(ancestor.GetPath(), set()) if ancestor else identity
        reset = UsdGeom.Xformable(body).GetResetXformStack()
        if reset:
            inherited = parent_world = identity
        if offset == inherited:
            continue
        local = cache.GetLocalToWorldTransform(body) * offset * (parent_world * inherited).GetInverse()
        xf = UsdGeom.Xformable(result.OverridePrim(path))
        op = xf.AddTransformOp(opSuffix="studioPose")
        op.Set(local)
        xf.SetXformOpOrder([op], reset)
    layer = Sdf.Layer.CreateAnonymous("pose.usda")
    layer.TransferContent(result.GetRootLayer())
    layer.subLayerPaths = ["./" + source.name]
    return layer.ExportToString()


def write_pose_package(source: Path, source_root: Path, values: dict[str, float], output: Path, edits: dict | None = None) -> None:
    """Keep package-relative asset paths intact and put the pose first in the USDZ."""
    from pxr import Ar, Sdf, UsdUtils

    layers, assets, unresolved = UsdUtils.ComputeAllDependencies(str(source))
    # SimReady materials can reference this renderer-provided shader by name.
    missing = sorted(set(unresolved) - {"OmniPBR.mdl"})
    if missing:
        raise ValueError(f"Missing USD package assets: {', '.join(missing)}")

    paths = {source}
    for asset in [layer.realPath for layer in layers] + list(assets):
        outer, _ = Ar.SplitPackageRelativePathOuter(str(asset))
        path = Path(outer).resolve()
        if not path.is_relative_to(source_root) or not path.is_file():
            raise ValueError("A USD dependency is outside the selected source package.")
        paths.add(path)
    paths.update(p for p in source_root.rglob("LICENSE*") if p.is_file() and p.resolve().is_relative_to(source_root))

    pose = Sdf.Layer.CreateAnonymous("pose.usda")
    pose.ImportFromString(export_pose_layer(source, values, edits))
    pose.subLayerPaths = ["./assets/" + source.relative_to(source_root).as_posix()]
    pose_path = output.with_suffix(".usda")
    pose.Export(str(pose_path))

    writer = Sdf.ZipFileWriter.CreateNew(str(output))
    if not writer.AddFile(str(pose_path), "pose.usda"):
        raise ValueError("Could not package the USD pose.")
    for path in sorted(paths):
        if not writer.AddFile(str(path), "assets/" + path.relative_to(source_root).as_posix()):
            raise ValueError(f"Could not package {path.name}.")
    if not writer.Save():
        raise ValueError("Could not finish the USDZ package.")

    packaged_layers, packaged_assets, missing = UsdUtils.ComputeAllDependencies(str(output))
    for asset in [layer.realPath for layer in packaged_layers] + list(packaged_assets):
        outer, _ = Ar.SplitPackageRelativePathOuter(str(asset))
        if Path(outer) != output:
            raise ValueError("A USD dependency still resolves outside the exported package.")
    if set(missing) - {"OmniPBR.mdl"}:
        raise ValueError("The exported USDZ could not resolve all source assets.")
