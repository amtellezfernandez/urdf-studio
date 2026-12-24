import base64
import gzip
from io import BytesIO
import json
from pathlib import Path
import struct
from zipfile import ZipFile
from xml.etree import ElementTree as ET

import numpy as np
import pytest
from pxr import Gf, Sdf, Usd, UsdGeom, UsdPhysics, UsdShade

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


def test_joint_root_converts_mesh_in_child_frame_and_scales_limits(tmp_path: Path) -> None:
    source = tmp_path / "anchored.usda"
    _write_articulation(source)
    stage = Usd.Stage.Open(str(source))
    UsdGeom.SetStageMetersPerUnit(stage, 0.01)
    stage.GetPrimAtPath("/World/Robot").RemoveAPI(UsdPhysics.ArticulationRootAPI)
    anchor = UsdPhysics.FixedJoint.Define(stage, "/World/Joints/anchor")
    anchor.GetBody1Rel().SetTargets(["/World/Robot/base"])
    UsdPhysics.ArticulationRootAPI.Apply(anchor.GetPrim())
    prop = UsdGeom.Xform.Define(stage, "/World/prop")
    UsdPhysics.RigidBodyAPI.Apply(prop.GetPrim())
    joint = UsdPhysics.PrismaticJoint.Define(stage, "/World/Robot/hinge")
    joint.GetLocalPos1Attr().Set(Gf.Vec3f(2, 0, 0))
    mesh = UsdGeom.Mesh.Define(stage, "/World/Robot/link/mesh")
    mesh.GetPointsAttr().Set([(3, 0, 0), (3, 1, 0), (3, 0, 1)])
    mesh.GetFaceVertexCountsAttr().Set([3])
    mesh.GetFaceVertexIndicesAttr().Set([0, 1, 2])
    UsdPhysics.CollisionAPI.Apply(mesh.GetPrim())
    stage.Save()

    result = convert_usd_to_urdf(source)
    robot = ET.fromstring(result["urdf"])
    assert [link.get("name") for link in robot.findall("link")] == ["base", "link"]
    assert float(robot.find("joint/limit").get("upper")) == 0.9
    assert result["jointScales"] == {"/World/Robot/hinge": 0.01}
    filename = robot.find("link/visual/geometry/mesh").get("filename")
    assert robot.find("link/collision/geometry/mesh").get("filename") == filename
    data = base64.b64decode(result["meshAssets"][filename])
    assert struct.unpack_from("<I", data, 80) == (1,)
    assert abs(struct.unpack_from("<f", data, 96)[0] - 0.01) < 1e-8


def test_inertial_units_and_rotated_child_frame(tmp_path: Path) -> None:
    source = tmp_path / "units.usda"
    _write_articulation(source)
    stage = Usd.Stage.Open(str(source))
    UsdGeom.SetStageMetersPerUnit(stage, 0.01)
    UsdPhysics.SetStageKilogramsPerUnit(stage, 0.001)
    joint = UsdPhysics.Joint.Get(stage, "/World/Robot/hinge")
    joint.GetLocalPos1Attr().Set(Gf.Vec3f(2, 0, 0))
    joint.GetLocalRot1Attr().Set(Gf.Quatf(0, 1, 0, 0))
    mass = UsdPhysics.MassAPI.Apply(stage.GetPrimAtPath("/World/Robot/link"))
    mass.GetMassAttr().Set(2000)
    mass.GetCenterOfMassAttr().Set(Gf.Vec3f(3, 4, 5))
    mass.GetDiagonalInertiaAttr().Set(Gf.Vec3f(2, 4, 5))
    mass.GetPrincipalAxesAttr().Set(Gf.Quatf(0.92387953, 0, 0, 0.38268343))
    stage.Save()
    result = convert_usd_to_urdf(source)
    robot = ET.fromstring(result["urdf"])
    assert robot.find("link[@name='base']/inertial") is None
    assert result["report"]["inertialsConverted"] == 1
    inertial = robot.find("link[@name='link']/inertial")
    assert float(inertial.find("mass").get("value")) == 2
    assert list(map(float, inertial.find("origin").get("xyz").split())) == pytest.approx([0.01, -0.04, -0.05])
    tensor = inertial.find("inertia")
    assert float(tensor.get("ixy")) == pytest.approx(1e-7)
    assert float(tensor.get("ixx")) == pytest.approx(3e-7)
    assert float(tensor.get("izz")) == pytest.approx(5e-7)


