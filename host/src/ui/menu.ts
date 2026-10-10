import type { TrackManifestEntry } from "../content/manifest";
import { loadTrackPreview } from "../content/track_path";
import type { GameMode, HostConfig, QualityPreset, TimeOfDay } from "../config";
import { renderTrackMap } from "./track_map";

/** The subset of settings the main menu controls. Everything else in `HostConfig` is left
 *  untouched (URL defaults / tuning constants). */
export interface MenuSelection {
  trackId: string;
  trackPath: string;
  playerCount: number;
  aiRivals: number;
  hazards: boolean;
  forceLocal: boolean;
  renderScale: number;
  quality: QualityPreset;
  timeOfDay: TimeOfDay;
  gameMode: GameMode;
}

/** Pure: fold menu selections onto a base config. Kept DOM-free so it can be unit-tested. */
export function selectionToConfig(base: HostConfig, selection: MenuSelection): HostConfig {
  return { ...base, ...selection };
}

/** Render-scale stops offered in the menu (the URL `?scale` accepts any value 0 < s <= 2). */
export const SCALE_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5] as const;

/** Layout-preview canvas size (px). */
const PREVIEW_SIZE = 240;

interface TrackChoice {
  id: string;
  path: string;
}

/** Connection modes, with the plain-language explanation shown under the buttons. */
const CONNECTION_MODES: Array<{ local: boolean; label: string; help: string }> = [
  {
    local: false,
    label: "Network",
    help: "Host a room on this screen. Each player scans the QR code with their phone and drives; this screen shows the race.",
  },
  {
    local: true,
    label: "Keyboard / Gamepad",
    help: "Everyone plays on this machine. P1 uses WASD, P2 the arrow keys, and P3/P4 use gamepads.",
  },
];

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

/** Pre-game overlay: pick a circuit (with a layout preview) / players / mode / connection /
 *  render scale / quality / time of day, then Start. Boots the game in place (no reload). */
export class Menu {
  private readonly root: HTMLDivElement;
  private readonly base: HostConfig;
  private readonly tracks: TrackManifestEntry[];
  private readonly trackSelect: HTMLSelectElement;
  private readonly trackMeta: HTMLDivElement;
  private readonly previewCanvas: HTMLCanvasElement;
  private readonly previewEmpty: HTMLDivElement;
  private readonly playersGroup: HTMLDivElement;
  private readonly aiGroup: HTMLDivElement;
  private readonly hazardsGroup: HTMLDivElement;
  private readonly playerButtons: HTMLButtonElement[] = [];
  private readonly aiButtons: HTMLButtonElement[] = [];
  private readonly hazardsButtons: HTMLButtonElement[] = [];
  private readonly modeGroup: HTMLDivElement;
  private readonly connectionHelp: HTMLParagraphElement;
  private readonly gameModeGroup: HTMLDivElement;
  private readonly scaleSelect: HTMLSelectElement;
  private readonly qualitySelect: HTMLSelectElement;
  private readonly timeSelect: HTMLSelectElement;
  private readonly status: HTMLDivElement;
  private readonly startButton: HTMLButtonElement;
  private choice: TrackChoice;
  /** Guards the async preview fetch against a newer selection landing first. */
  private previewToken = 0;
  private playerCount: number;
  private aiRivals: number;
  private hazards: boolean;
  private forceLocal: boolean;
  private gameMode: GameMode;
  private resolve: ((config: HostConfig) => void) | null = null;

