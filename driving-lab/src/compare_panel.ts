/**
 * Lab-only tuning aids for the phone's tilt feel:
 *
 * - **Slots A/B/C** — store a whole `TiltTuning` and re-apply it with one click (or 1/2/3 while
 *   driving). Applying pushes the values to the phone immediately, so you can flip between two
 *   tunes mid-corner and feel the difference instead of remembering it.
 * - **Lap times** — on a real circuit the Lab times every lap through the track's own checkpoint
 *   gates, and keeps the best lap *per slot*, so a tuning change is scored on the clock, not just
 *   on feel.
 * - **Steering trace** — the last 10 s of steering input, plus a "twitch" rate (direction changes
 *   per second). Deadzone / smoothing / curve problems are visible here before they show up in a
 *   lap time.
 *
 * The Lab's `TunePanel` (from the controller) persists the *current* tune under
 * `autoclash.tilt-tune`; slots are snapshots beside it.
 */
import { DEFAULT_TILT_TUNING, type MotionController, type TiltTuning } from "../../controller/src/motion";

const SLOTS_KEY = "autoclash.tilt-slots";
const BESTS_KEY = "autoclash.tilt-bests";
const TUNE_KEY = "autoclash.tilt-tune";

const SLOT_LABELS = ["A", "B", "C"];
/** A "custom" tune is any tune that no longer matches a slot (sliders were moved). */
const CUSTOM_SLOT = -1;

const TRACE_SAMPLES = 600; // 10 s at 60 Hz
const TRACE_SAMPLE_DT = 1 / 60;
const METRIC_WINDOW = 300; // 5 s
const TRACE_WIDTH = 320;
const TRACE_HEIGHT = 56;
const TRACE_REDRAW_MS = 50;

export interface CompareOptions {
  /** Course identity for the per-slot best laps (the track id, or "flat"). */
  courseKey: string;
  /** Called after a slot is applied: refresh the sliders and push to the phone immediately. */
  onChange: () => void;
}

export interface LapState {
  /** Seconds into the current lap. */
  current: number;
  /** The last completed lap, or null before the first crossing. */
  last: number | null;
}

export class TuneComparePanel {
  private readonly panel: HTMLElement;
  private readonly applyButtons: HTMLButtonElement[] = [];
  private readonly saveButtons: HTMLButtonElement[] = [];
  private readonly lapLine: HTMLElement;
  private readonly bestLine: HTMLElement;
  private readonly metricLine: HTMLElement;
  private readonly trace: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;

  private readonly slots: Array<TiltTuning | null> = [null, null, null];
  private active: number | null = null;
  private readonly bests: Record<string, number> = {};

  private readonly samples = new Float32Array(TRACE_SAMPLES);
  private head = 0;
  private count = 0;
  private sampleAccumulator = 0;
  private lastDraw = 0;

  private lapText = "";

