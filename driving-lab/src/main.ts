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
 *   Analog mode        mouse X = tilt (feeds the real phone curve)
 *   Phone mode         host a room; the real controller at <join>/?room=CODE&tune=1 drives it
 *   R                  reset the car to the start
 *   `                  toggle the handling panel
 *
 * URL params:
 *   ?source=keyboard|analog|phone   initial steer source (default keyboard)
 *   ?relay=host:port                relay to host a room on, for Phone mode
 *   ?join=https://origin            public origin for the join QR (e.g. a Cloudflare tunnel)
 *   ?room=CODE                      (informational) prefill shown on the join card
 */
import RAPIER from "@dimforge/rapier3d-compat";
import * as THREE from "three";

import { KeyboardSource } from "../../host/src/input/keyboard_source";
import { PhoneInputSource } from "../../host/src/input/phone_input_source";
import { createPlayerInput, type PlayerInput } from "../../host/src/input/player_input";
import { NetClient } from "../../host/src/net/net_client";
import type { InputMessage, PlayerJoined, PlayerLeft } from "../../host/src/net/protocol";
import { Vehicle } from "../../host/src/physics/vehicle";
import { defaultTuning, type Vec3 } from "../../host/src/physics/vehicle_tuning";
import { ChaseCamera } from "../../host/src/render/chase_camera";
import { addEnvironment } from "../../host/src/render/environment";
import { PLAYER_COLORS, VehicleView } from "../../host/src/render/vehicle_view";
import { HandlingTunePanel } from "../../host/src/ui/handling_tune";
import { drawQr } from "../../host/src/ui/qr";

import { MotionController } from "../../controller/src/motion";
import { TunePanel } from "../../controller/src/tune";

const FIXED = 1 / 60;
const SPAWN: Vec3 = { x: 0, y: 0.8, z: 70 };
const SPAWN_YAW = 0; // heading -Z, towards the skidpad

type SteerSource = "keyboard" | "analog" | "phone";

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

  buildCourse(scene, world);

  // One shared tuning object: the handling panel mutates it live and the car reads it each step.
  const tuning = defaultTuning();
  const vehicle = new Vehicle(world, tuning, SPAWN, SPAWN_YAW);
  const view = new VehicleView(vehicle, tuning, PLAYER_COLORS[0]);
  view.addTo(scene);

  const camera = new ChaseCamera({ distance: 8.5, height: 3, baseFov: 70, speedFov: 8 });
  camera.camera.aspect = window.innerWidth / window.innerHeight;
  camera.camera.updateProjectionMatrix();

  // --- Input sources -------------------------------------------------------
  const keys = new KeyboardSource("wasd");
  const phone = new PhoneInputSource();
  const input = createPlayerInput();

  // The phone tilt curve, driven from the mouse in Analog mode (through the real mapping).
  const motion = new MotionController();
  motion.available = true;
  motion.setOrientation(0, 0);
  motion.calibrate();
  let pointerFrac = 0.5; // 0 = left edge, 1 = right edge

  let source: SteerSource = "keyboard";
  const requested = param("source");
  if (requested === "analog" || requested === "phone") {
    source = requested;
  }

  // --- Slider panels -------------------------------------------------------
  const handling = new HandlingTunePanel(tuning, defaultTuning());
  const tilt = new TunePanel(motion);
  handling.toggle(); // open both by default for quick tuning
  tilt.toggle();

  // --- Network (Phone mode) ------------------------------------------------
  const relayParam = param("relay");
  const joinParam = param("join");
  const networking = relayParam !== null || param("phone") === "1";
  const joinCard = el("join-card");
  const joinLink = el("join-link");
  const joinCode = el("join-code");
  const joinStatus = el("join-status");
  let phoneConnected = false;
  let activePlayerId: string | null = null;

  if (networking) {
    const net = new NetClient();
    net.events.on("state", (state) => {
      joinStatus.textContent = `relay: ${String(state)}`;
    });
    net.events.on("room_created", (code) => {
      const origin = joinParam !== null && joinParam !== "" ? joinParam : location.origin;
      const url = `${origin}/?room=${String(code)}&tune=1`;
      joinCode.textContent = String(code);
      joinLink.textContent = url;
      drawQr(el<HTMLCanvasElement>("join-qr"), url, 5);
      joinCard.hidden = false;
      joinStatus.textContent = "Scan to drive from your phone.";
    });
    net.events.on("player_joined", (message) => {
      const joined = message as PlayerJoined;
      activePlayerId = joined.playerId;
      phoneConnected = true;
      phone.reset();
      joinStatus.textContent = `${joined.name || "Player"} connected — set source to Phone.`;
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
  }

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
      if (next === "keyboard" || next === "analog" || next === "phone") {
        source = next;
        paintSources();
      }
    });
  }
  el<HTMLButtonElement>("toggle-handling").addEventListener("click", () => handling.toggle());
  el<HTMLButtonElement>("toggle-tilt").addEventListener("click", () => tilt.toggle());
  el<HTMLButtonElement>("reset").addEventListener("click", () => reset());

  window.addEventListener("pointermove", (event) => {
    pointerFrac = Math.min(1, Math.max(0, event.clientX / window.innerWidth));
  });
  window.addEventListener("keydown", (event) => {
    if (event.code === "KeyR") {
      reset();
    }
  });
  window.addEventListener("resize", () => {
    renderer.setSize(window.innerWidth, window.innerHeight);
    camera.camera.aspect = window.innerWidth / window.innerHeight;
    camera.camera.updateProjectionMatrix();
  });

  function reset(): void {
    vehicle.placeAt(SPAWN, SPAWN_YAW);
  }

  function readInput(dt: number): PlayerInput {
    if (source === "phone" && phoneConnected) {
      phone.update(input, dt);
      return input;
    }
    keys.update(input, dt);
    if (source === "analog") {
      motion.setOrientation((pointerFrac - 0.5) * 120, 0);
      motion.update(dt);
      input.steer = motion.steer;
    }
    return input;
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
      accumulator -= FIXED;
      steps += 1;
    }

    view.sync();
    tilt.tick();
    camera.update(vehicle, dt);
    renderer.render(scene, camera.camera);
    updateTelemetry();
    requestAnimationFrame(frame);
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
