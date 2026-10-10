/**
 * Type shim for the vendored `qrcode-generator` (MIT, © 2009 Kazuhiko Arase). The runtime file is
 * `qrcode.js` (a UMD/CommonJS module); esbuild bundles it and this declaration gives it types.
 */
export interface QrCode {
  addData(data: string): void;
  make(): void;
  getModuleCount(): number;
  isDark(row: number, col: number): boolean;
}

declare function qrcode(
  typeNumber: number,
  errorCorrectionLevel: "L" | "M" | "Q" | "H"
): QrCode;

export default qrcode;