def test_material_subset_follows_polygon_triangulation_and_display_fallback(tmp_path: Path) -> None:
    source = tmp_path / "colors.usda"
    _write_articulation(source)
    stage = Usd.Stage.Open(str(source))
    mesh = UsdGeom.Mesh.Define(stage, "/World/Robot/link/mesh")
    mesh.GetPointsAttr().Set([(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0), (2, 0, 0)])
    mesh.GetFaceVertexCountsAttr().Set([4, 3])
    mesh.GetFaceVertexIndicesAttr().Set([0, 1, 2, 3, 1, 4, 2])
    mesh.CreateDisplayColorAttr([(0, 1, 0)])
    mesh.CreateDisplayOpacityAttr([0.5])
    UsdPhysics.CollisionAPI.Apply(mesh.GetPrim())
    material = UsdShade.Material.Define(stage, "/Red")
    shader = UsdShade.Shader.Define(stage, "/Red/Surface")
    shader.CreateIdAttr("UsdPreviewSurface")
    shader.CreateInput("diffuseColor", Sdf.ValueTypeNames.Color3f).Set((1, 0, 0))
    shader.CreateInput("opacity", Sdf.ValueTypeNames.Float).Set(0.75)
    material.CreateSurfaceOutput().ConnectToSource(shader.ConnectableAPI(), "surface")
    subset = UsdShade.MaterialBindingAPI.Apply(mesh.GetPrim()).CreateMaterialBindSubset("paint", [0])
    UsdShade.MaterialBindingAPI.Apply(subset.GetPrim()).Bind(material)
    stage.Save()

    result = convert_usd_to_urdf(source)
    robot = ET.fromstring(result["urdf"])
    assert {m.get("name"): m.find("color").get("rgba") for m in robot.findall("material")} == {
        "displayColor": "0 1 0 0.5", "Red": "1 0 0 0.75",
    }
    link = robot.find("link[@name='link']")
    assert {v.find("material").get("name"): _triangle_count(result, v) for v in link.findall("visual")} == {
        "displayColor": 1, "Red": 2,
    }
    assert _triangle_count(result, link.find("collision")) == 3


def _triangle_count(result, element):
    filename = element.find("geometry/mesh").get("filename")
    return struct.unpack_from("<I", base64.b64decode(result["meshAssets"][filename]), 80)[0]


