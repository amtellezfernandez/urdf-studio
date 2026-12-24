from __future__ import annotations

import json
import math
from pathlib import Path
from tempfile import TemporaryDirectory
from xml.etree import ElementTree as ET

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile
from starlette.concurrency import run_in_threadpool

from backend.core.simulator_security import require_simulator_operator_access_async
from backend.models.simulator_runtime import (
    SimulatorId,
    SimulatorRuntimeListResponse,
    SimulatorRuntimeStatus,
    WorkspaceChangeSetApplyDocumentRequest,
    WorkspaceChangeSetApplyResponse,
    SimulatorWorkspacePrepareDocumentRequest,
    SimulatorWorkspacePrepareResponse,
)
from backend.services.simulator_adapters import (
    SimulatorAdapterError,
    apply_simulator_workspace_change_set,
    get_simulator_runtime_status,
    list_simulator_runtime_descriptors,
    normalize_simulator_workspace_prepare_request,
    prepare_simulator_workspace,
)
from backend.services.simulator_adapters.blender_runtime import open_blender_rig, write_blender_rig
from backend.services.simulator_adapters.blender_workspace import _write_robot_glb_reference
from backend.services.simulator_adapters.workspace_asset_staging import write_workspace_asset_file


router = APIRouter(prefix="/simulators", tags=["simulator-runtime"])


def _validate_embedded_glb(content: bytes, name: str) -> None:
    if len(content) < 20 or content[:8] != b"glTF\x02\x00\x00\x00" or content[16:20] != b"JSON":
        raise ValueError(f"Invalid GLB: {name}")
    length = int.from_bytes(content[12:16], "little")
    if length > len(content) - 20 or int.from_bytes(content[8:12], "little") != len(content):
        raise ValueError(f"Invalid GLB length: {name}")
    header = json.loads(content[20:20 + length])
    if not isinstance(header, dict):
        raise ValueError(f"Invalid GLB header: {name}")
    for key in ("images", "buffers"):
        entries = header.get(key, [])
        if not isinstance(entries, list) or any(not isinstance(entry, dict) or "uri" in entry for entry in entries):
            raise ValueError("GLB assets must be self-contained.")


@router.post("/blender/export-glb")
async def export_robot_glb(
    source_urdf: str = Form(...),
    joint_values: str = Form(...),
    files: list[UploadFile] = File(...),
    blender_rig: bool = Form(False),
    open_rig: bool = Form(False),
    _access: None = Depends(require_simulator_operator_access_async),
) -> Response:
    """Export a portable GLB or a native Blender file with live mimic drivers."""
    try:
        joints = json.loads(joint_values)
        if not isinstance(joints, dict) or not all(
            type(value) in (int, float) and math.isfinite(value) for value in joints.values()
        ):
            raise ValueError("Invalid joint positions.")
        if "<!DOCTYPE" in source_urdf.upper():
            raise ValueError("Expected a URDF robot.")
        root = ET.fromstring(source_urdf)
        if root.tag != "robot":
            raise ValueError("Expected a URDF robot.")
        assets = {file.filename: file for file in files}
        references = {node.get("filename", "") for node in root.findall(".//mesh")}
        if not references or len(references) > 512 or len(assets) != len(files):
            raise ValueError("Expected between 1 and 512 robot meshes.")
        with TemporaryDirectory(prefix="urdf-studio-glb-") as directory:
            folder = Path(directory)
            total = 0
            for name in references:
                if Path(name).suffix.lower() not in {".glb", ".stl"} or name not in assets:
                    raise ValueError(f"Missing or unsupported mesh: {name}")
                content = await assets[name].read(256 * 1024 * 1024 + 1)
                total += len(content)
                if len(content) > 256 * 1024 * 1024 or total > 512 * 1024 * 1024:
                    raise HTTPException(status_code=413, detail="Robot mesh package is too large.")
                if name.lower().endswith(".glb"):
                    _validate_embedded_glb(content, name)
                write_workspace_asset_file(folder, name, content, error=ValueError)
            urdf = folder / "robot.urdf"
            urdf.write_text(source_urdf, encoding="utf-8")
            output = folder / "robot.glb"
            result = await run_in_threadpool(
                _write_robot_glb_reference, urdf, output, joint_positions=joints, editable_joints=True,
            )
            if not result:
                raise ValueError("The robot has no visual geometry.")
            if blender_rig or open_rig:
                blend = folder / "robot.blend"
                await run_in_threadpool(write_blender_rig, output, blend)
                if open_rig:
                    await run_in_threadpool(open_blender_rig, blend)
                    return Response(status_code=204)
                return Response(blend.read_bytes(), media_type="application/x-blender")
            return Response(output.read_bytes(), media_type="model/gltf-binary")
    except (ValueError, ET.ParseError, OSError, RuntimeError, OverflowError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.get("", response_model=SimulatorRuntimeListResponse)
async def list_simulator_runtimes(
    _access: None = Depends(require_simulator_operator_access_async),
) -> SimulatorRuntimeListResponse:
    return list_simulator_runtime_descriptors()


@router.get("/{simulator_id}/runtime", response_model=SimulatorRuntimeStatus)
async def get_runtime_status(
    simulator_id: SimulatorId,
    _access: None = Depends(require_simulator_operator_access_async),
) -> SimulatorRuntimeStatus:
    return get_simulator_runtime_status(simulator_id)


@router.post("/{simulator_id}/workspace/prepare", response_model=SimulatorWorkspacePrepareResponse)
async def prepare_simulator_workspace_route(
    simulator_id: SimulatorId,
    request: SimulatorWorkspacePrepareDocumentRequest,
    _access: None = Depends(require_simulator_operator_access_async),
) -> SimulatorWorkspacePrepareResponse:
    try:
        return prepare_simulator_workspace(
            simulator_id,
            normalize_simulator_workspace_prepare_request(request.to_internal_request()),
        )
    except SimulatorAdapterError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


@router.post(
    "/{simulator_id}/workspace/change-set/apply",
    response_model=WorkspaceChangeSetApplyResponse,
)
async def apply_simulator_workspace_change_set_route(
    simulator_id: SimulatorId,
    request: WorkspaceChangeSetApplyDocumentRequest,
    _access: None = Depends(require_simulator_operator_access_async),
) -> WorkspaceChangeSetApplyResponse:
    try:
        return apply_simulator_workspace_change_set(simulator_id, request.to_internal_request())
    except SimulatorAdapterError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
