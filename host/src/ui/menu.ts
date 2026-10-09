import type { TrackManifestEntry } from "../content/manifest";
import type { HostConfig, QualityPreset, TimeOfDay } from "../config";

/** The subset of settings the main menu controls. Everything else in `HostConfig` is left
 *  untouched (URL defaults / tuning constants). */
export interface MenuSelection {
  trackId: string;
  trackPath: string;
  playerCount: number;
  forceLocal: boolean;
  renderScale: number;
  quality: QualityPreset;
  timeOfDay: TimeOfDay;
}

/** Pure: fold menu selections onto a base config. Kept DOM-free so it can be unit-tested. */
export function selectionToConfig(base: HostConfig, selection: MenuSelection): HostConfig {
  return { ...base, ...selection };
}

/** Render-scale stops offered in the menu (the URL `?scale` accepts any value 0 < s <= 2). */
export const SCALE_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5] as const;

interface TrackChoice {
  id: string;
  path: string;
}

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

/** Pre-game overlay: pick a track / players / mode / render scale / quality / time of day, then
 *  Start. Boots the game in place (no reload) — `open()` resolves with the chosen config. */
export class Menu {
  private readonly root: HTMLDivElement;
  private readonly base: HostConfig;
  private readonly trackList: HTMLDivElement;
  private readonly playersGroup: HTMLDivElement;
  private readonly modeGroup: HTMLDivElement;
  private readonly scaleSelect: HTMLSelectElement;
  private readonly qualitySelect: HTMLSelectElement;
  private readonly timeSelect: HTMLSelectElement;
  private readonly status: HTMLDivElement;
  private readonly startButton: HTMLButtonElement;
  private choice: TrackChoice;
  private playerCount: number;
  private forceLocal: boolean;
  private resolve: ((config: HostConfig) => void) | null = null;

  constructor(base: HostConfig, tracks: TrackManifestEntry[]) {
    this.base = base;
    this.choice = { id: base.trackId, path: base.trackPath };
    this.playerCount = base.playerCount;
    this.forceLocal = base.forceLocal;

    this.root = document.createElement("div");
    this.root.className = "menu";
    this.root.innerHTML = `
      <form class="menu-panel">
        <header class="menu-head">
          <h1>City Racer</h1>
          <p class="menu-sub">Couch multiplayer — pick a circuit and start the grid.</p>
        </header>
        <section class="menu-section">
          <h2>Circuit</h2>
          <div class="menu-tracks" data-field="tracks"></div>
        </section>
        <section class="menu-section menu-options">
          <div class="menu-option">
            <h2>Players</h2>
            <div class="menu-seg" data-field="players"></div>
          </div>
          <div class="menu-option">
            <h2>Mode</h2>
            <div class="menu-seg" data-field="mode"></div>
          </div>
          <label class="menu-field">Render scale<select data-field="scale"></select></label>
          <label class="menu-field">Quality<select data-field="quality"></select></label>
          <label class="menu-field">Time of day<select data-field="time"></select></label>
        </section>
        <button data-field="start" type="submit">Start race</button>
        <div class="menu-status" data-field="status"></div>
      </form>`;

    this.trackList = this.query<HTMLDivElement>('[data-field="tracks"]');
    this.playersGroup = this.query<HTMLDivElement>('[data-field="players"]');
    this.modeGroup = this.query<HTMLDivElement>('[data-field="mode"]');
    this.scaleSelect = this.query<HTMLSelectElement>('[data-field="scale"]');
    this.qualitySelect = this.query<HTMLSelectElement>('[data-field="quality"]');
    this.timeSelect = this.query<HTMLSelectElement>('[data-field="time"]');
    this.status = this.query<HTMLDivElement>('[data-field="status"]');
    this.startButton = this.query<HTMLButtonElement>('[data-field="start"]');

    this.buildTracks(tracks);
    this.buildPlayers();
    this.buildMode();

    for (const scale of SCALE_OPTIONS) {
      addOption(this.scaleSelect, String(scale), `${Math.round(scale * 100)}%`);
    }
    selectValue(this.scaleSelect, String(base.renderScale));

    addOption(this.qualitySelect, "low", "Low");
    addOption(this.qualitySelect, "medium", "Medium");
    addOption(this.qualitySelect, "high", "High");
    selectValue(this.qualitySelect, base.quality);

    addOption(this.timeSelect, "day", "Day");
    addOption(this.timeSelect, "dusk", "Dusk");
    selectValue(this.timeSelect, base.timeOfDay);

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

  private buildTracks(tracks: TrackManifestEntry[]): void {
    const choices: Array<{ id: string; path: string; name: string; note: string }> = [
      { id: "", path: "", name: "Arena", note: "practice" },
      ...tracks.map((track) => ({ id: track.id, path: track.path, name: track.name, note: track.id })),
    ];
    for (const choice of choices) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "menu-track";
      card.innerHTML = `<span class="menu-track-name"></span><span class="menu-track-note"></span>`;
      card.querySelector(".menu-track-name")!.textContent = choice.name;
      card.querySelector(".menu-track-note")!.textContent = choice.note;
      card.classList.toggle("selected", choice.id === this.choice.id);
      card.addEventListener("click", () => {
        this.choice = { id: choice.id, path: choice.path };
        for (const other of this.trackList.querySelectorAll(".menu-track")) {
          other.classList.toggle("selected", other === card);
        }
      });
      this.trackList.append(card);
    }
  }

  private buildPlayers(): void {
    for (let count = 1; count <= 4; count += 1) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = String(count);
      button.classList.toggle("selected", count === this.playerCount);
      button.addEventListener("click", () => {
        this.playerCount = count;
        for (const other of this.playersGroup.children) {
          other.classList.toggle("selected", other === button);
        }
      });
      this.playersGroup.append(button);
    }
  }

  private buildMode(): void {
    const modes: Array<{ local: boolean; label: string }> = [
      { local: false, label: "Network" },
      { local: true, label: "Local" },
    ];
    for (const mode of modes) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = mode.label;
      button.classList.toggle("selected", mode.local === this.forceLocal);
      button.addEventListener("click", () => {
        this.forceLocal = mode.local;
        for (const other of this.modeGroup.children) {
          other.classList.toggle("selected", other === button);
        }
      });
      this.modeGroup.append(button);
    }
  }

  private submit(): void {
    const selection: MenuSelection = {
      trackId: this.choice.id,
      trackPath: this.choice.path || this.choice.id,
      playerCount: this.playerCount,
      forceLocal: this.forceLocal,
      renderScale: Number(this.scaleSelect.value),
      quality: this.qualitySelect.value as QualityPreset,
      timeOfDay: this.timeSelect.value as TimeOfDay,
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
