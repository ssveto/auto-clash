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
| **Auto raceway** | `route_raceway: true` | A permanent circuit that is **one** connected raceway loop | Medium — see caveat below |
| **Generated** | `osmconv genroute` | New technical loops through any city's streets | High — but not a real circuit |

**Caveat (auto raceway).** `route_raceway` snaps nearby raceway nodes and takes the loop enclosing
the largest area. It works for single-layout circuits (Laguna Seca ✓, Linas ✓) but is **unreliable
when a venue has several layouts or shared segments** — Monza has the banked oval *and* the GP loop;
Brands Hatch has Indy *and* GP; Spa/Suzuka/Interlagos fragment across ways. Those need `route_ways`
or a trace.

**Elevation is ignored** (D043) — tracks are flat. Circuits whose character is vertical
(Nordschleife, Spa, Bathurst, Laguna's Corkscrew) lose that dimension; corner-rich layouts still
drive well. This is the main fidelity limit.

**Fun key:** ★★★★★ = constant corners/braking; ★ = fast and flowing. Ratings are about layout, not
elevation.

## Already built

| Track | Where | Real length | Method |
|---|---|---|---|
| `race_track` (Race Track Circuit) | Banja Luka | 2.5 km | trace |
| `paris_cite` (Cité & Latin Quarter) | Paris | 3.3 km | genroute |
| `invalides` (Circuit des Invalides) | Paris | 1.93 km / 14 turns | trace |
| `linas` (Autodrome de Linas-Montlhéry) | France | 2.55 km oval | explicit ways |
| `laguna_seca` | USA | 3.60 km | auto raceway ✓ |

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

1. **Suzuka** — the single best layout for a driving game (explicit ways).
2. **Monaco** — the most famous street circuit (trace).
3. **Brands Hatch GP** — compact, corner-rich, short lap (explicit ways).
4. **Interlagos** — punchy and short (explicit ways).
5. **Imola** or **Mugello** — flowing Italian circuits (explicit ways).
6. **Macau Guia** — the ultimate technical challenge (trace).

For permanent circuits the work is **finding and chaining the right `highway=raceway` way ids**
(`osmconv inspect` + a small probe script); for street circuits it is **tracing the published map**
and checking it with `osmconv preview` (target length + gate count).

## Attribution

OSM data is © OpenStreetMap contributors (ODbL); Overture Maps is ODbL. Personal use is fine; show
attribution if the generated city is ever distributed.
