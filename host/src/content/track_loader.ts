import RAPIER from "@dimforge/rapier3d-compat";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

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
  /** 2D centreline (XZ) for the HUD minimap, from `track.json` `aiPath`. */
  aiPath: { closed: boolean; points: Array<{ x: number; z: number }> };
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
      points: (meta.aiPath?.points ?? []).map((point) => ({ x: point.pos[0], z: point.pos[2] })),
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

/**
 * Load a CONTENT_FORMAT track from `content/<path>/` (served under `/game/content/<path>/`).
 * The visual `track.glb` becomes the scene; `track_collision.glb` becomes Rapier trimeshes.
 * `basePath` defaults to `id`; the manifest may place a track elsewhere under `content/`.
 */
export async function loadTrack(id: string, basePath: string = id): Promise<LoadedTrack> {
  const base = `content/${basePath}`;
  const response = await fetch(`${base}/track.json`);
  if (!response.ok) {
    throw new Error(`track.json not found for "${id}" (${response.status})`);
  }
  const meta = (await response.json()) as TrackMetadata;

  const loader = new GLTFLoader();
  const [visual, collision] = await Promise.all([
    loader.loadAsync(`${base}/track.glb`),
    loader.loadAsync(`${base}/track_collision.glb`),
  ]);

  return buildTrack(meta, visual.scene, extractCollisionMeshes(collision.scene));
}

/**
 * Sharpen textures on steeply angled facades (e.g. the track's emissive window map). The GPU
 * caps the value, so passing its maximum is safe. Call after the renderer exists.
 */
export function applyTextureQuality(root: THREE.Object3D, maxAnisotropy: number): void {
  const apply = (texture: THREE.Texture | null): void => {
    if (texture !== null) {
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
