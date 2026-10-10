/**
 * Visuals for Combat-mode items: pickup pads (one instanced mesh), projectiles (one instanced mesh)
 * and per-car shield bubbles. Instancing keeps the added draw cost to ~2 calls for the pads and
 * shots, plus one per active shield — the split-screen budget is tight (no real-time shadows).
 */
import * as THREE from "three";

import type { Items } from "../gameplay/items";

/** Cap on simultaneously-visible projectiles; extra shots are simply not drawn. */
const MAX_PROJECTILES = 32;
/** Cap on simultaneously-visible oil slicks. */
const MAX_SLICKS = 24;

export class ItemView {
  private readonly pads: THREE.InstancedMesh;
  private readonly shots: THREE.InstancedMesh;
  private readonly slicks: THREE.InstancedMesh;
  private readonly shields: THREE.Mesh[] = [];
  private readonly dummy = new THREE.Object3D();

  constructor(scene: THREE.Scene, padCount: number, playerCount: number) {
    const padGeometry = new THREE.TorusGeometry(1.4, 0.2, 8, 24);
    padGeometry.rotateX(-Math.PI / 2);
    const padMaterial = new THREE.MeshStandardMaterial({
      color: 0x37c871,
      emissive: 0x1c8a4c,
      emissiveIntensity: 1.1,
      roughness: 0.5,
      metalness: 0.1,
    });
    this.pads = new THREE.InstancedMesh(padGeometry, padMaterial, Math.max(1, padCount));
    this.pads.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.pads.frustumCulled = false;
    scene.add(this.pads);

    const shotGeometry = new THREE.SphereGeometry(0.35, 8, 8);
    const shotMaterial = new THREE.MeshStandardMaterial({
      color: 0xffd23b,
      emissive: 0xff8a00,
      emissiveIntensity: 2,
      roughness: 0.3,
    });
    this.shots = new THREE.InstancedMesh(shotGeometry, shotMaterial, MAX_PROJECTILES);
    this.shots.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.shots.frustumCulled = false;
    scene.add(this.shots);

    const slickGeometry = new THREE.CircleGeometry(2.2, 20);
    slickGeometry.rotateX(-Math.PI / 2);
    const slickMaterial = new THREE.MeshStandardMaterial({
      color: 0x0b0b0e,
      roughness: 0.85,
      metalness: 0.3,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.slicks = new THREE.InstancedMesh(slickGeometry, slickMaterial, MAX_SLICKS);
    this.slicks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.slicks.frustumCulled = false;
    this.slicks.renderOrder = 1;
    scene.add(this.slicks);

    const shieldGeometry = new THREE.SphereGeometry(1.7, 16, 12);
    for (let i = 0; i < playerCount; i += 1) {
      const material = new THREE.MeshStandardMaterial({
        color: 0x66ccff,
        emissive: 0x2288cc,
        emissiveIntensity: 0.9,
        transparent: true,
        opacity: 0.26,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(shieldGeometry, material);
      mesh.visible = false;
      mesh.renderOrder = 2;
      scene.add(mesh);
      this.shields.push(mesh);
    }
  }

  /** Sync pads, shots and shields from the items state and the cars' world positions. */
  sync(items: Items, playerPositions: Array<{ x: number; y: number; z: number }>): void {
    for (let i = 0; i < this.pads.count; i += 1) {
      const pad = items.pads[i];
      if (pad === undefined) {
        this.dummy.scale.setScalar(0);
      } else {
        this.dummy.position.set(pad.x, 0.35, pad.z);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.setScalar(pad.active ? 1 : 0);
      }
      this.dummy.updateMatrix();
      this.pads.setMatrixAt(i, this.dummy.matrix);
    }
    this.pads.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < this.shots.count; i += 1) {
      const projectile = items.projectiles[i];
      if (projectile === undefined) {
        this.dummy.scale.setScalar(0);
      } else {
        this.dummy.position.set(projectile.x, 0.6, projectile.z);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.setScalar(1);
      }
      this.dummy.updateMatrix();
      this.shots.setMatrixAt(i, this.dummy.matrix);
    }
    this.shots.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < this.slicks.count; i += 1) {
      const slick = items.slicks[i];
      if (slick === undefined) {
        this.dummy.scale.setScalar(0);
      } else {
        this.dummy.position.set(slick.x, 0.06, slick.z);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.setScalar(1);
      }
      this.dummy.updateMatrix();
      this.slicks.setMatrixAt(i, this.dummy.matrix);
    }
    this.slicks.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < this.shields.length; i += 1) {
      const position = playerPositions[i];
      const active = items.hasShield(i) && position !== undefined;
      this.shields[i].visible = active;
      if (position !== undefined) {
        this.shields[i].position.set(position.x, position.y + 0.4, position.z);
      }
    }
  }
}
