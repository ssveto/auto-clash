import * as THREE from "three";
import { Pass } from "three/examples/jsm/postprocessing/Pass.js";

import type { ViewRect } from "./renderer";

/**
 * Renders the scene into a single render target using the same N scissored viewports as the direct
 * path. `RenderPass` only knows one camera, so this is the split-screen equivalent for a
 * post-processing chain (bloom reads the target afterwards).
 */
export class MultiViewPass extends Pass {
  private scene: THREE.Scene | null = null;
  private cameras: THREE.Camera[] = [];
  private rects: ViewRect[] = [];
  /** CPU time per `renderer.render()` call, one entry per view (mirrors the direct path). */
  readonly viewMs: number[] = [];

  constructor() {
    super();
    // Like RenderPass: write the scene into the composer's read buffer and do NOT swap, so the
    // following bloom/output passes read the rendered image.
    this.needsSwap = false;
  }

  setViews(scene: THREE.Scene, cameras: THREE.Camera[], rects: ViewRect[]): void {
    this.scene = scene;
    this.cameras = cameras;
    this.rects = rects;
  }

  override render(
    renderer: THREE.WebGLRenderer,
    _writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget
  ): void {
    const scene = this.scene;
    if (scene === null) return;
    const size = renderer.getSize(new THREE.Vector2());
    renderer.setRenderTarget(this.renderToScreen ? null : readBuffer);

    // Clear the whole buffer once (letterbox gaps from renderScale < 1 must not show stale pixels),
    // then clear each scissored view via the per-view `render()`.
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, size.x, size.y);
    renderer.clear();
    renderer.setScissorTest(true);

    this.viewMs.length = this.cameras.length;
    for (let i = 0; i < this.cameras.length; i += 1) {
      const rect = this.rects[i];
      renderer.setViewport(rect.x, rect.y, rect.width, rect.height);
      renderer.setScissor(rect.x, rect.y, rect.width, rect.height);
      const started = performance.now();
      renderer.render(scene, this.cameras[i]);
      this.viewMs[i] = performance.now() - started;
    }

    // Later passes (bloom, output) draw full-screen quads; a leftover scissor/viewport would
    // clip and misplace them.
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, size.x, size.y);
  }
}