  constructor(base: HostConfig, tracks: TrackManifestEntry[]) {
    this.base = base;
    this.tracks = tracks;
    this.choice = { id: base.trackId, path: base.trackPath };
    this.playerCount = base.playerCount;
    this.aiRivals = Math.min(base.aiRivals, 4 - base.playerCount);
    this.hazards = base.hazards;
    this.forceLocal = base.forceLocal;
    this.gameMode = base.gameMode;

    this.root = document.createElement("div");
    this.root.className = "menu";
    this.root.innerHTML = `
      <form class="menu-panel">
        <header class="menu-head">
          <h1>AUTO: Clash</h1>
          <p class="menu-sub">Couch multiplayer — pick a circuit and start the grid.</p>
        </header>
        <div class="menu-grid">
          <div class="menu-col menu-col-main">
            <section class="menu-section">
              <h2>Circuit</h2>
              <label class="menu-field menu-track-field">Track<select data-field="track"></select></label>
              <p class="menu-meta" data-field="track-meta"></p>
            </section>
            <section class="menu-section">
              <h2>Session</h2>
              <div class="menu-options">
                <div class="menu-option">
                  <h2>Players</h2>
                  <div class="menu-seg" data-field="players"></div>
                </div>
                <div class="menu-option">
                  <h2>AI rivals</h2>
                  <div class="menu-seg" data-field="ai"></div>
                </div>
                <div class="menu-option">
                  <h2>Game mode</h2>
                  <div class="menu-seg" data-field="gamemode"></div>
                </div>
                <div class="menu-option">
                  <h2>Hazards</h2>
                  <div class="menu-seg" data-field="hazards"></div>
                </div>
                <div class="menu-option menu-option-wide">
                  <h2>Connection</h2>
                  <div class="menu-seg" data-field="mode"></div>
                  <p class="menu-help" data-field="connection-help"></p>
                </div>
              </div>
              <p class="menu-help">The grid holds 4 cars — human players plus AI rivals.</p>
              <div class="menu-options menu-options-selects">
                <label class="menu-field">Render scale<select data-field="scale"></select></label>
                <label class="menu-field">Quality<select data-field="quality"></select></label>
                <label class="menu-field">Time of day<select data-field="time"></select></label>
              </div>
            </section>
          </div>
          <aside class="menu-col menu-col-preview">
            <h2>Layout</h2>
            <div class="menu-preview">
              <canvas data-field="preview" width="${PREVIEW_SIZE}" height="${PREVIEW_SIZE}"></canvas>
              <div class="menu-preview-empty" data-field="preview-empty">Pick a circuit</div>
            </div>
          </aside>
        </div>
        <button data-field="start" type="submit">Start race</button>
        <div class="menu-status" data-field="status"></div>
      </form>`;

    this.trackSelect = this.query<HTMLSelectElement>('[data-field="track"]');
    this.trackMeta = this.query<HTMLDivElement>('[data-field="track-meta"]');
    this.previewCanvas = this.query<HTMLCanvasElement>('[data-field="preview"]');
    this.previewEmpty = this.query<HTMLDivElement>('[data-field="preview-empty"]');
    this.playersGroup = this.query<HTMLDivElement>('[data-field="players"]');
    this.aiGroup = this.query<HTMLDivElement>('[data-field="ai"]');
    this.hazardsGroup = this.query<HTMLDivElement>('[data-field="hazards"]');
    this.modeGroup = this.query<HTMLDivElement>('[data-field="mode"]');
    this.connectionHelp = this.query<HTMLParagraphElement>('[data-field="connection-help"]');
    this.gameModeGroup = this.query<HTMLDivElement>('[data-field="gamemode"]');
    this.scaleSelect = this.query<HTMLSelectElement>('[data-field="scale"]');
    this.qualitySelect = this.query<HTMLSelectElement>('[data-field="quality"]');
    this.timeSelect = this.query<HTMLSelectElement>('[data-field="time"]');
    this.status = this.query<HTMLDivElement>('[data-field="status"]');
    this.startButton = this.query<HTMLButtonElement>('[data-field="start"]');

    this.buildTracks();
    this.buildPlayers();
    this.buildAi();
    this.buildHazards();
    this.buildMode();
    this.buildGameMode();
    this.refreshGridControls();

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

    void this.updatePreview();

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

  private buildTracks(): void {
    addOption(this.trackSelect, "", "Arena (practice)");
    for (const track of this.tracks) {
      addOption(this.trackSelect, track.id, track.name);
    }
    selectValue(this.trackSelect, this.choice.id);
    this.trackSelect.addEventListener("change", () => {
      const id = this.trackSelect.value;
      const track = this.tracks.find((entry) => entry.id === id);
      this.choice = track !== undefined ? { id: track.id, path: track.path } : { id: "", path: "" };
      void this.updatePreview();
    });
  }

  /** Fetch and draw the selected circuit's layout (or the arena placeholder). */
  private async updatePreview(): Promise<void> {
    const token = (this.previewToken += 1);
    if (this.choice.id === "" || this.choice.path === "") {
      this.clearPreview();
      this.trackMeta.textContent = "Open arena · no circuit layout";
      this.previewEmpty.textContent = "Arena — no track layout";
      this.previewEmpty.hidden = false;
      return;
    }
    this.trackMeta.textContent = "Loading layout…";
    this.previewEmpty.textContent = "Loading layout…";
    this.previewEmpty.hidden = false;
    const preview = await loadTrackPreview(this.choice.path);
    if (token !== this.previewToken) {
      return; // A newer selection landed while this fetch was in flight.
    }
    if (preview === null) {
      this.clearPreview();
      this.trackMeta.textContent = this.choice.id;
      this.previewEmpty.textContent = "Layout unavailable";
      this.previewEmpty.hidden = false;
      return;
    }
    const laps = `${preview.lapCount} lap${preview.lapCount === 1 ? "" : "s"}`;
    this.trackMeta.textContent = `${preview.name !== "" ? preview.name : this.choice.id} · ${laps}`;
    renderTrackMap(this.previewCanvas, preview.path, PREVIEW_SIZE, {
      background: null,
      line: "#eef3fa",
      lineWidth: 3,
      startColor: "#ffd766",
      startRadius: 4,
    });
    this.previewEmpty.hidden = true;
  }

  private clearPreview(): void {
    const ctx = this.previewCanvas.getContext("2d");
    if (ctx !== null) {
      ctx.clearRect(0, 0, PREVIEW_SIZE, PREVIEW_SIZE);
    }
  }

  private buildPlayers(): void {
    for (let count = 1; count <= 4; count += 1) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = String(count);
      button.addEventListener("click", () => {
        this.playerCount = count;
        // The grid holds 4 cars; keep AI within the leftover slots.
        this.aiRivals = Math.min(this.aiRivals, 4 - this.playerCount);
        this.refreshGridControls();
      });
      this.playerButtons.push(button);
      this.playersGroup.append(button);
    }
  }

