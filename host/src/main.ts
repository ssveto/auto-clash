import RAPIER from "@dimforge/rapier3d-compat";
import * as THREE from "three";

import { configFromLocation, resolveNetworkUrl, type HostConfig } from "./config";
import { buildArena, SPAWN_POINTS } from "./content/arena";
import { loadManifest } from "./content/manifest";
import { loadTrack, applyTextureQuality, type SpawnPoint } from "./content/track_loader";
import { GamepadSource } from "./input/gamepad_source";
import { InputRouter } from "./input/input_router";
import { KeyboardSource } from "./input/keyboard_source";
import { PhoneInputSource } from "./input/phone_input_source";
import { createPlayerInput } from "./input/player_input";
import { NetClient } from "./net/net_client";
import type { InputMessage, PlayerJoined, PlayerLeft } from "./net/protocol";
import { Vehicle } from "./physics/vehicle";
import { defaultTuning } from "./physics/vehicle_tuning";
import { Race } from "./race/race";
import { ChaseCamera } from "./render/chase_camera";
import { addEnvironment } from "./render/environment";
import { gridRects, ViewportRenderer } from "./render/renderer";
import { PLAYER_COLORS, VehicleView } from "./render/vehicle_view";
import { playerState, RacingHud, type HudTrackPath } from "./ui/hud";
import { Menu } from "./ui/menu";
// Rapier's wasm init is cached: retrying after a failed start must not re-initialize it.
let rapierReady: Promise<void> | null = null;

function initRapier(): Promise<void> {
  rapierReady ??= RAPIER.init();
  return rapierReady;
}

