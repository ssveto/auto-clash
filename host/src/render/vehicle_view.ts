import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

import type { Vehicle } from "../physics/vehicle";
import { CAR_SCALE } from "../physics/vehicle_tuning";
import type { VehicleTuning } from "../physics/vehicle_tuning";

const PAINT = 0x2f6fd0;
const GLASS = 0x0d1620;
const TRIM = 0x14181f;
const HEADLIGHT = 0xfff6d0;
const TAILLIGHT = 0xff1a0a;
const HAZARD = 0xffb020;

/** Per-player body colours (index === player), so split-screen cars are distinguishable. */
export const PLAYER_COLORS = [0x2f6fd0, 0xe23b3b, 0x2fb45a, 0xf0c020] as const;

const UP = new THREE.Vector3(0, 1, 0);
const FLAT = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));

/** A box whose top face is scaled inward (a coupe greenhouse/wedge) instead of a plain cuboid. */
function taperedBox(
  width: number,
  height: number,
  length: number,
  topX: number,
  topZ: number
): THREE.BoxGeometry {
  const geometry = new THREE.BoxGeometry(width, height, length);
  const position = geometry.getAttribute("position");
  for (let i = 0; i < position.count; i += 1) {
    if (position.getY(i) > 0) {
      position.setX(i, position.getX(i) * topX);
      position.setZ(i, position.getZ(i) * topZ);
    }
  }
  position.needsUpdate = true;
  geometry.computeVertexNormals();
  return geometry;
}

/** Give every vertex of a geometry one colour so several boxes merge under one vertex-colour mesh. */
function paint(geometry: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const color = new THREE.Color(hex);
  const count = geometry.getAttribute("position").count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return geometry;
}

