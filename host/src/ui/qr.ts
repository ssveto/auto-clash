/**
 * QR rendering for the join link. Wraps the vendored `qrcode-generator` (MIT) so the host can show
 * a scannable code on screen — phones scan it instead of typing the room code and URL.
 */
import qrcode from "./vendor/qrcode.js";

/**
 * Draw `text` as a QR code onto `canvas`. `typeNumber` 0 auto-selects the smallest version that
 * fits. Uses white quiet-zone margins so phone cameras lock on quickly.
 *
 * Returns false (and draws nothing) when the text cannot be encoded — the vendor encoder throws
 * once the payload exceeds version 40, and callers draw from a WebSocket handler where a throw
 * would break the rest of the message.
 */
export function drawQr(canvas: HTMLCanvasElement, text: string, moduleSize = 4, quiet = 3): boolean {
  let qr: ReturnType<typeof qrcode>;
  try {
    qr = qrcode(0, "M");
    qr.addData(text);
    qr.make();
  } catch (error) {
    console.error("qr: could not encode the join link", error);
    return false;
  }
  const count = qr.getModuleCount();
  const size = (count + quiet * 2) * moduleSize;
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx === null) return false;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = "#0b0e13";
  for (let row = 0; row < count; row += 1) {
    for (let col = 0; col < count; col += 1) {
      if (qr.isDark(row, col)) {
        ctx.fillRect((col + quiet) * moduleSize, (row + quiet) * moduleSize, moduleSize, moduleSize);
      }
    }
  }
  return true;
}