  constructor(
    private readonly motion: MotionController,
    private readonly options: CompareOptions
  ) {
    this.loadSlots();
    this.loadBests();

    this.panel = document.createElement("div");
    this.panel.className = "compare-panel";

    const title = document.createElement("div");
    title.className = "compare-title";
    title.textContent = "Tune compare";
    this.panel.append(title);

    const applyRow = document.createElement("div");
    applyRow.className = "compare-row";
    SLOT_LABELS.forEach((label, index) => {
      const button = document.createElement("button");
      button.className = "compare-slot";
      button.textContent = label;
      button.title = `Apply slot ${label}`;
      button.addEventListener("click", () => this.applySlot(index));
      this.applyButtons.push(button);
      applyRow.append(button);
    });
    applyRow.append(this.makeButton("Defaults", () => this.applyDefaults(), "Reset to the built-in tune"));
    applyRow.append(this.makeButton("Copy", () => this.copyTune(), "Copy these values as a code snippet"));
    this.panel.append(applyRow);

    const saveRow = document.createElement("div");
    saveRow.className = "compare-row";
    const saveLabel = document.createElement("span");
    saveLabel.className = "compare-label";
    saveLabel.textContent = "save";
    saveRow.append(saveLabel);
    SLOT_LABELS.forEach((label, index) => {
      const button = this.makeButton(label, () => this.saveSlot(index), `Save the current tune to ${label}`);
      this.saveButtons.push(button);
      saveRow.append(button);
    });
    this.panel.append(saveRow);

    this.lapLine = document.createElement("div");
    this.lapLine.className = "compare-lap";
    this.panel.append(this.lapLine);

    this.bestLine = document.createElement("div");
    this.bestLine.className = "compare-best";
    this.panel.append(this.bestLine);

    this.trace = document.createElement("canvas");
    this.trace.className = "compare-trace";
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.trace.width = TRACE_WIDTH * dpr;
    this.trace.height = TRACE_HEIGHT * dpr;
    this.ctx = this.trace.getContext("2d");
    this.ctx?.scale(dpr, dpr);
    this.panel.append(this.trace);

    this.metricLine = document.createElement("div");
    this.metricLine.className = "compare-metric";
    this.metricLine.textContent = "steering trace — connect the phone and drive";
    this.panel.append(this.metricLine);

    document.body.append(this.panel);
    this.paintSlots();
    this.paintBests();
    this.paintLap();
  }

  /** Re-apply a stored slot (also used by the 1/2/3 shortcuts). */
  applySlot(index: number): void {
    const slot = this.slots[index];
    if (slot === undefined || slot === null) {
      return;
    }
    this.motion.setTuning({ ...slot });
    this.active = index;
    this.persistSlots();
    this.persistCurrentTune();
    this.options.onChange();
    this.paintSlots();
    this.paintBests();
  }

  /** Snapshot the current tune into a slot. */
  saveSlot(index: number): void {
    this.slots[index] = this.motion.getTuning();
    this.active = index;
    this.persistSlots();
    this.paintSlots();
    this.paintBests();
  }

  /** Feed the current lap timing; `null` when the course has no gates. */
  setLap(lap: LapState | null): void {
    if (lap === null) {
      const text = "lap timing needs a circuit — pick a real track";
      if (text !== this.lapText) {
        this.lapText = text;
        this.paintLap();
      }
      return;
    }
    const text =
      `lap ${formatLap(lap.current)}` +
      `   last ${lap.last === null ? "—" : formatLap(lap.last)}` +
      `   best ${this.bestLabel()}`;
    if (text !== this.lapText) {
      this.lapText = text;
      this.paintLap();
    }
  }

  /** A lap was completed: keep it if it beats the best for the active slot. */
  lapCompleted(lastLap: number): void {
    const key = this.bestKey();
    const best = this.bests[key];
    if (best === undefined || lastLap < best) {
      this.bests[key] = lastLap;
      this.persistBests();
      this.paintBests();
    }
  }

  /** A reset invalidates the current lap but keeps the recorded bests. */
  resetLap(): void {
    this.lapText = "";
    this.paintLap();
  }

  /** Sample the steering input and redraw the trace (called once per frame). */
  tick(steer: number, dt: number): void {
    this.sampleAccumulator += dt;
    while (this.sampleAccumulator >= TRACE_SAMPLE_DT) {
      this.sampleAccumulator -= TRACE_SAMPLE_DT;
      this.samples[this.head] = Number.isFinite(steer) ? steer : 0;
      this.head = (this.head + 1) % TRACE_SAMPLES;
      this.count = Math.min(this.count + 1, TRACE_SAMPLES);
    }

    // Sliders moved away from the active slot: it is now a custom tune.
    if (this.active !== null) {
      const slot = this.slots[this.active];
      if (slot !== null && !sameTuning(slot, this.motion.tuning)) {
        this.active = null;
        this.persistSlots();
        this.paintSlots();
        this.paintBests();
      }
    }

    const now = performance.now();
    if (now - this.lastDraw >= TRACE_REDRAW_MS) {
      this.lastDraw = now;
      this.drawTrace();
    }
  }