def test_textured_arm_embeds_maps_and_preserves_collision(tmp_path: Path) -> None:
    from PIL import Image

    fixture = Path(__file__).resolve().parents[2] / "tools/usd-viewer/fixtures/painted-arm.usdz"
    with ZipFile(fixture) as package:
        package.extractall(tmp_path)
    source = tmp_path / "painted.usda"
    stage = Usd.Stage.Open(str(source))
    surface = UsdShade.Shader.Get(stage, "/Robot/Paint/Surface")
    texture = UsdShade.Shader.Get(stage, "/Robot/Paint/Texture")
    for slot, channel in (("normal", "rgb"), ("emissiveColor", "rgb"), ("occlusion", "r"),
                          ("roughness", "g"), ("metallic", "b"), ("opacity", "a")):
        kind = Sdf.ValueTypeNames.Color3f if channel == "rgb" else Sdf.ValueTypeNames.Float
        surface.CreateInput(slot, kind).ConnectToSource(texture.ConnectableAPI(), channel)
    stage.Save()
    result = convert_usd_to_urdf(source)
    arm = ET.fromstring(result["urdf"]).find("link[@name='arm']")
    assert _triangle_count(result, arm.find("collision")) == 2
    filename = arm.find("visual/geometry/mesh").get("filename")
    assert filename.endswith(".glb")
    glb = base64.b64decode(result["meshAssets"][filename])
    length = struct.unpack_from("<I", glb, 12)[0]
    tree = json.loads(glb[20:20 + length])
    material = tree["materials"][0]
    assert material["alphaMode"] == "BLEND"
    assert {"normalTexture", "emissiveTexture", "occlusionTexture"} <= material.keys()
    pbr = material["pbrMetallicRoughness"]
    assert "baseColorTexture" in pbr
    packed = tree["textures"][pbr["metallicRoughnessTexture"]["index"]]["source"]
    view = tree["bufferViews"][tree["images"][packed]["bufferView"]]
    start = 28 + length + view.get("byteOffset", 0)
    image = Image.open(BytesIO(glb[start:start + view["byteLength"]]))
    assert image.getpixel((0, 0)) == (255, 0, 0)
    assert image.getpixel((15, 0)) == (255, 255, 0)
    assert image.getpixel((0, 15)) == (255, 0, 255)

    (tmp_path / "paint.png").unlink()
    result = convert_usd_to_urdf(source)
    assert any("Skipped diffuseColor texture" in warning for warning in result["report"]["warnings"])
    assert all(path.endswith(".stl") for path in result["meshAssets"])


def test_distinct_uv_sets_are_shared_by_maps_using_the_same_coordinates(tmp_path: Path) -> None:
    fixture = Path(__file__).resolve().parents[2] / "tools/usd-viewer/fixtures/dual-uv-arm.usdz"
    with ZipFile(fixture) as package:
        package.extractall(tmp_path)
    source = tmp_path / "painted.usda"
    stage = Usd.Stage.Open(str(source))
    surface = UsdShade.Shader.Get(stage, "/Robot/Paint/Surface")
    normal = UsdShade.Shader.Get(stage, "/Robot/Paint/Normal")
    surface.CreateInput("occlusion", Sdf.ValueTypeNames.Float).ConnectToSource(normal.ConnectableAPI(), "r")
    surface.CreateInput("opacity", Sdf.ValueTypeNames.Float).ConnectToSource(normal.ConnectableAPI(), "a")
    stage.Save()
    result = convert_usd_to_urdf(source)
    assert not any("Skipped opacity texture" in warning for warning in result["report"]["warnings"])
    glb = next(base64.b64decode(data) for name, data in result["meshAssets"].items() if name.endswith(".glb"))
    length = struct.unpack_from("<I", glb, 12)[0]
    tree = json.loads(glb[20:20 + length])
    material = tree["materials"][0]
    assert material["pbrMetallicRoughness"]["baseColorTexture"]["texCoord"] == 0
    assert material["normalTexture"]["texCoord"] == material["occlusionTexture"]["texCoord"] == 1
    assert material["extensions"]["URDF_STUDIO_split_maps"]["opacityTexture"]["texCoord"] == 1
    attributes = tree["meshes"][0]["primitives"][0]["attributes"]
    assert {key for key in attributes if "TEXCOORD" in key} == {"TEXCOORD_0", "TEXCOORD_1"}
    accessor = tree["accessors"][attributes["TEXCOORD_1"]]
    view = tree["bufferViews"][accessor["bufferView"]]
    start = 28 + length + view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
    assert struct.unpack_from("<12f", glb, start) == (0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 1, 1)