  private buildAi(): void {
    for (let count = 0; count <= 3; count += 1) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = String(count);
      button.addEventListener("click", () => {
        this.aiRivals = count;
        this.playerCount = Math.min(this.playerCount, 4 - count);
        this.refreshGridControls();
      });
      this.aiButtons.push(button);
      this.aiGroup.append(button);
    }
  }

  private buildHazards(): void {
    const options: Array<{ on: boolean; label: string }> = [
      { on: true, label: "On" },
      { on: false, label: "Off" },
    ];
    for (const option of options) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = option.label;
      button.addEventListener("click", () => {
        this.hazards = option.on;
        this.refreshGridControls();
      });
      this.hazardsButtons.push(button);
      this.hazardsGroup.append(button);
    }
  }

  /** Reflect the current player/AI/hazard values on their segmented controls. */
  private refreshGridControls(): void {
    this.playerButtons.forEach((button, index) =>
      button.classList.toggle("selected", index + 1 === this.playerCount)
    );
    this.aiButtons.forEach((button, index) =>
      button.classList.toggle("selected", index === this.aiRivals)
    );
    this.hazardsButtons.forEach((button, index) =>
      button.classList.toggle("selected", index === (this.hazards ? 0 : 1))
    );
  }

  private buildMode(): void {
    for (const mode of CONNECTION_MODES) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = mode.label;
      button.classList.toggle("selected", mode.local === this.forceLocal);
      button.addEventListener("click", () => {
        this.forceLocal = mode.local;
        for (const other of this.modeGroup.children) {
          other.classList.toggle("selected", other === button);
        }
        this.connectionHelp.textContent = mode.help;
      });
      this.modeGroup.append(button);
    }
    this.connectionHelp.textContent =
      CONNECTION_MODES.find((mode) => mode.local === this.forceLocal)?.help ?? "";
  }

  private buildGameMode(): void {
    const modes: Array<{ mode: GameMode; label: string }> = [
      { mode: "race", label: "Race" },
      { mode: "combat", label: "Combat" },
      { mode: "pursuit", label: "Pursuit" },
    ];
    for (const entry of modes) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = entry.label;
      button.classList.toggle("selected", entry.mode === this.gameMode);
      button.addEventListener("click", () => {
        this.gameMode = entry.mode;
        for (const other of this.gameModeGroup.children) {
          other.classList.toggle("selected", other === button);
        }
      });
      this.gameModeGroup.append(button);
    }
  }

  private submit(): void {
    const selection: MenuSelection = {
      trackId: this.choice.id,
      trackPath: this.choice.path || this.choice.id,
      playerCount: this.playerCount,
      aiRivals: this.aiRivals,
      hazards: this.hazards,
      forceLocal: this.forceLocal,
      renderScale: Number(this.scaleSelect.value),
      quality: this.qualitySelect.value as QualityPreset,
      timeOfDay: this.timeSelect.value as TimeOfDay,
      gameMode: this.gameMode,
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
