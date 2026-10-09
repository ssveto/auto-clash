"""Minimal glTF 2.0 binary (.glb) writer. Standard library only.

What CONTENT_FORMAT needs: triangle meshes with POSITION + NORMAL, optional per-vertex
TEXCOORD_0 / COLOR_0, an optional flat base colour per mesh, an optional embedded base-colour
(or emissive) texture, and node names (used for collision prefixes like `col_road_01`)."""
from __future__ import annotations

import json
import struct
from dataclasses import dataclass, field

ARRAY_BUFFER = 34962
ELEMENT_ARRAY_BUFFER = 34963
FLOAT = 5126
UNSIGNED_INT = 5125

# glTF sampler enums.
LINEAR = 9729
LINEAR_MIPMAP_LINEAR = 9987
REPEAT = 10497


@dataclass
class Texture:
    """An embedded texture. `name` is referenced by `Mesh.base_color_texture`/`emissive_texture`."""

    name: str
    png: bytes


@dataclass
class Mesh:
    name: str
    positions: list[float]  # xyz, length 3*n
    indices: list[int]  # triangles
    normals: list[float] = field(default_factory=list)  # xyz, length 3*n
    color: tuple[float, float, float, float] = (0.6, 0.6, 0.6, 1.0)
    uvs: list[float] = field(default_factory=list)  # uv, length 2*n
    colors: list[float] = field(default_factory=list)  # rgba, length 4*n
    base_color_texture: str | None = None  # name in the `textures` list passed to write_glb
    emissive_texture: str | None = None  # name in the `textures` list passed to write_glb


def _pad(data: bytearray, alignment: int = 4, fill: int = 0) -> None:
    while len(data) % alignment != 0:
        data.append(fill)


def write_glb(path: str, meshes: list[Mesh], textures: list[Texture] | None = None) -> None:
    textures = textures or []
    buffer = bytearray()
    buffer_views: list[dict] = []
    accessors: list[dict] = []
    materials: list[dict] = []
    gltf_meshes: list[dict] = []
    nodes: list[dict] = []
    images: list[dict] = []
    texture_defs: list[dict] = []
    texture_index: dict[str, int] = {}

    def add_view(raw: bytes, target: int | None) -> int:
        _pad(buffer)
        offset = len(buffer)
        buffer.extend(raw)
        view: dict = {"buffer": 0, "byteOffset": offset, "byteLength": len(raw)}
        if target is not None:
            view["target"] = target
        buffer_views.append(view)
        return len(buffer_views) - 1

    # Embedded textures first (image bufferViews carry no `target`).
    for texture in textures:
        image_view = add_view(texture.png, None)
        images.append({"bufferView": image_view, "mimeType": "image/png"})
        texture_defs.append({"sampler": 0, "source": len(images) - 1})
        texture_index[texture.name] = len(texture_defs) - 1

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

        attributes: dict[str, int] = {"POSITION": pos_acc, "NORMAL": nrm_acc}
        if len(mesh.uvs) == count * 2:
            uv_view = add_view(struct.pack(f"<{len(mesh.uvs)}f", *mesh.uvs), ARRAY_BUFFER)
            accessors.append(
                {"bufferView": uv_view, "componentType": FLOAT, "count": count, "type": "VEC2"}
            )
            attributes["TEXCOORD_0"] = len(accessors) - 1
        if len(mesh.colors) == count * 4:
            color_view = add_view(struct.pack(f"<{len(mesh.colors)}f", *mesh.colors), ARRAY_BUFFER)
            accessors.append(
                {"bufferView": color_view, "componentType": FLOAT, "count": count, "type": "VEC4"}
            )
            attributes["COLOR_0"] = len(accessors) - 1

        material: dict = {
            "pbrMetallicRoughness": {
                "baseColorFactor": list(mesh.color),
                "metallicFactor": 0.0,
                "roughnessFactor": 0.9,
            },
            "doubleSided": True,
        }
        if mesh.base_color_texture in texture_index:
            material["pbrMetallicRoughness"]["baseColorTexture"] = {
                "index": texture_index[mesh.base_color_texture]
            }
        if mesh.emissive_texture in texture_index:
            material["emissiveFactor"] = [1.0, 0.82, 0.55]
            material["emissiveTexture"] = {"index": texture_index[mesh.emissive_texture]}
        materials.append(material)

        gltf_meshes.append(
            {
                "name": mesh.name,
                "primitives": [
                    {
                        "attributes": attributes,
                        "indices": idx_acc,
                        "material": len(materials) - 1,
                    }
                ],
            }
        )
        nodes.append({"name": mesh.name, "mesh": len(gltf_meshes) - 1})

    gltf: dict = {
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
    if texture_defs:
        gltf["samplers"] = [
            {
                "magFilter": LINEAR,
                "minFilter": LINEAR_MIPMAP_LINEAR,
                "wrapS": REPEAT,
                "wrapT": REPEAT,
            }
        ]
        gltf["images"] = images
        gltf["textures"] = texture_defs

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