  private makeButton(label: string, action: () => void, title: string): HTMLButtonElement {
    const button = document.createElement("button");
    button.textContent = label;
    button.title = title;
    button.addEventListener("click", action);
    return button;
  }

  private applyDefaults(): void {
    this.motion.setTuning({ ...DEFAULT_TILT_TUNING });
    this.active = null;
    this.persistSlots();
    this.persistCurrentTune();
    this.options.onChange();
    this.paintSlots();
    this.paintBests();
  }

  private copyTune(): void {
    const t = this.motion.getTuning();
    const snippet =
      `{ maxTiltDeg: ${t.maxTiltDeg}, steerGain: ${t.steerGain}, deadzone: ${t.deadzone}, ` +
      `smoothing: ${t.smoothing}, curveExponent: ${t.curveExponent} }`;
    void navigator.clipboard?.writeText(snippet).catch(() => {});
    this.metricLine.textContent = `copied: ${snippet}`;
  }

  private paintSlots(): void {
    this.applyButtons.forEach((button, index) => {
      const filled = this.slots[index] !== null;
      button.disabled = !filled;
      button.classList.toggle("empty", !filled);
      button.classList.toggle("active", this.active === index);
    });
  }

  private paintLap(): void {
    this.lapLine.textContent = this.lapText;
  }

  private paintBests(): void {
    const parts: string[] = [];
    SLOT_LABELS.forEach((label, index) => {
      if (this.slots[index] === null) {
        return;
      }
      const best = this.bests[`${this.options.courseKey}|${index}`];
      parts.push(`${label} ${best === undefined ? "—" : formatLap(best)}`);
    });
    this.bestLine.textContent =
      parts.length === 0 ? "save a tune to a slot to record its best lap" : `best laps: ${parts.join(" · ")}`;
  }

  private bestLabel(): string {
    const best = this.bests[this.bestKey()];
    return best === undefined ? "—" : formatLap(best);
  }

  private bestKey(): string {
    return `${this.options.courseKey}|${this.active ?? CUSTOM_SLOT}`;
  }

