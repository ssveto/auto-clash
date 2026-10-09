import * as THREE from "three";

import type { Vehicle } from "../physics/vehicle";

export interface ChaseCameraOptions {
  distance?: number;
  height?: number;
  lookHeight?: number;
  baseFov?: number;
  speedFov?: number;
  maxSpeed?: number;
}

/**
 * Third-person chase camera with a **fixed** offset (no positional lag, so the car never
 * drifts away and shrinks at speed). FOV eases gently with speed. One per player view.
 */
export class ChaseCamera {
  readonly camera: THREE.PerspectiveCamera;

  private readonly distance: number;
  private readonly height: number;
  private readonly lookHeight: number;
  private readonly baseFov: number;
  private readonly speedFov: number;
  private readonly maxSpeed: number;

  constructor(options: ChaseCameraOptions = {}) {
    this.distance = options.distance ?? 6;
    this.height = options.height ?? 2.6;
    this.lookHeight = options.lookHeight ?? 0.9;
    this.baseFov = options.baseFov ?? 72;
    this.speedFov = options.speedFov ?? 6;
    this.maxSpeed = options.maxSpeed ?? 55;
    this.camera = new THREE.PerspectiveCamera(this.baseFov, 1, 0.3, 1500);
  }

  update(vehicle: Vehicle, dt: number): void {
    const rotation = vehicle.rotation();
    const quaternion = new THREE.Quaternion(rotation.x, rotation.y, rotation.z, rotation.w);
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(quaternion);
    const position = vehicle.position();
    const target = new THREE.Vector3(position.x, position.y, position.z);

    // Fixed offset behind the car (forward is -Z): no smoothing, so the distance is constant.
    this.camera.position
      .copy(target)
      .addScaledVector(forward, -this.distance)
      .add(new THREE.Vector3(0, this.height, 0));
    this.camera.lookAt(target.x, target.y + this.lookHeight, target.z);

    const speed = vehicle.speedMs();
    const targetFov = this.baseFov + this.speedFov * clamp(speed / this.maxSpeed, 0, 1);
    this.camera.fov += (targetFov - this.camera.fov) * clamp(dt * 4, 0, 1);
    this.camera.updateProjectionMatrix();
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
