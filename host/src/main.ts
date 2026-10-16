import RAPIER from "@dimforge/rapier3d-compat";
import * as THREE from "three";

import { configFromLocation, resolveNetworkUrl, type HostConfig } from "./config";
import { buildArena, SPAWN_POINTS } from "./content/arena";
import { loadManifest } from "./content/manifest";
import {
  loadTrack,
  applyTextureQuality,
  applyDepthLayers,
  type SpawnPoint,
} from "./content/track_loader";
import { GamepadSource } from "./input/gamepad_source";
import { InputRouter } from "./input/input_router";
import { KeyboardSource } from "./input/keyboard_source";
import { PhoneInputSource } from "./input/phone_input_source";
import { createPlayerInput, type PlayerInput } from "./input/player_input";
import { AiInputSource } from "./input/ai_input_source";
import { AiDriver, copAiConfig, racerAiConfig } from "./gameplay/ai_driver";
import { createGameDirector, type PlayerFrame } from "./gameplay/director";
import { draftStrength } from "./gameplay/draft";
import { hazardSpotsFromPath, Obstacles, type HazardSpawn } from "./gameplay/obstacles";
import { phoneStatusText } from "./gameplay/phone_status";
import { pickupPadsFromPath } from "./gameplay/items";
import { copPlan, type PursuitCop } from "./gameplay/pursuit";
import { NetClient } from "./net/net_client";
import type { InputMessage, PlayerJoined, PlayerLeft } from "./net/protocol";
import { Vehicle } from "./physics/vehicle";
import { defaultTuning } from "./physics/vehicle_tuning";
import { Race, type RaceCheckpoint } from "./race/race";
import { gapSeconds, TrackProjector, trackLength } from "./race/track_position";
import { ChaseCamera } from "./render/chase_camera";
import { AdaptiveScale } from "./render/adaptive_scale";
import { addEnvironment } from "./render/environment";
import { gridRects, ViewportRenderer } from "./render/renderer";
import { BUST_COLOR, EffectView, HIT_COLOR, NITRO_COLOR, PICKUP_COLOR, SHIELD_COLOR } from "./render/effects";
import { HazardView, HAZARD_FOOTPRINT } from "./render/hazard_view";
import { ItemView } from "./render/item_view";
import { PLAYER_COLORS, VehicleView } from "./render/vehicle_view";
import { playerState, RacingHud, type HudTrackPath } from "./ui/hud";
import { HandlingTunePanel } from "./ui/handling_tune";
import { Lobby, type LobbyPlayer } from "./ui/lobby";
import { Menu } from "./ui/menu";
// Rapier's wasm init is cached: retrying after a failed start must not re-initialize it.
let rapierReady: Promise<void> | null = null;

/** Police-car paint: dark, distinct from the four player colours. */
const POLICE_COLOR = 0x101a2e;

/** Police deployment spacing (m) along the path between the pooled cops. */
const COP_DEPLOY_SPACING_M = 14;
/** Upcoming corner radius (m) above which a chasing cop may boost (i.e. a straight). */
const COP_BOOST_STRAIGHT_M = 120;
/** Cop AI pace multiplier while boosting on a straight (closes the gap, never outruns the player). */
const COP_BOOST_SCALE = 1.15;
/** Lateral offset (m) a retreating cop pulls to, away from the player. */
const RETREAT_OFFSET_M = 12;

/** Network lobby roster refresh interval (ms) — the DOM rebuild is cheap, but not per-frame. */
const LOBBY_REFRESH_MS = 150;

/** Reference speed (m/s) for the HUD gap-to-leader estimate. */
const GAP_REF_SPEED_MS = 28;

/** Sample a point + heading `distance` metres *behind* `anchor` along a closed path (cop spawns). */
function pointBehind(
  points: Array<{ x: number; z: number }>,
  anchor: { x: number; z: number },
  distance: number
): { x: number; z: number; yawDeg: number } {
  const n = points.length;
  let index = 0;
  let best = Infinity;
  for (let i = 0; i < n; i += 1) {
    const d = (points[i].x - anchor.x) ** 2 + (points[i].z - anchor.z) ** 2;
    if (d < best) {
      best = d;
      index = i;
    }
  }
  let remaining = distance;
  let i = index;
  for (let guard = 0; guard < n; guard += 1) {
    const a = points[(i - 1 + n) % n];
    const b = points[i];
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    if (length >= remaining) {
      const t = length > 0 ? remaining / length : 0;
      const dx = (b.x - a.x) / (length || 1);
      const dz = (b.z - a.z) / (length || 1);
      return {
        x: b.x + (a.x - b.x) * t,
        z: b.z + (a.z - b.z) * t,
        yawDeg: (Math.atan2(-dx, -dz) * 180) / Math.PI,
      };
    }
    remaining -= length;
    i = (i - 1 + n) % n;
  }
  const fallback = points[index];
  return { x: fallback.x, z: fallback.z, yawDeg: 0 };
}

