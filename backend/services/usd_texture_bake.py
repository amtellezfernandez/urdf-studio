"""Pack independent USD texture coordinates into standard glTF texture pairs."""

import math

import numpy as np
from PIL import Image


def _sample(image, uv):
    """Sample a repeating USD texture at texel centers, with V measured from the bottom."""
    pixels = np.asarray(image)
    height, width = pixels.shape[:2]
    x = uv[..., 0] * width - 0.5
    y = (1 - uv[..., 1]) * height - 0.5
    left, top = np.floor(x).astype(int), np.floor(y).astype(int)
    dx, dy = x - left, y - top
    if pixels.ndim == 3:
        dx, dy = dx[..., None], dy[..., None]
    a = pixels[top % height, left % width] * (1 - dx) + pixels[top % height, (left + 1) % width] * dx
    b = pixels[(top + 1) % height, left % width] * (1 - dx) + pixels[(top + 1) % height, (left + 1) % width] * dx
    return np.rint(a * (1 - dy) + b * dy).astype(np.uint8)


def _affine_mapping(primary, secondary):
    # A single transform is sufficient for rotated, mirrored and scaled UV sets.
    # Check every corner so that UV seams and overlapping islands cannot alias.
    source = primary.reshape(-1, 2)
    target = secondary.reshape(-1, 2)
    basis = np.column_stack((source, np.ones(len(source))))
    transform, _, rank, _ = np.linalg.lstsq(basis, target, rcond=None)
    if rank == 3 and np.allclose(basis @ transform, target, atol=1e-6, rtol=0):
        return transform
    return None


def _atlas(primary, secondary, color, scalar):
    """Use a padded tile per triangle when one UV island maps to multiple locations."""
    count = len(primary)
    columns = math.ceil(math.sqrt(count))
    rows = math.ceil(count / columns)
    tile = min(128, max(8, 4096 // columns))
    width, height = columns * tile, rows * tile
    if width > 8192:
        raise ValueError("Too many faces to bake independent UVs into a single texture.")
    colors = np.zeros((height, width, len(color.getbands())), dtype=np.uint8)
    values = np.zeros((height, width), dtype=np.uint8)
    coordinates = np.empty_like(primary)
    # Extend the closest edge over the padding to avoid bleeding between islands.
    y, x = np.indices((tile, tile), dtype=float)
    x = np.clip((x - 1.5) / (tile - 4), 0, 1)
    y = np.clip((y - 1.5) / (tile - 4), 0, 1)
    excess = np.maximum(0, x + y - 1) / 2
    x, y = x - excess, y - excess
    weights = np.stack((1 - x - y, x, y), axis=-1)
    corners = np.array([[2, 2], [tile - 2, 2], [2, tile - 2]])
    for index in range(count):
        left, top = index % columns * tile, index // columns * tile
        region = np.s_[top:top + tile, left:left + tile]
        colors[region] = _sample(color, weights @ primary[index])
        values[region] = _sample(scalar, weights @ secondary[index])
        coordinates[index] = (corners + [left, top]) / [width, height]
    coordinates[..., 1] = 1 - coordinates[..., 1]
    return Image.fromarray(colors), Image.fromarray(values), coordinates


def bake_pair(primary, secondary, color, scalar):
    """Return both images on one UV set, preserving the original layout where possible."""
    transform = _affine_mapping(primary, secondary)
    if transform is None or np.any(primary < 0) or np.any(primary > 1):
        return _atlas(primary, secondary, color, scalar)
    size = max(color.width, color.height, scalar.width, scalar.height)
    extent = max(1, np.linalg.norm(transform[:2], axis=1).max())
    resolution = min(4096, math.ceil(size * extent))
    values = np.empty((resolution, resolution), dtype=np.uint8)
    x = (np.arange(resolution) + 0.5) / resolution
    for start in range(0, resolution, 128):
        stop = min(start + 128, resolution)
        y = 1 - (np.arange(start, stop) + 0.5) / resolution
        uv = x[None, :, None] * transform[0] + y[:, None, None] * transform[1] + transform[2]
        values[start:stop] = _sample(scalar, uv)
    return color.resize((resolution, resolution)), Image.fromarray(values), primary
