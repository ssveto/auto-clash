import * as THREE from "three";

import type { QualityPreset } from "../config";

/** Sky/atmosphere palette. Phase 2 adds a dusk preset; Phase 1 ships the day look. */
interface SkyPalette {
  zenith: string;
  upper: string;
  horizon: string;
  ground: string;
  fog: number;
  sun: number;
  sunIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  /** Direction (world space) the sun sits in; shared by the glow and the directional light. */
  sunDirection: THREE.Vector3;
}

const DAY: SkyPalette = {
  zenith: "#1f5fb8",
  upper: "#6fa8dd",
  horizon: "#cfe0ee",
  ground: "#9aa6ad",
  fog: 0xcfe0ee,
  sun: 0xfff4d6,
  sunIntensity: 2.4,
  hemiSky: 0xbcd6f5,
  hemiGround: 0x5b5a4e,
  hemiIntensity: 0.55,
  sunDirection: new THREE.Vector3(0.55, 0.7, 0.45).normalize(),
};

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
  const glow = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, width * 0.5);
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
 * Set the scene's sky, fog and lights. `renderer` is needed for the one-time PMREM env map
 * (skipped on the `low` preset, which keeps the sky/fog but drops the per-fragment reflection).
 */
export function addEnvironment(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  quality: QualityPreset
): void {
  const palette = DAY;
  const skyTexture = makeSkyTexture(palette);
  scene.background = skyTexture;
  scene.fog = new THREE.Fog(palette.fog, 140, 720);

  scene.add(new THREE.HemisphereLight(palette.hemiSky, palette.hemiGround, palette.hemiIntensity));
  const sun = new THREE.DirectionalLight(palette.sun, palette.sunIntensity);
  sun.position.copy(palette.sunDirection).multiplyScalar(200);
  scene.add(sun);

  if (quality !== "low") {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envMap = pmrem.fromEquirectangular(skyTexture).texture;
    scene.environment = envMap;
    scene.environmentIntensity = 0.55;
    pmrem.dispose();
  }
}
