"""Minimal PNG encoder (RGBA, 8-bit). Standard library only.

The converter embeds small procedurally generated textures in the track GLB
(see `textures.py`); this is the smallest encoder that produces a spec-valid PNG
for that, using only `zlib`, `struct` and `binascii`.
"""
from __future__ import annotations

import binascii
import struct
import zlib

PNG_MAGIC = b"\x89PNG\r\n\x1a\n"


def encode_png(width: int, height: int, rgba: bytes) -> bytes:
    """Encode `rgba` (length `width * height * 4`, row-major, top-left origin) as PNG bytes."""
    expected = width * height * 4
    if len(rgba) != expected:
        raise ValueError(f"rgba length {len(rgba)} != {expected} for {width}x{height}")

    # Raw scanlines with filter type 0 (None) prefixed to each row.
    raw = bytearray()
    stride = width * 4
    for y in range(height):
        raw.append(0)
        raw.extend(rgba[y * stride : (y + 1) * stride])

    def chunk(tag: bytes, data: bytes) -> bytes:
        crc = binascii.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)  # 8-bit, colour type 6 (RGBA)
    return (
        PNG_MAGIC
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(bytes(raw), 9))
        + chunk(b"IEND", b"")
    )
