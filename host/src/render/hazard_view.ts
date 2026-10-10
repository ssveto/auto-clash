/**
 * Visuals for random track hazards: traffic cones (one instanced mesh) and construction barriers
 * (one instanced mesh). Instancing keeps the whole hazard system to two draw calls, which matters
 * for the split-screen budget. Only hazards the host has marked `active` (appeared) are drawn.
 */
import * as THREE from "three";

import type { Hazard } from "../gameplay/obstacles";

export class HazardView {
  private readonly cones: THREE.InstancedMesh;
  private readonly barriers: THREE.InstancedMesh;
  private readonly dummy = new THREE.Object3D();
  /** Height (y) the hazards are drawn at; the host passes the track's ground height. */
  private readonly baseY: number;

  constructor(scene: THREE.Scene, coneCount: number, barrierCount: number, baseY: number) {
    this.baseY = baseY;

    const coneGeometry = new THREE.ConeGeometry(0.32, 0.72, 10);
    const coneMaterial = new THREE.MeshStandardMaterial({
      color: 0xff7a1a,
      emissive: 0x5a2200,
      emissiveIntensity: 0.6,
      roughness: 0.6,
    });
    this.cones = new THREE.InstancedMesh(coneGeometry, coneMaterial, Math.max(1, coneCount));
    this.cones.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.cones.frustumCulled = false;
    scene.add(this.cones);

    const barrierGeometry = new THREE.BoxGeometry(2.4, 0.95, 0.4);
    const barrierMaterial = new THREE.MeshStandardMaterial({
      color: 0xe8e2d4,
      emissive: 0x3a1c08,
      emissiveIntensity: 0.3,
      roughness: 0.7,
      metalness: 0.05,
    });
    this.barriers = new THREE.InstancedMesh(barrierGeometry, barrierMaterial, Math.max(1, barrierCount));
    this.barriers.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.barriers.frustumCulled = false;
    scene.add(this.barriers);
  }

  /** Sync the two instanced meshes from the hazard state (inactive hazards are scaled to 0). */
  sync(hazards: Hazard[]): void {
    let coneIndex = 0;
    let barrierIndex = 0;
    for (const hazard of hazards) {
      const isCone = hazard.type === "cone";
      const mesh = isCone ? this.cones : this.barriers;
      const index = isCone ? coneIndex++ : barrierIndex++;
      if (index >= mesh.count) {
        continue;
      }
      if (hazard.active) {
        this.dummy.position.set(hazard.x, this.baseY + (isCone ? 0.36 : 0.48), hazard.z);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.setScalar(1);
      } else {
        this.dummy.scale.setScalar(0);
      }
      this.dummy.updateMatrix();
      mesh.setMatrixAt(index, this.dummy.matrix);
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
