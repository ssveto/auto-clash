# Phase 3B — Web performance measurement pass

> **Scope note:** §1–6 describe the rig built for the **archived Godot build** (`game/`, served
> at `/godot/`). The primary host is now three.js (`host/`); **§7 documents the current host
> bench and its measured results.** The thresholds below still apply to both hosts; the recorded
> matrix in §4 was measured on the Godot build.

Goal: decide whether the **Compatibility (WebGL2) web build** can hold a playable frame rate for
**4-player split-screen** on the Banja Luka slice, and find the knobs that get it there — with
numbers instead of guesses.

## 1. What we are answering

1. Can 4 viewports hold the floor of **30 fps** (target **60 fps**) on the reference machine?
2. Is the frame **CPU-bound** or **GPU/fill-bound**? Lowering `scale` only helps if it is GPU-bound.
3. What render scale is needed at 4 players?
4. How much does scene complexity cost, and how much headroom is left?
5. Load time and memory footprint.

## 2. The rig

The same build runs a matrix of settings from the web URL (or native `--` args) — no recompiles.
See `game/scripts/bench/`.

| Param | Range | Meaning |
|---|---|---|
| `players` | 1–4 | split-screen viewports |
| `scale` | 0.25–2.0 | per-viewport 3D render scale (the fill-rate knob) |
| `stress` | ≥ 0 | proxy city buildings spawned (0 = plain arena) |
| `drive` | 0/1 | auto-drive the cars so cameras move through the scene |
| `perf` | 0/1 | show the live metrics overlay |
| `bench` | seconds | warm up 2 s, measure, then print one `BENCH …` line |
| `seed` | int | deterministic stress layout |

Example URLs (served by the relay, see `docs/DEPLOY.md`):

```
https://<lan-ip>:8443/game/?players=1&scale=1.0&stress=0&drive=1&bench=12
https://<lan-ip>:8443/game/?players=4&scale=0.75&stress=600&drive=1&bench=12
```

Native sanity run (numbers are not representative, but validates the rig):

```sh
godot --headless --path game -- --players 4 --scale 0.75 --stress 600 --drive 1 --bench 12
```

## 3. The matrix

Run each on the **reference machine** with the browser in fullscreen and nothing else heavy open.

| # | players | scale | stress | drive | Purpose |
|---|---|---|---|---|---|
| A | 1 | 1.00 | 0 | 1 | baseline arena |
| B | 1 | 1.00 | 600 | 1 | single-player city cost |
| C | 2 | 1.00 | 600 | 1 | 2-player city |
| D | 4 | 1.00 | 600 | 1 | **worst case** |
| E | 4 | 0.75 | 600 | 1 | fill-rate relief |
| F | 4 | 0.50 | 600 | 1 | fill-rate floor |
| G | 4 | 0.75 | 1500 | 1 | density headroom |

`stress=600` is a rough proxy for the small city slice; adjust once real OSM content exists.

## 4. Reading the numbers

Each run prints:

```
BENCH players=4 scale=0.75 stress=600 drive=1 seed=… bench_s=12 boot_ms=… fps_avg=…
      frame_ms_avg=… frame_ms_p95=… frame_ms_max=… proc_ms=… phys_ms=… draw=… prim=…
      objects=… mem_mb=… method=gl_compatibility web=1
```

The line is also written to `window.__bench` (open the browser console and type `__bench`).

| Field | Meaning |
|---|---|
| `fps_avg` | average frames/second over the measurement window |
| `frame_ms_avg` / `p95` / `max` | wall-clock frame time; **16.7 ms = 60 fps, 33.3 ms = 30 fps** |
| `proc_ms` / `phys_ms` | script + physics CPU time |
| `draw` / `prim` / `objects` | render draw calls, primitives, objects |
| `mem_mb` | static memory |
| `boot_ms` | wall-clock ms from page navigation to first frame |
| `method` / `web` | renderer (`gl_compatibility` on web) and platform flag |

**CPU vs GPU:** if `proc_ms + phys_ms` is far below `frame_ms`, the frame is GPU/fill-bound →
lowering `scale` will help. If they are close, it is CPU-bound → reduce players or draw calls.

