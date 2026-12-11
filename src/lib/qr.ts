import QRCode from "qrcode";

/** High-contrast PNG (dark on white) so phone cameras and gate scanners read it reliably. */
export function qrPng(text: string): Promise<Buffer> {
  return QRCode.toBuffer(text, { width: 520, margin: 2, errorCorrectionLevel: "M" });
}

export function qrSvg(text: string): Promise<string> {
  return QRCode.toString(text, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
}
