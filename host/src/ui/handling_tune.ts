import type { VehicleTuning } from "../physics/vehicle_tuning";

/**
 * Dev-only live handling-tuning panel (enabled by `?tune=1`, toggled with the pill or the `` ` ``
 * key). Sliders write straight into the **shared** `VehicleTuning` object every `Vehicle` reads
 * each physics step, so changes apply live — no rebuild, no race restart. Values persist to
 * `localStorage` so a tune survives a reload.
 *
 * See `docs/TUNING.md` for what every knob does.
 */

interface KnobSpec {
  /** Stable id used as the `localStorage` key. */
  id: string;
  label: string;
  min: number;
  max: number;
  step: number;
  /** Read the current value from the tuning object (a knob may map to one or more fields). */
  get: (t: VehicleTuning) => number;
  /** Write the value back to the tuning object. */
  set: (t: VehicleTuning, value: number) => void;
  /** One-line hint shown under the label. */
  help: string;
}

/** The steering/braking feel knobs, in the order they are shown. */
const KNOBS: KnobSpec[] = [
  {
    id: "brakeYawCut",
    label: "Brake yaw cut",
    min: 0,
    max: 0.4,
    step: 0.01,
    get: (t) => t.brakeYawCut,
    set: (t, v) => (t.brakeYawCut = v),
    help: "How much braking suppresses the turn rate. 0 = braking doesn't cost cornering.",
  },
  {
    id: "steerResponse",
    label: "Steer response",
    min: 4,
    max: 24,
    step: 0.5,
    get: (t) => t.steerResponse,
    set: (t, v) => (t.steerResponse = v),
    help: "How fast the steering angle builds. Higher = snappier turn-in.",
  },
  {
    id: "steerMinDeg",
    label: "Steer min (°)",
    min: 3,
    max: 16,
    step: 0.5,
    get: (t) => t.steerMinDeg,
    set: (t, v) => (t.steerMinDeg = v),
    help: "High-speed steering-lock floor. Higher = more authority at speed.",
  },
  {
    id: "maxSteerDeg",
    label: "Steer max (°)",
    min: 20,
    max: 45,
    step: 1,
    get: (t) => t.maxSteerDeg,
    set: (t, v) => (t.maxSteerDeg = v),
    help: "Low-speed steering lock. Higher = tighter slow corners, twitchier.",
  },
  {
    id: "maxLateralG",
    label: "Max lateral G",
    min: 1.4,
    max: 2.4,
    step: 0.05,
    get: (t) => t.maxLateralG,
    set: (t, v) => (t.maxLateralG = v),
    help: "Cornering envelope the lock + yaw limit are sized to. Higher = turns harder.",
  },
  {
    id: "steerFrictionReserve",
    label: "Steer friction reserve",
    min: 0,
    max: 0.6,
    step: 0.01,
    get: (t) => t.steerFrictionReserve,
    set: (t, v) => (t.steerFrictionReserve = v),
    help: "Brake/engine force held back while steering. Higher = brakes bite less mid-corner.",
  },
  {
    id: "yawDamping",
    label: "Yaw damping",
    min: 200,
    max: 2200,
    step: 25,
    get: (t) => t.yawDamping,
    set: (t, v) => (t.yawDamping = v),
    help: "Rotational stability net. Higher = settles faster, less lively.",
  },
  {
    id: "grip",
    label: "Tyre grip",
    min: 1.2,
    max: 2.6,
    step: 0.05,
    get: (t) => t.gripFront,
    set: (t, v) => {
      t.gripFront = v;
      t.gripRear = v;
    },
    help: "Front + rear grip coefficient. Higher = more bite (rollover risk).",
  },
  {
    id: "brakeForce",
    label: "Brake force (N)",
    min: 12000,
    max: 36000,
    step: 500,
    get: (t) => t.brakeForce,
    set: (t, v) => (t.brakeForce = v),
    help: "Total service-brake force. Higher = shorter stops.",
  },
];

export class HandlingTunePanel {
  private readonly panel: HTMLElement;
  private readonly button: HTMLButtonElement;
  private readonly inputs = new Map<string, HTMLInputElement>();
  private readonly outputs = new Map<string, HTMLOutputElement>();
  private readonly snapshot: HTMLElement;

