"""Remote OpenUSD preview imports for the URDF Studio entry screen."""

from __future__ import annotations

import json
import re
import shutil
import tempfile
import urllib.parse
import uuid
from contextlib import asynccontextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse
from starlette.background import BackgroundTask
from starlette.concurrency import run_in_threadpool

from backend.services.usd_to_urdf import convert_usd_to_urdf
from backend.services.usd_pose_layer import export_pose_layer, write_pose_package
from pydantic import BaseModel, Field

from backend.core.simulator_security import require_simulator_operator_access_async
from backend.services.world_usd_interchange import WorldUsdInterchangeError, import_usd_to_world

router = APIRouter(prefix="/usd", tags=["usd-import"])
_HF_HOSTS = {"huggingface.co", "www.huggingface.co", "hf.co"}
_REVISION_RE = re.compile(r"^[A-Za-z0-9._-]{1,128}$")
_USD_SUFFIXES = {".usd", ".usda", ".usdc", ".usdz"}
_PACKAGE_SUFFIXES = _USD_SUFFIXES | {
    ".json",
    ".png",
    ".jpg",
    ".jpeg",
    ".exr",
    ".hdr",
    ".tga",
    ".bmp",
    ".mtl",
    ".obj",
    ".stl",
    ".ply",
}
_MAX_FILE_BYTES = 256 * 1024 * 1024
_MAX_PACKAGE_FILES = 512
_MAX_PACKAGE_BYTES = 512 * 1024 * 1024


class UsdImportRequest(BaseModel):
    source_url: str = Field(min_length=1, max_length=2048)


@asynccontextmanager
async def uploaded_usd_package(primary_path: str, files: list[UploadFile]):
    if len(files) == 0 or len(files) > _MAX_PACKAGE_FILES:
        raise HTTPException(status_code=422, detail="USD package must contain between 1 and 512 files.")
    root = Path(tempfile.mkdtemp(prefix="urdf-studio-usd-convert-"))
    try:
        normalized_primary = primary_path.strip().lstrip("/")
        primary_file: Path | None = None
        total_bytes = 0
        for upload in files:
            relative = Path(upload.filename or "asset").as_posix().lstrip("/")
            if ".." in Path(relative).parts:
                raise HTTPException(status_code=422, detail="USD package contains an unsafe path.")
            destination = root / relative
            destination.parent.mkdir(parents=True, exist_ok=True)
            content = await upload.read(_MAX_FILE_BYTES + 1)
            total_bytes += len(content)
            if len(content) > _MAX_FILE_BYTES or total_bytes > _MAX_PACKAGE_BYTES:
                raise HTTPException(status_code=413, detail="USD package is too large.")
            destination.write_bytes(content)
            if relative == normalized_primary:
                primary_file = destination
        if primary_file is None:
            raise HTTPException(status_code=422, detail="The selected USD file was not included in the package.")
        yield primary_file, root
    finally:
        shutil.rmtree(root, ignore_errors=True)


async def _convert_source(primary: Path, root: Path) -> dict[str, Any]:
    try:
        return await run_in_threadpool(convert_usd_to_urdf, primary, root)
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/convert-urdf")
async def convert_uploaded_robot(
    primary_path: str = Form(...),
    files: list[UploadFile] = File(...),
    _access: None = Depends(require_simulator_operator_access_async),
) -> dict[str, Any]:
    async with uploaded_usd_package(primary_path, files) as (primary, root):
        return await _convert_source(primary, root)


def _export_pose(primary: Path, root: Path, values: dict[str, float], output: str, edits: dict | None = None):
    if output == "layer":
        return export_pose_layer(primary, values, edits)
    directory = Path(tempfile.mkdtemp(prefix="urdf-studio-pose-export-"))
    try:
        package = directory / "pose.usdz"
        write_pose_package(primary, root, values, package, edits)
        return FileResponse(
            package, media_type="model/vnd.usdz+zip", filename=f"{primary.stem}-posed.usdz",
            background=BackgroundTask(shutil.rmtree, directory, ignore_errors=True),
        )
    except Exception:
        shutil.rmtree(directory, ignore_errors=True)
        raise


@router.post("/pose-layer", response_class=PlainTextResponse)
async def save_pose_layer(
    output: Literal["layer", "usdz"] = "layer",
    primary_path: str = Form(...),
    joint_values: str = Form(...),
    joint_edits: str = Form("{}"),
    files: list[UploadFile] = File(...),
    _access: None = Depends(require_simulator_operator_access_async),
) -> Any:
    async with uploaded_usd_package(primary_path, files) as (primary, root):
        try:
            values = json.loads(joint_values)
            edits = json.loads(joint_edits)
            if not isinstance(values, dict) or not isinstance(edits, dict):
                raise ValueError("Expected joint values keyed by prim path")
            return await run_in_threadpool(_export_pose, primary, root, values, output, edits)
        except (RuntimeError, ValueError, TypeError) as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc


