/**
 * AUTO: Clash — Driving Lab
 *
 * A standalone tuning sandbox for the car's handling and the phone's tilt steering. It builds and
 * runs on its own (own dev server / build) but **imports the real code**: the car
 * (`host/src/physics/*`), its view (`host/src/render/*`), the handling-slider panel
 * (`host/src/ui/handling_tune.ts`) and the phone's tilt curve (`controller/src/motion.ts` +
 * `controller/src/tune.ts`). So any value you find here transfers 1:1 to the game.
 *
 * Controls:
 *   WASD / arrows      drive (P1 bindings; Space = handbrake, E = item)
 *   Phone mode         host a room; the real controller at <join>/?room=CODE&tune=1 drives it,
 *                      and the Lab's tilt panel pushes live tuning values to that phone
 *   R                  reset the car to the start (and the lap timer)
 *   1 / 2 / 3          apply tilt tune slot A / B / C
 *   `                  toggle the handling panel
 *
 * URL params:
 *   ?source=keyboard|phone          initial steer source (default keyboard)
 *   ?track=<id>                     load a real CONTENT_FORMAT track (e.g. `monaco`) instead of
 *                                   the flat test course; the Lab serves host/content at /content/
 *   ?relay=host:port                relay to host a room on, for Phone mode
 *   ?join=https://origin            public origin shown under the join code (e.g. a tunnel)
 *   ?room=CODE                      (informational) prefill shown on the join card
 */
import RAPIER from "@dimforge/rapier3d-compat";
import * as THREE from "three";

import { KeyboardSource } from "../../host/src/input/keyboard_source";
import { PhoneInputSource } from "../../host/src/input/phone_input_source";
import { createPlayerInput, type PlayerInput } from "../../host/src/input/player_input";
import { NetClient } from "../../host/src/net/net_client";
import type { InputMessage, PlayerJoined, PlayerLeft } from "../../host/src/net/protocol";
import { loadManifest } from "../../host/src/content/manifest";
import { applyDepthLayers, applyTextureQuality, loadTrack } from "../../host/src/content/track_loader";
import { Vehicle } from "../../host/src/physics/vehicle";
import { defaultTuning, type Vec3 } from "../../host/src/physics/vehicle_tuning";
import { ChaseCamera } from "../../host/src/render/chase_camera";
import { addEnvironment } from "../../host/src/render/environment";
import { PLAYER_COLORS, VehicleView } from "../../host/src/render/vehicle_view";
import { HandlingTunePanel } from "../../host/src/ui/handling_tune";
import { Race, type RaceCheckpoint } from "../../host/src/race/race";

import { MotionController } from "../../controller/src/motion";
import { TunePanel, loadStoredTuning } from "../../controller/src/tune";
import { TuneComparePanel } from "./compare_panel";

const FIXED = 1 / 60;
const SPAWN: Vec3 = { x: 0, y: 0.8, z: 70 };
const SPAWN_YAW = 0; // heading -Z, towards the skidpad

/** Keyboard shortcuts for the tune slots (Digit1..3 and the numeric row's aliases). */
const SLOT_KEYS: Record<string, number> = {
  Digit1: 0,
  Digit2: 1,
  Digit3: 2,
  Numpad1: 0,
  Numpad2: 1,
  Numpad3: 2,
};

/** True when a form control has focus, so a slot shortcut must not swallow the key. */
function isTypingTarget(element: Element | null): boolean {
  return (
    element instanceof HTMLInputElement ||
    element instanceof HTMLSelectElement ||
    element instanceof HTMLTextAreaElement
  );
}

type SteerSource = "keyboard" | "phone";

function el<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (element === null) {
    throw new Error(`driving-lab: missing #${id}`);
  }
  return element as T;
}

function param(name: string): string | null {
  return new URLSearchParams(location.search).get(name);
}

/** True when this page is only reachable from the machine running the Lab. */
function isLoopbackHost(): boolean {
  const host = location.hostname;
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
}

