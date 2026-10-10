/**
 * Visuals for random track hazards: clusters of three traffic cones (one instanced mesh) and
 * chevron-striped construction barricades (one instanced mesh). Instancing keeps the whole hazard
 * system to two draw calls, which matters for the split-screen budget. Only hazards the host has
 * marked `active` (appeared) are drawn, and each is grounded at the hazard's own height + turned to
 * face down the road (both from the gameplay state).
 *
 * Everything is sized to the half-scale car (`CAR_SCALE`), so it reads at the right proportion in
 * the chase view.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

import type { Hazard } from "../gameplay/obstacles";

/** Three cones per spot, laid out in a triangle (local x = lateral, z = along the road). */
const CONE_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [0, 0.24],
  [-0.2, -0.12],
  [0.2, -0.12],
];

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

/** A cone + its square base, base resting on y = 0. */
function buildConeGeometry(): THREE.BufferGeometry {
  const cone = new THREE.ConeGeometry(0.18, 0.4, 12);
  cone.translate(0, 0.2, 0);
  colorize(cone, 0xff7a1a);
  const base = new THREE.BoxGeometry(0.32, 0.05, 0.32);
  base.translate(0, 0.025, 0);
  colorize(base, 0x2b2b2b);
  const merged = mergeGeometries([cone, base]);
  if (merged === null) {
    throw new Error("hazard_view: failed to merge cone geometry");
  }
  return merged;
}

/** A red/white striped board on two grey legs, base resting on y = 0. */
function buildBarricadeGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const slatCount = 9;
  const boardWidth = 1.15;
  const slat = boardWidth / slatCount;
  for (let i = 0; i < slatCount; i += 1) {
    const x = -boardWidth / 2 + slat * (i + 0.5);
    const panel = new THREE.BoxGeometry(slat * 0.98, 0.32, 0.08);
    panel.translate(x, 0.4, 0);
    colorize(panel, i % 2 === 0 ? 0xd23b2e : 0xf2efe6);
    parts.push(panel);
  }
  for (const lx of [-0.5, 0.5]) {
    const leg = new THREE.BoxGeometry(0.07, 0.44, 0.07);
    leg.translate(lx, 0.22, 0);
    colorize(leg, 0x565b60);
    parts.push(leg);
    const foot = new THREE.BoxGeometry(0.16, 0.06, 0.3);
    foot.translate(lx, 0.03, 0);
    colorize(foot, 0x565b60);
    parts.push(foot);
  }
  const merged = mergeGeometries(parts);
  if (merged === null) {
    throw new Error("hazard_view: failed to merge barricade geometry");
  }
  return merged;
}

export class HazardView {
  private readonly cones: THREE.InstancedMesh;
  private readonly barriers: THREE.InstancedMesh;
  private readonly dummy = new THREE.Object3D();

  constructor(scene: THREE.Scene, coneCount: number, barrierCount: number) {
    const coneMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      emissive: 0x5a2200,
      emissiveIntensity: 0.3,
      roughness: 0.6,
    });
    this.cones = new THREE.InstancedMesh(
      buildConeGeometry(),
      coneMaterial,
      Math.max(1, coneCount * CONE_OFFSETS.length)
    );
    this.cones.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.cones.frustumCulled = false;
    scene.add(this.cones);

    const barrierMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.7,
      metalness: 0.05,
    });
    this.barriers = new THREE.InstancedMesh(
      buildBarricadeGeometry(),
      barrierMaterial,
      Math.max(1, barrierCount)
    );
    this.barriers.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.barriers.frustumCulled = false;
    scene.add(this.barriers);
  }

  /** Sync the two instanced meshes from the hazard state (inactive hazards are scaled to 0). */
  sync(hazards: Hazard[]): void {
    let coneIndex = 0;
    let barrierIndex = 0;
    for (const hazard of hazards) {
      if (hazard.type === "cone") {
        const cos = Math.cos(hazard.yaw);
        const sin = Math.sin(hazard.yaw);
        for (const [ox, oz] of CONE_OFFSETS) {
          const index = coneIndex;
          coneIndex += 1;
          if (index >= this.cones.count) {
            continue;
          }
          // Rotate the local triangle offset by the road heading.
          const wx = ox * cos + oz * sin;
          const wz = -ox * sin + oz * cos;
          this.dummy.position.set(hazard.x + wx, hazard.y, hazard.z + wz);
          this.dummy.rotation.set(0, hazard.yaw, 0);
          this.dummy.scale.setScalar(hazard.active ? 1 : 0);
          this.dummy.updateMatrix();
          this.cones.setMatrixAt(index, this.dummy.matrix);
        }
      } else {
        const index = barrierIndex;
        barrierIndex += 1;
        if (index >= this.barriers.count) {
          continue;
        }
        this.dummy.position.set(hazard.x, hazard.y, hazard.z);
        this.dummy.rotation.set(0, hazard.yaw, 0);
        this.dummy.scale.setScalar(hazard.active ? 1 : 0);
        this.dummy.updateMatrix();
        this.barriers.setMatrixAt(index, this.dummy.matrix);
      }
    }
    // Hide any unused slots (types with fewer hazards than allocated).
    for (let i = coneIndex; i < this.cones.count; i += 1) {
      this.dummy.scale.setScalar(0);
      this.dummy.updateMatrix();
      this.cones.setMatrixAt(i, this.dummy.matrix);
    }
    for (let i = barrierIndex; i < this.barriers.count; i += 1) {
      this.dummy.scale.setScalar(0);
      this.dummy.updateMatrix();
      this.barriers.setMatrixAt(i, this.dummy.matrix);
    }
    this.cones.instanceMatrix.needsUpdate = true;
    this.barriers.instanceMatrix.needsUpdate = true;
  }
}
