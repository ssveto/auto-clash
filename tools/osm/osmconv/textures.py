"""Procedurally generated building facade texture. Standard library only.

The track GLB carries one small *base-colour* facade texture shared by every building wall; the
per-building colour comes from vertex colours, so this texture only needs to darken the **window**
cells. It is deliberately tiny and tileable: `FACADE_CELLS` windows per side, one window per
`facade_tile_m` metres (see `geometry.buildings_visual`).

Walls are left white so the vertex colour shows through unchanged; windows are a flat matte grey
(no emission, no glow) so buildings stay basic and never read as lit glass.
"""
from __future__ import annotations

from .png import encode_png

# Windows per texture side. The tile therefore spans `FACADE_CELLS * facade_tile_m` metres.
FACADE_CELLS = 4
FACADE_SIZE = 64


def facade_png(size: int = FACADE_SIZE, cells: int = FACADE_CELLS) -> bytes:
    """Return RGBA PNG bytes: white walls with a deterministic grid of dark matte windows."""
    pixels = bytearray(size * size * 4)
    for index in range(size * size):
        # White multiplies the per-building vertex colour by 1, so walls keep their flat colour.
        pixels[index * 4] = 255
        pixels[index * 4 + 1] = 255
        pixels[index * 4 + 2] = 255
        pixels[index * 4 + 3] = 255

    cell = max(1, size // cells)
    for cy in range(cells):
        for cx in range(cells):
            # Flat, unlit window shade; a small deterministic variation keeps a tiled facade from
            # looking perfectly uniform (no RNG, so builds are reproducible).
            shade = 100 + ((cx * 7 + cy * 13) % 3) * 7  # 100..114, cool matte grey
            x0 = cx * cell + cell * 30 // 100
            x1 = cx * cell + cell * 70 // 100
            y0 = cy * cell + cell * 22 // 100
            y1 = cy * cell + cell * 78 // 100
            for yy in range(y0, y1):
                row = yy * size
                for xx in range(x0, x1):
                    i = (row + xx) * 4
                    pixels[i] = shade
                    pixels[i + 1] = shade + 6
                    pixels[i + 2] = shade + 14
                    pixels[i + 3] = 255

    return encode_png(size, size, bytes(pixels))
