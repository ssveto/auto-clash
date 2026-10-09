import * as THREE from "three";

import type { QualityPreset, TimeOfDay } from "../config";

/** Sky/atmosphere palette for one time of day. */
interface SkyPalette {
  zenith: string;
  upper: string;
  horizon: string;
  ground: string;
  fog: number;
  sun: number;
  sunIntensity: number;
  sunDirection: THREE.Vector3;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  exposure: number;
  envIntensity: number;
  /** Multiplier on the baked building window emissive (windows glow at dusk). */
  windowEmissive: number;
}

const DAY: SkyPalette = {
  zenith: "#1f5fb8",
  upper: "#6fa8dd",
  horizon: "#cfe0ee",
  ground: "#9aa6ad",
  fog: 0xcfe0ee,
  sun: 0xfff4d6,
  sunIntensity: 2.4,
  sunDirection: new THREE.Vector3(0.55, 0.7, 0.45).normalize(),
  hemiSky: 0xbcd6f5,
  hemiGround: 0x5b5a4e,
  hemiIntensity: 0.55,
  exposure: 1.05,
  envIntensity: 0.55,
  windowEmissive: 1,
};

const DUSK: SkyPalette = {
  zenith: "#161a3a",
  upper: "#4a3a6e",
  horizon: "#f0955a",
  ground: "#2a2330",
  fog: 0x9a6a6a,
  sun: 0xffb060,
  sunIntensity: 1.5,
  sunDirection: new THREE.Vector3(0.7, 0.16, 0.42).normalize(),
  hemiSky: 0x5a5590,
  hemiGround: 0x2a2028,
  hemiIntensity: 0.5,
  exposure: 1.25,
  envIntensity: 0.35,
  windowEmissive: 2.4,
};

const SKY_PRESETS: Record<TimeOfDay, SkyPalette> = { day: DAY, dusk: DUSK };

/** A small equirect gradient (with a soft sun) used both as the background and the PBR env source.
 *  A texture background renders in every scissored viewport without a per-camera sky mesh. */
function makeSkyTexture(palette: SkyPalette): THREE.CanvasTexture {
  const width = 128;
  const height = 256;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (ctx === null) {
    throw new Error("environment: 2D canvas context unavailable");
  }

  const gradient = ctx.createLinearGradient(0, 0, 0, height);
  gradient.addColorStop(0, palette.zenith);
  gradient.addColorStop(0.42, palette.upper);
  gradient.addColorStop(0.5, palette.horizon);
  gradient.addColorStop(0.55, palette.horizon);
  gradient.addColorStop(1, palette.ground);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);

  // Sun glow, placed from the sun direction (equirect: u = azimuth, v = elevation).
  const dir = palette.sunDirection;
  const elevation = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1));
  const azimuth = Math.atan2(dir.z, dir.x);
  const sunX = ((azimuth / (Math.PI * 2) + 0.5) * width) % width;
  const sunY = (0.5 - elevation / Math.PI) * height;
  const glow = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, width * 0.6);
  glow.addColorStop(0, "rgba(255, 248, 224, 0.95)");
  glow.addColorStop(0.25, "rgba(255, 244, 214, 0.35)");
  glow.addColorStop(1, "rgba(255, 244, 214, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  const texture = new THREE.CanvasTexture(canvas);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Set the scene's sky, fog and lights for the chosen time of day. `renderer` is needed for the
 * one-time PMREM env map (skipped on the `low` preset, which keeps the sky/fog but drops the
 * per-fragment reflection).
 */
export function addEnvironment(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  quality: QualityPreset,
  timeOfDay: TimeOfDay
): void {
  const palette = SKY_PRESETS[timeOfDay];
  const skyTexture = makeSkyTexture(palette);
  scene.background = skyTexture;
  scene.fog = new THREE.Fog(palette.fog, 140, 720);

  scene.add(new THREE.HemisphereLight(palette.hemiSky, palette.hemiGround, palette.hemiIntensity));
  const sun = new THREE.DirectionalLight(palette.sun, palette.sunIntensity);
  sun.position.copy(palette.sunDirection).multiplyScalar(200);
  scene.add(sun);

  renderer.toneMappingExposure = palette.exposure;

  if (quality !== "low") {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envMap = pmrem.fromEquirectangular(skyTexture).texture;
    scene.environment = envMap;
    scene.environmentIntensity = palette.envIntensity;
    pmrem.dispose();
  }
}

/**
 * Scale the baked building window emissive so lit windows read at dusk. Called after the track is
 * loaded (the converter's `building_walls` material carries an `emissiveMap`; roofs do not).
 */
export function applyWindowEmissive(root: THREE.Object3D, timeOfDay: TimeOfDay): void {
  const factor = SKY_PRESETS[timeOfDay].windowEmissive;
  root.traverse((object) => {
    const material = (object as THREE.Mesh).material;
    if (material === undefined) return;
    for (const entry of Array.isArray(material) ? material : [material]) {
      const standard = entry as THREE.MeshStandardMaterial;
      if (standard.emissiveMap !== null && standard.emissiveMap !== undefined) {
        standard.emissiveIntensity = factor;
      }
    }
  });
}