@dataclass(frozen=True)
class HuggingFaceSource:
    dataset: str
    revision: str
    root_path: str
    usd_path: str
    source_url: str


@dataclass(frozen=True)
class UsdImportRecord:
    root: Path
    world_path: Path
    source_path: Path
    metadata: dict[str, Any]


_IMPORTS: dict[str, UsdImportRecord] = {}


def parse_huggingface_source(source_url: str) -> HuggingFaceSource:
    parsed = urllib.parse.urlparse(source_url.strip())
    if parsed.scheme != "https" or (parsed.hostname or "").lower() not in _HF_HOSTS:
        raise ValueError("OpenUSD sources must be HTTPS Hugging Face dataset links.")
    segments = [urllib.parse.unquote(part) for part in parsed.path.split("/") if part]
    if len(segments) < 6 or segments[0] != "datasets":
        raise ValueError("Expected a Hugging Face dataset /blob/<revision>/<path> or /tree/<revision>/<path> URL.")
    dataset = "/".join(segments[1:3])
    kind = segments[3]
    if kind not in {"blob", "tree", "resolve"}:
        raise ValueError("Hugging Face URL must use blob, tree, or resolve.")
    revision = segments[4]
    if not _REVISION_RE.fullmatch(revision):
        raise ValueError("Hugging Face revision is invalid.")
    path = "/".join(segment for segment in segments[5:] if segment)
    suffix = Path(path).suffix.lower()
    if not path or (kind != "tree" and suffix not in _USD_SUFFIXES):
        raise ValueError("The selected Hugging Face path must identify an OpenUSD file or folder.")
    root_path = path if kind == "tree" else str(Path(path).parent)
    # SimReady packages commonly keep the authoritative USD in a
    # ``simready_usd`` child alongside mesh/material variants.  Download the
    # package root so a direct .usda link resolves the same dependencies as
    # the corresponding folder link.
    if kind != "tree" and Path(root_path).name == "simready_usd":
        root_path = str(Path(root_path).parent)
    if root_path == ".":
        root_path = ""
    return HuggingFaceSource(dataset, revision, root_path.strip("/"), path if kind != "tree" else "", source_url.strip())


def _download_package(source: HuggingFaceSource, destination: Path) -> tuple[Path, int]:
    try:
        from huggingface_hub import snapshot_download
    except ImportError as exc:  # pragma: no cover - setup normally installs this dependency
        raise ValueError("Hugging Face OpenUSD loading requires the huggingface_hub package.") from exc

    destination.mkdir(parents=True, exist_ok=True)
    package_root = source.root_path.strip("/")
    pattern_root = package_root or "*"
    allow_patterns = [
        f"{pattern_root}/*{suffix}"
        for suffix in _PACKAGE_SUFFIXES
    ] + [
        f"{pattern_root}/**/*{suffix}"
        for suffix in _PACKAGE_SUFFIXES
    ]
    snapshot_download(
        repo_id=source.dataset,
        repo_type="dataset",
        revision=source.revision,
        local_dir=destination,
        allow_patterns=allow_patterns,
        max_workers=8,
    )

    files = [
        path
        for path in destination.rglob("*")
        if path.is_file() and path.suffix.lower() in _PACKAGE_SUFFIXES
    ]
    if len(files) > _MAX_PACKAGE_FILES:
        raise ValueError("The Hugging Face folder contains too many package files.")
    selected = destination / source.usd_path if source.usd_path else next(
        (path for path in files if path.suffix.lower() in _USD_SUFFIXES),
        None,
    )
    if selected is None or not selected.is_file():
        raise ValueError("The Hugging Face package does not contain the selected OpenUSD file.")
    return selected, len(files)


