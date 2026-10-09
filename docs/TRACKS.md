# TRACKS.md — famous circuits we could build

A working list of real-world circuits worth adding, and how each maps onto the converter
(`tools/osm`). The goal is tracks that are **fun to drive**: corner sequences and braking zones, not
straights. Tracks are built from OpenStreetMap (roads/`highway=raceway`) + Overture buildings, per
[`CONTENT_FORMAT.md`](CONTENT_FORMAT.md).

## How we build a track

| Method | Config | Use for | Reliability |
|---|---|---|---|
| **Trace** | `route_geojson` (a hand-drawn LineString) | Street circuits (Monaco, Invalides, Macau) | High — you draw the line |
| **Explicit ways** | `route_ways: [ids…]` | A permanent circuit whose segments you pick | High — exact, but you must find the ids |
| **Auto raceway** | `route_raceway: true` | A permanent circuit made of `highway=raceway` ways | High — raceway-loop resolver (D070) |
| **Relation ways** | `route_ways: [ids…]` from a `type=circuit` relation | A mapped circuit (Monaco, Macau) | High — exact way list, resolver orders it |
| **Generated** | `osmconv genroute` | New technical loops through any city's streets | High — but not a real circuit |

**Note (raceway-loop).** `route_raceway` builds the largest connected **closed trail** over the
raceway ways: it joins a split start/finish, peels spurs to the 2-core, removes a minimum **T-join**
(the pit-lane chord) and runs Hierholzer. This handles multi-layout venues and figure-of-eights
(Suzuka) that a single-loop area heuristic could not, and it rejects tracks with too few corners.
For a mapped circuit whose ways don't share nodes cleanly (Monaco), take the `type=circuit`
relation's member way ids and pass them as `route_ways` — the resolver does the ordering.

