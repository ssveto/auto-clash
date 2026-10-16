/**
 * `ui/qr.ts` draws the join link inside the lobby's `room_created` handler. It wraps a vendored
 * encoder that **throws** for a payload too large for version 40, so the wrapper must return false
 * instead of letting that escape into the WebSocket message loop. Node has no 2D canvas, so the
 * canvas is stubbed (the encoder itself is pure maths).
 */
import assert from "node:assert/strict";
import test from "node:test";

interface StubCanvas {
  width: number;
  height: number;
  drawn: number;
  getContext(kind: string): unknown;
}

function stubCanvas(withContext = true): StubCanvas {
  const canvas: StubCanvas = {
    width: 0,
    height: 0,
    drawn: 0,
    getContext: (kind: string) =>
      withContext && kind === "2d"
        ? {
            fillStyle: "",
            fillRect: () => {
              canvas.drawn += 1;
            },
          }
        : null,
  };
  return canvas;
}

const { drawQr } = await import("../src/ui/qr.js");

test("drawQr draws a join link and sizes the canvas to the code", () => {
  const canvas = stubCanvas();
  const ok = drawQr(canvas as unknown as HTMLCanvasElement, "https://192.168.1.20:8443/?room=ABCDE", 5, 3);
  assert.equal(ok, true);
  assert.ok(canvas.width > 0 && canvas.height > 0, "the canvas was sized");
  assert.equal(canvas.width, canvas.height, "a QR canvas is square");
  assert.ok(canvas.drawn > 1, "at least the quiet zone and one module were painted");
});

test("drawQr returns false instead of throwing when the payload cannot be encoded", () => {
  const canvas = stubCanvas();
  assert.doesNotThrow(() => {
    const ok = drawQr(canvas as unknown as HTMLCanvasElement, "x".repeat(8000));
    assert.equal(ok, false, "an unencodable payload reports failure");
  });
  assert.equal(canvas.width, 0, "nothing was drawn");
});

test("drawQr returns false when the 2D context is unavailable", () => {
  const canvas = stubCanvas(false);
  assert.equal(drawQr(canvas as unknown as HTMLCanvasElement, "https://x/?room=ABCDE"), false);
});

test("drawQr handles an empty string without throwing", () => {
  const canvas = stubCanvas();
  assert.doesNotThrow(() => drawQr(canvas as unknown as HTMLCanvasElement, ""));
});