def _record_import(source: HuggingFaceSource) -> tuple[str, UsdImportRecord]:
    root = Path(tempfile.mkdtemp(prefix="urdf-studio-usd-"))
    try:
        usd_file, file_count = _download_package(source, root / "source")
        package_dir = root / "world"
        package_dir.mkdir(parents=True, exist_ok=True)
        world = import_usd_to_world(usd_file, package_id=Path(usd_file).stem, asset_output_dir=package_dir)
        provenance = world.get("provenance")
        if isinstance(provenance, dict):
            provenance.update({"source_url": source.source_url, "dataset": source.dataset, "revision": source.revision, "package_root": source.root_path, "downloaded_file_count": file_count, "preview_mode": "world-json-with-extracted-meshes"})
        world_path = package_dir / "world.json"
        world_path.write_text(json.dumps(world, indent=2), encoding="utf-8")
        import_id = uuid.uuid4().hex
        relative_usd_path = usd_file.relative_to(root / "source").as_posix()
        record = UsdImportRecord(root, world_path, usd_file, {"import_id": import_id, "source_url": source.source_url, "dataset": source.dataset, "revision": source.revision, "root_path": source.root_path, "usd_file": source.usd_path or relative_usd_path, "format": "openusd", "preview": True, "world_object_count": len(world.get("world", {}).get("objects", []))})
        _IMPORTS[import_id] = record
        return import_id, record
    except Exception:
        shutil.rmtree(root, ignore_errors=True)
        raise


@router.post("/import-url")
async def import_usd_url(request: UsdImportRequest, _access: None = Depends(require_simulator_operator_access_async)) -> dict[str, Any]:
    try:
        import_id, record = _record_import(parse_huggingface_source(request.source_url))
    except (ValueError, WorldUsdInterchangeError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=502, detail=f"OpenUSD import failed: {exc}") from exc
    return {**record.metadata, "world_url": f"/usd/imports/{import_id}/world.json", "asset_base_url": f"/usd/imports/{import_id}/assets/", "native_url": f"/usd/imports/{import_id}/source/{record.source_path.relative_to(record.root / 'source').as_posix()}"}


@router.get("/imports/{import_id}/world.json")
async def get_imported_world(import_id: str, _access: None = Depends(require_simulator_operator_access_async)) -> JSONResponse:
    record = _IMPORTS.get(import_id)
    if record is None:
        raise HTTPException(status_code=404, detail="OpenUSD import has expired or does not exist.")
    return JSONResponse(content=json.loads(record.world_path.read_text(encoding="utf-8")))


@router.post("/imports/{import_id}/convert-urdf")
async def convert_imported_robot(import_id: str, _access: None = Depends(require_simulator_operator_access_async)):
    record = _IMPORTS.get(import_id)
    if record is None:
        raise HTTPException(status_code=404, detail="OpenUSD import has expired or does not exist.")
    return await _convert_source(record.source_path, record.root / "source")


@router.post("/imports/{import_id}/pose-layer", response_class=PlainTextResponse)
async def save_imported_pose_layer(
    import_id: str, values: dict[str, Any],
    output: Literal["layer", "usdz"] = "layer",
    _access: None = Depends(require_simulator_operator_access_async),
) -> Any:
    record = _IMPORTS.get(import_id)
    if record is None:
        raise HTTPException(status_code=404, detail="Reopen the USD source before exporting its pose.")
    try:
        edits = values.get("joint_edits", {})
        positions = values.get("joint_values", values)
        if not isinstance(edits, dict) or not isinstance(positions, dict):
            raise ValueError("Invalid joint data")
        return await run_in_threadpool(_export_pose, record.source_path, record.root / "source", positions, output, edits)
    except (RuntimeError, ValueError, TypeError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.get("/imports/{import_id}/assets/{asset_path:path}")
async def get_imported_asset(import_id: str, asset_path: str, _access: None = Depends(require_simulator_operator_access_async)) -> FileResponse:
    record = _IMPORTS.get(import_id)
    if record is None:
        raise HTTPException(status_code=404, detail="OpenUSD import has expired or does not exist.")
    requested = (record.world_path.parent / asset_path).resolve()
    assets_root = (record.world_path.parent / "assets").resolve()
    if assets_root not in requested.parents or not requested.is_file():
        raise HTTPException(status_code=404, detail="OpenUSD preview asset was not found.")
    return FileResponse(requested)


@router.get("/imports/{import_id}/source/{source_path:path}")
async def get_imported_source(import_id: str, source_path: str, _access: None = Depends(require_simulator_operator_access_async)) -> FileResponse:
    record = _IMPORTS.get(import_id)
    if record is None:
        raise HTTPException(status_code=404, detail="OpenUSD import has expired or does not exist.")
    source_root = (record.root / "source").resolve()
    requested = (source_root / source_path).resolve()
    if source_root not in requested.parents or not requested.is_file():
        raise HTTPException(status_code=404, detail="OpenUSD source file was not found.")
    return FileResponse(requested)
