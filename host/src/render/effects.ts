/**
 * Transient world pulses for gameplay feedback: a hit (orange), a shield block (blue), a bust
 * (red) and a pickup (green). One instanced draw regardless of how many are active; each pulse
 * expands and vanishes over its short life. No three/Rapier coupling beyond the scene.
 */
import * as THREE from "three";

const MAX_PULSES = 24;

export const HIT_COLOR = 0xff8a00;
export const SHIELD_COLOR = 0x66ccff;
export const BUST_COLOR = 0xff2020;
export const PICKUP_COLOR = 0x37c871;
export const NITRO_COLOR = 0x3b9dff;

interface Pulse {
  x: number;
  z: number;
  age: number;
  life: number;
  color: THREE.Color;
}

export class EffectView {
  private readonly mesh: THREE.InstancedMesh;
  private readonly pulses: Pulse[] = [];
  private readonly dummy = new THREE.Object3D();

  constructor(scene: THREE.Scene, max = MAX_PULSES) {
    const geometry = new THREE.TorusGeometry(0.7, 0.16, 8, 22);
    geometry.rotateX(-Math.PI / 2);
    const material = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      toneMapped: false,
    });
    this.mesh = new THREE.InstancedMesh(geometry, material, max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    scene.add(this.mesh);
  }

  /** Spawn a pulse at world XZ; older pulses are dropped once the pool is full. */
  spawn(x: number, z: number, color: number, life = 0.45): void {
    this.pulses.push({ x, z, age: 0, life, color: new THREE.Color(color) });
    if (this.pulses.length > this.mesh.count) {
      this.pulses.shift();
    }
  }

  /** Age pulses; call once per frame with the frame dt. */
  update(dt: number): void {
    for (let i = this.pulses.length - 1; i >= 0; i -= 1) {
      this.pulses[i].age += dt;
      if (this.pulses[i].age >= this.pulses[i].life) {
        this.pulses.splice(i, 1);
      }
    }
  }

  /** Write the pulse matrices/colours (call after `update`). */
  sync(): void {
    for (let i = 0; i < this.mesh.count; i += 1) {
      const pulse = this.pulses[i];
      if (pulse === undefined) {
        this.dummy.scale.setScalar(0);
      } else {
        const t = pulse.age / pulse.life;
        this.dummy.position.set(pulse.x, 0.25, pulse.z);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.setScalar(0.6 + t * 1.8);
        this.mesh.setColorAt(i, pulse.color);
      }
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor !== null) {
      this.mesh.instanceColor.needsUpdate = true;
    }
  }
}
