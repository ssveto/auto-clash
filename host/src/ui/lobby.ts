/**
 * Network lobby popup: the QR code phones scan to join, the live roster of joined players and
 * their ready state, and a host-only "Start now" fallback. Shown over the running game while the
 * race is in its `waiting` phase (D110); hidden once the countdown begins.
 */
import { drawQr } from "./qr";

/** A player currently joined to the hosted room. */
export interface LobbyPlayer {
  slot: number;
  name: string;
  ready: boolean;
}

/** One rendered row per configured slot. */
export interface LobbySlot {
  slot: number;
  name: string;
  state: "ready" | "waiting" | "empty";
}

/**
 * Pure: fold the joined-player roster into one row per configured slot (slot number is 1-based in
 * the UI). A slot with no player is `empty`; a joined player is `ready` or `waiting`.
 */
export function lobbySlots(total: number, players: LobbyPlayer[]): LobbySlot[] {
  const bySlot = new Map<number, LobbyPlayer>();
  for (const player of players) {
    bySlot.set(player.slot, player);
  }
  const rows: LobbySlot[] = [];
  for (let slot = 0; slot < total; slot += 1) {
    const player = bySlot.get(slot);
    if (player === undefined) {
      rows.push({ slot: slot + 1, name: "Waiting for a phone…", state: "empty" });
    } else {
      rows.push({
        slot: slot + 1,
        name: player.name !== "" ? player.name : `Player ${slot + 1}`,
        state: player.ready ? "ready" : "waiting",
      });
    }
  }
  return rows;
}

export class Lobby {
  private readonly root: HTMLDivElement;
  private readonly qr: HTMLCanvasElement;
  private readonly roomCode: HTMLDivElement;
  private readonly trackName: HTMLDivElement;
  private readonly list: HTMLUListElement;
  private readonly count: HTMLDivElement;
  private readonly startButton: HTMLButtonElement;
  private readonly hint: HTMLDivElement;
  private startHandler: (() => void) | null = null;
  private hasQr = false;

  constructor(parent: HTMLElement) {
    this.root = document.createElement("div");
    this.root.className = "lobby";
    this.root.hidden = true;
    this.root.innerHTML = `
      <div class="lobby-card">
        <div class="lobby-join">
          <canvas class="lobby-qr"></canvas>
          <div class="lobby-room">
            <span class="lobby-room-label">Room</span>
            <span class="lobby-code">·····</span>
          </div>
          <p class="lobby-scan">Scan with your phone camera to join.</p>
        </div>
        <div class="lobby-main">
          <header class="lobby-head">
            <h2>Lobby</h2>
            <p class="lobby-track"></p>
          </header>
          <ul class="lobby-list"></ul>
          <div class="lobby-footer">
            <div class="lobby-count">0 / 0 ready</div>
            <button type="button" class="lobby-start" disabled>Start now</button>
          </div>
          <p class="lobby-hint">Each player taps <strong>PLAY</strong> on their phone to ready up — the race starts automatically when everyone is ready.</p>
        </div>
      </div>`;

    const query = <T extends Element>(selector: string): T => {
      const element = this.root.querySelector<T>(selector);
      if (element === null) throw new Error(`lobby: missing ${selector}`);
      return element;
    };
    this.qr = query<HTMLCanvasElement>(".lobby-qr");
    this.roomCode = query<HTMLDivElement>(".lobby-code");
    this.trackName = query<HTMLDivElement>(".lobby-track");
    this.list = query<HTMLUListElement>(".lobby-list");
    this.count = query<HTMLDivElement>(".lobby-count");
    this.startButton = query<HTMLButtonElement>(".lobby-start");
    this.hint = query<HTMLDivElement>(".lobby-hint");

    this.startButton.addEventListener("click", () => this.startHandler?.());
    parent.append(this.root);
  }

  /** Register the host "Start now" action. */
  onStart(handler: () => void): void {
    this.startHandler = handler;
  }

  /** Draw the join QR (`url` should already include `?room=CODE`) and show the room code. */
  setJoin(url: string, code: string): void {
    drawQr(this.qr, url, 5);
    this.roomCode.textContent = code;
    this.hasQr = true;
  }

  /** Progress status shown above the roster (e.g. "connecting to relay…"). */
  setStatus(text: string): void {
    this.trackName.textContent = text;
  }

  private render(rows: LobbySlot[], total: number, joined: number, ready: number): void {
    const items = rows.map((row) => {
      const state = row.state === "ready" ? "Ready" : row.state === "waiting" ? "On phone…" : "";
      return `<li class="lobby-row ${row.state}"><span class="lobby-slot">P${row.slot}</span><span class="lobby-name">${escapeHtml(row.name)}</span><span class="lobby-state">${state}</span></li>`;
    });
    this.list.innerHTML = items.join("");
    this.count.textContent = `${ready} / ${total} ready`;
    this.startButton.disabled = joined < 1;
    this.hint.hidden = ready >= total && total > 0;
  }

  /** Update the roster + counts. `total` is the configured player count. */
  setPlayers(players: LobbyPlayer[], total: number): void {
    const rows = lobbySlots(total, players);
    const joined = players.length;
    const ready = players.filter((player) => player.ready).length;
    this.render(rows, total, joined, ready);
  }

  /** Show the popup. No-op before the QR is ready. */
  open(): void {
    this.root.hidden = !this.hasQr;
  }

  /** Hide the popup (the race has started). */
  close(): void {
    this.root.hidden = true;
  }
}

/** Minimal HTML escaping for player-supplied names inserted into the roster. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