## 5. Decision thresholds

| 4-player result | Decision |
|---|---|
| ≥ 60 fps at `scale=1.0` | Ship as-is. |
| 30–60 fps at `scale=1.0` | Ship with adaptive scale / default `scale≈0.75`. |
| ≥ 30 fps only at `scale≤0.75` | Acceptable; make scale a settings option. |
| < 30 fps even at `scale=0.5` | Cap at 2 players, or add a shared-camera mode for 4. |
| `mem_mb` near the wasm ceiling | Chunk/stream content (see §6). |

## 6. Scaling complexity later

- `stress` is only a proxy. When the real `TrackLoader` + OSM content land, run the **same rig**
  against the real track — the bench config does not change.
- At 4 players the world is submitted **4×** per frame, so LOD, occlusion culling and merged
  chunks matter more than raw triangle count. Add new knobs (chunk count, LOD distance) as the
  content grows.
- Record the reference machine (CPU/GPU/RAM/browser) alongside the numbers; results are only
  comparable on the same hardware.

## 7. three.js host bench (current)

The `host/` HUD already reports the budget live — **FPS / frame ms**, `draws` (accumulated
across every scissored viewport), `tris`, `colliders`, and per-view `renderer.render()` CPU
time (`views … ms`). `host/scripts/browser_bench.mjs` drives it headlessly and prints those
numbers, plus the **actual GL renderer string** so you can tell hardware from software.

### Running it

```sh
cd host && npm run build
# serve host at :8443 (relay; see docs/DEPLOY.md), then:
npm run bench -- \
  --url "http://localhost:8443/game/?track=race_track&local=1&players=4&start=1" \
  --drive 5000 --out /tmp/city4.png
```

It launches Chromium headless with **hardware WebGL** (`--use-angle=vulkan`), waits, holds
`W`/`ArrowUp` so P1/P2 move, and prints `sample N: {…}` lines. **Check `renderer`**: if it says
`SwiftShader` the number is software and not the real frame rate. On this machine
`--use-angle=vulkan` is what gets the real iGPU (ANGLE/GL and the default headless GL both fall
back to SwiftShader).

### Measured — reference machine

Intel **Core i5-6500** (Skylake), **Intel HD Graphics 530**, 8 GB RAM, Mesa 26.2.4,
**Chromium 153**, Arch Linux — i.e. the target hardware class.

> The table below was captured on the earlier `banja_luka` build (since replaced by
> `race_track`); it still characterises the rig and thresholds.

| # | URL | FPS | frame ms | draws | tris | views (CPU ms) |
|---|---|---|---|---|---|---|
| P1 (A) | `?track=banja_luka&local=1&players=1` | **60** | 16.7 | 8 | 4.3k | 0.1 |
| P4 (D) | `?track=banja_luka&local=1&players=4` | **60** | 16.6–16.8 | 70–92 | 19–20k | 0.1–0.4 each |

The whole city is merged to ~4k triangles (road 282, buildings 3704, ground 2); at 4 views the
camera frusta submit ~19k. `colliders` is 6 (2 track trimeshes + 4 cars).

**Verdict:** 4-player city holds **60 fps at `scale=1.0`** on the reference iGPU → **ship as-is**
(§5). The frame sits at the **16.7 ms vsync boundary** with ~0.2 ms/view CPU submission, so
there is real headroom; these are vsync-capped numbers, not a GPU ceiling.

**Current `race_track` (textured buildings, D064):** the traced 2.5 km circuit with flat
colour-bucket buildings + an embedded emissive window texture (313 buildings, 2 building draws)
holds **60 fps** 4-player — frame 16.6–16.7 ms, **92 draws**, **71k tris**, 7 colliders,
0.2–0.5 ms/view. Still vsync-bound with headroom.

**`paris_cite` (Overture buildings + roofs, D065):** the dense 3.3 km central-Paris loop (28
sharp corners, 1338 roofed buildings) holds **60 fps** 4-player — frame 16.6–16.7 ms,
**92 draws**, **156k tris**, 7 colliders. Roofs and the denser Overture source roughly double the
triangle count versus `race_track` and still sit on the vsync boundary.