  /** Draw the steering trace: the last 10 s, with the sign-change rate as a feel metric. */
  private drawTrace(): void {
    const ctx = this.ctx;
    if (ctx === null) {
      return;
    }
    ctx.clearRect(0, 0, TRACE_WIDTH, TRACE_HEIGHT);
    ctx.fillStyle = "#0c1117";
    ctx.fillRect(0, 0, TRACE_WIDTH, TRACE_HEIGHT);

    const mid = TRACE_HEIGHT / 2;
    ctx.strokeStyle = "rgba(255,255,255,0.16)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, mid);
    ctx.lineTo(TRACE_WIDTH, mid);
    ctx.stroke();

    const count = this.count;
    if (count < 2) {
      this.metricLine.textContent = "steering trace — waiting for input";
      return;
    }
    const first = (this.head - count + TRACE_SAMPLES * 2) % TRACE_SAMPLES;
    const at = (index: number): number => this.samples[(first + index) % TRACE_SAMPLES];
    const stride = Math.max(1, Math.floor(count / TRACE_WIDTH));

    ctx.strokeStyle = "#37c871";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let column = 0; column * stride < count; column += 1) {
      // Peak within the column keeps short spikes visible instead of averaging them away.
      let value = at(column * stride);
      for (let k = 1; k < stride && column * stride + k < count; k += 1) {
        const candidate = at(column * stride + k);
        if (Math.abs(candidate) > Math.abs(value)) {
          value = candidate;
        }
      }
      const x = (column / Math.max(1, Math.ceil(count / stride) - 1)) * (TRACE_WIDTH - 1);
      const y = mid - value * (mid - 3);
      if (column === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();

    // Feel metrics over the last 5 s: reversals per second + mean absolute steer.
    const window = Math.min(count, METRIC_WINDOW);
    let reversals = 0;
    let sum = 0;
    let previous = 0;
    for (let i = count - window; i < count; i += 1) {
      const value = at(i);
      sum += Math.abs(value);
      if (Math.abs(value) >= 0.06) {
        if (previous !== 0 && Math.sign(value) !== Math.sign(previous)) {
          reversals += 1;
        }
        previous = value;
      }
    }
    const seconds = window * TRACE_SAMPLE_DT;
    this.metricLine.textContent =
      `twitch ${(reversals / seconds).toFixed(1)}/s   mean |steer| ${(sum / window).toFixed(2)}   ` +
      `(${seconds.toFixed(0)} s)`;
  }

  private persistCurrentTune(): void {
    // Same key/format the controller's `TunePanel` uses, so a reload restores this tune.
    try {
      localStorage.setItem(TUNE_KEY, JSON.stringify(this.motion.getTuning()));
    } catch {
      // Storage unavailable — the tune still applies for this session.
    }
  }

  private persistSlots(): void {
    try {
      localStorage.setItem(SLOTS_KEY, JSON.stringify({ slots: this.slots, active: this.active }));
    } catch {
      // Storage unavailable.
    }
  }

  private loadSlots(): void {
    try {
      const raw = localStorage.getItem(SLOTS_KEY);
      if (raw === null) {
        return;
      }
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== "object" || parsed === null) {
        return;
      }
      const source = parsed as { slots?: unknown; active?: unknown };
      if (Array.isArray(source.slots)) {
        for (let i = 0; i < this.slots.length; i += 1) {
          this.slots[i] = sanitizeTuning(source.slots[i]);
        }
      }
      if (typeof source.active === "number" && Number.isInteger(source.active)) {
        this.active =
          source.active >= 0 && source.active < this.slots.length && this.slots[source.active] !== null
            ? source.active
            : null;
      }
    } catch {
      // Corrupt storage — start empty.
    }
  }

  private persistBests(): void {
    try {
      localStorage.setItem(BESTS_KEY, JSON.stringify(this.bests));
    } catch {
      // Storage unavailable.
    }
  }

  private loadBests(): void {
    try {
      const raw = localStorage.getItem(BESTS_KEY);
      if (raw === null) {
        return;
      }
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== "object" || parsed === null) {
        return;
      }
      for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof value === "number" && Number.isFinite(value) && value > 0) {
          this.bests[key] = value;
        }
      }
    } catch {
      // Corrupt storage — start empty.
    }
  }
}

/** A stored tune is only used if every knob is a finite number (clamping happens in `setTuning`). */
function sanitizeTuning(raw: unknown): TiltTuning | null {
  if (typeof raw !== "object" || raw === null) {
    return null;
  }
  const source = raw as Record<string, unknown>;
  const out: Partial<TiltTuning> = {};
  for (const key of Object.keys(DEFAULT_TILT_TUNING) as Array<keyof TiltTuning>) {
    const value = source[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      out[key] = value;
    }
  }
  return Object.keys(out).length === Object.keys(DEFAULT_TILT_TUNING).length
    ? (out as TiltTuning)
    : null;
}

function sameTuning(a: TiltTuning, b: TiltTuning): boolean {
  return (
    a.maxTiltDeg === b.maxTiltDeg &&
    a.steerGain === b.steerGain &&
    a.deadzone === b.deadzone &&
    a.smoothing === b.smoothing &&
    a.curveExponent === b.curveExponent
  );
}

export function formatLap(seconds: number): string {
  const whole = Math.max(0, seconds);
  const minutes = Math.floor(whole / 60);
  const rest = whole - minutes * 60;
  return `${minutes}:${rest.toFixed(3).padStart(6, "0")}`;
}