  constructor(
    private readonly tuning: VehicleTuning,
    private readonly defaults: VehicleTuning,
    private readonly storageKey = "autoclash.handling-tune"
  ) {
    this.applyStored();

    this.button = document.createElement("button");
    this.button.className = "tune-btn";
    this.button.textContent = "Tune";
    this.button.addEventListener("click", () => this.toggle());

    this.panel = document.createElement("div");
    this.panel.className = "tune-panel";

    const title = document.createElement("div");
    title.className = "tune-title";
    title.textContent = "Handling tuning (live)";
    this.panel.append(title);

    for (const knob of KNOBS) {
      const row = document.createElement("div");
      row.className = "tune-row";

      const label = document.createElement("label");
      label.textContent = knob.label;
      label.title = knob.help;

      const input = document.createElement("input");
      input.type = "range";
      input.min = String(knob.min);
      input.max = String(knob.max);
      input.step = String(knob.step);
      input.value = String(knob.get(this.tuning));

      const output = document.createElement("output");
      output.textContent = format(knob.get(this.tuning), knob.step);

      input.addEventListener("input", () => {
        const value = Number(input.value);
        knob.set(this.tuning, value);
        output.textContent = format(value, knob.step);
        this.persist();
        this.refreshSnapshot();
      });

      this.inputs.set(knob.id, input);
      this.outputs.set(knob.id, output);
      row.append(label, input, output);
      this.panel.append(row);

      const hint = document.createElement("div");
      hint.className = "tune-hint";
      hint.textContent = knob.help;
      this.panel.append(hint);
    }

    const actions = document.createElement("div");
    actions.className = "tune-actions";

    const reset = document.createElement("button");
    reset.textContent = "Reset defaults";
    reset.addEventListener("click", () => this.reset());

    const copy = document.createElement("button");
    copy.textContent = "Copy values";
    copy.addEventListener("click", () => {
      void navigator.clipboard?.writeText(this.snapshot.textContent ?? "");
      copy.textContent = "Copied";
      window.setTimeout(() => (copy.textContent = "Copy values"), 1000);
    });

    actions.append(reset, copy);
    this.panel.append(actions);

    this.snapshot = document.createElement("div");
    this.snapshot.className = "tune-snapshot";
    this.panel.append(this.snapshot);
    this.refreshSnapshot();

    document.body.append(this.button, this.panel);

    window.addEventListener("keydown", (event) => {
      if (event.key === "`" || event.key === "~") {
        this.toggle();
      }
    });
  }

  toggle(): void {
    this.panel.classList.toggle("open");
  }

  private reset(): void {
    for (const knob of KNOBS) {
      knob.set(this.tuning, knob.get(this.defaults));
    }
    this.syncInputs();
    this.persist();
    this.refreshSnapshot();
  }

  private syncInputs(): void {
    for (const knob of KNOBS) {
      const value = knob.get(this.tuning);
      const input = this.inputs.get(knob.id);
      if (input !== undefined) {
        input.value = String(value);
      }
      const output = this.outputs.get(knob.id);
      if (output !== undefined) {
        output.textContent = format(value, knob.step);
      }
    }
  }

  private refreshSnapshot(): void {
    this.snapshot.textContent = KNOBS.map(
      (knob) => `${knob.id}=${format(knob.get(this.tuning), knob.step)}`
    ).join("  ");
  }

  /** Apply any saved values to the shared tuning object before the first frame. */
  private applyStored(): void {
    try {
      const raw = localStorage.getItem(this.storageKey);
      if (raw === null) {
        return;
      }
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== "object" || parsed === null) {
        return;
      }
      const source = parsed as Record<string, unknown>;
      for (const knob of KNOBS) {
        const value = source[knob.id];
        if (typeof value === "number" && Number.isFinite(value)) {
          knob.set(this.tuning, clamp(value, knob.min, knob.max));
        }
      }
    } catch {
      // Storage unavailable — the baked defaults still apply.
    }
  }

  private persist(): void {
    const out: Record<string, number> = {};
    for (const knob of KNOBS) {
      out[knob.id] = knob.get(this.tuning);
    }
    try {
      localStorage.setItem(this.storageKey, JSON.stringify(out));
    } catch {
      // Ignore: tuning still applies for this session.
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