def test_split_maps_keep_distinct_uvs_and_scalar_channels() -> None:
    from PIL import Image

    fixture = Path(__file__).resolve().parents[2] / "tools/usd-viewer/fixtures/split-maps-arm.usdz"
    result = convert_usd_to_urdf(fixture)
    assert not any("Skipped" in warning for warning in result["report"]["warnings"])
    glb = next(base64.b64decode(data) for name, data in result["meshAssets"].items() if name.endswith(".glb"))
    length = struct.unpack_from("<I", glb, 12)[0]
    tree = json.loads(glb[20:20 + length])
    material = tree["materials"][0]
    pbr = material["pbrMetallicRoughness"]
    split = material["extensions"]["URDF_STUDIO_split_maps"]
    assert "URDF_STUDIO_split_maps" in tree["extensionsUsed"]
    assert material["alphaMode"] == "BLEND"
    assert pbr["metallicFactor"] == 1
    assert pbr["baseColorTexture"]["texCoord"] == pbr["metallicRoughnessTexture"]["texCoord"] == 0
    def embedded_image(texture):
        image = tree["images"][tree["textures"][texture["index"]]["source"]]
        view = tree["bufferViews"][image["bufferView"]]
        start = 28 + length + view["byteOffset"]
        return Image.open(BytesIO(glb[start:start + view["byteLength"]]))

    color = embedded_image(pbr["baseColorTexture"])
    assert color.getpixel((4, 4)) == (255, 0, 0, 0)
    assert color.getpixel((4, 12)) == (0, 0, 255, 255)
    packed = embedded_image(pbr["metallicRoughnessTexture"])
    assert packed.getpixel((4, 4)) == (255, 180, 220)
    assert packed.getpixel((12, 4)) == (255, 240, 0)
    for key, uv, channel, expected in (("opacityTexture", 1, 1, [255, 0]), ("metallicTexture", 2, 2, [0, 220])):
        texture = split[key]
        assert texture["texCoord"] == uv
        pixels = embedded_image(texture)
        assert [pixels.getpixel((x, 0))[channel] for x in (0, 15)] == expected


@pytest.mark.parametrize("mode", ["RGB", "L"])
def test_overlapping_uv_islands_bake_to_separate_tiles(mode) -> None:
    from PIL import Image
    from backend.services.usd_texture_bake import bake_pair

    primary = np.array([[[0., 0.], [1., 0.], [0., 1.]]] * 2)
    secondary = np.array([[[0.25, 0.5]] * 3, [[0.75, 0.5]] * 3])
    mask = Image.fromarray(np.array([[0, 255]], dtype=np.uint8))
    original, baked, uv = bake_pair(primary, secondary, Image.new(mode, (2, 2)), mask)
    assert original.mode == mode
    assert uv[0, :, 0].max() < uv[1, :, 0].min()
    for triangle, expected in zip(uv, (0, 255)):
        u, v = triangle.mean(axis=0)
        assert baked.getpixel((int(u * baked.width), int((1 - v) * baked.height))) == expected


