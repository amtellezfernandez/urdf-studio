"""Translate USD Preview Surface image maps to self-contained glTF visuals."""

from io import BytesIO
from pathlib import Path

import numpy as np

_SPLIT_MAPS = "URDF_STUDIO_split_maps"


def texture_inputs(shader, shade):
    """Follow shader connections, including inputs forwarded through a material."""
    maps = {}
    if not shader:
        return maps
    for name in ("diffuseColor", "normal", "emissiveColor", "roughness", "metallic", "occlusion", "opacity"):
        port = shader.GetInput(name)
        if not port:
            continue
        for source in port.GetValueProducingAttributes():
            node = shade.Shader(source.GetPrim())
            if node and node.GetIdAttr().Get() == "UsdUVTexture":
                maps[name] = (node, source.GetName().split(":")[-1])
    return maps


def _image(node, root):
    from PIL import Image
    from pxr import Ar

    file = node.GetInput("file")
    asset = file.Get() if file else None
    resolved = asset.resolvedPath if asset else ""
    if not resolved or not Path(resolved.split("[", 1)[0]).resolve().is_relative_to(root):
        raise ValueError("missing image or image outside the USD package")
    stream = Ar.GetResolver().OpenAsset(Ar.ResolvedPath(resolved))
    if not stream or stream.GetSize() > 256 * 1024 * 1024:
        raise ValueError("unreadable or oversized image")
    with Image.open(BytesIO(stream.GetBuffer())) as image:
        if image.width * image.height > 64 * 1024 * 1024:
            raise ValueError("oversized image")
        return image.convert("RGBA")


def _uvs(node, mesh, corners, face_ids):
    from pxr import UsdGeom, UsdShade

    name = "st"
    port = node.GetInput("st")
    if port and port.HasConnectedSource():
        source = port.GetValueProducingAttributes()[0]
        reader = UsdShade.Shader(source.GetPrim())
        if not reader or reader.GetIdAttr().Get() != "UsdPrimvarReader_float2":
            raise ValueError("unsupported texture coordinate shader")
        varname = reader.GetInput("varname")
        name = varname.Get() if varname else None
        if not name:
            raise ValueError("missing UV primvar name")
    primvar = UsdGeom.PrimvarsAPI(mesh).FindPrimvarWithInheritance(name)
    if not primvar or not primvar.HasValue():
        raise ValueError(f"missing UV coordinates {name}")
    values = np.asarray(primvar.ComputeFlattened(), dtype=float)
    if values.ndim != 2 or values.shape[1] != 2 or not np.isfinite(values).all():
        raise ValueError("invalid UV coordinates")
    mode = primvar.GetInterpolation()
    if mode == "faceVarying":
        return values[corners]
    if mode in ("vertex", "varying"):
        return values[np.asarray(mesh.GetFaceVertexIndicesAttr().Get())[corners]]
    if mode == "uniform":
        return np.repeat(values[face_ids, None, :], 3, axis=1)
    if mode == "constant":
        return np.broadcast_to(values[0], (*corners.shape, 2))
    raise ValueError(f"unsupported UV interpolation {mode}")


