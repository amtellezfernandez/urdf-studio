"""Generate a two-panel robot with conflicting opacity and metallic UVs."""

from pathlib import Path
from zipfile import ZipFile

import numpy as np
from PIL import Image
from pxr import Usd, UsdGeom, UsdShade


def write_overlapping_robot(tmp_path: Path, n: int, size: int) -> Path:
    fixture = Path(__file__).resolve().parents[2] / "tools/usd-viewer/fixtures/split-maps-arm.usdz"
    with ZipFile(fixture) as package:
        package.extractall(tmp_path)
    source = tmp_path / "painted.usda"
    stage = Usd.Stage.Open(str(source))
    mesh = UsdGeom.Mesh.Get(stage, "/Robot/arm/mesh")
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
    primvars.GetPrimvar("detail").Set(np.column_stack((np.r_[u, u + 2 / size], np.tile(v, 2))).astype("f"))
    primvars.GetPrimvar("metalUV").Set(np.column_stack((np.tile(1 - u, 2), np.r_[v, v + 2 / size])).astype("f"))
    UsdShade.Shader.Get(stage, "/Robot/Paint/Surface").GetInput("normal").ClearSources()
    stage.Save()
    stripes = np.tile((np.arange(size) // 2 % 2 * 255).astype(np.uint8), (size, 1))
    Image.fromarray(stripes).convert("RGB").save(tmp_path / "mask.png")
    Image.fromarray(stripes.T).convert("RGB").save(tmp_path / "metal.png")
    Image.new("RGB", (size, size), (232, 152, 45)).save(tmp_path / "paint.png")
    Image.new("RGB", (size, size), (0, 128, 0)).save(tmp_path / "rough.png")
    return source
