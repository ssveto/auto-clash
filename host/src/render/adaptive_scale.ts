/**
 * Adaptive render scale: trims the split-screen render resolution when the presented frames
 * consistently miss vsync, and restores it once the window is clean again (never above the
 * requested ceiling). It is the insurance that keeps a weaker machine at 60 fps without lowering
 * the target machine's quality.
 *
 * Decisions use the **fraction of frames that miss** (frame time over `missMs`) rather than the
 * mean frame time. A vsync-locked 60 sits at ~16.7 ms with the odd hitch, so a mean threshold
 * would trim on a transient and — because the average never drops below vsync — never recover.
 * Counting misses lets a clean window restore the scale, so a one-off burst self-heals.
 *
 * Pure and frame-count based (no DOM/timer), so it is unit-tested in Node
 * (`host/test/adaptive_scale.test.ts`).
 */
export interface AdaptiveScaleOptions {
  /** Lowest scale it will trim to. Never goes below this even under sustained overload. */
  min: number;
  /** Highest scale it will restore to; capped at the caller's requested start. */
  max: number;
  /** Scale change applied per adjustment. */
  step: number;
  /** Rolling window of frames evaluated before a decision. */
  window: number;
  /** A frame slower than this (ms) counts as a miss (a dropped frame at 60 Hz). */
  missMs: number;
  /** Miss fraction (0..1) above which the scale is trimmed. */
  trimFraction: number;
  /** Average frame time (ms) under which a **clean** window (zero misses) restores the scale. */
  restoreMs: number;
  /** Minimum frames between two adjustments (hysteresis). */
  cooldownFrames: number;
}

export const ADAPTIVE_DEFAULTS: AdaptiveScaleOptions = {
  min: 0.5,
  step: 0.1,
  window: 30,
  // 60 fps = 16.7 ms. A frame over 25 ms clearly missed its vsync; a clean window (no misses,
  // average on vsync) restores. Between the two the scale holds.
  missMs: 25,
  trimFraction: 0.25,
  restoreMs: 17.5,
  cooldownFrames: 30,
  max: 1,
};

export class AdaptiveScale {
  private readonly options: AdaptiveScaleOptions;
  private readonly samples: number[] = [];
  private scale: number;
  private sinceChange = 0;

  constructor(start: number, options: Partial<AdaptiveScaleOptions> = {}) {
    // Never grow past what the player asked for: adaptive only ever gives resolution back.
    const max = Math.min(options.max ?? start, start);
    this.options = { ...ADAPTIVE_DEFAULTS, ...options, max };
    this.scale = clamp(start, this.options.min, max);
  }

  /** The scale to render at this frame. */
  get value(): number {
    return this.scale;
  }

  /** Feed one presented frame time (ms); returns the scale to use next frame. */
  update(frameMs: number): number {
    if (!Number.isFinite(frameMs) || frameMs <= 0) {
      return this.scale;
    }
    this.samples.push(frameMs);
    if (this.samples.length > this.options.window) {
      this.samples.shift();
    }
    this.sinceChange += 1;
    if (this.samples.length < this.options.window || this.sinceChange < this.options.cooldownFrames) {
      return this.scale;
    }

    const average = this.samples.reduce((sum, value) => sum + value, 0) / this.samples.length;
    const misses = this.samples.reduce((n, value) => n + (value > this.options.missMs ? 1 : 0), 0);
    const missFraction = misses / this.samples.length;

    let next = this.scale;
    if (missFraction > this.options.trimFraction) {
      next = Math.max(this.options.min, this.scale - this.options.step);
    } else if (misses === 0 && average < this.options.restoreMs) {
      next = Math.min(this.options.max, this.scale + this.options.step);
    }

    if (next !== this.scale) {
      this.scale = Math.round(next * 100) / 100;
      this.sinceChange = 0;
      this.samples.length = 0;
    }
    return this.scale;
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
