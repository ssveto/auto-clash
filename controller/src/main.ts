import { TouchControls } from "./controls";
import { MotionController } from "./motion";
import { Net, type JoinedInfo } from "./net";
import { PROTOCOL_VERSION, type InputMessage, type ServerEvent } from "./protocol";
import { TunePanel, loadStoredTuning } from "./tune";

const motion = new MotionController();
const net = new Net();
let controls: TouchControls;
let tunePanel: TunePanel | undefined;

let throttle = 0;
let brake = 0;
/** Lobby "press play" flag; sent in every input frame once the player taps PLAY. */
let ready = false;
let lastFrame = performance.now();

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (element === null) {
    throw new Error(`missing element #${id}`);
  }
  return element as T;
}

function relayUrl(): string {
  const override = new URLSearchParams(location.search).get("relay");
  const secure = location.protocol === "https:";
  const host = override ?? location.host;
  return `${secure ? "wss" : "ws"}://${host}/ws`;
}

function start(): void {
  const joinScreen = byId("join");
  const driveScreen = byId("drive");
  const codeInput = byId<HTMLInputElement>("code");
  const nameInput = byId<HTMLInputElement>("name");
  const status = byId("join-status");
  const conn = byId("conn");
  const eventText = byId("event-text");

  const prefilledRoom = new URLSearchParams(location.search).get("room");
  if (prefilledRoom !== null) {
    codeInput.value = prefilledRoom.toUpperCase().slice(0, 5);
  }

  // Persisted tilt tuning (from a previous `?tune=1` session) applies before we ever move.
  motion.setTuning(loadStoredTuning());
  if (new URLSearchParams(location.search).has("tune")) {
    document.body.classList.add("tuning");
    tunePanel = new TunePanel(motion);
    byId("tune-btn").addEventListener("click", () => tunePanel?.toggle());
  }

  controls = new TouchControls(document);

  byId("connect").addEventListener("click", () => {
    const code = codeInput.value.trim().toUpperCase();
    const name = nameInput.value.trim();
    if (code.length !== 5) {
      status.textContent = "Enter the 5-character room code.";
      return;
    }
    if (name.length < 1) {
      status.textContent = "Enter a name.";
      return;
    }
    status.textContent = "Connecting…";
    joinScreen.hidden = true;
    driveScreen.hidden = false;
    net.connect(relayUrl(), code, name);
  });

  byId("play").addEventListener("click", () => {
    ready = true;
    byId("ready").hidden = true;
  });

  byId("tilt").addEventListener("click", async () => {
    const ok = await motion.requestPermission();
    byId("tilt").textContent = ok ? "Tilt on" : "Tilt denied";
    if (ok) {
      motion.calibrate();
      byId("calibrate").removeAttribute("disabled");
    }
  });

  byId("calibrate").addEventListener("click", () => {
    motion.calibrate();
    eventText.textContent = "Calibrated — hold still.";
    window.setTimeout(() => {
      if (eventText.textContent === "Calibrated — hold still.") {
        eventText.textContent = "";
      }
    }, 1200);
  });

  /** A dead or refused connection must not strand the player on the drive screen: come back to the
   *  join form (with the PLAY prompt reset) so they can retry or fix the room code. */
  const showJoinScreen = (message: string): void => {
    joinScreen.hidden = false;
    driveScreen.hidden = true;
    ready = false;
    byId("ready").hidden = false;
    status.textContent = message;
    conn.textContent = "";
  };

  net.events.on("status", (value) => {
    conn.textContent = String(value);
    if (String(value) === "reconnect failed") {
      showJoinScreen("Connection lost — enter the room code to rejoin.");
    }
  });
  net.events.on("joined", (value) => {
    const info = value as JoinedInfo;
    conn.textContent = `connected · ${info.playerId} · slot ${info.slot}`;
  });
  net.events.on("error", (value) => {
    const message = value as { code: string; message: string };
    conn.textContent = `${message.code}: ${message.message}`;
    // These will not fix themselves by retrying: send the player back to the join form.
    if (
      message.code === "room_closed" ||
      message.code === "room_full" ||
      message.code === "room_not_found" ||
      message.code === "name_invalid"
    ) {
      net.disconnect();
      showJoinScreen(`${message.message} — rejoin with the room code.`);
    }
  });
  net.events.on("event", (value) => {
    handleServerEvent(value as ServerEvent, eventText);
  });

  requestAnimationFrame(frame);
}

function handleServerEvent(event: ServerEvent, eventText: HTMLElement): void {
  switch (event.name) {
    case "vibrate":
      navigator.vibrate?.(event.ms ?? 60);
      break;
    case "status":
      eventText.textContent = event.text ?? "";
      break;
    case "finished":
      eventText.textContent =
        event.position !== undefined ? `Finished — P${event.position}` : "Finished";
      throttle = 0;
      brake = 0;
      controls.state.throttle = 0;
      controls.state.brake = 0;
      break;
    case "tilt":
      // The Driving Lab pushed live tilt-tuning values: apply them and refresh the panel.
      if (event.tuning !== undefined) {
        motion.setTuning(event.tuning);
        tunePanel?.refresh();
        eventText.textContent = "Tilt tuned from the Lab";
      }
      break;
    default:
      break;
  }
}

function frame(now: number): void {
  const dt = Math.min((now - lastFrame) / 1000, 0.05);
  lastFrame = now;

  motion.update(dt);
  tunePanel?.tick();

  const pedalFactor = Math.min(dt * 10, 1);
  throttle += (controls.state.throttle - throttle) * pedalFactor;
  brake += (controls.state.brake - brake) * pedalFactor;

  if (net.isJoined()) {
    const input: InputMessage = {
      v: PROTOCOL_VERSION,
      type: "input",
      t: Math.round(now),
      // Never emit a non-finite control value: JSON.stringify turns NaN into null, which the relay
      // rejects — and a rejected frame is resent every frame, so the car would go dead.
      steer: finite(motion.steer),
      throttle: Math.round(throttle * 1000) / 1000,
      brake: Math.round(brake * 1000) / 1000,
      handbrake: controls.state.handbrake,
      nitro: controls.state.nitro,
      use: controls.state.use,
      ready,
    };
    net.sendInput(input);
  }

  requestAnimationFrame(frame);
}

/** A finite, 3-decimal control value (0 for NaN/Infinity). */
function finite(value: number): number {
  return Number.isFinite(value) ? Math.round(value * 1000) / 1000 : 0;
}

window.addEventListener("DOMContentLoaded", start);
