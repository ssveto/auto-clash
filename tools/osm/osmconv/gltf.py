"""Minimal glTF 2.0 binary (.glb) writer. Standard library only.

Only what CONTENT_FORMAT needs: triangle meshes with POSITION + NORMAL attributes, an
optional flat base colour per mesh, and node names (used for collision prefixes like
`col_road_01`)."""
from __future__ import annotations

import json
import struct
from dataclasses import dataclass, field

ARRAY_BUFFER = 34962
ELEMENT_ARRAY_BUFFER = 34963
FLOAT = 5126
UNSIGNED_INT = 5125


@dataclass
class Mesh:
    name: str
    positions: list[float]  # xyz, length 3*n
    indices: list[int]  # triangles
    normals: list[float] = field(default_factory=list)  # xyz, length 3*n
    color: tuple[float, float, float, float] = (0.6, 0.6, 0.6, 1.0)


def _pad(data: bytearray, alignment: int = 4, fill: int = 0) -> None:
    while len(data) % alignment != 0:
        data.append(fill)


def write_glb(path: str, meshes: list[Mesh]) -> None:
    buffer = bytearray()
    buffer_views: list[dict] = []
    accessors: list[dict] = []
    materials: list[dict] = []
    gltf_meshes: list[dict] = []
    nodes: list[dict] = []

    def add_view(raw: bytes, target: int) -> int:
        _pad(buffer)
        offset = len(buffer)
        buffer.extend(raw)
        buffer_views.append(
            {"buffer": 0, "byteOffset": offset, "byteLength": len(raw), "target": target}
        )
        return len(buffer_views) - 1

    for mesh in meshes:
        if not mesh.positions or not mesh.indices:
            continue
        positions = mesh.positions
        normals = mesh.normals if mesh.normals else _flat_up_normals(positions)
        indices = mesh.indices

        pos_view = add_view(struct.pack(f"<{len(positions)}f", *positions), ARRAY_BUFFER)
        nrm_view = add_view(struct.pack(f"<{len(normals)}f", *normals), ARRAY_BUFFER)
        idx_view = add_view(struct.pack(f"<{len(indices)}I", *indices), ELEMENT_ARRAY_BUFFER)

        count = len(positions) // 3
        accessors.append(
            {
                "bufferView": pos_view,
                "componentType": FLOAT,
                "count": count,
                "type": "VEC3",
                "min": _min3(positions),
                "max": _max3(positions),
            }
        )
        accessors.append(
            {"bufferView": nrm_view, "componentType": FLOAT, "count": count, "type": "VEC3"}
        )
        accessors.append(
            {
                "bufferView": idx_view,
                "componentType": UNSIGNED_INT,
                "count": len(indices),
                "type": "SCALAR",
            }
        )
        pos_acc = len(accessors) - 3
        nrm_acc = len(accessors) - 2
        idx_acc = len(accessors) - 1

        materials.append(
            {
                "pbrMetallicRoughness": {
                    "baseColorFactor": list(mesh.color),
                    "metallicFactor": 0.0,
                    "roughnessFactor": 0.95,
                },
                "doubleSided": True,
            }
        )
        gltf_meshes.append(
            {
                "name": mesh.name,
                "primitives": [
                    {
                        "attributes": {"POSITION": pos_acc, "NORMAL": nrm_acc},
                        "indices": idx_acc,
                        "material": len(materials) - 1,
                    }
                ],
            }
        )
        nodes.append({"name": mesh.name, "mesh": len(gltf_meshes) - 1})

    gltf = {
        "asset": {"version": "2.0", "generator": "osmconv"},
        "scene": 0,
        "scenes": [{"nodes": list(range(len(nodes)))}],
        "nodes": nodes,
        "meshes": gltf_meshes,
        "materials": materials,
        "accessors": accessors,
        "bufferViews": buffer_views,
        "buffers": [{"byteLength": len(buffer)}],
    }

    json_bytes = bytearray(json.dumps(gltf, separators=(",", ":")).encode("utf-8"))
    _pad(json_bytes, 4, fill=0x20)
    bin_bytes = bytearray(buffer)
    _pad(bin_bytes, 4, fill=0x00)

    total = 12 + 8 + len(json_bytes) + 8 + len(bin_bytes)
    with open(path, "wb") as handle:
        handle.write(struct.pack("<III", 0x46546C67, 2, total))
        handle.write(struct.pack("<II", len(json_bytes), 0x4E4F534A))
        handle.write(json_bytes)
        handle.write(struct.pack("<II", len(bin_bytes), 0x004E4942))
        handle.write(bin_bytes)


def _flat_up_normals(positions: list[float]) -> list[float]:
    return [1.0 if i % 3 == 1 else 0.0 for i in range(len(positions))]


def _min3(values: list[float]) -> list[float]:
    return [min(values[0::3]), min(values[1::3]), min(values[2::3])]


def _max3(values: list[float]) -> list[float]:
    return [max(values[0::3]), max(values[1::3]), max(values[2::3])]
