import type { Vehicle } from "../physics/vehicle";
import type { RacePhase } from "../race/race";
import { screenCells } from "../render/renderer";

export interface FrameMetrics {
  fps: number;
  frameMs: number;
  /** p95 and max frame time over the recent window (ms) — surfaces dropped frames. */
  frameP95Ms: number;
  frameMaxMs: number;
  /** Draw calls submitted across all viewports this frame. */
  drawCalls: number;
  /** Triangles submitted across all viewports this frame. */
  triangles: number;
  /** Live rigid-body colliders in the physics world. */
  colliders: number;
  /** CPU time per `renderer.render()` call this frame (ms), one entry per view. */
  viewMs: number[];
}

export interface RacePlayerView {
  /** 1-based race position. */
  position: number;
  /** Current lap, 1-based. */
  lap: number;
  laps: number;
  finished: boolean;
  /** Finish time in seconds, or null while still racing. */
  finishTime?: number | null;
}

export interface RaceView {
  phase: RacePhase;
  countdown: number;
  raceTime: number;
  progress: RacePlayerView[];
}

/** Per-player state the HUD draws each frame (speed, wheel contact and world XZ for the minimap). */
export interface HudPlayerState {
  speedKmh: number;
  groundedWheels: number;
  x: number;
  z: number;
}

export interface HudTrackPath {
  closed: boolean;
  points: Array<{ x: number; z: number }>;
}

export interface RacingHudOptions {
  playerCount: number;
  /** Body colours, index === player (kept in sync with `VehicleView`). */
  colors: readonly number[];
  track?: HudTrackPath;
}

interface PlayerReadout {
  speedKmh: number;
  groundedWheels: number;
}

/** Speed the arc gauge spans (km/h); matches the nitro top end. */
const GAUGE_MAX_KMH = 200;
/** SVG arc length for the semicircle path in the panel (radius 52). */
const ARC_LENGTH = Math.PI * 52;
const MAP_SIZE = 108;
/** HUD refresh interval (ms). The readout does not need to run at frame rate — updating DOM and
 *  the minimap every frame cost ~9 ms/frame, so panels/minimap refresh at ~20 Hz. */
const HUD_REFRESH_MS = 50;

function formatCount(value: number): string {
  if (value < 1000) {
    return String(value);
  }
  return `${(value / 1000).toFixed(value < 100000 ? 1 : 0)}k`;
}

function formatTime(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return "—";
  const minutes = Math.floor(seconds / 60);
  const rest = seconds - minutes * 60;
  return `${minutes}:${rest.toFixed(2).padStart(5, "0")}`;
}

function cssColor(value: number): string {
  return `#${value.toString(16).padStart(6, "0")}`;
}

/** Pure HUD text builder — kept separate from the DOM so it can be unit-tested in Node. */
export function hudLines(
  players: PlayerReadout[],
  metrics: FrameMetrics,
  race?: RaceView
): string[] {
  const lines = [
    `FPS ${metrics.fps.toFixed(0).padStart(3)}   frame ${metrics.frameMs.toFixed(1)} ms   p95 ${metrics.frameP95Ms.toFixed(1)}   max ${metrics.frameMaxMs.toFixed(1)}`,
    `draws ${String(metrics.drawCalls).padStart(4)}   tris ${formatCount(metrics.triangles).padStart(6)}   colliders ${metrics.colliders}`,
  ];
  if (metrics.viewMs.length > 0) {
    lines.push(`views ${metrics.viewMs.map((ms) => ms.toFixed(1)).join(" ")} ms`);
  }
  players.forEach((player, index) => {
    const info = race?.progress[index];
    const racePart = info
      ? `pos ${info.position}/${race?.progress.length}  lap ${info.lap}/${info.laps}  `
      : "";
    lines.push(
      `P${index + 1}  ${racePart}${player.speedKmh.toFixed(0).padStart(3)} km/h   wheels ${player.groundedWheels}/4`
    );
  });
  return lines;
}

/** Big centred banner text for the countdown / green light / finish, or "" when racing. */
export function bannerText(race: RaceView | undefined): string {
  if (race === undefined) return "";
  if (race.phase === "countdown") {
    return String(Math.max(1, Math.ceil(race.countdown)));
  }
  if (race.phase === "racing" && race.raceTime < 1) {
    return "GO";
  }
  if (race.phase === "finished") {
    return "FINISHED";
  }
  return "";
}

interface Panel {
  root: HTMLDivElement;
  pos: HTMLSpanElement;
  lap: HTMLSpanElement;
  speed: HTMLSpanElement;
  arc: SVGPathElement;
  map: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D | null;
  /** Pre-rendered track outline (background + centreline), blitted each update. */
  mapLayer: HTMLCanvasElement;
  lastSpeed: number;
  lastArc: number;
  lastPos: string;
  lastLap: string;
}

