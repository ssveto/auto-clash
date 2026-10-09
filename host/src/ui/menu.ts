import type { TrackManifestEntry } from "../content/manifest";
import type { HostConfig } from "../config";

/** The subset of settings the main menu controls. Everything else in `HostConfig` is left
 *  untouched (URL defaults / tuning constants). */
export interface MenuSelection {
  trackId: string;
  trackPath: string;
  playerCount: number;
  forceLocal: boolean;
  renderScale: number;
}

/** Pure: fold menu selections onto a base config. Kept DOM-free so it can be unit-tested. */
export function selectionToConfig(base: HostConfig, selection: MenuSelection): HostConfig {
  return { ...base, ...selection };
}

/** Render-scale stops offered in the menu (the URL `?scale` accepts any value 0 < s <= 2). */
export const SCALE_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5] as const;

function addOption(select: HTMLSelectElement, value: string, label: string): void {
  const option = document.createElement("option");
  option.value = value;
  option.textContent = label;
  select.append(option);
}

function selectValue(select: HTMLSelectElement, value: string): void {
  const match = Array.from(select.options).find((option) => option.value === value);
  if (match !== undefined) {
    select.value = value;
  } else if (value !== "") {
    addOption(select, value, value);
    select.value = value;
  }
}

/** Pre-game overlay: pick a track / player count / mode / render scale, then Start.
 *  Boots the game in place (no reload) — `open()` resolves with the chosen config. */
export class Menu {
  private readonly root: HTMLDivElement;
  private readonly base: HostConfig;
  private readonly trackSelect: HTMLSelectElement;
  private readonly playersSelect: HTMLSelectElement;
  private readonly modeSelect: HTMLSelectElement;
  private readonly scaleSelect: HTMLSelectElement;
  private readonly status: HTMLDivElement;
  private readonly startButton: HTMLButtonElement;
  private resolve: ((config: HostConfig) => void) | null = null;

  constructor(base: HostConfig, tracks: TrackManifestEntry[]) {
    this.base = base;
    this.root = document.createElement("div");
    this.root.className = "menu";
    this.root.innerHTML = `
      <form class="menu-panel">
        <h1>City Racer</h1>
        <p class="menu-sub">Pick a track and players, then start.</p>
        <label>Track<select data-field="track"></select></label>
        <label>Players<select data-field="players"></select></label>
        <label>Mode<select data-field="mode"></select></label>
        <label>Render scale<select data-field="scale"></select></label>
        <button data-field="start" type="submit">Start</button>
        <div class="menu-status" data-field="status"></div>
      </form>`;
    this.trackSelect = this.query<HTMLSelectElement>('[data-field="track"]');
    this.playersSelect = this.query<HTMLSelectElement>('[data-field="players"]');
    this.modeSelect = this.query<HTMLSelectElement>('[data-field="mode"]');
    this.scaleSelect = this.query<HTMLSelectElement>('[data-field="scale"]');
    this.status = this.query<HTMLDivElement>('[data-field="status"]');
    this.startButton = this.query<HTMLButtonElement>('[data-field="start"]');

    addOption(this.trackSelect, "", "Arena (no track)");
    for (const track of tracks) {
      addOption(this.trackSelect, track.id, track.name);
      this.trackSelect.options[this.trackSelect.options.length - 1].dataset.path = track.path;
    }
    selectValue(this.trackSelect, base.trackId);

    for (let count = 1; count <= 4; count += 1) {
      addOption(this.playersSelect, String(count), String(count));
    }
    selectValue(this.playersSelect, String(base.playerCount));

    addOption(this.modeSelect, "network", "Network room (phones)");
    addOption(this.modeSelect, "local", "Local (keyboard / gamepad)");
    selectValue(this.modeSelect, base.forceLocal ? "local" : "network");

    for (const scale of SCALE_OPTIONS) {
      addOption(this.scaleSelect, String(scale), `${Math.round(scale * 100)}%`);
    }
    selectValue(this.scaleSelect, String(base.renderScale));

    this.query<HTMLFormElement>(".menu-panel").addEventListener("submit", (event) => {
      event.preventDefault();
      this.submit();
    });
  }

  private query<T extends Element>(selector: string): T {
    const element = this.root.querySelector<T>(selector);
    if (element === null) {
      throw new Error(`menu: missing ${selector}`);
    }
    return element;
  }

  private submit(): void {
    const trackId = this.trackSelect.value;
    const trackPath =
      trackId === ""
        ? ""
        : (this.trackSelect.selectedOptions[0]?.dataset.path ?? trackId);
    const selection: MenuSelection = {
      trackId,
      trackPath,
      playerCount: Number(this.playersSelect.value),
      forceLocal: this.modeSelect.value === "local",
      renderScale: Number(this.scaleSelect.value),
    };
    this.resolve?.(selectionToConfig(this.base, selection));
  }

  /** Show the menu and resolve once the player presses Start. */
  open(): Promise<HostConfig> {
    document.body.append(this.root);
    return new Promise((resolve) => {
      this.resolve = resolve;
    });
  }

  /** Lock the form and show progress while the track loads. */
  setBusy(text: string): void {
    this.root.classList.add("menu-busy");
    this.startButton.disabled = true;
    this.status.classList.remove("menu-error");
    this.status.textContent = text;
  }

  /** Unlock the form and explain why the start failed. */
  setError(text: string): void {
    this.root.classList.remove("menu-busy");
    this.startButton.disabled = false;
    this.status.classList.add("menu-error");
    this.status.textContent = text;
  }

  /** Hide the menu once the game has booted. */
  close(): void {
    this.root.remove();
  }
}
