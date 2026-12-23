from pathlib import Path

from pxr import Gf, Usd, UsdGeom, UsdPhysics

from backend.services.usd_to_urdf import UsdToUrdfError, convert_usd_to_urdf


def _write_articulation(path: Path) -> None:
    stage = Usd.Stage.CreateNew(str(path))
    root = UsdGeom.Xform.Define(stage, "/World/Robot")
    UsdPhysics.ArticulationRootAPI.Apply(root.GetPrim())
    base = UsdGeom.Xform.Define(stage, "/World/Robot/base")
    link = UsdGeom.Xform.Define(stage, "/World/Robot/link")
    UsdPhysics.RigidBodyAPI.Apply(base.GetPrim())
    UsdPhysics.RigidBodyAPI.Apply(link.GetPrim())
    joint = UsdPhysics.RevoluteJoint.Define(stage, "/World/Robot/hinge")
    joint.GetBody0Rel().SetTargets(["/World/Robot/base"])
    joint.GetBody1Rel().SetTargets(["/World/Robot/link"])
    joint.GetAxisAttr().Set("Z")
    joint.GetLocalPos0Attr().Set(Gf.Vec3f(0, 0, 1))
    joint.GetLowerLimitAttr().Set(-90)
    joint.GetUpperLimitAttr().Set(90)
    stage.Save()


def test_converts_supported_articulation(tmp_path: Path) -> None:
    source = tmp_path / "robot.usda"
    _write_articulation(source)

    result = convert_usd_to_urdf(source)

    assert '<robot name="Robot">' in result["urdf"]
    assert '<joint name="hinge" type="revolute">' in result["urdf"]
    assert 'lower="-1.57079633"' in result["urdf"]
    assert result["report"]["linksConverted"] == 2


def test_rejects_flat_scene(tmp_path: Path) -> None:
    source = tmp_path / "scene.usda"
    stage = Usd.Stage.CreateNew(str(source))
    UsdGeom.Cube.Define(stage, "/World/Cube")
    stage.Save()

    try:
        convert_usd_to_urdf(source)
    except UsdToUrdfError as error:
        assert "articulation root" in str(error)
    else:
        raise AssertionError("flat USD scene should not convert into a robot")



def test_world_joint_root_follows_connected_bodies_only(tmp_path: Path) -> None:
    source = tmp_path / "anchored.usda"
    _write_articulation(source)
    stage = Usd.Stage.Open(str(source))
    stage.GetPrimAtPath("/World/Robot").RemoveAPI(UsdPhysics.ArticulationRootAPI)
    anchor = UsdPhysics.FixedJoint.Define(stage, "/World/Joints/anchor")
    anchor.GetBody1Rel().SetTargets(["/World/Robot/base"])
    UsdPhysics.ArticulationRootAPI.Apply(anchor.GetPrim())
    prop = UsdGeom.Xform.Define(stage, "/World/Robot/prop")
    UsdPhysics.RigidBodyAPI.Apply(prop.GetPrim())
    stage.Save()

    result = convert_usd_to_urdf(source)
    assert result["report"]["linksConverted"] == 2
    assert result["report"]["jointsConverted"] == 1
    assert 'name="prop"' not in result["urdf"]