/**
 * DOM overlay: one racing panel per player (position, lap, speed number + arc gauge, minimap), an
 * animated countdown/GO banner, and a results screen. The old frame-stats readout is kept in the
 * DOM (the headless bench reads it) but only shown with `?debug=1`.
 */
export class RacingHud {
  private readonly status: HTMLDivElement;
  private readonly stats: HTMLDivElement;
  private readonly fps: HTMLDivElement;
  private readonly banner: HTMLDivElement;
  private readonly results: HTMLDivElement;
  private readonly panels: Panel[] = [];
  private readonly colors: readonly number[];
  private readonly track: HudTrackPath | undefined;
  private readonly bounds: { minX: number; minZ: number; scale: number } | null = null;

  private lastBanner = "";
  private resultsShown = false;
  private lastPanelUpdate = 0;

  constructor(parent: HTMLElement, options: RacingHudOptions) {
    this.colors = options.colors;
    this.track = options.track;
    this.bounds = computeBounds(options.track);

    this.status = document.createElement("div");
    this.status.className = "hud-status";
    this.stats = document.createElement("div");
    this.stats.className = "hud-stats";
    this.fps = document.createElement("div");
    this.fps.className = "hud-fps";
    this.banner = document.createElement("div");
    this.banner.className = "hud-countdown";
    this.results = document.createElement("div");
    this.results.className = "hud-results";
    parent.append(this.status, this.stats, this.fps, this.banner, this.results);

    const cells = screenCells(options.playerCount);
    for (let i = 0; i < options.playerCount; i += 1) {
      const panel = this.buildPanel(i);
      const cell = cells[Math.min(i, cells.length - 1)];
      panel.root.style.left = `${cell.left * 100}%`;
      panel.root.style.bottom = `${cell.bottom * 100}%`;
      panel.root.style.setProperty("--accent", cssColor(this.colors[i % this.colors.length]));
      parent.append(panel.root);
      this.renderMapLayer(panel);
      this.panels.push(panel);
    }
  }

  setStatus(text: string): void {
    this.status.textContent = text;
  }

  private buildPanel(index: number): Panel {
    const root = document.createElement("div");
    root.className = "hud-panel";
    root.innerHTML = `
      <canvas class="hud-map" width="${MAP_SIZE}" height="${MAP_SIZE}"></canvas>
      <div class="hud-readout">
        <div class="hud-topline">
          <span class="hud-pos">–</span>
          <span class="hud-lap">LAP 1</span>
        </div>
        <div class="hud-speed"><span class="hud-num">0</span><span class="hud-unit">km/h</span></div>
        <svg class="hud-arc" viewBox="0 0 120 62" preserveAspectRatio="none" aria-hidden="true">
          <path class="hud-arc-bg" d="M8 58 A 52 52 0 0 1 112 58" />
          <path class="hud-arc-fill" d="M8 58 A 52 52 0 0 1 112 58" />
        </svg>
      </div>`;
    const query = <T extends Element>(selector: string): T => {
      const element = root.querySelector<T>(selector);
      if (element === null) throw new Error(`hud: missing ${selector}`);
      return element;
    };
    const map = query<HTMLCanvasElement>(".hud-map");
    map.dataset.player = String(index);
    const arc = query<SVGPathElement>(".hud-arc-fill");
    arc.style.strokeDasharray = String(ARC_LENGTH);
    return {
      root,
      pos: query<HTMLSpanElement>(".hud-pos"),
      lap: query<HTMLSpanElement>(".hud-lap"),
      speed: query<HTMLSpanElement>(".hud-num"),
      arc,
      map,
      ctx: map.getContext("2d"),
      mapLayer: document.createElement("canvas"),
      lastSpeed: -1,
      lastArc: -1,
      lastPos: "",
      lastLap: "",
    };
  }