def textured_glb(mesh, triangles, corners, face_ids, maps, root, name, rgba, warnings):
    from PIL import Image
    import trimesh

    images = {}
    channels = {}
    uv_sets = []
    uv_indices = {}
    for slot, (node, output) in maps.items():
        try:
            coords = _uvs(node, mesh, corners, face_ids)
            index = next((i for i, uv in enumerate(uv_sets) if np.array_equal(coords, uv)), len(uv_sets))
            if index == 4:
                raise ValueError("Studio supports up to four UV sets per visual")
            path = str(node.GetPath())
            if path not in images:
                images[path] = _image(node, root)
            image = images[path]
            if slot in ("diffuseColor", "emissiveColor", "normal") and output == "rgb":
                channels[slot] = image.convert("RGB")
            elif output in ("r", "g", "b", "a"):
                channels[slot] = image.getchannel(output.upper())
            else:
                raise ValueError(f"unsupported output {output}")
            if index == len(uv_sets):
                uv_sets.append(coords)
            uv_indices[slot] = index
        except (ValueError, IndexError, KeyError, OSError, RuntimeError, Image.DecompressionBombError) as exc:
            warnings.add(f"Skipped {slot} texture on {mesh.GetPath()}: {exc}")
    if not channels:
        return None

    # Standard viewers read baked pairs. Studio can still use the original maps.
    separate = {}
    packed_uv = dict(uv_indices)
    for slot, partner, key, original in (
        ("opacity", "diffuseColor", "opacityTexture", "colorTexture"),
        ("metallic", "roughness", "metallicTexture", "roughnessTexture"),
    ):
        if slot in uv_indices and partner in uv_indices and uv_indices[slot] != uv_indices[partner]:
            from backend.services.usd_texture_bake import bake_pair

            scalar = channels[slot]
            source = channels[partner]
            black = Image.new("L", scalar.size)
            rgb = (black, scalar, black) if slot == "opacity" else (black, black, scalar)
            separate[key] = (Image.merge("RGB", rgb), uv_indices[slot])
            separate[original] = (source.convert("RGB"), uv_indices[partner])
            primary = uv_sets[uv_indices[partner]]
            first, second, coords = bake_pair(primary, uv_sets[uv_indices[slot]], source, scalar)
            channels[partner], channels[slot] = first, second
            if coords is not primary:
                index = next((i for i, uv in enumerate(uv_sets) if np.array_equal(uv, coords)), len(uv_sets))
                if index == len(uv_sets):
                    uv_sets.append(coords)
                packed_uv[partner] = index

    # Trimesh's robot export retains only TEXCOORD_0. Put the baked layout
    # there and remap the original Studio maps to their new indices.
    first_uv = packed_uv.get("diffuseColor", packed_uv.get("roughness", 0))
    if first_uv:
        uv_sets[0], uv_sets[first_uv] = uv_sets[first_uv], uv_sets[0]
        remap = {0: first_uv, first_uv: 0}
        packed_uv = {slot: remap.get(index, index) for slot, index in packed_uv.items()}
        separate = {key: (image, remap.get(index, index)) for key, (image, index) in separate.items()}

    base = channels.get("diffuseColor")
    if "opacity" in channels:
        alpha = channels["opacity"]
        base = base.resize(alpha.size) if base else Image.new("RGB", alpha.size, "white")
        base.putalpha(alpha)
    packed = None
    if "roughness" in channels or "metallic" in channels:
        size = (channels.get("roughness") or channels["metallic"]).size
        white = Image.new("L", size, 255)
        packed = Image.merge("RGB", (
            white, channels.get("roughness", white).resize(size), channels.get("metallic", white).resize(size),
        ))
    material = trimesh.visual.material.PBRMaterial(
        name=name, baseColorTexture=base, normalTexture=channels.get("normal"),
        emissiveTexture=channels.get("emissiveColor"), occlusionTexture=channels.get("occlusion"),
        metallicRoughnessTexture=packed, doubleSided=bool(mesh.GetDoubleSidedAttr().Get()),
        metallicFactor=1.0 if "metallic" in uv_indices else 0.0, roughnessFactor=1.0,
        emissiveFactor=[1, 1, 1] if "emissiveColor" in channels else None,
        alphaMode="BLEND" if "opacity" in uv_indices or rgba[3] < 1 else "OPAQUE",
    )
    # Each corner needs its own UV, even when adjacent faces share a position.
    vertices = triangles.reshape(-1, 3)
    visual = trimesh.visual.texture.TextureVisuals(uv=uv_sets[0].reshape(-1, 2), material=material)
    model = trimesh.Trimesh(vertices=vertices, faces=np.arange(len(vertices)).reshape(-1, 3),
                            visual=visual, process=False)

    # Trimesh flips V for the primary UVs only. Export the remaining sets as
    # custom vertex attributes, then give their accessors standard glTF names.
    for index, uv in enumerate(uv_sets[1:], 1):
        extra = uv.reshape(-1, 2).astype(np.float32)
        extra[:, 1] = 1 - extra[:, 1]
        model.vertex_attributes[f"_TEXCOORD_{index}"] = extra

    def embed_separate_maps(buffers, tree):
        if not separate:
            return
        extension = {}
        for key, (image, channel) in separate.items():
            stream = BytesIO()
            image.save(stream, format="PNG")
            data = stream.getvalue()
            view = len(buffers)
            buffers[key] = data + bytes(-len(data) % 4)
            tree["images"].append({"bufferView": view, "mimeType": "image/png"})
            tree["textures"].append({"source": len(tree["images"]) - 1})
            extension[key] = {"index": len(tree["textures"]) - 1, "texCoord": channel}
        tree["materials"][0].setdefault("extensions", {})[_SPLIT_MAPS] = extension
        tree.setdefault("extensionsUsed", []).append(_SPLIT_MAPS)

    def set_material(tree):
        attributes = tree["meshes"][0]["primitives"][0]["attributes"]
        for index in range(1, len(uv_sets)):
            attributes[f"TEXCOORD_{index}"] = attributes.pop(f"_TEXCOORD_{index}")
        exported = tree["materials"][0]
        pbr = exported["pbrMetallicRoughness"]
        pbr["baseColorFactor"] = rgba
        for target, key, slots in (
            (pbr, "baseColorTexture", ("diffuseColor", "opacity")),
            (pbr, "metallicRoughnessTexture", ("roughness", "metallic")),
            (exported, "normalTexture", ("normal",)),
            (exported, "emissiveTexture", ("emissiveColor",)),
            (exported, "occlusionTexture", ("occlusion",)),
        ):
            if key in target:
                target[key]["texCoord"] = next(packed_uv[slot] for slot in slots if slot in packed_uv)

    return trimesh.exchange.gltf.export_glb(
        model, include_normals=True, buffer_postprocessor=embed_separate_maps, tree_postprocessor=set_material,
    )