**Elevation is ignored** (D043) — tracks are flat. Circuits whose character is vertical
(Nordschleife, Spa, Bathurst, Laguna's Corkscrew) lose that dimension; corner-rich layouts still
drive well. This is the main fidelity limit.

**Fun key:** ★★★★★ = constant corners/braking; ★ = fast and flowing. Ratings are about layout, not
elevation.

## Already built

| Track | Where | Built length | Method |
|---|---|---|---|
| `race_track` (Race Track Circuit) | Banja Luka | 2.5 km | trace |
| `invalides` (Circuit des Invalides) | Paris | 1.84 km | trace |
| `linas` (Autodrome de Linas-Montlhéry) | France | 2.55 km oval | explicit ways |
| `laguna_seca` | USA | 3.60 km | raceway loop |
| **`suzuka`** | Japan | 5.96 km | raceway loop (figure-8) |
| **`monaco`** (Circuit de Monaco) | Monaco | 3.32 km | relation ways (trace) |
| **`brands_hatch`** (Brands Hatch GP) | UK | 3.90 km | raceway loop |
| **`interlagos`** (Autódromo José Carlos Pace) | Brazil | 4.27 km | raceway loop |
| **`imola`** (Autodromo Enzo e Dino Ferrari) | Italy | 4.77 km | raceway loop |
| **`macau`** (Circuito da Guia) | Macau | 6.10 km | relation ways (trace) |

`paris_cite` (a `genroute` loop through central Paris) was **deleted** — 28 "corners" that were
mostly shallow, so it drove as a long straight. We now prefer fewer, corner-dense circuits.

**Method note (D070).** `route_raceway` no longer uses the area heuristic (`longest_cycle`); it uses
the **raceway-loop** resolver, which finds the largest connected **closed trail** (Eulerian
subgraph) — robust to pit-lane chords, a split start/finish and figure-of-eights. `route_ways`
(Monaco/Macau, from the OSM `type=circuit` relation) routes through the same resolver, so the
"explicit ways" list only has to name the circuit's ways; ordering, reversal and pit spurs are
handled. Both were needed because multi-layout/fragmented venues (`route_raceway` old) and naive
way chaining gave partial or doubled laps.

## Permanent circuits (worldwide)

| Circuit | Where | Length | Fun | Build method | Notes |
|---|---|---|---|---|---|
| **Suzuka** | Japan | 5.81 km | ★★★★★ | explicit ways | Figure-8, S-Curves, 130R, Degner — the best corner flow in F1 |
| **Monaco** | Monaco | 3.34 km | ★★★★★ | trace | Street circuit: Loews hairpin, Tunnel, Swimming Pool — no run-off |
| **Macau Guia** | Macau | 6.12 km | ★★★★★ | trace | Tightest street circuit; Melco hairpin, insane commitment |
| **Pau** | France | 2.76 km | ★★★★★ | trace | Classic French street circuit, all walls |
| **Brands Hatch GP** | UK | 3.92 km | ★★★★☆ | explicit ways | Paddock Hill, Druids, Surtees, Dingle Dell — undulating |
| **Nordschleife** | Germany | 20.8 km | ★★★★★ | explicit ways | 150+ corners; huge (needs a big fetch, no elevation) |
| **Interlagos** | Brazil | 4.31 km | ★★★★☆ | explicit ways | Senna S, Curva do Sol; compact and punchy |
| **Imola** | Italy | 4.91 km | ★★★★☆ | explicit ways | Tamburello, Acque Minerali, Rivazza |
| **Mugello** | Italy | 5.25 km | ★★★★☆ | explicit ways | Arrabbiata 1/2, Casanova — flowing |
| **Zandvoort** | Netherlands | 4.26 km | ★★★★☆ | explicit ways | Tarzan, banked Hugenholtz; narrow |
| **Watkins Glen** | USA | 5.55 km | ★★★★☆ | explicit ways | Fast esses, Bus Stop |
| **Road America** | USA | 6.52 km | ★★★☆☆ | explicit ways | Long, fast; the Kink |
| **Mount Panorama** | Australia | 6.21 km | ★★★★★ | trace (public road) | Bathurst: uphill Esses, Skyline, the Dipper |
| **Phillip Island** | Australia | 4.45 km | ★★★★☆ | explicit ways | Fast, flowing seaside layout |
| **Kyalami** | South Africa | 4.52 km | ★★★☆☆ | explicit ways | Crowthorne, Jukskei |
| **Estoril** | Portugal | 4.18 km | ★★★☆☆ | explicit ways | Fast final corner |
| **Barcelona-Catalunya** | Spain | 4.66 km | ★★★☆☆ | explicit ways | Long, technical |
| **Red Bull Ring** | Austria | 4.32 km | ★★★★☆ | explicit ways | Short, sharp, steep (flat here) |
| **Hockenheim** | Germany | 4.57 km | ★★★☆☆ | explicit ways | Stadium section |
| **Sepang** | Malaysia | 5.54 km | ★★★★☆ | explicit ways | Wide, two long straights + hairpins |
| **Spa-Francorchamps** | Belgium | 7.00 km | ★★★★★ | explicit ways | Eau Rouge/Raidillon, Pouhon — elevation-dependent |
| **Silverstone** | UK | 5.89 km | ★★★★☆ | explicit ways | Maggotts–Becketts–Chapel |
| **Monza** | Italy | 5.79 km | ★★★☆☆ | explicit ways | Fast; needs the GP loop, not the oval |
| **Le Mans (Sarthe)** | France | 13.6 km | ★★★★☆ | explicit ways | Mostly public road; Mulsanne straight |
| **Nürburgring GP** | Germany | 5.15 km | ★★★★☆ | explicit ways | Modern GP loop (not the Nordschleife) |
| **Assen** | Netherlands | 4.54 km | ★★★★☆ | explicit ways | Bike track, flowing |
| **Motegi / Fuji / Okayama** | Japan | 4.8 / 4.6 / 3.7 km | ★★★☆☆ | explicit ways | Good variety |
| **Shanghai** | China | 5.45 km | ★★★☆☆ | explicit ways | Spiral turn 1 |

## Street circuits (trace the layout)

Street circuits aren't `highway=raceway`; they're public roads, so they need a traced
`route_geojson` (like `invalides`). Their layouts are usually published as maps.

| Circuit | Where | Length | Fun | Notes |
|---|---|---|---|---|
| **Monaco** | Monaco | 3.34 km | ★★★★★ | The definitive street circuit |
| **Macau Guia** | Macau | 6.12 km | ★★★★★ | Tightest of all |
| **Singapore Marina Bay** | Singapore | 4.94 km | ★★★★☆ | Walls, 90° corners |
| **Baku City** | Azerbaijan | 6.00 km | ★★★★☆ | Castle section, 2.2 km straight |
| **Las Vegas Strip** | USA | 6.20 km | ★★★☆☆ | Mostly straight |
| **Miami International** | USA | 5.41 km | ★★★☆☆ | |
| **Long Beach** | USA | 3.17 km | ★★★★☆ | Classic American street race |
| **Pau** | France | 2.76 km | ★★★★★ | Old-school |
| **Norisring** | Germany | 2.30 km | ★★★★☆ | Dutzendteich hairpin |
| **St. Petersburg** | USA | 2.90 km | ★★★★☆ | |
| **Adelaide** | Australia | 3.22 km | ★★★★☆ | |

## Recommended next batch (fun-first)

The corner-dense batch is **built** (Suzuka, Monaco, Brands Hatch, Interlagos, Imola, Macau — D070).
Next, still fun-first:

1. **Mount Panorama (Bathurst)** — a public-road circuit; `trace` (probe aleady fetched).
2. **Pau** — old-school French street circuit, all walls; `trace`.
3. **Zandvoort** — Tarzan + banked Hugenholtz; `route_raceway`.
4. **Watkins Glen** — fast esses, the Boot; `route_raceway`.
5. **Spa-Francorchamps** — Eau Rouge (elevation lost); `route_raceway`.
6. **Monza** — the GP loop, not the oval; `route_raceway`.

For permanent circuits you just pick the venue bbox and set `route_raceway: true` (the resolver
finds the lap); for street circuits, either trace the published map (`osmconv preview` to check
length/gates) or take the `type=circuit` relation's member ways as `route_ways`.

## Attribution

OSM data is © OpenStreetMap contributors (ODbL); Overture Maps is ODbL. Personal use is fine; show
attribution if the generated city is ever distributed.