async function startGame(config: HostConfig): Promise<void> {
  await initRapier();

  const canvas = document.getElementById("game") as HTMLCanvasElement;
  const scene = new THREE.Scene();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = 1 / config.physicsHz;

  // Renderer first: the environment builds a one-time PMREM env map from the sky.
  const renderer = new ViewportRenderer(canvas, config);
  addEnvironment(scene, renderer.renderer, config.quality, config.timeOfDay);

  let spawnPoints: SpawnPoint[] = SPAWN_POINTS.map((position) => ({ position, yawDeg: 0 }));
  let trackName = "";
  let hudTrack: HudTrackPath | undefined;
  let race: Race | null = null;
  if (config.trackId !== "") {
    const track = await loadTrack(config.trackId, config.trackPath || config.trackId);
    scene.add(track.scene);
    track.addColliders(world);
    spawnPoints = track.spawnPoints;
    trackName = track.name;
    hudTrack = track.aiPath;
    if (track.checkpoints.length >= 2) {
      race = new Race({
        checkpoints: track.checkpoints,
        lapCount: track.lapCount,
        playerCount: config.playerCount,
      });
    }
  } else {
    buildArena(scene, world);
  }

  applyTextureQuality(scene, renderer.renderer.capabilities.getMaxAnisotropy());
  const router = new InputRouter();
  const networkUrl = resolveNetworkUrl(config);
  const networkMode = networkUrl !== "";

  const phoneBySlot: PhoneInputSource[] = [];
  const phoneByPlayer = new Map<string, PhoneInputSource>();
  const vehicles: Vehicle[] = [];
  const views: VehicleView[] = [];
  const cameras: ChaseCamera[] = [];

  for (let i = 0; i < config.playerCount; i += 1) {
    let source;
    if (networkMode) {
      const phone = new PhoneInputSource();
      phoneBySlot.push(phone);
      source = phone;
    } else if (i === 0) {
      source = new KeyboardSource("wasd");
    } else if (i === 1) {
      source = new KeyboardSource("arrows");
    } else {
      source = new GamepadSource(i - 2);
    }
    router.addPlayer(source);

    const spawn = spawnPoints[i % spawnPoints.length];
    const vehicle = new Vehicle(world, defaultTuning(), spawn.position, (spawn.yawDeg * Math.PI) / 180);
    const view = new VehicleView(
      vehicle,
      defaultTuning(),
      PLAYER_COLORS[i % PLAYER_COLORS.length]
    );
    view.addTo(scene);
    vehicles.push(vehicle);
    views.push(view);
    cameras.push(
      new ChaseCamera({
        distance: config.camDistance,
        height: config.camHeight,
        baseFov: config.camFov,
        speedFov: config.camSpeedFov,
      })
    );
  }

  const hud = new RacingHud(document.body, {
    playerCount: config.playerCount,
    colors: PLAYER_COLORS,
    track: hudTrack,
  });
  if (config.debug) {
    document.body.classList.add("debug");
  }
  if (networkMode) {
    startNetwork(networkUrl, hud, phoneBySlot, phoneByPlayer);
  } else if (trackName !== "") {
    hud.setStatus(`track: ${trackName}   [WASD] P1   [ARROWS] P2`);
  } else {
    hud.setStatus("[WASD] P1   [ARROWS] P2   gamepads P3/P4");
  }

  window.addEventListener("resize", () => renderer.resize());
  renderer.resize();

  const fixed = 1 / config.physicsHz;
  const frozenInput = createPlayerInput();
  let last = performance.now();
  let accumulator = 0;
  let fps = 0;
  const size = new THREE.Vector2();
  const frameWindow: number[] = [];
  const FRAME_WINDOW = 90;

  function frame(now: number): void {
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    accumulator += dt;
    if (dt > 0) {
      const instant = 1 / dt;
      fps = fps === 0 ? instant : fps * 0.9 + instant * 0.1;
    }
    frameWindow.push(dt * 1000);
    if (frameWindow.length > FRAME_WINDOW) {
      frameWindow.shift();
    }
    const sorted = [...frameWindow].sort((a, b) => a - b);
    const frameP95Ms = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
    const frameMaxMs = sorted[sorted.length - 1] ?? 0;

    let steps = 0;
    while (accumulator >= fixed && steps < 5) {
      // Freeze the cars during the race countdown (physics still settles them on the grid).
      const frozen = race !== null && race.phase === "countdown";
      router.update(fixed);
      for (let i = 0; i < vehicles.length; i += 1) {
        vehicles[i].update(fixed, frozen ? frozenInput : router.players[i]);
      }
      world.step();
      if (race !== null) {
        race.update(
          fixed,
          vehicles.map((vehicle) => ({ position: vehicle.position() }))
        );
      }
      accumulator -= fixed;
      steps += 1;
    }

    for (const view of views) {
      view.sync();
    }

    renderer.renderer.getSize(size);
    const rects = gridRects(cameras.length, size.x, size.y, config.renderScale);
    for (let i = 0; i < cameras.length; i += 1) {
      cameras[i].camera.aspect = rects[i].width / rects[i].height;
      cameras[i].update(vehicles[i], dt);
    }
    renderer.renderViews(
      scene,
      cameras.map((chase) => chase.camera)
    );
    const stats = renderer.stats();
    hud.update(
      vehicles.map(playerState),
      {
        fps,
        frameMs: dt * 1000,
        frameP95Ms,
        frameMaxMs,
        drawCalls: stats.drawCalls,
        triangles: stats.triangles,
        colliders: world.colliders.len(),
        viewMs: stats.viewMs,
      },
      race === null
        ? undefined
        : {
            phase: race.phase,
            countdown: race.countdownRemaining,
            raceTime: race.raceTime,
            progress: race.progress().map((progress) => ({
              position: progress.position,
              lap: progress.lap,
              laps: progress.laps,
              finished: progress.finished,
              finishTime: progress.finishTime,
            })),
          }
    );

    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

function startNetwork(
  url: string,
  hud: RacingHud,
  phoneBySlot: PhoneInputSource[],
  phoneByPlayer: Map<string, PhoneInputSource>
): void {
  hud.setStatus("connecting to relay…");
  const net = new NetClient();
  net.events.on("state", (state) => hud.setStatus(`relay: ${String(state)}`));
  net.events.on("room_created", (code) => {
    hud.setStatus(`ROOM ${String(code)}   —   phones: ?room=${String(code)}`);
  });
  net.events.on("player_joined", (message) => {
    const joined = message as PlayerJoined;
    const source = phoneBySlot[joined.slot];
    if (source !== undefined) {
      phoneByPlayer.set(joined.playerId, source);
    }
  });
  net.events.on("player_left", (message) => {
    phoneByPlayer.get((message as PlayerLeft).playerId)?.reset();
  });
  net.events.on("input", (message) => {
    const input = message as InputMessage;
    phoneByPlayer.get(input.playerId)?.setFromMessage(input as unknown as Record<string, unknown>);
  });
  net.events.on("error", (message) => {
    hud.setStatus(`relay error: ${String((message as { code: string }).code)}`);
  });
  net.hostRoom(url);
}

/** Show the main menu, then boot the chosen game. `?start=1` (or a programmatic caller) skips it. */
async function main(): Promise<void> {
  const initial = configFromLocation();
  if (initial.start) {
    await startGame(initial);
    return;
  }

  const tracks = await loadManifest();
  const menu = new Menu(initial, tracks);
  const chosen = await menu.open();
  menu.setBusy(`Loading ${chosen.trackId === "" ? "arena" : chosen.trackId}…`);
  try {
    await startGame(chosen);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    menu.setError(`Could not start: ${message}`);
    return;
  }
  menu.close();
}

void main();