/** Soft elliptical blob, used as a fake contact shadow (we render no real-time shadows). */
function makeShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx !== null) {
    const center = size / 2;
    const gradient = ctx.createRadialGradient(center, center, 0, center, center, center);
    gradient.addColorStop(0, "rgba(0, 0, 0, 0.7)");
    gradient.addColorStop(0.5, "rgba(0, 0, 0, 0.35)");
    gradient.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Builds and syncs the visual representation of a Vehicle: a low-poly car (paint/glass/trim
 *  merged into one vertex-coloured mesh, emissive lights) plus a fake contact shadow. */
export class VehicleView {
  readonly group = new THREE.Group();
  readonly shadow: THREE.Mesh;

  private readonly wheels: THREE.Mesh[] = [];
  private readonly shadowMaterial: THREE.MeshBasicMaterial;
  private readonly wheelRadius: number;
  private readonly sirenMaterials: THREE.MeshStandardMaterial[] = [];
  /** Scratch objects for `sync` (runs per car per frame — it must not allocate). */
  private readonly scratchEuler = new THREE.Euler();
  private readonly scratchYaw = new THREE.Quaternion();
  /** When true the siren bar blinks amber instead of red/blue — a police car disengaging. */
  private hazard = false;

  constructor(
    private readonly vehicle: Vehicle,
    tuning: VehicleTuning,
    bodyColor: number = PAINT,
    options: { siren?: boolean } = {}
  ) {
    this.wheelRadius = tuning.wheelRadius;
    this.group.add(this.buildShell(tuning, bodyColor), ...this.buildLights(tuning));
    if (options.siren === true) {
      this.group.add(...this.buildSiren(tuning));
    }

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

    this.shadowMaterial = new THREE.MeshBasicMaterial({
      map: makeShadowTexture(),
      transparent: true,
      depthWrite: false,
      opacity: 0.6,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const width = tuning.bodySize.x * 2.2;
    const length = tuning.bodySize.z * 1.25;
    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(width, length), this.shadowMaterial);
    this.shadow.renderOrder = 1;
  }

  /** Add the car and its shadow to the scene (the shadow is not a child of the car, so it stays
   *  flat on the ground while the body rolls/pitches). */
  addTo(scene: THREE.Scene): void {
    scene.add(this.group, this.shadow);
  }

  /** Body, glass and trim boxes merged into one vertex-coloured mesh. Shaped like a boxy 1985
   *  hatchback: a tall flat-sided body, a long flat hood, an upright cabin and a near-vertical
   *  hatch, with thin bumpers and a dark sill. (Front is -Z, matching the physics.) */
  private buildShell(tuning: VehicleTuning, bodyColor: number): THREE.Mesh {
    const w = tuning.bodySize.x;
    const l = tuning.bodySize.z;
    const shell = mergeGeometries([
      // Lower body — flat-sided and boxy.
      paint(new THREE.BoxGeometry(w, 0.28, l), bodyColor),
      // Cabin — upright, long greenhouse that tapers slightly toward the roof.
      paint(taperedBox(w * 0.86, 0.3, 1.3, 0.9, 0.9).translate(0, 0.29, 0.25), GLASS),
      // Body-coloured roof panel so the cabin is not all glass.
      paint(new THREE.BoxGeometry(w * 0.8, 0.05, 1.06).translate(0, 0.465, 0.27), bodyColor),
      // Front and rear bumpers.
      paint(new THREE.BoxGeometry(w, 0.1, 0.14).translate(0, -0.1, -1.05), TRIM),
      paint(new THREE.BoxGeometry(w, 0.1, 0.14).translate(0, -0.1, 1.05), TRIM),
      // Sill / rocker strip.
      paint(new THREE.BoxGeometry(w, 0.06, l * 0.58).translate(0, -0.16, 0), TRIM),
      // Grille.
      paint(new THREE.BoxGeometry(w * 0.46, 0.08, 0.05).translate(0, 0.05, -1.13), TRIM),
    ]);
    if (shell === null) {
      throw new Error("vehicle_view: failed to merge shell geometry");
    }
    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      metalness: 0.5,
      roughness: 0.38,
    });
    return new THREE.Mesh(shell, material);
  }

  private buildLights(tuning: VehicleTuning): THREE.Mesh[] {
    const w = tuning.bodySize.x;
    const l = tuning.bodySize.z;
    const s = CAR_SCALE;
    const headGeometry = mergeGeometries([
      new THREE.BoxGeometry(0.3 * s, 0.12 * s, 0.08 * s).translate(w * 0.32, 0.0, -l * 0.49),
      new THREE.BoxGeometry(0.3 * s, 0.12 * s, 0.08 * s).translate(-w * 0.32, 0.0, -l * 0.49),
    ]);
    const tailGeometry = mergeGeometries([
      new THREE.BoxGeometry(0.32 * s, 0.1 * s, 0.06 * s).translate(w * 0.3, 0.03, l * 0.49),
      new THREE.BoxGeometry(0.32 * s, 0.1 * s, 0.06 * s).translate(-w * 0.3, 0.03, l * 0.49),
    ]);
    if (headGeometry === null || tailGeometry === null) {
      throw new Error("vehicle_view: failed to merge light geometry");
    }
    const headMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: HEADLIGHT,
      emissiveIntensity: 2.4,
      roughness: 0.3,
    });
    const tailMaterial = new THREE.MeshStandardMaterial({
      color: 0x2a0503,
      emissive: TAILLIGHT,
      emissiveIntensity: 1.6,
      roughness: 0.4,
    });
    return [new THREE.Mesh(headGeometry, headMaterial), new THREE.Mesh(tailGeometry, tailMaterial)];
  }

  /** A roof light bar (red + blue) for police cars; the two halves flash alternately in `sync`. */
  private buildSiren(tuning: VehicleTuning): THREE.Mesh[] {
    const w = tuning.bodySize.x;
    const s = CAR_SCALE;
    const geometry = new THREE.BoxGeometry(w * 0.42, 0.13 * s, 0.28 * s);
    const red = new THREE.MeshStandardMaterial({
      color: 0x2a0505,
      emissive: 0xff2020,
      emissiveIntensity: 2.4,
      roughness: 0.4,
    });
    const blue = new THREE.MeshStandardMaterial({
      color: 0x05051f,
      emissive: 0x2f6bff,
      emissiveIntensity: 2.4,
      roughness: 0.4,
    });
    this.sirenMaterials.push(red, blue);
    const left = new THREE.Mesh(geometry, red);
    left.position.set(-w * 0.26, 0.52, 0.1);
    const right = new THREE.Mesh(geometry, blue);
    right.position.set(w * 0.26, 0.52, 0.1);
    return [left, right];
  }

  /** Toggle the police car's hazard (amber) lights — used when it disengages from a player. */
  setHazard(on: boolean): void {
    this.hazard = on;
  }

  /** Show/hide the whole car (body + fake shadow) — a pooled cop that is parked. */
  setVisible(visible: boolean): void {
    this.group.visible = visible;
    this.shadow.visible = visible;
  }

  sync(phase = 0): void {
    const position = this.vehicle.position();
    const rotation = this.vehicle.rotation();
    this.group.position.set(position.x, position.y, position.z);
    this.group.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w);

    if (this.sirenMaterials.length === 2) {
      const [left, right] = this.sirenMaterials;
      if (this.hazard) {
        const on = (((phase * 0.5) % 1) + 1) % 1 < 0.5;
        const intensity = on ? 2.4 : 0.15;
        left.emissive.setHex(HAZARD);
        right.emissive.setHex(HAZARD);
        left.emissiveIntensity = intensity;
        right.emissiveIntensity = intensity;
      } else {
        const on = ((phase % 1) + 1) % 1 < 0.5;
        left.emissive.setHex(0xff2020);
        right.emissive.setHex(0x2f6bff);
        left.emissiveIntensity = on ? 2.4 : 0.3;
        right.emissiveIntensity = on ? 0.3 : 2.4;
      }
    }

    let lowest = Number.POSITIVE_INFINITY;
    for (let i = 0; i < this.wheels.length; i += 1) {
      const visual = this.vehicle.wheelVisual(i);
      this.wheels[i].position.set(
        visual.localPosition.x,
        visual.localPosition.y,
        visual.localPosition.z
      );
      this.wheels[i].rotation.set(visual.rotation, visual.steering, 0);
      lowest = Math.min(lowest, position.y + visual.localPosition.y - this.wheelRadius);
    }

    // Fake contact shadow: flat on the ground under the car, yawed to its heading, faded when
    // the car is airborne (no grounded wheels).
    const heading = this.scratchEuler.setFromQuaternion(this.group.quaternion, "YXZ").y;
    const yaw = this.scratchYaw.setFromAxisAngle(UP, heading);
    this.shadow.quaternion.copy(yaw).multiply(FLAT);
    this.shadow.position.set(position.x, lowest + 0.12, position.z);
    this.shadowMaterial.opacity = 0.6 * (this.vehicle.groundedWheels() / 4);
  }
}
