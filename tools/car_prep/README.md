# car_prep

A **dev-only** helper that turns a raw car `.glb` into the car content described in
[`docs/CONTENT_FORMAT.md`](../../docs/CONTENT_FORMAT.md) §3. It is a standalone Blender CLI (like
`tools/osm` it has no engine dependency) and its output is ordinary content — nothing about it is
shipped or added to the host build.

```sh
blender --background --python tools/car_prep/prepare_car.py -- \
    --input 1985_yugo_gv.glb \
    --out   host/content/cars/yugo_gv \
    --name  "1985 Yugo GV"
```

## What it does

1. Imports the `.glb` (baking the world transform, so a Sketchfab-style parent rotation is kept).
2. Strips materials + images (shape only — the game paints cars with flat player colours) and, by
   default, the now-useless UV layers (`--keep-uv` to keep them).
3. Finds the four wheels.
4. Auto-orients the model so its long axis becomes the forward axis with the **nose at −Z**, and
   scales it to `--target-length` (default 4.5 m).
5. Names the nodes `Body` + `Wheel_FL/FR/RL/RR`, with each wheel's origin at its centre and the body
   origin at the track midpoint / wheelbase midpoint / ground.
6. Measures the body bbox and wheel offsets and writes `car.json`.
7. Exports `car.glb` with **no materials**.

## Finding the wheels

The search runs on a **welded** copy of the model. Many exporters — Sketchfab included — split every
face's vertices, so a naive "separate by loose parts" sees tens of thousands of one-face islands.
`bmesh.ops.remove_doubles` merges the coincident vertices first, after which the wheels are simply
the connected components that are:

- a nearly circular disc (the two largest dimensions are the diameter),
- a sensible wheel size for the car,
- with their thin axis — the axle — pointing sideways,
- low down, at one of the four corners.

Name hints (`wheel` / `tyre` / `tire` / `rim`) seed the search too, so a model with separately named
wheel objects works even if a wheel shell is connected to something else.

## Orientation

The long horizontal axis becomes forward automatically. The **nose sign** is a heuristic: the tall
part of a car (the cabin/roof) usually sits toward the rear, so the nose is the opposite end. If the
guess is wrong, pass `--nose plus` or `--nose minus` (or run with `--debug` and look at the corner
clusters).

## Options

| Flag | Meaning |
|---|---|
| `--input` | source `.glb` (required) |
| `--out` | output directory for `car.glb` + `car.json` (required) |
| `--name` / `--id` | car display name / id (default: derived from `--input`) |
| `--mass` | mass in kg (default 1200) |
| `--target-length` | overall length in metres (default 4.5) |
| `--com-height` | centre-of-mass height (default 0.27 × height) |
| `--nose` | `auto` / `plus` / `minus` (default `auto`) |
| `--keep-uv` | keep UV layers (default: strip) |
| `--debug` | print every connected component and mark the wheel candidates |

## Verifying

Re-import the result in Blender and check the node names, the bounding box and that the front wheels
sit at negative Z, or open it in any glTF viewer:

```sh
blender --background --python-expr "
import bpy
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath='host/content/cars/yugo_gv/car.glb')
print([o.name for o in bpy.data.objects])
print('materials', len(bpy.data.materials), 'images', len(bpy.data.images))
"
```

The four wheel nodes should be named `Wheel_FL/FR/RL/RR` and be symmetric about the body origin
(`x = ±track/2`); in the exported glTF the front pair sits at negative Z (Blender re-imports the
nose as +Y).

> The source model is **not** committed (root `*.glb` files are git-ignored), and the generated
> content lands in the git-ignored `host/content/` tree. Nothing here is shipped.
