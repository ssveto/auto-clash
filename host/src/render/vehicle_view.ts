import * as THREE from "three";

import type { Vehicle } from "../physics/vehicle";
import type { VehicleTuning } from "../physics/vehicle_tuning";

/** Builds and syncs the visual representation of a Vehicle (placeholder body + wheels). */
export class VehicleView {
  readonly group = new THREE.Group();
  private readonly wheels: THREE.Mesh[] = [];

  constructor(private readonly vehicle: Vehicle, tuning: VehicleTuning) {
    const bodyGeometry = new THREE.BoxGeometry(tuning.bodySize.x, tuning.bodySize.y, tuning.bodySize.z);
    const body = new THREE.Mesh(
      bodyGeometry,
      new THREE.MeshStandardMaterial({ color: 0x2f6fd0, metalness: 0.2, roughness: 0.6 })
    );
    this.group.add(body);

    const wheelGeometry = new THREE.CylinderGeometry(
      tuning.wheelRadius,
      tuning.wheelRadius,
      tuning.wheelWidth,
      16
    );
    wheelGeometry.rotateZ(Math.PI / 2);
    const wheelMaterial = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.9 });
    for (let i = 0; i < 4; i += 1) {
      const wheel = new THREE.Mesh(wheelGeometry, wheelMaterial);
      this.wheels.push(wheel);
      this.group.add(wheel);
    }
  }

  sync(): void {
    const position = this.vehicle.position();
    const rotation = this.vehicle.rotation();
    this.group.position.set(position.x, position.y, position.z);
    this.group.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w);

    for (let i = 0; i < this.wheels.length; i += 1) {
      const visual = this.vehicle.wheelVisual(i);
      this.wheels[i].position.set(
        visual.localPosition.x,
        visual.localPosition.y,
        visual.localPosition.z
      );
      this.wheels[i].rotation.set(visual.rotation, visual.steering, 0);
    }
  }
}