async function main(): Promise<void> {
  await RAPIER.init();

  const canvas = el<HTMLCanvasElement>("game");
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);

  const scene = new THREE.Scene();
  addEnvironment(scene, renderer, "medium", "day");

  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = FIXED;

  // Course: the flat test course by default, or a real CONTENT_FORMAT track via `?track=<id>`
  // (e.g. `?track=monaco` for the tightest circuit — the best test of steering/turn-in). The Lab
  // dev server maps `/content/*` to `host/content/`, so the game's own `loadTrack` runs unchanged;
  // the car starts on the track's first grid slot.
  const manifest = await loadManifest();
  const trackId = param("track") ?? "";
  let spawn: Vec3 = { ...SPAWN };
  let spawnYaw = SPAWN_YAW;
  let courseName = "Flat test course";
  let checkpoints: RaceCheckpoint[] = [];
  if (trackId !== "") {
    const entry = manifest.find((track) => track.id === trackId);
    const track = await loadTrack(trackId, entry?.path ?? trackId);
    scene.add(track.scene);
    track.addColliders(world);
    const first = track.spawnPoints[0];
    if (first !== undefined) {
      spawn = { ...first.position };
      spawnYaw = (first.yawDeg * Math.PI) / 180;
    }
    courseName = track.name;
    // The track's own gates drive the lap timer (CONTENT_FORMAT §4); a flat course has none.
    checkpoints = track.checkpoints.map((checkpoint) => ({
      position: { ...checkpoint.position },
      width: checkpoint.width,
    }));
  } else {
    buildCourse(scene, world);
  }
  applyDepthLayers(scene);
  applyTextureQuality(scene, renderer.capabilities.getMaxAnisotropy());
  el("course-name").textContent = courseName;

  // Course picker: the flat course plus every track in the manifest. Switching reloads with
  // `?track=<id>` (tuning values live in localStorage, so they survive the reload).
  const courseSelect = el<HTMLSelectElement>("course");
  courseSelect.add(new Option("Flat test course", ""));
  for (const track of manifest) {
    courseSelect.add(new Option(track.name, track.id));
  }
  courseSelect.value = trackId;
  courseSelect.addEventListener("change", () => {
    const url = new URL(location.href);
    if (courseSelect.value === "") {
      url.searchParams.delete("track");
    } else {
      url.searchParams.set("track", courseSelect.value);
    }
    location.href = url.toString();
  });

  // One shared tuning object: the handling panel mutates it live and the car reads it each step.
  const tuning = defaultTuning();
  const vehicle = new Vehicle(world, tuning, spawn, spawnYaw);
  const view = new VehicleView(vehicle, tuning, PLAYER_COLORS[0]);
  view.addTo(scene);

  const camera = new ChaseCamera({ distance: 8.5, height: 3, baseFov: 70, speedFov: 8 });
  camera.camera.aspect = window.innerWidth / window.innerHeight;
  camera.camera.updateProjectionMatrix();

  // --- Lap timing ----------------------------------------------------------
  // A one-car Race over the track's own gates. 99 laps so the Lab never "finishes": it just keeps
  // timing, which is what makes a tune change measurable on the clock.
  const makeRace = (): Race | null =>
    checkpoints.length < 2
      ? null
      : new Race({ checkpoints, lapCount: 99, playerCount: 1, countdownSeconds: 0 });
  let race = makeRace();
  let lapStartAt = 0;
  let lastLapSeen: number | null = null;
  const raceSnapshot = [{ position: { x: 0, y: 0, z: 0 } }];

  // --- Input sources -------------------------------------------------------
  const keys = new KeyboardSource("wasd");
  const phone = new PhoneInputSource();
  const input = createPlayerInput();

  // The phone tilt curve. The Lab owns a `MotionController` so the tilt panel can read/write its
  // knobs; changes are pushed live to the connected phone (see `sendTilt`). The panel persists to
  // `localStorage`, so restore that copy first — a course switch reloads the page.
  const motion = new MotionController();
  motion.setTuning(loadStoredTuning());

  let source: SteerSource = "keyboard";
  if (param("source") === "phone") {
    source = "phone";
  }

  // --- Slider panels -------------------------------------------------------
  const handling = new HandlingTunePanel(tuning, defaultTuning());
  const tilt = new TunePanel(motion);
  handling.toggle(); // open both by default for quick tuning
  tilt.toggle();

  // --- Network (Phone mode) ------------------------------------------------
  const relayParam = param("relay");
  const joinParam = param("join");
  // Only an http(s) origin is shown to the phone: the value goes straight into the join card.
  const validatedJoin = ((): string => {
    if (joinParam === null || joinParam === "") {
      return "";
    }
    try {
      const parsed = new URL(joinParam);
      return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.origin : "";
    } catch {
      return "";
    }
  })();
  const networking = relayParam !== null || param("phone") === "1";
  const joinCard = el("join-card");
  const joinLink = el("join-link");
  const joinCode = el("join-code");
  const joinStatus = el("join-status");
  const joinCopy = el<HTMLButtonElement>("join-copy");
  const relayEndpoint = relayUrl(relayParam);
  let phoneConnected = false;
  let activePlayerId: string | null = null;
  let net: NetClient | null = null;

  joinCopy.addEventListener("click", () => {
    void navigator.clipboard?.writeText(joinCode.textContent ?? "").catch(() => {});
    joinCopy.textContent = "Copied";
    window.setTimeout(() => (joinCopy.textContent = "Copy code"), 1000);
  });

  /** Phone mode without a relay can never receive input; say what to run instead of doing nothing. */
  const showPhoneNeedsRelay = (): void => {
    joinCard.hidden = false;
    joinCode.textContent = "·····";
    joinLink.textContent = "";
    joinCopy.hidden = true;
    joinStatus.textContent =
      "Phone mode needs the relay — start scripts/serve.sh --tunnel, then reopen this page with ?relay=localhost:8443&join=https://<tunnel origin>";
  };

  if (networking) {
    // Show the card before the relay answers. It used to appear only on `room_created`, so a
    // rejected or absent relay left the user with no room code and no error at all.
    joinCard.hidden = false;
    joinCode.textContent = "·····";
    joinLink.textContent = relayEndpoint;
    joinCopy.hidden = true;
    joinStatus.textContent = `relay: connecting to ${relayEndpoint}…`;
    net = new NetClient();
    net.events.on("state", (state) => {
      const text = String(state);
      if (text === "reconnect failed") {
        joinStatus.textContent = `relay: cannot reach ${relayEndpoint} — is scripts/serve.sh running, and does it allow this Lab origin (ALLOWED_ORIGINS)?`;
      } else if (text === "connecting") {
        joinStatus.textContent = `relay: connecting to ${relayEndpoint}…`;
      } else {
        joinStatus.textContent = `relay: ${text}`;
      }
    });
    net.events.on("room_created", (code) => {
      const origin = validatedJoin !== "" ? validatedJoin : location.origin;
      joinCode.textContent = String(code);
      joinLink.textContent = origin;
      joinCopy.hidden = false;
      joinCard.hidden = false;
      joinStatus.textContent =
        validatedJoin === "" && isLoopbackHost()
          ? `Open ${origin} on your phone — but this page is only reachable here. Add &join=<public origin> (the tunnel origin) first.`
          : `Open ${origin} on your phone and type this code.`;
    });
    net.events.on("player_joined", (message) => {
      const joined = message as PlayerJoined;
      activePlayerId = joined.playerId;
      phoneConnected = true;
      phone.reset();
      sendTilt(true); // push the current tilt values to the phone immediately
      joinStatus.textContent = `${joined.name || "Player"} connected — tilt values are live.`;
    });
    net.events.on("player_left", (message) => {
      const left = message as PlayerLeft;
      if (left.playerId === activePlayerId) {
        activePlayerId = null;
        phoneConnected = false;
        joinStatus.textContent = "Phone disconnected.";
      }
    });
    net.events.on("input", (message) => {
      const m = message as InputMessage;
      if (m.playerId === activePlayerId) {
        phone.setFromMessage(m as unknown as Record<string, unknown>);
      }
    });
    net.events.on("error", (message) => {
      const error = message as { code: string; message: string };
      joinStatus.textContent = `${error.code}: ${error.message}`;
    });
    net.hostRoom(relayUrl(relayParam));
  } else if (source === "phone") {
    showPhoneNeedsRelay();
  }

  // --- Tuning aids: slots, lap times, steering trace ------------------------
  const compare = new TuneComparePanel(motion, {
    courseKey: trackId === "" ? "flat" : trackId,
    onChange: () => {
      tilt.refresh();
      sendTilt(true); // a slot click is deliberate: push immediately, past the drag throttle
    },
  });

  // --- Control bar ---------------------------------------------------------
  const sourceButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>("#sources button")
  );
  const paintSources = (): void => {
    for (const button of sourceButtons) {
      button.classList.toggle("active", button.dataset.source === source);
    }
  };
  paintSources();
  for (const button of sourceButtons) {
    button.addEventListener("click", () => {
      const next = button.dataset.source;
      if (next === "keyboard" || next === "phone") {
        source = next;
        paintSources();
        if (next === "phone" && net === null) {
          showPhoneNeedsRelay();
        } else if (next === "keyboard" && net === null) {
          joinCard.hidden = true;
        }
      }
    });
  }
  el<HTMLButtonElement>("toggle-handling").addEventListener("click", () => handling.toggle());
  el<HTMLButtonElement>("toggle-tilt").addEventListener("click", () => tilt.toggle());
  el<HTMLButtonElement>("reset").addEventListener("click", () => reset());

  window.addEventListener("keydown", (event) => {
    if (event.code === "KeyR") {
      reset();
      return;
    }
    // 1/2/3 flip tune slots while driving — the fastest way to A/B a setting. Ignore the keys
    // while a control has focus so they still type into the feedback box.
    const slot = SLOT_KEYS[event.code];
    if (slot !== undefined && !isTypingTarget(document.activeElement)) {
      compare.applySlot(slot);
    }
  });
  window.addEventListener("resize", () => {
    renderer.setSize(window.innerWidth, window.innerHeight);
    camera.camera.aspect = window.innerWidth / window.innerHeight;
    camera.camera.updateProjectionMatrix();
  });

  function reset(): void {
    vehicle.placeAt(spawn, spawnYaw);
    race = makeRace();
    lapStartAt = 0;
    lastLapSeen = null;
    compare.resetLap();
  }

  function readInput(dt: number): PlayerInput {
    if (source === "phone" && phoneConnected) {
      phone.update(input, dt);
      return input;
    }
    keys.update(input, dt);
    return input;
  }

  // --- Live tilt push (Lab -> phone) ---------------------------------------
  // The tilt panel mutates `motion`; when those values change we send a `tilt` event so the
  // connected phone's tilt curve updates instantly (no need to open its own tune panel).
  let lastTiltSent = "";
  let lastTiltSentAt = 0;
  function sendTilt(force = false): void {
    if (net === null || activePlayerId === null) {
      return;
    }
    const tuning = motion.getTuning();
    const serialized = JSON.stringify(tuning);
    if (!force && serialized === lastTiltSent) {
      return;
    }
    const now = performance.now();
    // Throttle: a slider drag fires many changes; stay well under the relay's 120 msg/s cap.
    if (!force && now - lastTiltSentAt < 100) {
      return;
    }
    lastTiltSent = serialized;
    lastTiltSentAt = now;
    net.sendEvent(activePlayerId, "tilt", { tuning });
  }

  // --- Loop ----------------------------------------------------------------
  const telemetry = el("telemetry");
  let accumulator = 0;
  let last = performance.now();

  function frame(now: number): void {
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    accumulator += dt;
    let steps = 0;
    while (accumulator >= FIXED && steps < 5) {
      readInput(FIXED);
      vehicle.update(FIXED, input);
      world.step();
      if (race !== null) {
        const position = vehicle.position();
        raceSnapshot[0].position.x = position.x;
        raceSnapshot[0].position.y = position.y;
        raceSnapshot[0].position.z = position.z;
        race.update(FIXED, raceSnapshot);
      }
      accumulator -= FIXED;
      steps += 1;
    }
    // Same backlog guard as the host: a long stall must not pin every frame at the step cap.
    if (accumulator > 0.25) {
      accumulator = 0.25;
    }

    view.sync();
    // Feed the phone's live steer into the tilt panel's meter (the Lab doesn't steer locally).
    motion.steer = phoneConnected ? phone.steer : 0;
    tilt.tick();
    compare.tick(input.steer, dt);
    updateLap();
    camera.update(vehicle, dt);
    renderer.render(scene, camera.camera);
    sendTilt();
    updateTelemetry();
    requestAnimationFrame(frame);
  }

  /** Current/last lap for the panel, plus the per-slot best when a lap completes. */
  function updateLap(): void {
    if (race === null) {
      compare.setLap(null);
      return;
    }
    // One car, so progress()[0] is ours. `lastLapTime` changes only on a gate-0 crossing.
    const progress = race.progress()[0];
    if (progress !== undefined) {
      const last = progress.lastLapTime;
      if (last !== null && last !== lastLapSeen) {
        lastLapSeen = last;
        lapStartAt = race.raceTime;
        compare.lapCompleted(last);
      }
      compare.setLap({ current: race.raceTime - lapStartAt, last });
    }
  }

  function updateTelemetry(): void {
    const velocity = vehicle.body.linvel();
    const speed = Math.hypot(velocity.x, velocity.z);
    const yaw = vehicle.body.angvel().y;
    const forward = vehicle.forward();
    let slip = 0;
    if (speed > 0.5) {
      const dot = (forward.x * velocity.x + forward.z * velocity.z) / speed;
      slip = (Math.acos(Math.min(1, Math.max(-1, dot))) * 180) / Math.PI;
    }
    const latG = (speed * Math.abs(yaw)) / 9.81;
    telemetry.innerHTML =
      `source  <b>${source}</b>${source === "phone" ? (phoneConnected ? " (connected)" : " (waiting)") : ""}\n` +
      `speed   <b>${vehicle.speedKmh().toFixed(0)}</b> km/h\n` +
      `yaw     <b>${yaw.toFixed(2)}</b> rad/s\n` +
      `slip    <b>${slip.toFixed(1)}</b>°\n` +
      `lat g   <b>${latG.toFixed(2)}</b>\n` +
      `steer   <b>${input.steer.toFixed(2)}</b>   throttle <b>${input.throttle.toFixed(2)}</b>   brake <b>${input.brake.toFixed(2)}</b>   hb ${input.handbrake ? "on" : "off"}\n` +
      `wheels  ${vehicle.groundedWheels()}/4 grounded`;
  }

  requestAnimationFrame(frame);
}

