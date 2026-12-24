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


def _rasterize(primary, secondary, scalar, resolution):
    """Project the secondary UVs into the existing layout in bounded batches.

    Shared edges can land on the same texel. Conflicting samples indicate
    overlapping islands and require distinct atlas tiles.
    """
    points = primary * resolution - 0.5
    points[..., 1] = resolution - 1 - points[..., 1]
    low = np.ceil(points.min(axis=1)).astype(int)
    high = np.floor(points.max(axis=1)).astype(int)
    sizes = np.maximum(high - low + 1, 0)
    counts = sizes.prod(axis=1)
    if np.any(counts == 0) or counts.sum() > 8 * resolution**2:
        return None
    edges = points[:, 1:] - points[:, :1]
    det = edges[:, 0, 0] * edges[:, 1, 1] - edges[:, 1, 0] * edges[:, 0, 1]
    if np.any(np.abs(det) < 1e-10):
        return None
    values = np.zeros((resolution, resolution), dtype=np.uint8)
    covered = np.zeros_like(values, dtype=bool)
    offsets = np.r_[0, counts.cumsum()]
    for start in range(0, offsets[-1], 262144):
        end = min(start + 262144, offsets[-1])
        samples = np.arange(start, end)
        faces = np.searchsorted(offsets, samples, side="right") - 1
        row, col = np.divmod(samples - offsets[faces], sizes[faces, 0])
        x = low[faces, 0] + col
        y = low[faces, 1] + row
        dx, dy = x - points[faces, 0, 0], y - points[faces, 0, 1]
        a = (dx * edges[faces, 1, 1] - dy * edges[faces, 1, 0]) / det[faces]
        b = (dy * edges[faces, 0, 0] - dx * edges[faces, 0, 1]) / det[faces]
        inside = (a >= -1e-7) & (b >= -1e-7) & (a + b <= 1 + 1e-7)
        x, y, faces = x[inside], y[inside], faces[inside]
        weights = np.column_stack((1 - a[inside] - b[inside], a[inside], b[inside]))
        uv = np.einsum("ni,nij->nj", weights, secondary[faces])
        pixels = _sample(scalar, uv)
        if np.any(covered[y, x] & (values[y, x] != pixels)):
            return None
        values[y, x] = pixels
        if np.any(values[y, x] != pixels):
            return None
        covered[y, x] = True
    # Extend island borders by two pixels to protect bilinear samples.
    for _ in range(2):
        if covered.all():
            break
        for axis in (0, 1):
            for shift in (-1, 1):
                fill = ~covered & np.roll(covered, shift, axis)
                values[fill] = np.roll(values, shift, axis)[fill]
                covered[fill] = True
    return Image.fromarray(values)


def _island_atlas(primary, secondary, color, scalar):
    """Keep connected faces together when different islands reuse the same UVs."""
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components

    # A seam in either map must break connectivity, even if the other map
    # shares the same position. Connect the three corners of every triangle.
    pairs = np.concatenate((primary, secondary), axis=2).reshape(-1, 4)
    vertices, ids = np.unique(pairs, axis=0, return_inverse=True)
    ids = ids.reshape(-1, 3)
    graph = coo_matrix((np.ones(2 * len(ids), dtype=np.uint8),
                        (np.repeat(ids[:, 0], 2), ids[:, 1:].ravel())),
                       shape=(len(vertices), len(vertices)))
    count, labels = connected_components(graph, directed=False)
    if count < 2 or count > 256:
        return None
    groups = labels[ids[:, 0]]
    columns = math.ceil(math.sqrt(count))
    rows = math.ceil(count / columns)
    size = max(color.width, color.height, scalar.width, scalar.height)
    tile = min(max(2 * size, 128), 4096 // columns) + 4
    width, height = tile * columns, tile * rows
    colors = np.zeros((height, width) + np.asarray(color).shape[2:], dtype=np.uint8)
    values = np.zeros((height, width), dtype=np.uint8)
    coordinates = np.empty_like(primary)
    for index in range(count):
        selection = groups == index
        island = primary[selection]
        low, high = island.min(axis=(0, 1)), island.max(axis=(0, 1))
        if np.any(high == low):
            return None
        local = (island - low) / (high - low)
        detail = secondary[selection]
        resolution = tile - 4
        baked = _rasterize(local, detail, scalar, resolution)
        if baked is None:
            return None
        # The primary image can itself be tiled or cover just part of the UV domain.
        grid = (np.arange(resolution) + 0.5) / resolution
        x, y = np.meshgrid(grid, 1 - grid)
        source = np.stack((x, y), axis=-1) * (high - low) + low
        pixels = _sample(color, source)
        left, top = index % columns * tile, index // columns * tile
        region = np.s_[top:top + tile, left:left + tile]
        padding = [(2, 2), (2, 2)] + [(0, 0)] * (pixels.ndim - 2)
        colors[region] = np.pad(pixels, padding, mode="edge")
        values[region] = np.pad(np.asarray(baked), 2, mode="edge")
        coordinates[selection] = (local * resolution + [left + 2, height - top - tile + 2]) / [width, height]
    return Image.fromarray(colors), Image.fromarray(values), coordinates


def _atlas(primary, secondary, color, scalar):
    """Use a padded tile per triangle when one UV island maps to multiple locations."""
    islands = _island_atlas(primary, secondary, color, scalar)
    if islands is not None:
        return islands
    count = len(primary)
    columns = math.ceil(math.sqrt(count))
    rows = math.ceil(count / columns)
    tile = min(128, max(8, 4096 // columns))
    width, height = columns * tile, rows * tile
    if width > 8192:
        raise ValueError("Too many faces to bake independent UVs into a single texture.")
    colors = np.zeros((height, width) + np.asarray(color).shape[2:], dtype=np.uint8)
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
    size = max(color.width, color.height, scalar.width, scalar.height)
    if np.any(primary < 0) or np.any(primary > 1):
        return _atlas(primary, secondary, color, scalar)
    if transform is None:
        resolution = min(4096, max(2 * size, math.ceil(math.sqrt(len(primary)) * 4)))
        baked = _rasterize(primary, secondary, scalar, resolution)
        if baked is None:
            return _atlas(primary, secondary, color, scalar)
        return color.resize(baked.size), baked, primary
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
