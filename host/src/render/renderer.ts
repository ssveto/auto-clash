import * as THREE from "three";

import type { HostConfig } from "../config";

export interface ViewRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Per-frame draw statistics, accumulated across every scissored viewport. */
export interface RenderStats {
  drawCalls: number;
  triangles: number;
  /** CPU time spent in each `renderer.render()` call this frame (ms), one entry per view. */
  viewMs: number[];
}

/**
 * One WebGLRenderer, N viewports. Each player gets a scissored viewport on a single canvas —
 * cheaper and more controllable than N canvases, and the viewport count stays a config value.
 */
export class ViewportRenderer {
  readonly renderer: THREE.WebGLRenderer;
  private readonly viewMs: number[] = [];

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly config: HostConfig
  ) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = false;
    // ACES + sRGB gives the colour response the sky/fog/emissives are tuned against.
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setScissorTest(true);
    // With N viewports we call render() N times per frame; three would reset the counters each
    // time. Disable auto-reset and clear once per frame so stats cover all views combined.
    this.renderer.info.autoReset = false;
  }

  resize(): void {
    const width = this.canvas.clientWidth || window.innerWidth;
    const height = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(width, height, false);
  }

  renderViews(scene: THREE.Scene, cameras: THREE.Camera[]): void {
    const size = this.renderer.getSize(new THREE.Vector2());
    const rects = gridRects(cameras.length, size.x, size.y, this.config.renderScale);
    this.renderer.info.reset();
    this.viewMs.length = cameras.length;
    for (let i = 0; i < cameras.length; i += 1) {
      const rect = rects[i];
      this.renderer.setViewport(rect.x, rect.y, rect.width, rect.height);
      this.renderer.setScissor(rect.x, rect.y, rect.width, rect.height);
      const started = performance.now();
      this.renderer.render(scene, cameras[i]);
      this.viewMs[i] = performance.now() - started;
    }
  }

  stats(): RenderStats {
    return {
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      viewMs: [...this.viewMs],
    };
  }
}

/** Split-screen rectangles in CSS pixels (three uses bottom-left viewport origin). */
export function gridRects(
  count: number,
  width: number,
  height: number,
  scale: number
): ViewRect[] {
  const cells = cellsFor(count);
  return cells.map((cell) => {
    const cellWidth = width * (cell.right - cell.left);
    const cellHeight = height * (cell.top - cell.bottom);
    const w = cellWidth * scale;
    const h = cellHeight * scale;
    return {
      x: width * cell.left + (cellWidth - w) / 2,
      y: height * cell.bottom + (cellHeight - h) / 2,
      width: w,
      height: h,
    };
  });
}

interface Cell {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

function cellsFor(count: number): Cell[] {
  switch (count) {
    case 1:
      return [{ left: 0, top: 1, right: 1, bottom: 0 }];
    case 2:
      return [
        { left: 0, top: 1, right: 1, bottom: 0.5 },
        { left: 0, top: 0.5, right: 1, bottom: 0 },
      ];
    case 3:
      return [
        { left: 0, top: 1, right: 1, bottom: 0.5 },
        { left: 0, top: 0.5, right: 0.5, bottom: 0 },
        { left: 0.5, top: 0.5, right: 1, bottom: 0 },
      ];
    default:
      return [
        { left: 0, top: 1, right: 0.5, bottom: 0.5 },
        { left: 0.5, top: 1, right: 1, bottom: 0.5 },
        { left: 0, top: 0.5, right: 0.5, bottom: 0 },
        { left: 0.5, top: 0.5, right: 1, bottom: 0 },
      ];
  }
}
