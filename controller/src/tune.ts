import { DEFAULT_TILT_TUNING, TILT_RANGES, type MotionController, type TiltTuning } from "./motion";

/**
 * Dev-only tilt-tuning panel (enabled by `?tune=1`). Sliders write straight to the
 * `MotionController` feel knobs and persist to `localStorage`, so a tune survives reloads.
 * It is phone-side only — the host just receives the resulting normalized `steer`.
 */
const STORAGE_KEY = "autoclash.tilt-tune";

interface SliderSpec {
  key: keyof TiltTuning;
  label: string;
  min: number;
  max: number;
  step: number;
}

/** Slider ranges come from `TILT_RANGES` (motion.ts) so the panel, `localStorage` and the wire
 *  all clamp to the same bounds. */
const SLIDERS: SliderSpec[] = [
  { key: "maxTiltDeg", label: "Max tilt (°)", ...TILT_RANGES.maxTiltDeg, step: 1 },
  { key: "steerGain", label: "Max steer", ...TILT_RANGES.steerGain, step: 0.05 },
  { key: "deadzone", label: "Deadzone", ...TILT_RANGES.deadzone, step: 0.01 },
  { key: "smoothing", label: "Response", ...TILT_RANGES.smoothing, step: 1 },
  { key: "curveExponent", label: "Curve", ...TILT_RANGES.curveExponent, step: 0.1 },
];

/** Read saved knobs from `localStorage`, clamped to the slider ranges. */
export function loadStoredTuning(): Partial<TiltTuning> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) {
      return {};
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return {};
    }
    const source = parsed as Record<string, unknown>;
    const out: Partial<TiltTuning> = {};
    for (const spec of SLIDERS) {
      const value = source[spec.key];
      if (typeof value === "number" && Number.isFinite(value)) {
        out[spec.key] = clamp(value, spec.min, spec.max);
      }
    }
    return out;
  } catch {
    return {};
  }
}

export class TunePanel {
  private readonly panel: HTMLElement;
  private readonly inputs = new Map<keyof TiltTuning, HTMLInputElement>();
  private readonly outputs = new Map<keyof TiltTuning, HTMLOutputElement>();
  private readonly meter: HTMLElement;

  constructor(private readonly motion: MotionController) {
    this.panel = document.createElement("div");
    this.panel.id = "tune-panel";

    const title = document.createElement("div");
    title.className = "tune-title";
    title.textContent = "Tilt tuning";
    this.panel.append(title);

    for (const spec of SLIDERS) {
      const row = document.createElement("div");
      row.className = "tune-row";

      const label = document.createElement("label");
      label.textContent = spec.label;

      const input = document.createElement("input");
      input.type = "range";
      input.min = String(spec.min);
      input.max = String(spec.max);
      input.step = String(spec.step);
      input.value = String(this.motion.tuning[spec.key]);

      const output = document.createElement("output");
      output.textContent = format(this.motion.tuning[spec.key], spec.step);

      input.addEventListener("input", () => {
        const value = Number(input.value);
        this.motion.setKnob(spec.key, value);
        output.textContent = format(value, spec.step);
        this.persist();
      });

      this.inputs.set(spec.key, input);
      this.outputs.set(spec.key, output);
      row.append(label, input, output);
      this.panel.append(row);
    }

    const meterRow = document.createElement("div");
    meterRow.className = "tune-row";
    const meterLabel = document.createElement("label");
    meterLabel.textContent = "Live steer";
    const meterWrap = document.createElement("div");
    meterWrap.id = "tune-meter";
    this.meter = document.createElement("div");
    this.meter.id = "tune-meter-fill";
    meterWrap.append(this.meter);
    const meterSpacer = document.createElement("output");
    meterRow.append(meterLabel, meterWrap, meterSpacer);
    this.panel.append(meterRow);

    const reset = document.createElement("button");
    reset.id = "tune-reset";
    reset.textContent = "Reset defaults";
    reset.addEventListener("click", () => {
      this.motion.setTuning({ ...DEFAULT_TILT_TUNING });
      this.refresh();
      this.persist();
    });
    this.panel.append(reset);

    document.body.append(this.panel);
  }

  toggle(): void {
    this.panel.classList.toggle("open");
  }

  /** Called from the render loop: drives the live-steer meter. */
  tick(): void {
    const steer = clamp(this.motion.steer, -1, 1);
    const width = Math.abs(steer) * 50;
    this.meter.style.left = `${steer < 0 ? 50 - width : 50}%`;
    this.meter.style.width = `${width}%`;
  }

  /** Re-read the motion's tuning into the sliders (e.g. after the Lab pushed new values). */
  refresh(): void {
    for (const spec of SLIDERS) {
      const input = this.inputs.get(spec.key);
      if (input !== undefined) {
        input.value = String(this.motion.tuning[spec.key]);
      }
      const output = this.outputs.get(spec.key);
      if (output !== undefined) {
        output.textContent = format(this.motion.tuning[spec.key], spec.step);
      }
    }
  }

  private persist(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.motion.getTuning()));
    } catch {
      // Storage unavailable (private mode) — tuning still applies for this session.
    }
  }
}

function format(value: number, step: number): string {
  const decimals = step >= 1 ? 0 : Math.max(0, Math.round(-Math.log10(step)));
  return value.toFixed(decimals);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