  /** Pre-render the static minimap (rounded background + track centreline) once per panel. */
  private renderMapLayer(panel: Panel): void {
    const layer = panel.mapLayer;
    layer.width = MAP_SIZE;
    layer.height = MAP_SIZE;
    const ctx = layer.getContext("2d");
    if (ctx === null) return;
    ctx.fillStyle = "rgba(8, 12, 18, 0.55)";
    ctx.beginPath();
    ctx.roundRect(0, 0, MAP_SIZE, MAP_SIZE, 10);
    ctx.fill();
    if (this.bounds !== null && this.track !== undefined && this.track.points.length > 1) {
      const { minX, minZ, scale } = this.bounds;
      ctx.beginPath();
      this.track.points.forEach((point, index) => {
        const px = 12 + (point.x - minX) * scale;
        const py = 12 + (point.z - minZ) * scale;
        if (index === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      if (this.track.closed) ctx.closePath();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.7)";
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  update(players: HudPlayerState[], metrics: FrameMetrics, race?: RaceView): void {
    const banner = bannerText(race);
    if (banner !== this.lastBanner) {
      this.lastBanner = banner;
      this.banner.textContent = banner;
      this.banner.classList.remove("show");
      // Force a reflow so the pop animation restarts on every new value.
      void this.banner.offsetWidth;
      this.banner.classList.toggle("show", banner !== "");
    }

    // Throttle the readout: DOM + minimap updates at ~20 Hz are indistinguishable to the eye but
    // a fraction of the per-frame cost.
    const now = performance.now();
    if (now - this.lastPanelUpdate < HUD_REFRESH_MS) {
      if (race?.phase === "finished" && !this.resultsShown) this.showResults(race);
      return;
    }
    this.lastPanelUpdate = now;

    this.stats.textContent = hudLines(players, metrics, race).join("\n");
    this.fps.textContent = `${metrics.fps.toFixed(0)} FPS · ${metrics.frameMs.toFixed(1)} ms · max ${metrics.frameMaxMs.toFixed(0)}`;
    this.fps.classList.toggle("warn", metrics.fps < 50 || metrics.frameMaxMs > 25);
    for (let i = 0; i < this.panels.length; i += 1) {
      const panel = this.panels[i];
      const player = players[i];
      const info = race?.progress[i];
      if (player === undefined) continue;

      const speed = Math.round(player.speedKmh);
      if (speed !== panel.lastSpeed) {
        panel.speed.textContent = String(speed);
        panel.lastSpeed = speed;
      }
      const offset = ARC_LENGTH * (1 - Math.min(1, player.speedKmh / GAUGE_MAX_KMH));
      if (Math.abs(offset - panel.lastArc) > 0.5) {
        panel.arc.style.strokeDashoffset = String(offset);
        panel.lastArc = offset;
      }
      if (info !== undefined) {
        const position = `${info.position}/${race?.progress.length ?? players.length}`;
        if (position !== panel.lastPos) {
          panel.pos.textContent = position;
          panel.lastPos = position;
        }
        const lap = `LAP ${info.lap}/${info.laps}`;
        if (lap !== panel.lastLap) {
          panel.lap.textContent = lap;
          panel.lastLap = lap;
        }
      }
      this.drawMap(panel, players, i);
    }

    if (race?.phase === "finished" && !this.resultsShown) {
      this.showResults(race);
    }
  }

  private drawMap(panel: Panel, players: HudPlayerState[], self: number): void {
    const ctx = panel.ctx;
    if (ctx === null) return;
    ctx.clearRect(0, 0, MAP_SIZE, MAP_SIZE);
    ctx.drawImage(panel.mapLayer, 0, 0);
    if (this.bounds === null) return;
    const { minX, minZ, scale } = this.bounds;
    for (let i = 0; i < players.length; i += 1) {
      const px = 12 + (players[i].x - minX) * scale;
      const py = 12 + (players[i].z - minZ) * scale;
      ctx.beginPath();
      ctx.arc(px, py, i === self ? 4 : 3, 0, Math.PI * 2);
      ctx.fillStyle = cssColor(this.colors[i % this.colors.length]);
      ctx.fill();
      if (i === self) {
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = "#ffffff";
        ctx.stroke();
      }
    }
  }

  private showResults(race: RaceView): void {
    this.resultsShown = true;
    const order = race.progress
      .map((entry, index) => ({ index, ...entry }))
      .sort((a, b) => a.position - b.position);
    const rows = order
      .map(
        (entry) =>
          `<li><span class="hud-result-pos">${entry.position}</span>` +
          `<span class="hud-result-name" style="color:${cssColor(this.colors[entry.index % this.colors.length])}">P${entry.index + 1}</span>` +
          `<span class="hud-result-time">${formatTime(entry.finishTime)}</span></li>`
      )
      .join("");
    this.results.innerHTML = `<div class="hud-results-panel"><h2>RESULTS</h2><ol>${rows}</ol></div>`;
    this.results.classList.add("show");
  }
}

/** Fit the track centreline into the minimap (XZ → canvas), returned once at construction. */
function computeBounds(
  track: HudTrackPath | undefined
): { minX: number; minZ: number; scale: number } | null {
  if (track === undefined || track.points.length < 2) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const point of track.points) {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minZ = Math.min(minZ, point.z);
    maxZ = Math.max(maxZ, point.z);
  }
  const span = Math.max(maxX - minX, maxZ - minZ, 1);
  const pad = 12;
  return { minX, minZ, scale: (MAP_SIZE - pad * 2) / span };
}

/** Convenience: a per-frame player state from a physics `Vehicle`. */
export function playerState(vehicle: Vehicle): HudPlayerState {
  const position = vehicle.position();
  return {
    speedKmh: vehicle.speedKmh(),
    groundedWheels: vehicle.groundedWheels(),
    x: position.x,
    z: position.z,
  };
}
