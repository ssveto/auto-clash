# CONTENT_FORMAT.md (v1)

How the host loads cars and tracks. Placeholder content, OSM city content (see
[`tools/osm/`](../tools/osm/README.md)) and NFS-converted content use the **same** format,
so the host never knows where content came from. The host must run with placeholder content alone.

## 1. Conventions

- Files are glTF 2.0 binary (`.glb`) plus a JSON sidecar.
- **Units:** metres. **Axes:** glTF standard (Y up, -Z forward for cars, right-handed). Converters do all
  conversion; the game does none.
- Real-world scale: a car is about 4.5 m long.
- Paths are relative to `res://content/<kind>/<id>/`.
- Content in `res://content/nfs/` is git-ignored and never shipped.

```
content/
  manifest.json
  placeholder/
    cars/basic/{car.glb, car.json}
    tracks/oval/{track.glb, track_collision.glb, track.json}
  nfs/                     (git-ignored)
    cars/<id>/...
    tracks/<id>/...
```

## 2. manifest.json

```json
{
  "format": 1,
  "cars":   [ { "id": "basic", "path": "placeholder/cars/basic", "name": "Basic" } ],
  "tracks": [ { "id": "oval",  "path": "placeholder/tracks/oval", "name": "Oval" } ]
}
```
The game scans `manifest.json` files at startup. Missing or invalid entries are skipped with a warning, never a crash.

## 3. Car: `car.glb` + `car.json`

`car.glb` node names (case-sensitive):

| Node | Required | Notes |
|---|---|---|
| `Body` | yes | main mesh, pivot at the car's centre of mass projection on the ground |
| `Wheel_FL`, `Wheel_FR`, `Wheel_RL`, `Wheel_RR` | yes | separate meshes, pivot at the wheel centre |
| `Lights_Brake` | no | mesh toggled when braking |
| `Lights_Head` | no | |

`car.json`:

```json
{
  "format": 1,
  "name": "Basic",
  "dimensions": { "length": 4.5, "width": 1.9, "height": 1.3 },
  "mass": 1200,
  "centerOfMass": [0, 0.35, 0],
  "wheels": {
    "FL": { "pos": [-0.85, 0.35, -1.35], "radius": 0.34 },
    "FR": { "pos": [ 0.85, 0.35, -1.35], "radius": 0.34 },
    "RL": { "pos": [-0.85, 0.35,  1.35], "radius": 0.34 },
    "RR": { "pos": [ 0.85, 0.35,  1.35], "radius": 0.34 }
  },
  "tuningHint": { "topSpeedKmh": 220, "accel": "medium", "grip": "high" }
}
```

- `wheels.*.pos` is relative to the car origin and is authoritative; the node transforms are visual only.
- **The car's forward direction is -Z**, so front wheels (FL, FR) have negative Z. Converters must output this orientation.
- `tuningHint` is optional and advisory; the game's `VehicleTuning` resource has the final say.

## 4. Track: three files

### `track.glb`
Visual geometry. Any node names. Materials and textures embedded. Large tracks may be split into several meshes
(max about 65k vertices each is recommended).

OSM buildings are split into `building_walls` and `building_roofs`. Walls carry the per-building
colour as `COLOR_0` vertex colours plus `TEXCOORD_0` into a small embedded **base-colour** window
texture (white walls, dark matte windows — no emission); roofs carry only vertex colours. The look
is stylized (flat colours + a simple unlit window grid)
and the texture is procedurally generated, never copyrighted. Set `textures:false` in the
converter config to fall back to a single flat-coloured `buildings` mesh. Roofs may be sloped
(gable/hip/mansard/pyramid) but **collision is always the flat-topped `col_wall_buildings`
solid**, so the racing surface and barrier stay simple. Building footprints come from OSM or an
**Overture Maps bbox export** (`buildings_geojson` in the config). This is only a convention —
any valid glTF 2.0 materials/textures are accepted.

Track-side barriers are a single mesh with **red/white stripes baked as `COLOR_0` vertex
colours** (one draw call), so the edge of the road reads clearly through every corner.

### `track_collision.glb`
Collision-only geometry, simplified. Node names control behaviour:

| Name prefix | Becomes | Example |
|---|---|---|
| `col_road` | static trimesh, road surface (grip 1.0) | `col_road_01` |
| `col_off` | static trimesh, off-road (grip 0.5) | `col_off_grass` |
| `col_wall` | static trimesh, barrier | `col_wall_left` |

Nodes without these prefixes are ignored. No materials needed. Converters should emit **buildings**
as `col_wall*` barriers (closed extruded solids) so the car collides with them; the OSM converter
writes `col_wall_buildings`. Converters may also emit **track-side barriers** as `col_wall*`
(closed solids, e.g. `col_wall_barriers`) so the car cannot leave the road; the OSM converter
writes a red/white striped barrier wall down both sides of the centreline when `barriers` is on.

### `track.json`

```json
{
  "format": 1,
  "name": "Oval",
  "lapCount": 3,
  "spawnPoints": [
    { "pos": [0, 0.5, 0],  "yawDeg": 0 },
    { "pos": [3, 0.5, 0],  "yawDeg": 0 },
    { "pos": [0, 0.5, 6],  "yawDeg": 0 },
    { "pos": [3, 0.5, 6],  "yawDeg": 0 }
  ],
  "checkpoints": [
    { "pos": [0, 1, -40], "yawDeg": 0, "width": 14 }
  ],
  "aiPath": {
    "closed": true,
    "points": [ { "pos": [0, 0, -40], "speedHint": 40 } ]
  },
  "policeSpawns": [ { "pos": [0, 0.5, 30], "yawDeg": 180 } ]
}
```

| Field | Rules |
|---|---|
| `spawnPoints` | at least 4, index = player `slot`; `yawDeg` rotation about Y, 0 faces -Z. It is the car's **heading along the track at the start line** (the local centreline tangent), so grid cars sit on the line pointing down the road |
| `checkpoints` | ordered; index 0 is the start/finish line; `width` in metres across the road |
| `aiPath` | ordered centreline for AI; `speedHint` in m/s is optional |
| `policeSpawns` | optional |
| `pos` | `[x, y, z]` in metres |

## 5. Validation (game loader)

1. Reject unknown `format` values.
2. Car: all four wheel entries and nodes present, `mass` > 0.
3. Track: at least 4 spawn points, at least 2 checkpoints, `col_road*` node present.
4. On failure: log a clear message naming the file and field, skip the item, and keep running.

## 6. Retro look (optional, game-side only)

The retro shader (vertex snapping, nearest-neighbour textures, no mipmaps) is applied by the game's loaders
as a material override. It is not part of the content files.