**Curated circuits (D068):** `invalides` (1.84 km, 14 gates) and `linas` (2.55 km oval) both hold
**60 fps** 4-player — 92 draws, 60k / 71k tris respectively.

Network path (same machine, headless): host created a room, a second browser page loaded the
controller, joined as `p1/slot 0`, and holding **GAS** drove host **P1 to 74 km/h** — the full
phone → relay → host loop works in a browser.

### Headroom probe (`--uncapped`, D073)

The 60 fps numbers above are **vsync-capped** (16.7 ms), so they hide the GPU cost of a change.
Pass `--uncapped` to disable vsync and the frame-rate limit (Chromium
`--disable-gpu-vsync --disable-frame-rate-limit`); the HUD then reports the real, un-throttled
rate and the headroom above 60 fps becomes visible. The script also prints a `summary:` line
(average fps / frame ms / draws / tris across the samples).

```sh
cd host && npm run build
npm run bench -- --uncapped \
  --url "http://localhost:8443/game/?track=macau&local=1&players=4&start=1" --drive 3000
```

Reference machine (Intel HD 530), 1280×720 canvas, **4 players**, `scale=1.0`, uncapped:

| Track | uncapped fps | frame ms | draws | tris | headroom vs 16.7 ms |
|---|---|---|---|---|---|
| `race_track` | ~550 | 1.7 | 92 | 71k | ~9× |
| `suzuka` | ~560 | 1.4 | 92 | 144k | ~12× |
| `macau` | ~460 | 2.8 | 92 | 161k | ~6× |

Every circuit has **large** GPU headroom at the target resolution, so the visual pass can add
fog/sky/tone-mapping/contact shadows/bloom and still land under 16.7 ms. Run the uncapped summary
before/after each effect to keep it that way; a change that pushes a 4-player circuit past
~8 ms is getting close and belongs in a lower `?quality=` preset. `?quality=low|medium|high`
(default `high`) is the switch the effects will read.

> `draws`/`tris` vary with the camera framing (the starting-grid view submits more than the
> driving view); the table lists the steady driving numbers.

**After the Phase F look pass (D074)** — same rig, uncapped, 4 players, `scale=1.0`:

| Track | uncapped fps | frame ms | draws | tris | vs baseline |
|---|---|---|---|---|---|
| `race_track` | ~545 | 2.0 | 132 | 72k | unchanged fps, +40 draws |
| `monaco` | ~460 | 1.3 | 132 | 90k | — |
| `macau` | ~390 | 2.6 | 132 | 163k | ~same fps, +40 draws |

Sky gradient + fog, ACES tone mapping, a PMREM env map, the low-poly car (paint/glass/trim/lights)
and the fake contact shadows cost **no measurable frame time** at this resolution; the added draws
come from the car detail (7 meshes/car vs 5) and the shadow decal. The env map is skipped on
`?quality=low` (sky/fog stay).

**Dusk preset (D075):** `?time=dusk` swaps in the indigo/warm-horizon palette, a low sun and
`exposure 1.25`. Same cost: `monaco` dusk **~460 fps / 2.3 ms**, 132 draws, 90k tris.

**Bloom post FX (D076, `quality=high`):** an MSAA HDR target + `UnrealBloomPass` + `OutputPass`.
Uncapped 4-player `monaco` dusk **~250 fps / ~3.5 ms** (bloom ≈ 1.5–2.5 ms, draws 132 → 146);
the **capped** frame still holds **60 fps** on `macau` (163k tris) and on dusk. `quality=medium`
and `quality=low` skip the composer entirely.

**Racing HUD (D077):** per-player panels (position/lap/speed/arc gauge/minimap), countdown/GO
banner and a results screen, all DOM/canvas — no WebGL cost. A first cut that redrew the minimap
and touched the DOM every frame cost **~9 ms/frame** (uncapped 141 vs ~300 fps); pre-rendering the
static map layer and throttling the readout to ~20 Hz restored **267 fps / 3.9 ms** uncapped and
**60 fps** capped. The frame-stats readout moved behind `?debug=1`.
