"""Track 'fun' metrics: corner count/density, longest straight, minimum radius.

Reads the `aiPath` centreline a built track already stores in `track.json` (resampled ~10 m), so it
needs no OSM data. Used by `osmconv report --dir host/content` to compare circuits and by a gate that
flags tracks that are too straight to be fun.
"""
from __future__ import annotations

import json
import math
import os
from dataclasses import asdict, dataclass


@dataclass
class TrackMetrics:
    id: str
    name: str
    length_m: float
    corners: int
    corners_per_km: float
    longest_straight_m: float
    min_radius_m: float
    total_turn_deg: float

    def as_dict(self) -> dict:
        return asdict(self)


def _points(meta: dict) -> list[tuple[float, float]]:
    path = (meta.get("aiPath") or {}).get("points") or []
    pts = [(float(p["pos"][0]), float(p["pos"][2])) for p in path]
    deduped: list[tuple[float, float]] = []
    for point in pts:
        if not deduped or math.dist(point, deduped[-1]) > 0.5:
            deduped.append(point)
    if len(deduped) >= 2 and math.dist(deduped[0], deduped[-1]) < 1.0:
        deduped = deduped[:-1]
    return deduped


def metrics(track_id: str, name: str, points: list[tuple[float, float]]) -> TrackMetrics:
    n = len(points)
    if n < 4:
        return TrackMetrics(track_id, name, 0.0, 0, 0.0, 0.0, 0.0, 0.0)
    segments = [math.dist(points[i], points[(i + 1) % n]) for i in range(n)]
    headings = [
        math.atan2(
            points[(i + 1) % n][1] - points[i][1], points[(i + 1) % n][0] - points[i][0]
        )
        for i in range(n)
    ]
    steps = []
    for i in range(n):
        delta = math.degrees(headings[i] - headings[i - 1])
        while delta > 180:
            delta -= 360
        while delta < -180:
            delta += 360
        steps.append(delta)

    length = sum(segments)
    # A corner is a sustained direction change: heading differs from ~60 m back by >= 25 deg.
    span = 6
    corners = 0
    longest = 0.0
    straight_run = 0.0
    i = 0
    while i < n:
        turn = abs(sum(steps[(i + k) % n] for k in range(-span, span + 1)))
        if turn >= 25:
            corners += 1
            while i < n and abs(sum(steps[(i + k) % n] for k in range(-span, span + 1))) >= 12:
                i += 1
            i += span
        else:
            i += 1
    for i, step in enumerate(steps):
        if abs(step) < 1.5:
            straight_run += segments[i]
            longest = max(longest, straight_run)
        else:
            straight_run = 0.0

    radii = []
    for i in range(n):
        a, b, c = points[(i - 1) % n], points[i], points[(i + 1) % n]
        ab, bc, ca = math.dist(a, b), math.dist(b, c), math.dist(a, c)
        area = abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2
        if area > 1e-6:
            radii.append(ab * bc * ca / (4 * area))
    radii.sort()
    reference = radii[len(radii) // 20] if radii else 0.0
    return TrackMetrics(
        id=track_id,
        name=name,
        length_m=round(length, 1),
        corners=corners,
        corners_per_km=round(corners / (length / 1000.0), 1) if length else 0.0,
        longest_straight_m=round(longest, 1),
        min_radius_m=round(reference, 1),
        total_turn_deg=round(sum(abs(s) for s in steps), 1),
    )


def track_metrics(path: str) -> TrackMetrics | None:
    try:
        with open(path, encoding="utf-8") as handle:
            meta = json.load(handle)
    except (OSError, json.JSONDecodeError):
        return None
    points = _points(meta)
    if len(points) < 4:
        return None
    return metrics(os.path.basename(os.path.dirname(path)), str(meta.get("name", "")), points)


def report_dir(directory: str) -> list[TrackMetrics]:
    found: list[TrackMetrics] = []
    if not os.path.isdir(directory):
        return found
    for entry in sorted(os.listdir(directory)):
        candidate = os.path.join(directory, entry, "track.json")
        if os.path.isfile(candidate):
            result = track_metrics(candidate)
            if result is not None:
                found.append(result)
    found.sort(key=lambda item: item.corners_per_km, reverse=True)
    return found
