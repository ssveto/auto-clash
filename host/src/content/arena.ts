import RAPIER from "@dimforge/rapier3d-compat";
import * as THREE from "three";

import type { Vec3 } from "../physics/vehicle_tuning";

/** Placeholder Phase A arena: ground, ramps, walls and an oval of barriers, with colliders.
 *  Phase B replaces this with OSM content loaded from CONTENT_FORMAT. */
export const SPAWN_POINTS: Vec3[] = [
  { x: 0, y: 1.2, z: 0 },
  { x: 4, y: 1.2, z: 0 },
  { x: -4, y: 1.2, z: 0 },
  { x: 8, y: 1.2, z: 0 },
];

const TRACK_RX = 70;
const TRACK_RY = 45;
const TRACK_HALF_WIDTH = 7;
const OVAL_SEGMENTS = 40;

export function buildArena(scene: THREE.Scene, world: RAPIER.World): void {
  addEnvironment(scene);
  addBox(scene, world, { x: 240, y: 1, z: 240 }, { x: 0, y: -0.5, z: 0 }, 0x3d6b34);
  const wallColor = 0x8a8f98;
  addBox(scene, world, { x: 240, y: 3, z: 1 }, { x: 0, y: 1.5, z: -120 }, wallColor);
  addBox(scene, world, { x: 240, y: 3, z: 1 }, { x: 0, y: 1.5, z: 120 }, wallColor);
  addBox(scene, world, { x: 1, y: 3, z: 240 }, { x: -120, y: 1.5, z: 0 }, wallColor);
  addBox(scene, world, { x: 1, y: 3, z: 240 }, { x: 120, y: 1.5, z: 0 }, wallColor);
  addBox(scene, world, { x: 10, y: 1, z: 8 }, { x: 25, y: 1.2, z: -35 }, 0x7a7f88, -0.24);
  addBox(scene, world, { x: 10, y: 1, z: 8 }, { x: -25, y: 1.2, z: 35 }, 0x7a7f88, -0.24);

  for (const ring of [-1, 1]) {
    const rx = TRACK_RX + ring * TRACK_HALF_WIDTH;
    const ry = TRACK_RY + ring * TRACK_HALF_WIDTH;
    for (let i = 0; i < OVAL_SEGMENTS; i += 1) {
      const a0 = (Math.PI * 2 * i) / OVAL_SEGMENTS;
      const a1 = (Math.PI * 2 * (i + 1)) / OVAL_SEGMENTS;
      const p0 = { x: Math.cos(a0) * rx, z: Math.sin(a0) * ry };
      const p1 = { x: Math.cos(a1) * rx, z: Math.sin(a1) * ry };
      const mid = { x: (p0.x + p1.x) / 2, z: (p0.z + p1.z) / 2 };
      const dx = p1.x - p0.x;
      const dz = p1.z - p0.z;
      const length = Math.hypot(dx, dz) + 0.4;
      addBox(
        scene,
        world,
        { x: 0.6, y: 1, z: length },
        { x: mid.x, y: 0.5, z: mid.z },
        0xd8dde4,
        Math.atan2(dx, dz)
      );
    }
  }
}

export function addEnvironment(scene: THREE.Scene): void {
  scene.background = new THREE.Color(0x8fb8e0);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x3a4a5a, 1.1));
  const sun = new THREE.DirectionalLight(0xffffff, 1.7);
  sun.position.set(60, 90, 40);
  scene.add(sun);
}

function addBox(
  scene: THREE.Scene,
  world: RAPIER.World,
  size: Vec3,
  position: Vec3,
  color: number,
  yaw = 0
): void {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(size.x, size.y, size.z),
    new THREE.MeshStandardMaterial({ color, roughness: 0.95 })
  );
  mesh.position.set(position.x, position.y, position.z);
  mesh.rotation.y = yaw;
  scene.add(mesh);

  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.fixed()
      .setTranslation(position.x, position.y, position.z)
      .setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) })
  );
  world.createCollider(RAPIER.ColliderDesc.cuboid(size.x / 2, size.y / 2, size.z / 2), body);
}
