#!/usr/bin/env python3
"""prepare_car.py — dev-only helper that turns a raw car ``.glb`` into CONTENT_FORMAT.md car content.

Run it headlessly with Blender (nothing is added to the host build)::

    blender --background --python tools/car_prep/prepare_car.py -- \
        --input 1985_yugo_gv.glb --out host/content/cars/yugo_gv --name "1985 Yugo GV"

It performs the whole preparation described in ``docs/CONTENT_FORMAT.md`` §3:

1. import the ``.glb``;
2. strip materials + images (shape only — the game paints cars with flat player colours);
3. find the four wheels (by name, or as the four disc-like clusters near the corners);
4. auto-orient (long axis → nose at −Z) and auto-scale to 4.5 m;
5. name ``Body`` + ``Wheel_FL/FR/RL/RR``, origin at each wheel centre;
6. measure the body bbox + wheel offsets → ``car.json``;
7. export ``car.glb`` with no materials.

Finding the wheels is done on a **welded** copy of the model: many exporters (Sketchfab included)
split every face's vertices, so a naive "separate by loose parts" sees tens of thousands of
one-face islands. Merging coincident vertices first restores real surfaces, after which the four
wheel shells are simply the disc-shaped connected components sitting low at the four corners.

The helper is intentionally a standalone CLI (like ``tools/osm``): it has no engine dependency and
its output is ordinary ``CONTENT_FORMAT.md`` content. It is **dev-only** — the source model is not
shipped, and the generated content lands in the git-ignored ``host/content/`` tree.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys

import bpy
import bmesh
from mathutils import Matrix, Vector

# glTF axes: Y up, -Z forward. Blender (after import) is Z up, and the glTF exporter maps
# Blender +Y -> glTF -Z, so we rotate the nose to Blender +Y before exporting.
TARGET_LENGTH_M = 4.5
COM_HEIGHT_FRACTION = 0.27  # centre-of-mass height as a fraction of body height
WELD_FRACTION = 1e-5  # merge coincident vertices within this fraction of the model size

# Names that mark an object as a wheel, e.g. ``Wheel_FL`` / ``tyre_rr`` / ``rim2``.
# ``(?<![a-z])`` stops "rim" matching inside "trim".
WHEEL_NAME_RE = re.compile(r"(?<![a-z])(wheel|tyre|tire|rim)", re.IGNORECASE)


# --------------------------------------------------------------------------------------
# Blender scene helpers
# --------------------------------------------------------------------------------------

def reset_scene() -> None:
    """Start from a guaranteed-empty scene (no default cube/camera/light)."""
    bpy.ops.wm.read_factory_settings(use_empty=True)


def import_glb(path: str) -> list[bpy.types.Object]:
    """Import ``path``; bake each mesh into world space and drop non-mesh nodes.

    Baking the world matrix (instead of ``transform_apply``) keeps the model upright even when the
    exporter put the axis conversion on a parent empty, which is common.
    """
    bpy.ops.import_scene.gltf(filepath=path)
    meshes = [obj for obj in bpy.data.objects if obj.type == "MESH"]
    for obj in meshes:
        if obj.data.users > 1:
            obj.data = obj.data.copy()
        obj.data.transform(obj.matrix_world)
        obj.matrix_world = Matrix.Identity(4)
        obj.parent = None
    for obj in list(bpy.data.objects):
        if obj.type != "MESH":
            bpy.data.objects.remove(obj, do_unlink=True)
    return meshes


def strip_look(meshes: list[bpy.types.Object], keep_uv: bool = False) -> None:
    """Remove materials, images and (by default) UV/colour layers — shape only."""
    for obj in meshes:
        me = obj.data
        me.materials.clear()
        if not keep_uv:
            while me.uv_layers:
                me.uv_layers.remove(me.uv_layers[0])
        while me.color_attributes:
            me.color_attributes.remove(me.color_attributes[0])
    for collection in (bpy.data.materials, bpy.data.images, bpy.data.textures):
        for datablock in list(collection):
            collection.remove(datablock)


def join_into(meshes: list[bpy.types.Object], name: str) -> bpy.types.Object:
    """Join ``meshes`` into one object called ``name`` (identity transform)."""
    bpy.ops.object.select_all(action="DESELECT")
    for obj in meshes:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    obj.name = name
    obj.data.name = name
    return obj


# --------------------------------------------------------------------------------------
# Geometry measurement
# --------------------------------------------------------------------------------------

def bounds_of(objects: list[bpy.types.Object]) -> dict:
    """World-space AABB of a list of objects (``min``/``max``/``centre``/``dims``)."""
    return bounds_from_coords(
        obj.matrix_world @ vertex.co for obj in objects for vertex in obj.data.vertices
    )


def bounds_from_coords(coords) -> dict:
    lo = Vector((float("inf"),) * 3)
    hi = Vector((float("-inf"),) * 3)
    for co in coords:
        for axis in range(3):
            lo[axis] = min(lo[axis], co[axis])
            hi[axis] = max(hi[axis], co[axis])
    return {"min": lo, "max": hi, "centre": (lo + hi) / 2, "dims": hi - lo}


def detect_axes(car: dict) -> tuple[int, int, int]:
    """Return ``(long_axis, lateral_axis, up_axis)``.

    After glTF import Blender is Z-up, so up is always Z; the long axis is the longer of the two
    horizontal axes.
    """
    up = 2
    long_axis = max((0, 1), key=lambda axis: car["dims"][axis])
    return long_axis, 1 - long_axis, up


def detect_nose_sign(coords, car: dict, long_axis: int, up_axis: int) -> int:
    """Return +1/-1 for the nose direction along ``long_axis``.

    Heuristic: the tall part of a car (cabin/roof) sits toward the **rear**, so the nose is the end
    opposite the high-vertex centroid. Override with ``--nose`` when the guess is wrong.
    """
    z_min, z_max = car["min"][up_axis], car["max"][up_axis]
    threshold = z_min + 0.55 * (z_max - z_min)
    total = 0.0
    count = 0
    for co in coords:
        if co[up_axis] >= threshold:
            total += co[long_axis]
            count += 1
    if count == 0:
        return -1
    return -1 if (total / count) > car["centre"][long_axis] else 1


# --------------------------------------------------------------------------------------
# Connected components (after welding coincident vertices)
# --------------------------------------------------------------------------------------

def weld_and_split(all_obj: bpy.types.Object) -> tuple[bpy.types.Mesh, list[int], dict]:
    """Weld ``all_obj`` by distance and return ``(welded_mesh, component_of_vertex, components)``.

    ``components`` maps a component id to its ``min``/``max``/``centre``/``dims``/``count``.
    """
    bm = bmesh.new()
    bm.from_mesh(all_obj.data)
    bm.verts.ensure_lookup_table()
    weld_dist = WELD_FRACTION * max(bounds_from_coords(v.co for v in bm.verts)["dims"])
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=weld_dist)
    bm.verts.ensure_lookup_table()

    parent = list(range(len(bm.verts)))

    def find(index: int) -> int:
        root = index
        while parent[root] != root:
            root = parent[root]
        while parent[index] != root:
            parent[index], index = root, parent[index]
        return root

    for edge in bm.edges:
        root_a, root_b = find(edge.verts[0].index), find(edge.verts[1].index)
        if root_a != root_b:
            parent[root_b] = root_a

    component_of_vertex = [find(v.index) for v in bm.verts]
    components: dict[int, dict] = {}
    for vertex in bm.verts:
        comp = components.setdefault(
            component_of_vertex[vertex.index],
            {"min": Vector((float("inf"),) * 3), "max": Vector((float("-inf"),) * 3), "count": 0},
        )
        for axis in range(3):
            comp["min"][axis] = min(comp["min"][axis], vertex.co[axis])
            comp["max"][axis] = max(comp["max"][axis], vertex.co[axis])
        comp["count"] += 1
    for comp in components.values():
        comp["centre"] = (comp["min"] + comp["max"]) / 2
        comp["dims"] = comp["max"] - comp["min"]

    welded = bpy.data.meshes.new("_WELD")
    bm.to_mesh(welded)
    bm.free()
    return welded, component_of_vertex, components


def build_subset(welded: bpy.types.Mesh, component_of_vertex: list[int],
                 keep: set[int], name: str) -> bpy.types.Object:
    """Create an object from the connected components whose ids are in ``keep``."""
    bm = bmesh.new()
    bm.from_mesh(welded)
    bm.verts.ensure_lookup_table()
    doomed = [v for v in bm.verts if component_of_vertex[v.index] not in keep]
    bmesh.ops.delete(bm, geom=doomed, context="VERTS")
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


# --------------------------------------------------------------------------------------
# Wheel detection
# --------------------------------------------------------------------------------------

def geometric_wheel_candidates(components: dict, car: dict) -> list[int]:
    """Component ids that look like wheels: a disc low down at one of the four corners.

    A wheel is a nearly circular disc (its two large dimensions are the diameter) whose thin axis —
    the axle — points sideways, sitting in the lower half of the body near a corner. Requiring the
    disc to be round and at a corner rejects the exhaust/driveshaft cylinders under the car.
    """
    long_axis = car["long_axis"]
    lateral_axis = car["lateral_axis"]
    up_axis = car["up_axis"]
    length = car["dims"][long_axis]
    half_width = car["dims"][lateral_axis] / 2.0
    half_length = length / 2.0
    candidates = []
    for comp_id, comp in components.items():
        dims = comp["dims"]
        if dims.length < 1e-6:
            continue
        order = sorted(range(3), key=lambda axis: -dims[axis])
        d0, d1, d2 = dims[order[0]], dims[order[1]], dims[order[2]]
        # ...a nearly circular disc (the diameter is the same in both large dimensions)...
        if d1 < 0.85 * d0 or d2 > 0.8 * d0:
            continue
        # ...a sensible wheel size for this car...
        if not (0.06 * length <= d0 <= 0.4 * length):
            continue
        # ...with its thin axis (the axle) pointing sideways...
        if order[2] != lateral_axis:
            continue
        # ...sitting low, near one of the four corners.
        centre = comp["centre"]
        if centre[up_axis] > car["centre"][up_axis]:
            continue
        lateral_offset = abs(centre[lateral_axis] - car["centre"][lateral_axis])
        long_offset = abs(centre[long_axis] - car["centre"][long_axis])
        if lateral_offset < 0.35 * half_width or long_offset < 0.35 * half_length:
            continue
        candidates.append(comp_id)
    return candidates


def group_by_quadrant(component_ids: list[int], components: dict, car: dict) -> dict:
    """Group component ids into the four corners, keyed by (lateral_sign, long_sign)."""
    groups: dict[tuple[int, int], list[int]] = {}
    for comp_id in component_ids:
        centre = components[comp_id]["centre"]
        lateral = 1 if centre[car["lateral_axis"]] >= car["centre"][car["lateral_axis"]] else -1
        long_sign = 1 if centre[car["long_axis"]] >= car["centre"][car["long_axis"]] else -1
        groups.setdefault((lateral, long_sign), []).append(comp_id)
    return groups


def group_bounds(component_ids: list[int], components: dict) -> dict:
    lo = Vector((float("inf"),) * 3)
    hi = Vector((float("-inf"),) * 3)
    for comp_id in component_ids:
        for axis in range(3):
            lo[axis] = min(lo[axis], components[comp_id]["min"][axis])
            hi[axis] = max(hi[axis], components[comp_id]["max"][axis])
    return {"min": lo, "max": hi, "centre": (lo + hi) / 2, "dims": hi - lo}


def group_radius(component_ids: list[int], components: dict) -> float:
    """Outer radius of the wheel (the largest disc in the cluster)."""
    return max(max(components[comp_id]["dims"]) for comp_id in component_ids) / 2.0


# --------------------------------------------------------------------------------------
# Transform (orient + scale + place origin)
# --------------------------------------------------------------------------------------

def build_transform(car: dict, groups: dict, components: dict, nose_sign: int,
                    long_axis: int, target_length: float) -> Matrix:
    """Return the affine map: rotate nose→+Y, scale to ``target_length``, origin on the ground.

    The origin ends up at (lateral centre, ground, wheelbase midpoint), matching CONTENT_FORMAT.md.
    """
    scale = target_length / car["dims"][long_axis]

    nose = Vector((0.0, 0.0, 0.0))
    nose[long_axis] = float(nose_sign)
    angle = nose.to_2d().angle_signed(Vector((0.0, 1.0)).to_2d())
    rotate = Matrix.Rotation(angle, 4, "Z")
    rs = Matrix.Scale(scale, 4) @ rotate

    wheel_y = [(rs @ group_bounds(ids, components)["centre"]).y for ids in groups.values()]
    wheelbase_mid = (min(wheel_y) + max(wheel_y)) / 2.0
    wheel_x = [(rs @ group_bounds(ids, components)["centre"]).x for ids in groups.values()]
    track_mid = (min(wheel_x) + max(wheel_x)) / 2.0
    z_min = (rs @ car["min"]).z
    return Matrix.Translation((-track_mid, -wheelbase_mid, -z_min)) @ rs


# --------------------------------------------------------------------------------------
# Output
# --------------------------------------------------------------------------------------

def gltf_pos(blender_pos: Vector) -> list[float]:
    """Convert a Blender (Z-up, nose +Y) position to glTF (Y-up, nose -Z)."""
    return [round(blender_pos.x, 4), round(blender_pos.z, 4), round(-blender_pos.y, 4)]


def export_glb(path: str) -> None:
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=False,
        export_apply=True,
        export_materials="NONE",
        export_image_format="NONE",
        export_texcoords=False,
        export_normals=True,
        export_yup=True,
        export_animations=False,
        export_skins=False,
        export_cameras=False,
        export_lights=False,
    )


def sanitize_id(value: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]+", "_", value).strip("._-").lower() or "car"


# --------------------------------------------------------------------------------------
# CLI
# --------------------------------------------------------------------------------------

def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="prepare_car.py",
        description="Prepare a raw car .glb into CONTENT_FORMAT.md car content (run via Blender).",
    )
    parser.add_argument("--input", required=True, help="source .glb")
    parser.add_argument("--out", required=True, help="output directory (car.glb + car.json)")
    parser.add_argument("--name", help="car display name (default: derived from --input)")
    parser.add_argument("--id", help="car id (default: derived from --input)")
    parser.add_argument("--mass", type=float, default=1200.0, help="mass in kg (default 1200)")
    parser.add_argument("--target-length", type=float, default=TARGET_LENGTH_M,
                        help="overall length in metres (default 4.5)")
    parser.add_argument("--com-height", type=float,
                        help="centre-of-mass height in metres (default: 0.27 x height)")
    parser.add_argument("--nose", choices=("auto", "plus", "minus"), default="auto",
                        help="nose direction along the long axis (default auto-detect)")
    parser.add_argument("--keep-uv", action="store_true", help="keep UV layers (default: strip)")
    parser.add_argument("--debug", action="store_true", help="print candidate diagnostics")
    return parser.parse_args(argv)


def run(args: argparse.Namespace) -> int:
    if not os.path.isfile(args.input):
        raise SystemExit(f"input not found: {args.input}")

    stem = os.path.splitext(os.path.basename(args.input))[0]
    car_id = args.id or sanitize_id(stem)
    name = args.name or stem.replace("_", " ").title()
    os.makedirs(args.out, exist_ok=True)

    reset_scene()
    meshes = import_glb(args.input)
    if not meshes:
        raise SystemExit(f"no mesh geometry found in {args.input}")
    strip_look(meshes, keep_uv=args.keep_uv)

    # Name hints are captured before the join; they seed the wheel search.
    name_boxes = [bounds_of([obj]) for obj in meshes if WHEEL_NAME_RE.search(obj.name)]

    all_obj = join_into(meshes, "_ALL")
    welded, component_of_vertex, components = weld_and_split(all_obj)
    car = bounds_from_coords(v.co for v in welded.vertices)
    car["long_axis"], car["lateral_axis"], car["up_axis"] = detect_axes(car)

    candidates = geometric_wheel_candidates(components, car)
    for comp_id, comp in components.items():
        centre = comp["centre"]
        if comp_id not in candidates and any(
            all(box["min"][axis] <= centre[axis] <= box["max"][axis] for axis in range(3))
            for box in name_boxes
        ):
            candidates.append(comp_id)

    if args.debug:
        for comp_id in sorted(components, key=lambda cid: -max(components[cid]["dims"])):
            comp = components[comp_id]
            centre = comp["centre"]
            mark = "*" if comp_id in candidates else " "
            print(f" {mark} comp {comp_id:5d} n={comp['count']:6d} "
                  f"ctr=({centre.x:7.2f},{centre.y:7.2f},{centre.z:7.2f}) "
                  f"dims=({comp['dims'].x:6.2f},{comp['dims'].y:6.2f},{comp['dims'].z:6.2f})")

    groups = group_by_quadrant(candidates, components, car)
    if len(groups) != 4:
        raise SystemExit(
            f"expected 4 wheel clusters, found {len(groups)} "
            f"({sorted(len(ids) for ids in groups.values())} components). "
            "The model may not have separable wheels — check --debug output."
        )

    if args.nose == "auto":
        nose_sign = detect_nose_sign(
            (v.co for v in welded.vertices), car, car["long_axis"], car["up_axis"]
        )
    else:
        nose_sign = 1 if args.nose == "plus" else -1

    scale = args.target_length / car["dims"][car["long_axis"]]
    transform = build_transform(car, groups, components, nose_sign, car["long_axis"],
                                args.target_length)

    wheel_ids = {comp_id for ids in groups.values() for comp_id in ids}
    body_ids = set(components) - wheel_ids
    if not body_ids:
        raise SystemExit("no body geometry left after removing the wheels")

    wheel_json: dict[str, dict] = {}
    for ids in groups.values():
        centre = transform @ group_bounds(ids, components)["centre"]
        # Final Blender coords: nose is +Y, and the car's left side is -X (CONTENT_FORMAT.md FL).
        label = ("F" if centre.y > 0 else "R") + ("R" if centre.x > 0 else "L")
        radius = group_radius(ids, components) * scale
        wheel_obj = build_subset(welded, component_of_vertex, set(ids), f"Wheel_{label}")
        wheel_obj.data.transform(transform)
        wheel_obj.data.transform(Matrix.Translation(-centre))
        wheel_obj.location = centre
        wheel_json[label] = {"pos": gltf_pos(centre), "radius": round(radius, 4)}

    body_obj = build_subset(welded, component_of_vertex, body_ids, "Body")
    body_obj.data.transform(transform)

    # Overall size, measured from the welded source (exact, and avoids a stale object bbox).
    final = bounds_from_coords(transform @ vertex.co for vertex in welded.vertices)

    # The welded source and the joined temporary are no longer needed.
    bpy.data.objects.remove(all_obj, do_unlink=True)
    bpy.data.meshes.remove(welded)

    dims = final["dims"]
    com_height = args.com_height if args.com_height is not None \
        else round(COM_HEIGHT_FRACTION * dims.z, 2)
    car_json = {
        "format": 1,
        "name": name,
        "dimensions": {
            "length": round(dims.y, 3),
            "width": round(dims.x, 3),
            "height": round(dims.z, 3),
        },
        "mass": args.mass,
        "centerOfMass": [0, com_height, 0],
        "wheels": {label: wheel_json[label] for label in ("FL", "FR", "RL", "RR")},
    }

    glb_path = os.path.join(args.out, "car.glb")
    json_path = os.path.join(args.out, "car.json")
    export_glb(glb_path)
    with open(json_path, "w", encoding="utf-8") as handle:
        json.dump(car_json, handle, indent=2)
        handle.write("\n")

    print(f"prepare_car: {car_id} -> {args.out}")
    print(f"  dimensions  {dims.x:.2f} x {dims.y:.2f} x {dims.z:.2f} m (w x l x h)")
    print(f"  nose        {'+long' if nose_sign > 0 else '-long'} axis "
          f"(auto-detected; override with --nose)")
    for label in ("FL", "FR", "RL", "RR"):
        wheel = wheel_json[label]
        print(f"  Wheel_{label}  pos={wheel['pos']} r={wheel['radius']}")
    print(f"  wrote       {glb_path}")
    print(f"  wrote       {json_path}")
    return 0


def main() -> int:
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    return run(parse_args(argv))


if __name__ == "__main__":
    raise SystemExit(main())