/** The relay `/ws` URL for hosting a room: `?relay=` if given, else same origin. */
function relayUrl(relayParam: string | null): string {
  const secure = location.protocol === "https:";
  if (relayParam !== null && relayParam !== "") {
    if (relayParam.startsWith("ws")) {
      return relayParam;
    }
    return `${secure ? "wss" : "ws"}://${relayParam}/ws`;
  }
  return `${secure ? "wss" : "ws"}://${location.host}/ws`;
}

/** A flat test course: skidpad circle, a braking straight, a cone slalom and boundary walls. */
function buildCourse(scene: THREE.Scene, world: RAPIER.World): void {
  addBox(scene, world, { x: 420, y: 1, z: 420 }, { x: 0, y: -0.5, z: 0 }, 0x3d6b34);
  scene.add(new THREE.GridHelper(400, 80, 0x5a8a4a, 0x4a7340));

  // Boundary walls keep the car in the lab.
  const wall = 0x8a8f98;
  addBox(scene, world, { x: 420, y: 3, z: 1 }, { x: 0, y: 1.5, z: -160 }, wall);
  addBox(scene, world, { x: 420, y: 3, z: 1 }, { x: 0, y: 1.5, z: 160 }, wall);
  addBox(scene, world, { x: 1, y: 3, z: 420 }, { x: -160, y: 1.5, z: 0 }, wall);
  addBox(scene, world, { x: 1, y: 3, z: 420 }, { x: 160, y: 1.5, z: 0 }, wall);

  // Skidpad: a painted ring to hold a steady-state circle (radius 30, centred at the origin).
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(29, 31, 96),
    new THREE.MeshBasicMaterial({ color: 0xf2f5f8, transparent: true, opacity: 0.85 })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(0, 0.02, 0);
  scene.add(ring);

  // Braking straight: a painted strip along Z (the spawn sits on it, pointing -Z).
  const straight = new THREE.Mesh(
    new THREE.PlaneGeometry(9, 220),
    new THREE.MeshBasicMaterial({ color: 0x2c343d, transparent: true, opacity: 0.9 })
  );
  straight.rotation.x = -Math.PI / 2;
  straight.position.set(0, 0.02, 60);
  scene.add(straight);

  // Cone slalom: weave through cones along the line z = -70.
  const coneGeometry = new THREE.ConeGeometry(0.4, 0.8, 14);
  const coneMaterial = new THREE.MeshStandardMaterial({ color: 0xff7518, roughness: 0.8 });
  for (let i = -3; i <= 3; i += 1) {
    const x = i * 12;
    const cone = new THREE.Mesh(coneGeometry, coneMaterial);
    cone.position.set(x, 0.4, -70);
    scene.add(cone);
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(x, 0.25, -70));
    world.createCollider(RAPIER.ColliderDesc.cylinder(0.25, 0.35), body);
  }
}

function addBox(
  scene: THREE.Scene,
  world: RAPIER.World,
  size: Vec3,
  center: Vec3,
  color: number
): void {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(size.x, size.y, size.z),
    new THREE.MeshStandardMaterial({ color, roughness: 0.95 })
  );
  mesh.position.set(center.x, center.y, center.z);
  scene.add(mesh);
  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.fixed().setTranslation(center.x, center.y, center.z)
  );
  world.createCollider(RAPIER.ColliderDesc.cuboid(size.x / 2, size.y / 2, size.z / 2), body);
}

main().catch((error: unknown) => {
  console.error(error);
  document.body.insertAdjacentHTML(
    "beforeend",
    `<pre style="position:fixed;inset:12px;z-index:99;color:#ff8f8f;background:#0b0e13;padding:12px;overflow:auto">${String(
      error
    )}</pre>`
  );
});
