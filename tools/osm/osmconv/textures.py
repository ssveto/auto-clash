"""Procedurally generated building facade texture. Standard library only.

The track GLB carries one small (emissive) facade texture shared by every building wall; the
per-building colour comes from vertex colours, so this texture only needs to describe the
*glowing window* pattern. It is deliberately tiny and tileable: `FACADE_CELLS` windows per side,
one window per `facade_tile_m` metres (see `geometry.buildings_visual`).
"""
from __future__ import annotations

from .png import encode_png

# Windows per texture side. The tile therefore spans `FACADE_CELLS * facade_tile_m` metres.
FACADE_CELLS = 4
FACADE_SIZE = 64


def facade_png(size: int = FACADE_SIZE, cells: int = FACADE_CELLS) -> bytes:
    """Return RGBA PNG bytes: black (no emission) with a deterministic grid of lit windows."""
    pixels = bytearray(size * size * 4)
    for index in range(size * size):
        pixels[index * 4 + 3] = 255  # opaque black = no emission

    cell = max(1, size // cells)
    for cy in range(cells):
        for cx in range(cells):
            # Deterministic "some windows are dark" pattern (no RNG, so builds are reproducible).
            if (cx * 7 + cy * 13) % 5 == 0:
                continue
            shade = ((cx * 11 + cy * 5) % 3) * 12 - 12  # -12..+12 warm variation
            red = _clamp(228 + shade)
            green = _clamp(196 + shade)
            blue = _clamp(140 + shade)
            x0 = cx * cell + cell * 30 // 100
            x1 = cx * cell + cell * 70 // 100
            y0 = cy * cell + cell * 22 // 100
            y1 = cy * cell + cell * 78 // 100
            for yy in range(y0, y1):
                row = yy * size
                for xx in range(x0, x1):
                    i = (row + xx) * 4
                    pixels[i] = red
                    pixels[i + 1] = green
                    pixels[i + 2] = blue
                    pixels[i + 3] = 255

    return encode_png(size, size, bytes(pixels))


def _clamp(value: int) -> int:
    return 0 if value < 0 else 255 if value > 255 else value