def test_blender_robot_preserves_conflicting_uv_islands(tmp_path: Path) -> None:
    from PIL import Image
    import trimesh
    from backend.services.simulator_adapters.blender_workspace import _write_robot_glb_reference

    fixture = Path(__file__).resolve().parents[2] / "tools/usd-viewer/fixtures/split-maps-arm.usdz"
    with ZipFile(fixture) as package:
        package.extractall(tmp_path)
    source = tmp_path / "painted.usda"
    stage = Usd.Stage.Open(str(source))
    mesh = UsdGeom.Mesh.Get(stage, "/Robot/arm/mesh")
    n = 32
    u, v = np.meshgrid(np.linspace(0, 1, n + 1), np.linspace(0, 1, n + 1))
    u, v = u.ravel(), v.ravel()
    mesh.GetPointsAttr().Set(np.column_stack((np.r_[u - 1, u], np.tile(v, 2), np.zeros(2 * len(u)))).astype("f"))
    indices = np.arange(len(u)).reshape(n + 1, n + 1)[:-1, :-1].ravel()
    indices = np.r_[indices, indices + len(u)]
    faces = np.stack((indices, indices + 1, indices + n + 2, indices + n + 1), axis=1)
    mesh.GetFaceVertexCountsAttr().Set([4] * len(indices))
    mesh.GetFaceVertexIndicesAttr().Set(faces.ravel().astype("i"))
    primvars = UsdGeom.PrimvarsAPI(mesh)
    st = primvars.GetPrimvar("st")
    st.BlockIndices()
    st.SetInterpolation("vertex")
    st.Set(np.tile(np.column_stack((u, v)), (2, 1)).astype("f"))
    primvars.GetPrimvar("detail").Set(np.column_stack((np.r_[u, u + 1 / 64], np.tile(v, 2))).astype("f"))
    primvars.GetPrimvar("metalUV").Set(np.column_stack((np.tile(1 - u, 2), np.r_[v, v + 1 / 64])).astype("f"))
    UsdShade.Shader.Get(stage, "/Robot/Paint/Surface").GetInput("normal").ClearSources()
    stage.Save()
    stripes = np.tile((np.arange(128) // 2 % 2 * 255).astype(np.uint8), (128, 1))
    Image.fromarray(stripes).convert("RGB").save(tmp_path / "mask.png")
    Image.fromarray(stripes.T).convert("RGB").save(tmp_path / "metal.png")
    result = convert_usd_to_urdf(source)
    urdf = tmp_path / "robot.urdf"
    urdf.write_text(result["urdf"])
    for path, data in result["meshAssets"].items():
        target = tmp_path / path
        target.parent.mkdir(exist_ok=True)
        target.write_bytes(base64.b64decode(data))
    glb = tmp_path / "robot.glb"
    _write_robot_glb_reference(urdf, glb, joint_positions={})
    scene = trimesh.load(glb, force="scene")
    arm = next(mesh for mesh in scene.geometry.values() if len(mesh.faces) > 2)
    assert len(arm.faces) == 4 * n * n
    material = arm.visual.material
    for side in (0, 1):
        chosen = arm.vertices[:, 0] <= 0 if side == 0 else arm.vertices[:, 0] >= 0
        uv = arm.visual.uv[chosen]
        uv = uv[uv[:, 0] < 0.5 if side == 0 else uv[:, 0] > 0.5]
        for image, channel in ((material.baseColorTexture, 3), (material.metallicRoughnessTexture, 2)):
            pixels = np.asarray(image)[::-1, :, channel]
            low, high = np.rint(np.array([uv.min(0), uv.max(0)]) * image.size).astype(int)
            region = pixels[low[1]:high[1], low[0]:high[0]]
            line = region[len(region) // 2] if channel == 3 else region[::-1, region.shape[1] // 2]
            assert np.count_nonzero(np.diff(line > 127)) == 63
            assert bool(line[0] > 127) == bool(side)


def test_dense_uv_bake_preserves_fine_stripes_and_orientation() -> None:
    from PIL import Image
    from backend.services.usd_texture_bake import bake_pair

    # A warped strip on a densely subdivided surface should retain the layout
    # and the stripe positions, including the direction of the V axis.
    n = 64
    u, v = np.meshgrid(np.linspace(0, 1, n + 1), np.linspace(0, 1, n + 1))
    vertices = np.stack((u, v), axis=-1).reshape(-1, 2)
    indices = np.arange((n + 1) ** 2).reshape(n + 1, n + 1)[:-1, :-1].ravel()
    faces = np.stack((indices, indices + 1, indices + n + 2, indices, indices + n + 2, indices + n + 1), axis=1)
    primary = vertices[faces.reshape(-1, 3)]
    secondary = primary.copy()
    secondary[..., 0] += 0.025 * np.sin(2 * np.pi * primary[..., 1])
    stripes = (np.arange(256) // 2 % 2 * 255).astype(np.uint8)
    mask = Image.fromarray(np.tile(stripes, (256, 1)))
    roughness, baked, uv = bake_pair(primary, secondary, Image.new("L", mask.size, 128), mask)
    assert uv is primary
    assert roughness.getextrema() == (128, 128)
    assert baked.width >= mask.width
    x, y = np.meshgrid((np.arange(baked.width) + 0.5) / baked.width, (np.arange(baked.height) + 0.5) / baked.height)
    expected = np.floor((x + 0.025 * np.sin(2 * np.pi * (1 - y))) * 128) % 2
    assert np.mean((np.asarray(baked) > 127) == expected) > 0.99


def test_n220_inertials_and_materials_match_usd(tmp_path: Path) -> None:
    fixture = Path(__file__).resolve().parents[2] / "tools/usd-viewer/fixtures/n-220-27-posed.usdz.gz"
    source = tmp_path / "n220.usdz"
    source.write_bytes(gzip.decompress(fixture.read_bytes()))
    stage = Usd.Stage.Open(str(source))
    result = convert_usd_to_urdf(source)
    assert result["report"]["inertialsConverted"] == 7
    robot = ET.fromstring(result["urdf"])
    assert len(robot.findall("link/inertial")) == 7
    colors = {m.get("name"): list(map(float, m.find("color").get("rgba").split())) for m in robot.findall("material")}
    assert len(colors) == 7
    assert not result["report"]["warnings"]
    child_frames = {}
    for prim in stage.Traverse():
        if prim.IsA(UsdPhysics.RevoluteJoint):
            joint = UsdPhysics.Joint(prim)
            child_frames[str(joint.GetBody1Rel().GetTargets()[0])] = joint
    for link in robot.findall("link"):
        path = "/n_220_27/" + link.get("name")
        mesh = next(UsdGeom.Mesh(p) for p in Usd.PrimRange(stage.GetPrimAtPath(path), Usd.TraverseInstanceProxies())
                    if p.IsA(UsdGeom.Mesh) and "/visuals/" in str(p.GetPath()))
        binding = UsdShade.MaterialBindingAPI(mesh.GetPrim())
        remaining = len(mesh.GetFaceVertexCountsAttr().Get())
        expected = {}
        for subset in binding.GetMaterialBindSubsets():
            material, _ = UsdShade.MaterialBindingAPI(subset.GetPrim()).ComputeBoundMaterial()
            count = len(subset.GetIndicesAttr().Get())
            expected[material.GetPrim().GetName()] = count
            remaining -= count
        if remaining:
            material, _ = binding.ComputeBoundMaterial()
            expected[material.GetPrim().GetName()] = remaining
        actual = {v.find("material").get("name"): _triangle_count(result, v) for v in link.findall("visual")}
        assert actual == expected
        for name in actual:
            material = next(p for p in stage.Traverse() if p.IsA(UsdShade.Material) and p.GetName() == name)
            assert colors[name] == pytest.approx([*material.GetAttribute("inputs:diffuseColor").Get(), 1])
        mass = UsdPhysics.MassAPI(stage.GetPrimAtPath(path))
        inertial = link.find("inertial")
        assert float(inertial.find("mass").get("value")) == pytest.approx(mass.GetMassAttr().Get())
        center = Gf.Vec3d(*map(float, inertial.find("origin").get("xyz").split()))
        joint = child_frames.get(path)
        rotation = Gf.Rotation(Gf.Quatd(joint.GetLocalRot1Attr().Get())) if joint else Gf.Rotation()
        offset = Gf.Vec3d(joint.GetLocalPos1Attr().Get()) if joint else Gf.Vec3d(0)
        np.testing.assert_allclose(rotation.TransformDir(center) + offset, mass.GetCenterOfMassAttr().Get(), atol=1e-8)
        inertia = inertial.find("inertia")
        tensor = np.array([[float(inertia.get("i" + "".join(sorted(a + b)))) for b in "xyz"] for a in "xyz"])
        axes = Gf.Rotation(Gf.Quatd(mass.GetPrincipalAxesAttr().Get()).GetNormalized())
        basis = np.array([rotation.GetInverse().TransformDir(axes.TransformDir(Gf.Vec3d.Axis(i))) for i in range(3)])
        np.testing.assert_allclose(basis @ tensor @ basis.T, np.diag(mass.GetDiagonalInertiaAttr().Get()), atol=1e-6)
