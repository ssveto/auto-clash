import RAPIER from "@dimforge/rapier3d-compat";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

import { isSafeContentPath } from "./content_path";

/** Track metadata from CONTENT_FORMAT.md `track.json`. */
export interface TrackMetadata {
  format: number;
  name: string;
  lapCount: number;
  spawnPoints: Array<{ pos: [number, number, number]; yawDeg: number }>;
  checkpoints: Array<{ pos: [number, number, number]; yawDeg: number; width: number }>;
  aiPath: { closed: boolean; points: Array<{ pos: [number, number, number] }> };
}

export interface SpawnPoint {
  position: { x: number; y: number; z: number };
  yawDeg: number;
}

export interface Checkpoint {
  position: { x: number; y: number; z: number };
  yawDeg: number;
  width: number;
}

export interface LoadedTrack {
  name: string;
  lapCount: number;
  spawnPoints: SpawnPoint[];
  checkpoints: Checkpoint[];
  /** Centreline (XZ + ground Y) for the HUD minimap and hazards, from `track.json` `aiPath`. */
  aiPath: { closed: boolean; points: Array<{ x: number; y: number; z: number }> };
  scene: THREE.Object3D;
  addColliders(world: RAPIER.World): void;
}

export interface CollisionMesh {
  name: string;
  positions: Float32Array;
  indices: Uint32Array;
}

/**
 * Flatten a parsed collision glTF into world-space trimesh data (one entry per mesh).
 * Pure with respect to Rapier/three, so it can run in Node as well as the browser.
 */
export function extractCollisionMeshes(root: THREE.Object3D): CollisionMesh[] {
  const collisionMeshes: CollisionMesh[] = [];
  root.updateMatrixWorld(true);
  root.traverse((object) => {
    if (!(object as THREE.Mesh).isMesh) {
      return;
    }
    const mesh = object as THREE.Mesh;
    const geometry = mesh.geometry as THREE.BufferGeometry;
    const position = geometry.getAttribute("position");
    const vertices = new Float32Array(position.count * 3);
    const vertex = new THREE.Vector3();
    for (let i = 0; i < position.count; i += 1) {
      vertex.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
      vertices[i * 3] = vertex.x;
      vertices[i * 3 + 1] = vertex.y;
      vertices[i * 3 + 2] = vertex.z;
    }
    let indices: Uint32Array;
    if (geometry.index !== null) {
      indices = new Uint32Array(geometry.index.array);
    } else {
      indices = new Uint32Array(position.count);
      for (let i = 0; i < position.count; i += 1) {
        indices[i] = i;
      }
    }
    collisionMeshes.push({ name: mesh.name, positions: vertices, indices });
  });
  return collisionMeshes;
}

/**
 * Assemble a `LoadedTrack` from already-parsed glTF scenes. Synchronous seam shared by the
 * browser loader and the headless track test (`host/test/track.test.ts`).
 */
export function buildTrack(
  meta: TrackMetadata,
  visual: THREE.Object3D,
  collisionMeshes: CollisionMesh[]
): LoadedTrack {
  return {
    name: meta.name,
    lapCount: meta.lapCount,
    spawnPoints: meta.spawnPoints.map((spawn) => ({
      position: { x: spawn.pos[0], y: spawn.pos[1], z: spawn.pos[2] },
      yawDeg: spawn.yawDeg,
    })),
    checkpoints: meta.checkpoints.map((checkpoint) => ({
      position: { x: checkpoint.pos[0], y: checkpoint.pos[1], z: checkpoint.pos[2] },
      yawDeg: checkpoint.yawDeg,
      width: checkpoint.width,
    })),
    aiPath: {
      closed: meta.aiPath?.closed ?? false,
      points: (meta.aiPath?.points ?? []).map((point) => ({
        x: point.pos[0],
        y: point.pos[1],
        z: point.pos[2],
      })),
    },
    scene: visual,
    addColliders(world: RAPIER.World): void {
      for (const mesh of collisionMeshes) {
        const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
        world.createCollider(RAPIER.ColliderDesc.trimesh(mesh.positions, mesh.indices), body);
      }
    },
  };
}

/** Coerce one `[x, y, z]` triple, or null when it is not three finite numbers. */
function asVec3(value: unknown): [number, number, number] | null {
  if (!Array.isArray(value) || value.length < 3) {
    return null;
  }
  const x = Number(value[0]);
  const y = Number(value[1]);
  const z = Number(value[2]);
  return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) ? [x, y, z] : null;
}

/**
 * Parse a `track.json` sidecar (CONTENT_FORMAT.md §3). Malformed entries are skipped rather than
 * throwing (`CONTENT_FORMAT.md` §5), so a hand-edited or converter-broken file degrades instead of
 * crashing the host with a raw `TypeError`. Returns null when the payload is not a JSON object.
 */
