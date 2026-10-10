/**
 * Visuals for track hazards: one **construction site** per spot — a chevron-striped barricade with
 * a cone triangle in front and an amber beacon on top. Every hazard is the same combined site (no
 * separate kinds), so the whole field is a single instanced mesh = one draw call, which matters for
 * the split-screen budget. Only hazards the host has marked `active` (appeared) are drawn, and each
 * is grounded at the hazard's own height + turned to face down the road (both from gameplay state).
 *
 * The site is sized to read clearly from the ~150 m reveal distance (a ~1.9 m wide, ~1 m tall
 * silhouette) rather than to the half-scale car, and the beacon + warm emissive help it pop against
 * the tarmac. `HAZARD_FOOTPRINT` is exported so `main.ts` builds a matching collider.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

import type { Hazard } from "../gameplay/obstacles";

/** Half-extents (m) of the site's collision box, matching the geometry below. */
export const HAZARD_FOOTPRINT = { halfWidth: 0.95, halfDepth: 1.0, halfHeight: 0.5 } as const;

/** Cone triangle laid out on the approach side (local x = lateral, z = along the road, −Z = front). */
const CONE_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [0, -0.8],
  [-0.42, -0.45],
  [0.42, -0.45],
];

const CONE_HEIGHT = 0.58;
const CONE_RADIUS = 0.24;
const BOARD_Z = 0.3;
const BOARD_TOP = 0.85;

/** Paint every vertex of a geometry a flat colour (so parts merge into one vertex-coloured mesh). */
function colorize(geometry: THREE.BufferGeometry, color: number): THREE.BufferGeometry {
  const c = new THREE.Color(color);
  const count = geometry.getAttribute("position").count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return geometry;
}

function box(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  color: number
): THREE.BufferGeometry {
  return colorize(new THREE.BoxGeometry(w, h, d).translate(x, y, z), color);
}

/** The whole site: striped barricade + legs, a cone triangle in front, and a beacon on top. */
export function buildSiteGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // Chevron-striped board (alternating red / white vertical slats).
  const boardWidth = 1.7;
  const slatCount = 11;
  const slat = boardWidth / slatCount;
  for (let i = 0; i < slatCount; i += 1) {
    const x = -boardWidth / 2 + slat * (i + 0.5);
    parts.push(box(slat * 0.96, 0.46, 0.1, x, 0.62, BOARD_Z, i % 2 === 0 ? 0xd23b2e : 0xf2efe6));
  }

  // Legs and feet.
  for (const lx of [-0.78, 0.78]) {
    parts.push(box(0.09, 0.62, 0.09, lx, 0.31, BOARD_Z, 0x565b60));
    parts.push(box(0.2, 0.07, 0.42, lx, 0.035, BOARD_Z, 0x565b60));
  }

  // Cone triangle on the approach side, each with a square base.
  for (const [ox, oz] of CONE_OFFSETS) {
    const cone = new THREE.ConeGeometry(CONE_RADIUS, CONE_HEIGHT, 14);
    cone.translate(ox, CONE_HEIGHT / 2, oz);
    parts.push(colorize(cone, 0xff7a1a));
    parts.push(box(CONE_RADIUS * 2.1, 0.06, CONE_RADIUS * 2.1, ox, 0.03, oz, 0x2b2b2b));
  }

  // Amber beacon on top of the board — the main thing seen from far away.
  parts.push(box(0.2, 0.2, 0.2, 0, BOARD_TOP + 0.08, BOARD_Z, 0xffcc33));

  const merged = mergeGeometries(parts);
  if (merged === null) {
    throw new Error("hazard_view: failed to merge construction-site geometry");
  }
  return merged;
}

export class HazardView {
  private readonly sites: THREE.InstancedMesh;
  private readonly dummy = new THREE.Object3D();

  constructor(scene: THREE.Scene, count: number) {
    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      emissive: 0x3a1c00,
      emissiveIntensity: 0.5,
      roughness: 0.65,
      metalness: 0.05,
    });
    this.sites = new THREE.InstancedMesh(buildSiteGeometry(), material, Math.max(1, count));
    this.sites.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.sites.frustumCulled = false;
    scene.add(this.sites);
  }

  /** Sync the site instances from the hazard state (inactive hazards are scaled to 0). */
  sync(hazards: Hazard[]): void {
    let index = 0;
    for (const hazard of hazards) {
      if (index >= this.sites.count) {
        break;
      }
      this.dummy.position.set(hazard.x, hazard.y, hazard.z);
      this.dummy.rotation.set(0, hazard.yaw, 0);
      this.dummy.scale.setScalar(hazard.active ? 1 : 0);
      this.dummy.updateMatrix();
      this.sites.setMatrixAt(index, this.dummy.matrix);
      index += 1;
    }
    // Hide any unused slots.
    for (let i = index; i < this.sites.count; i += 1) {
      this.dummy.scale.setScalar(0);
      this.dummy.updateMatrix();
      this.sites.setMatrixAt(i, this.dummy.matrix);
    }
    this.sites.instanceMatrix.needsUpdate = true;
  }
}