/** Heat as a HUD label ("HEAT 60%"), or null when negligible. */
function heatLabel(heat: number): string | null {
  return heat > 0.02 ? `HEAT ${Math.round(heat * 100)}%` : null;
}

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

  // Network mode is decided here so the race can start in the `waiting` lobby phase.
  const networkUrl = resolveNetworkUrl(config);
  const networkMode = networkUrl !== "";

  let spawnPoints: SpawnPoint[] = SPAWN_POINTS.map((position) => ({ position, yawDeg: 0 }));
  let trackName = "";
  let hudTrack: HudTrackPath | undefined;
  let checkpoints: RaceCheckpoint[] = [];
  let lapCount = 1;
  if (config.trackId !== "") {
    const track = await loadTrack(config.trackId, config.trackPath || config.trackId);
    scene.add(track.scene);
    track.addColliders(world);
    // A sidecar with no usable spawn points would leave the grid without a pose; keep the
    // arena spawns rather than indexing an empty array.
    if (track.spawnPoints.length > 0) {
      spawnPoints = track.spawnPoints;
    }
    trackName = track.name;
    hudTrack = track.aiPath;
    checkpoints = track.checkpoints;
    lapCount = track.lapCount;
  } else {
    buildArena(scene, world);
  }

  // Coherence-aware projection for the sim loop (D135): cars move along the centreline, so a
  // windowed search around the previous index replaces a full O(n) centreline scan per car per
  // step — and the arc length is computed here once instead of every frame.
  const projector =
    hudTrack !== undefined && hudTrack.points.length >= 2
      ? new TrackProjector(hudTrack.points, hudTrack.closed)
      : null;

  // Grid: human players (keyboard/gamepad or phone slots) + AI rivals filling the leftover slots.
  // The grid holds 4 cars; AI needs a centreline to follow, so it is dropped on the bare arena.
  const humanCount = config.playerCount;
  const canHaveAi = hudTrack !== undefined && hudTrack.points.length >= 2;
  const aiCount = canHaveAi ? Math.max(0, Math.min(config.aiRivals, 4 - humanCount)) : 0;
  const totalCars = humanCount + aiCount;

  let race: Race | null = null;
  if (checkpoints.length >= 2) {
    race = new Race({
      checkpoints,
      lapCount,
      playerCount: totalCars,
      // Network lobby: with more than one car, hold the countdown until every phone is ready.
      waitingForPlayers: networkMode && totalCars > 1,
    });
  }

  const pickupPads =
    config.gameMode === "combat" && hudTrack !== undefined ? pickupPadsFromPath(hudTrack, 12) : [];
  const director = createGameDirector(config.gameMode, race, {
    pickupPads,
    playerCount: totalCars,
  });
  const itemView =
    director.items !== null
      ? new ItemView(scene, director.items.pads.length, totalCars)
      : null;
  const effects = new EffectView(scene);

  // Random hazards: a construction site (barricade + cones + beacon) per spot, placed along the
  // centreline and revealed ahead of the pack. Seeded so every player sees the same field. The
  // ground height comes from the centreline (the spawn points sit at the car's start height).
  const obstacles =
    config.hazards && hudTrack !== undefined && hudTrack.points.length >= 2
      ? new Obstacles(
          hazardSpotsFromPath(hudTrack, 90, 0x51ce),
          projector?.length ?? trackLength(hudTrack.points, hudTrack.closed)
        )
      : null;
  const hazardView =
    obstacles !== null ? new HazardView(scene, obstacles.list.length) : null;
  const addHazardBody = (spawn: HazardSpawn): void => {
    // One box over the whole site (barricade + cone triangle), matching `HAZARD_FOOTPRINT`.
    const q = { x: 0, y: Math.sin(spawn.yaw / 2), z: 0, w: Math.cos(spawn.yaw / 2) };
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed()
        .setTranslation(spawn.x, spawn.y, spawn.z)
        .setRotation(q)
    );
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(
        HAZARD_FOOTPRINT.halfWidth,
        HAZARD_FOOTPRINT.halfHeight,
        HAZARD_FOOTPRINT.halfDepth
      ).setTranslation(0, HAZARD_FOOTPRINT.halfHeight, -0.05),
      body
    );
  };

  applyDepthLayers(scene);
  applyTextureQuality(scene, renderer.renderer.capabilities.getMaxAnisotropy());
  const router = new InputRouter();

  // One shared tuning object for every car: the `?tune=1` panel mutates it live (D131).
  const tuning = defaultTuning();

  const phoneBySlot: PhoneInputSource[] = [];
  const phoneByPlayer = new Map<string, PhoneInputSource>();
  const vehicles: Vehicle[] = [];
  const views: VehicleView[] = [];
  const cameras: ChaseCamera[] = [];

  for (let i = 0; i < humanCount; i += 1) {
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
    const vehicle = new Vehicle(world, tuning, spawn.position, (spawn.yawDeg * Math.PI) / 180);
    const view = new VehicleView(
      vehicle,
      tuning,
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

  // AI rival racers fill the leftover grid slots. They get no camera — only humans get a viewport —
  // but they are ordinary race entries (scored by checkpoints) drawn on every minimap.
  const aiRacers: Array<{ vehicle: Vehicle; source: AiInputSource; input: PlayerInput }> = [];
  if (aiCount > 0 && hudTrack !== undefined) {
    const path = hudTrack.points;
    for (let i = 0; i < aiCount; i += 1) {
      const slot = humanCount + i;
      const spawn = spawnPoints[slot % spawnPoints.length];
      const vehicle = new Vehicle(world, tuning, spawn.position, (spawn.yawDeg * Math.PI) / 180);
      const view = new VehicleView(
        vehicle,
        tuning,
        PLAYER_COLORS[slot % PLAYER_COLORS.length]
      );
      view.addTo(scene);
      vehicles.push(vehicle);
      views.push(view);
      aiRacers.push({
        vehicle,
        source: new AiInputSource(new AiDriver(path, { ...racerAiConfig(), closed: hudTrack.closed })),
        input: createPlayerInput(),
      });
    }
  }

  // Pursuit-mode police **pool**: cops are created disabled + hidden and only driven once the
  // state machine deploys them behind a speeding player; they are re-parked on despawn (D124).
  const cops: Vehicle[] = [];
  const copViews: VehicleView[] = [];
  const copSources: AiInputSource[] = [];
  const copInputs: PlayerInput[] = [];
  const copDrivers: AiDriver[] = [];
  if (director.pursuit !== null && hudTrack !== undefined && hudTrack.points.length >= 2) {
    const path = hudTrack.points;
    const baseY = spawnPoints[0]?.position.y ?? 0;
    const anchor = spawnPoints[0]?.position ?? { x: 0, y: 0, z: 0 };
    const copCount = director.pursuit.config.copCount;
    for (let i = 0; i < copCount; i += 1) {
      const cop = new Vehicle(
        world,
        tuning,
        { x: anchor.x, y: baseY + 0.5, z: anchor.z },
        0
      );
      const view = new VehicleView(cop, tuning, POLICE_COLOR, { siren: true });
      view.addTo(scene);
      view.setVisible(false);
      cop.setEnabled(false);
      cops.push(cop);
      copViews.push(view);
      const driver = new AiDriver(path, { ...copAiConfig(), closed: hudTrack.closed });
      copDrivers.push(driver);
      copSources.push(new AiInputSource(driver));
      copInputs.push(createPlayerInput());
    }
  }

  const hud = new RacingHud(document.body, {
    playerCount: totalCars,
    panelCount: humanCount,
    colors: PLAYER_COLORS,
    track: hudTrack,
    mode: config.gameMode,
  });
  if (config.debug) {
    document.body.classList.add("debug");
  }
  if (config.tune) {
    // Live handling sliders (`?tune=1`). Mutates the shared `tuning` object every physics step reads.
    new HandlingTunePanel(tuning, defaultTuning());
  }
  const playerIdBySlot: Array<string | undefined> = [];
  const playerNameBySlot: Array<string | undefined> = [];
  const lobby = networkMode ? new Lobby(document.body) : null;
  lobby?.onStart(() => {
    // Host fallback: start even if a phone can't make it or hasn't readied up.
    race?.begin();
  });
  const net = networkMode
    ? startNetwork(
        networkUrl,
        hud,
        lobby,
        phoneBySlot,
        phoneByPlayer,
        playerIdBySlot,
        playerNameBySlot,
        config.joinOrigin
      )
    : null;
  if (!networkMode) {
    hud.setStatus(
      trackName !== ""
        ? `${config.gameMode} · ${trackName}   [WASD] P1   [ARROWS] P2`
        : `${config.gameMode} · arena   [WASD] P1   [ARROWS] P2   gamepads P3/P4`
    );
  }

  window.addEventListener("resize", () => renderer.resize());
  renderer.resize();

  const fixed = 1 / config.physicsHz;
  const frozenInput = createPlayerInput();
  // Phone status/finish events are sent on change only (never per frame).
  const lastPhoneStatus: string[] = new Array(humanCount).fill("");
  const finishSent: boolean[] = new Array(humanCount).fill(false);
  let lastLobbyUpdate = 0;
  /** Number of configured phone slots that have pressed PLAY (lobby readiness). */
  const readyPlayerCount = (): number => {
    let count = 0;
    for (let i = 0; i < humanCount; i += 1) {
      if (phoneBySlot[i]?.isReady() === true) count += 1;
    }
    return count;
  };
  // Adaptive render scale: trims resolution to hold 60 fps on a weak machine, restores it with
  // headroom. It never exceeds the requested `renderScale`.
  const adaptive = config.adaptive ? new AdaptiveScale(config.renderScale) : null;
  let renderScale = config.renderScale;
  let last = performance.now();
  let accumulator = 0;
  let fps = 0;
  const size = new THREE.Vector2();
  const frameWindow: number[] = [];
  const FRAME_WINDOW = 90;

  // Pools reused by every physics step (the car set is fixed for the race, so allocate once).
  // The AI/cop input sources only read these snapshot objects — they never retain them.
  const carSnapshots = vehicles.map(() => ({ x: 0, z: 0, forwardX: 0, forwardZ: 0, speedMs: 0 }));
  const obstaclesFor = carSnapshots.map((_, i) => carSnapshots.filter((__, j) => j !== i));
  const playerPositions = vehicles.map(() => ({ x: 0, y: 0, z: 0 }));
  const playerForwards = vehicles.map(() => ({ x: 0, y: 0, z: -1 }));
  const draftCars = vehicles.map(() => ({ x: 0, z: 0, forwardX: 0, forwardZ: 0 }));
  const draftSpeeds = new Array<number>(vehicles.length).fill(0);
  /** Last projected centreline segment per car; seeds the windowed projection (D135). */
  const trackHints = new Array<number>(vehicles.length).fill(-1);
  /** Pooled director inputs (the mode layer runs every physics step). */
  const frames: PlayerFrame[] = vehicles.map(() => ({
    position: { x: 0, y: 0, z: 0 },
    forward: { x: 0, y: 0, z: -1 },
    speedKph: 0,
    use: false,
  }));
  const copPositions: PursuitCop[] = cops.map(() => ({ x: 0, z: 0 }));

  function frame(now: number): void {
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    accumulator += dt;
    if (dt > 0) {
      const instant = 1 / dt;
      fps = fps === 0 ? instant : fps * 0.9 + instant * 0.1;
    }
    if (adaptive !== null) {
      renderScale = adaptive.update(dt * 1000);
    }
    // Exposed for the headless bench (it reads `window.__renderScale` to confirm adaptive behaviour).
    (window as unknown as { __renderScale?: number }).__renderScale = renderScale;
    frameWindow.push(dt * 1000);
    if (frameWindow.length > FRAME_WINDOW) {
      frameWindow.shift();
    }
    const sorted = [...frameWindow].sort((a, b) => a - b);
    const frameP95Ms = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
    const frameMaxMs = sorted[sorted.length - 1] ?? 0;

    let steps = 0;
    const simStart = performance.now();
    while (accumulator >= fixed && steps < 5) {
      // Lobby: leave the waiting phase once every configured phone has pressed PLAY.
      if (race !== null && race.phase === "waiting" && readyPlayerCount() >= humanCount) {
        race.begin();
      }
      // Freeze the cars during the countdown/lobby, and a busted car in Pursuit (physics settles).
      const frozen = race !== null && (race.phase === "countdown" || race.phase === "waiting");
      router.update(fixed);

      // Snapshot every car (position + heading + speed) once: drives the AI, cops and drafting.
      // The arrays are pooled (allocated once, above) — this runs for every physics step.
      for (let i = 0; i < vehicles.length; i += 1) {
        const vehicle = vehicles[i];
        const position = vehicle.position();
        const forward = vehicle.forward();
        playerPositions[i].x = position.x;
        playerPositions[i].y = position.y;
        playerPositions[i].z = position.z;
        playerForwards[i].x = forward.x;
        playerForwards[i].y = forward.y;
        playerForwards[i].z = forward.z;
        const snapshot = carSnapshots[i];
        snapshot.x = position.x;
        snapshot.z = position.z;
        snapshot.forwardX = forward.x;
        snapshot.forwardZ = forward.z;
        snapshot.speedMs = vehicle.speedMs();
      }

      // AI rivals: hand each its own state plus the other cars to avoid, then drive.
      for (let r = 0; r < aiRacers.length; r += 1) {
        const racer = aiRacers[r];
        const slot = humanCount + r;
        racer.source.setCar(carSnapshots[slot]);
        racer.source.setObstacles(obstaclesFor[slot]);
        racer.source.update(racer.input, fixed);
      }
      const inputs = vehicles.map((_, i) =>
        i < humanCount ? router.players[i] : aiRacers[i - humanCount].input
      );

      // Police: only deployed (chasing / caught / retreating) cops are driven. The state machine
      // decides when to deploy, when to catch and when to recycle them into the pool (D124).
      const pursuit = director.pursuit;
      for (let c = 0; c < cops.length; c += 1) {
        if (pursuit === null) break;
        const state = pursuit.stateOf(c);
        if (state === "idle") {
          continue;
        }
        const cop = cops[c];
        const position = cop.position();
        const forward = cop.forward();
        const copCar = {
          x: position.x,
          z: position.z,
          forwardX: forward.x,
          forwardZ: forward.z,
          speedMs: cop.speedMs(),
        };
        copSources[c].setCar(copCar);
        const plan = copPlan(position, carSnapshots, state, pursuit.targetOf(c), {
          retreatOffsetM: RETREAT_OFFSET_M,
        });
        copSources[c].setTarget(plan.target);
        // A retreating cop can report no target (-1), so the "other cars" array may be absent.
        copSources[c].setObstacles(obstaclesFor[plan.player] ?? []);
        const retreat = plan.patrol;
        copViews[c].setHazard(retreat);
        copSources[c].setSpeedScale(retreat ? pursuit.config.retreatSpeedScale : 1);
        // Boost only when far and on a straight: closes the gap, but never close, where the cop is
        // pinned to the player's 140 km/h cap.
        if (
          !retreat &&
          plan.distance > pursuit.config.catchupRangeM &&
          copDrivers[c].upcomingRadius(copCar) > COP_BOOST_STRAIGHT_M
        ) {
          cop.applyBoost(0.25);
          copSources[c].setSpeedScale(COP_BOOST_SCALE);
        }
        copSources[c].update(copInputs[c], fixed);
        cop.update(fixed, frozen ? frozenInput : copInputs[c]);
      }

      // Slipstream: a car tucked behind another drafts. Applied just before the step.
      if (hudTrack !== undefined) {
        for (let i = 0; i < vehicles.length; i += 1) {
          const car = draftCars[i];
          car.x = playerPositions[i].x;
          car.z = playerPositions[i].z;
          car.forwardX = playerForwards[i].x;
          car.forwardZ = playerForwards[i].z;
          draftSpeeds[i] = carSnapshots[i].speedMs;
        }
        const draft = draftStrength(draftCars, draftSpeeds);
        for (let i = 0; i < vehicles.length; i += 1) {
          vehicles[i].setDraft(draft[i]);
        }
      }

      for (let i = 0; i < vehicles.length; i += 1) {
        vehicles[i].update(fixed, frozen ? frozenInput : inputs[i]);
      }

      // Mode logic runs before the step so a hit impulse is applied in the same step (the vehicle's
      // per-step force reset would otherwise clear an impulse queued after it). The frames are
      // pooled: this runs every step, and the layer reads them and lets them go.
      for (let i = 0; i < vehicles.length; i += 1) {
        const frame = frames[i];
        frame.position = playerPositions[i];
        frame.forward = playerForwards[i];
        frame.speedKph = vehicles[i].speedKmh();
        frame.use = inputs[i]?.use ?? false;
      }
      for (let i = 0; i < cops.length; i += 1) {
        const position = cops[i].position();
        copPositions[i].x = position.x;
        copPositions[i].z = position.z;
      }
      const events = director.update(fixed, frames, copPositions);
      for (const hit of events.hits) {
        vehicles[hit.target]?.applyImpulse({ x: hit.impulseX, y: 0, z: hit.impulseZ });
      }
      for (const slip of events.slips) {
        vehicles[slip.target]?.applyGripScale(slip.gripScale, slip.duration);
      }
      // Pursuit: the one-shot catch penalty, the pit nudge, and the cop pool deploy/despawn.
      for (const slow of events.slows) {
        vehicles[slow.player]?.applySlow(slow.scale, slow.duration);
      }
      for (const nudge of events.nudges) {
        vehicles[nudge.player]?.applyImpulse({ x: nudge.impulseX, y: 0, z: nudge.impulseZ });
      }
      for (let e = 0; e < events.deploy.length; e += 1) {
        const deploy = events.deploy[e];
        const cop = cops[deploy.cop];
        const target = vehicles[deploy.player];
        if (cop === undefined || target === undefined || hudTrack === undefined) continue;
        const baseY = spawnPoints[0]?.position.y ?? 0;
        const spot = pointBehind(
          hudTrack.points,
          target.position(),
          (director.pursuit?.config.deployDistanceM ?? 70) + e * COP_DEPLOY_SPACING_M
        );
        cop.placeAt(
          { x: spot.x, y: baseY + 0.5, z: spot.z },
          (spot.yawDeg * Math.PI) / 180
        );
        cop.setEnabled(true);
        copViews[deploy.cop]?.setVisible(true);
      }
      for (const despawn of events.despawn) {
        cops[despawn.cop]?.setEnabled(false);
        copViews[despawn.cop]?.setVisible(false);
      }
      for (const use of events.uses) {
        // Nitro is an item: using it grants a timed boost (the other items self-apply in `Items`).
        if (use.item === "nitro") {
          vehicles[use.player]?.applyBoost(director.items?.config.nitroSeconds ?? 3);
          const at = vehicles[use.player]?.position();
          if (at !== undefined) effects.spawn(at.x, at.z, NITRO_COLOR);
        }
      }
      if (net !== null) {
        for (const hit of events.hits) {
          const id = playerIdBySlot[hit.target];
          if (id !== undefined) net.sendEvent(id, "vibrate", { ms: 80 });
        }
        for (const caught of events.caught) {
          const id = playerIdBySlot[caught.player];
          if (id !== undefined) net.sendEvent(id, "vibrate", { ms: 250 });
        }
      }
      for (const hit of events.hits) {
        const at = vehicles[hit.target]?.position();
        if (at !== undefined) effects.spawn(at.x, at.z, HIT_COLOR);
      }
      for (const block of events.shieldBlocks) {
        const at = vehicles[block]?.position();
        if (at !== undefined) effects.spawn(at.x, at.z, SHIELD_COLOR);
      }
      for (const pickup of events.pickups) {
        const at = vehicles[pickup.player]?.position();
        if (at !== undefined) effects.spawn(at.x, at.z, PICKUP_COLOR);
      }
      for (const caught of events.caught) {
        const at = vehicles[caught.player]?.position();
        if (at !== undefined) effects.spawn(at.x, at.z, BUST_COLOR, 0.6);
      }

      // Hazards: reveal ahead of the pack, then register hits (a physical collider is added when a
      // hazard appears, so the car actually bumps it; the hit event is the feedback).
      if (obstacles !== null && hudTrack !== undefined && projector !== null) {
        let leaderArc = 0;
        for (let i = 0; i < playerPositions.length; i += 1) {
          const position = playerPositions[i];
          const projection = projector.project(position.x, position.z, trackHints[i]);
          if (projection === null) {
            continue;
          }
          trackHints[i] = projection.index;
          leaderArc = Math.max(leaderArc, projection.distance);
        }
        const hazardUpdate = obstacles.update(fixed, leaderArc, playerPositions);
        for (const spawn of hazardUpdate.spawns) {
          addHazardBody(spawn);
        }
        for (const hit of hazardUpdate.hits) {
          const at = vehicles[hit.player]?.position();
          if (at !== undefined) effects.spawn(at.x, at.z, HIT_COLOR, 0.5);
          const id = playerIdBySlot[hit.player];
          if (id !== undefined && net !== null) net.sendEvent(id, "vibrate", { ms: 120 });
        }
      }
      world.step();
      accumulator -= fixed;
      steps += 1;
    }
    // Backlog guard: after a long stall (hidden tab, GC pause, a GPU hiccup) drop the debt rather
    // than replay it forever, which would pin every frame at the 5-step cap in permanent slow motion.
    if (accumulator > 0.25) {
      accumulator = 0.25;
    }
    const simMs = performance.now() - simStart;

    for (const view of views) {
      view.sync();
    }
    const sirenPhase = (now / 1000) * 4;
    for (const copView of copViews) {
      copView.sync(sirenPhase);
    }
    if (itemView !== null && director.items !== null) {
      itemView.sync(
        director.items,
        vehicles.map((vehicle) => vehicle.position())
      );
    }
    effects.update(dt);
    effects.sync();
    if (hazardView !== null && obstacles !== null) {
      hazardView.sync(obstacles.list);
    }

    renderer.renderer.getSize(size);
    const rects = gridRects(cameras.length, size.x, size.y, renderScale);
    for (let i = 0; i < cameras.length; i += 1) {
      cameras[i].camera.aspect = rects[i].width / rects[i].height;
      cameras[i].update(vehicles[i], dt);
    }
    renderer.renderViews(
      scene,
      cameras.map((chase) => chase.camera),
      rects
    );
    const stats = renderer.stats();
    const raceState = director.race;
    // Race standings once per frame: `progress()` sorts + allocates, so it is computed here and
    // reused by the phone-status block, the gap estimate and the HUD.
    const raceProgress = raceState?.progress() ?? null;

    // Network lobby popup: QR + joined roster. Shown until the grid is full (arena / single
    // player) or the race leaves its `waiting` phase, then hidden so the countdown is clear.
    if (lobby !== null) {
      const joinedCount = playerNameBySlot.filter((name) => name !== undefined).length;
      const gridFull = joinedCount >= humanCount;
      const showLobby =
        raceState === null
          ? !gridFull
          : raceState.phase === "waiting"
            ? true
            : raceState.phase === "countdown"
              ? !gridFull
              : false;
      if (showLobby) {
        lobby.open();
        if (now - lastLobbyUpdate >= LOBBY_REFRESH_MS) {
          lastLobbyUpdate = now;
          const roster: LobbyPlayer[] = [];
          for (let i = 0; i < humanCount; i += 1) {
            const name = playerNameBySlot[i];
            if (name === undefined) continue;
            roster.push({ slot: i, name, ready: phoneBySlot[i]?.isReady() === true });
          }
          // AI rivals are always on the grid and always ready.
          for (let i = 0; i < aiCount; i += 1) {
            roster.push({ slot: humanCount + i, name: `CPU ${i + 1}`, ready: true });
          }
          lobby.setPlayers(roster, totalCars);
        }
      } else {
        lobby.close();
      }
    }

    // Host → phone: lap + item/HEAT status on change, and a one-shot finish event.
    if (net !== null && raceState !== null && raceProgress !== null) {
      for (let i = 0; i < raceProgress.length; i += 1) {
        const id = playerIdBySlot[i];
        if (id === undefined) continue;
        const info = raceProgress[i];
        if (info.finished) {
          if (!finishSent[i]) {
            finishSent[i] = true;
            net.sendEvent(id, "finished", { position: info.position });
          }
          continue;
        }
        const item = vehicles[i]?.isBoosting() ? "nitro" : director.items?.heldItem(i) ?? null;
        const heat = director.pursuit?.heatOf(i) ?? 0;
        const text =
          raceState.phase === "waiting"
            ? `Ready ${readyPlayerCount()}/${config.playerCount}`
            : phoneStatusText(info.lap, info.laps, item, heat);
        if (text !== lastPhoneStatus[i]) {
          lastPhoneStatus[i] = text;
          net.sendEvent(id, "status", { text });
        }
      }
    }
    // Gap to the leader (arc-length estimate) + best laps for the HUD.
    let gaps: number[] = [];
    if (raceProgress !== null && hudTrack !== undefined && projector !== null) {
      const length = projector.length;
      const distances = vehicles.map((vehicle, i) => {
        const info = raceProgress[i];
        const lapsDone = info?.finished ? lapCount : Math.max(0, (info?.lap ?? 1) - 1);
        const position = vehicle.position();
        const projection = projector.project(position.x, position.z, trackHints[i]);
        if (projection !== null) {
          trackHints[i] = projection.index;
        }
        return lapsDone * length + (projection?.distance ?? 0);
      });
      gaps = gapSeconds(distances, GAP_REF_SPEED_MS);
    }

    hud.update(
      vehicles.map((vehicle, i) => ({
        ...playerState(vehicle),
        item: vehicle.isBoosting()
          ? "nitro"
          : director.items?.heldItem(i) ??
            (director.pursuit !== null ? heatLabel(director.pursuit.heatOf(i)) : null),
        shield: director.items?.hasShield(i) ?? false,
      })),
      {
        fps,
        frameMs: dt * 1000,
        frameP95Ms,
        frameMaxMs,
        drawCalls: stats.drawCalls,
        triangles: stats.triangles,
        colliders: world.colliders.len(),
        simMs,
        viewMs: stats.viewMs,
      },
      raceState === null
        ? undefined
        : {
            phase: raceState.phase,
            countdown: raceState.countdownRemaining,
            raceTime: raceState.raceTime,
            ready: readyPlayerCount(),
            total: humanCount,
            progress: (raceProgress ?? []).map((entry, i) => ({
              position: entry.position,
              lap: entry.lap,
              laps: entry.laps,
              finished: entry.finished,
              finishTime: entry.finishTime,
              bestLapTime: entry.bestLapTime,
              gap: gaps[i] ?? 0,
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
  lobby: Lobby | null,
  phoneBySlot: PhoneInputSource[],
  phoneByPlayer: Map<string, PhoneInputSource>,
  playerIdBySlot: Array<string | undefined>,
  playerNameBySlot: Array<string | undefined>,
  joinOrigin: string
): NetClient {
  hud.setStatus("connecting to relay…");
  lobby?.setStatus("Connecting to relay…");
  const net = new NetClient();
  net.events.on("state", (state) => {
    hud.setStatus(`relay: ${String(state)}`);
    lobby?.setStatus(`Relay: ${String(state)}`);
  });
  net.events.on("room_created", (code) => {
    hud.setStatus(`ROOM ${String(code)}`);
    const origin = joinOrigin !== "" ? joinOrigin : location.origin;
    lobby?.setJoin(`${origin}/?room=${String(code)}`, String(code));
  });
  net.events.on("player_joined", (message) => {
    const joined = message as PlayerJoined;
    // Wire data is not trusted to be well-formed: a bad slot must never index our arrays (a
    // string key like "__proto__" would even hit the prototype rather than read undefined).
    if (
      typeof joined.playerId !== "string" ||
      typeof joined.name !== "string" ||
      !Number.isInteger(joined.slot) ||
      joined.slot < 0 ||
      joined.slot >= phoneBySlot.length
    ) {
      // The relay admits MAX_PLAYERS (4) phones into any room; with fewer configured slots there
      // is no car for this phone — tell it rather than leaving it connected to nothing.
      if (typeof joined.playerId === "string" && joined.playerId !== "") {
        net.sendEvent(joined.playerId, "status", { text: "No car available — room is full" });
      }
      return;
    }
    const source = phoneBySlot[joined.slot];
    if (source !== undefined) {
      phoneByPlayer.set(joined.playerId, source);
      playerIdBySlot[joined.slot] = joined.playerId;
      playerNameBySlot[joined.slot] = joined.name;
    }
  });
  net.events.on("player_left", (message) => {
    const left = message as PlayerLeft;
    if (typeof left.playerId !== "string") {
      return;
    }
    phoneByPlayer.get(left.playerId)?.reset();
    phoneByPlayer.delete(left.playerId); // never leave a stale id→source entry behind
    if (Number.isInteger(left.slot) && playerIdBySlot[left.slot] === left.playerId) {
      playerIdBySlot[left.slot] = undefined;
      playerNameBySlot[left.slot] = undefined;
    }
  });
  net.events.on("input", (message) => {
    const input = message as InputMessage;
    if (typeof input.playerId !== "string") {
      return;
    }
    phoneByPlayer.get(input.playerId)?.setFromMessage(input as unknown as Record<string, unknown>);
  });
  net.events.on("error", (message) => {
    hud.setStatus(`relay error: ${String((message as { code: string }).code)}`);
  });
  net.hostRoom(url);
  return net;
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