export function parseTrackMetadata(raw: unknown): TrackMetadata | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const source = raw as Record<string, unknown>;

  const spawnPoints: TrackMetadata["spawnPoints"] = [];
  for (const entry of Array.isArray(source.spawnPoints) ? source.spawnPoints : []) {
    const record = entry as { pos?: unknown; yawDeg?: unknown } | null;
    const pos = asVec3(record?.pos);
    if (pos === null) {
      continue;
    }
    const yawDeg = Number(record?.yawDeg);
    spawnPoints.push({ pos, yawDeg: Number.isFinite(yawDeg) ? yawDeg : 0 });
  }

  const checkpoints: TrackMetadata["checkpoints"] = [];
  for (const entry of Array.isArray(source.checkpoints) ? source.checkpoints : []) {
    const record = entry as { pos?: unknown; yawDeg?: unknown; width?: unknown } | null;
    const pos = asVec3(record?.pos);
    if (pos === null) {
      continue;
    }
    const yawDeg = Number(record?.yawDeg);
    const width = Number(record?.width);
    checkpoints.push({
      pos,
      yawDeg: Number.isFinite(yawDeg) ? yawDeg : 0,
      width: Number.isFinite(width) && width > 0 ? width : 8,
    });
  }

  const aiPathSource = (source.aiPath ?? {}) as { closed?: unknown; points?: unknown };
  const aiPathPoints: Array<{ pos: [number, number, number] }> = [];
  for (const entry of Array.isArray(aiPathSource.points) ? aiPathSource.points : []) {
    const pos = asVec3((entry as { pos?: unknown } | null)?.pos);
    if (pos !== null) {
      aiPathPoints.push({ pos });
    }
  }

  const name = typeof source.name === "string" && source.name !== "" ? source.name : "";
  const lapCount = Number(source.lapCount);
  const format = Number(source.format);
  return {
    format: Number.isFinite(format) ? format : 1,
    name,
    lapCount: Number.isFinite(lapCount) && lapCount >= 1 ? Math.floor(lapCount) : 1,
    spawnPoints,
    checkpoints,
    aiPath: { closed: aiPathSource.closed === true, points: aiPathPoints },
  };
}

/**
 * Load a CONTENT_FORMAT track from `content/<path>/` (served under `/game/content/<path>/`).
 * The visual `track.glb` becomes the scene; `track_collision.glb` becomes Rapier trimeshes.
 * `basePath` defaults to `id`; the manifest may place a track elsewhere under `content/`.
 */
export async function loadTrack(id: string, basePath: string = id): Promise<LoadedTrack> {
  if (!isSafeContentPath(basePath)) {
    throw new Error(`unsafe track path "${basePath}"`);
  }
  const base = `content/${basePath}`;
  const response = await fetch(`${base}/track.json`);
  if (!response.ok) {
    throw new Error(`track.json not found for "${id}" (${response.status})`);
  }
  const meta = parseTrackMetadata(await response.json());
  if (meta === null) {
    throw new Error(`track.json for "${id}" is not a valid CONTENT_FORMAT sidecar`);
  }

  const loader = new GLTFLoader();
  const [visual, collision] = await Promise.all([
    loader.loadAsync(`${base}/track.glb`),
    loader.loadAsync(`${base}/track_collision.glb`),
  ]);

  return buildTrack(meta, visual.scene, extractCollisionMeshes(collision.scene));
}

/**
 * Depth bias per flat layer so coplanar-ish road/ground surfaces never z-fight at distance.
 * Positive `polygonOffset` pushes a surface away from the camera; the race road is the reference
 * (0) and everything below/above it is nudged accordingly. Names come from the OSM converter
 * (`tools/osm`); unknown meshes are left untouched.
 */
const DEPTH_LAYERS: Record<string, [factor: number, units: number]> = {
  ground: [4, 8],
  streets: [2, 4],
  road: [0, 0],
  markings: [-2, -4],
};

export function applyDepthLayers(root: THREE.Object3D): void {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh !== true) {
      return;
    }
    const layer = DEPTH_LAYERS[mesh.name];
    if (layer === undefined) {
      return;
    }
    const material = mesh.material;
    for (const entry of Array.isArray(material) ? material : [material]) {
      entry.polygonOffset = true;
      entry.polygonOffsetFactor = layer[0];
      entry.polygonOffsetUnits = layer[1];
    }
  });
}

/**
 * Sharpen textures on steeply angled facades (e.g. the track's window map). The GPU
 * caps the value, so passing its maximum is safe. Call after the renderer exists.
 */
export function applyTextureQuality(root: THREE.Object3D, maxAnisotropy: number): void {
  // `map`/`emissiveMap` are null on a MeshStandardMaterial but *undefined* on a MeshBasicMaterial
  // (e.g. the hit-effect pulses), so guard both.
  const apply = (texture: THREE.Texture | null | undefined): void => {
    if (texture !== null && texture !== undefined) {
      texture.anisotropy = maxAnisotropy;
    }
  };
  root.traverse((object) => {
    const material = (object as THREE.Mesh).material;
    if (material === undefined) {
      return;
    }
    for (const entry of Array.isArray(material) ? material : [material]) {
      const standard = entry as THREE.MeshStandardMaterial;
      apply(standard.map);
      apply(standard.emissiveMap);
    }
  });
}
