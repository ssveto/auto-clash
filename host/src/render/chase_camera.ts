import * as THREE from "three";

import type { Vehicle } from "../physics/vehicle";

/** Smooth third-person chase camera with speed-based FOV. One per player view. */
export class ChaseCamera {
  readonly camera: THREE.PerspectiveCamera;
  private initialised = false;

  constructor(
    private readonly distance = 8,
    private readonly height = 3.2,
    private readonly lookHeight = 0.7,
    private readonly baseFov = 72,
    private readonly speedFov = 18,
    private readonly maxSpeed = 55
  ) {
    this.camera = new THREE.PerspectiveCamera(baseFov, 1, 0.3, 1500);
  }

  update(vehicle: Vehicle, dt: number): void {
    const rotation = vehicle.rotation();
    const quaternion = new THREE.Quaternion(rotation.x, rotation.y, rotation.z, rotation.w);
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(quaternion);
    const position = vehicle.position();
    const target = new THREE.Vector3(position.x, position.y, position.z);
    const desired = target
      .clone()
      .add(forward.clone().multiplyScalar(-this.distance))
      .add(new THREE.Vector3(0, this.height, 0));

    if (!this.initialised) {
      this.camera.position.copy(desired);
      this.initialised = true;
    } else {
      this.camera.position.lerp(desired, clamp(dt * 6, 0, 1));
    }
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
