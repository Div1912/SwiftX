// The USDC and XLM marks, drawn straight onto a canvas with no network. The 3D scenes paint these first, so a coin
// always shows its symbol, then the real logo over them when it loads. On some browsers the remote logo never loads
// for a canvas (a copy cached without CORS headers is refused), which left plain blue discs on laptops.

const USDC_DOLLAR = new Path2D("M23.6 22.1c0-2.4-1.5-3.2-4.5-3.6-2.1-.3-2.5-.8-2.5-1.7 0-.9.7-1.4 2-1.4 1.2 0 1.9.4 2.2 1.4.1.2.3.3.5.3h1.1c.3 0 .5-.2.5-.5v-.1c-.3-1.4-1.4-2.4-2.9-2.6v-1.5c0-.3-.2-.5-.5-.6h-1c-.3 0-.5.2-.6.6v1.4c-1.9.3-3.1 1.5-3.1 3.1 0 2.3 1.4 3.1 4.4 3.5 2 .4 2.7.9 2.7 1.8s-.9 1.6-2.1 1.6c-1.7 0-2.3-.7-2.5-1.7-.1-.3-.3-.4-.5-.4H15c-.3 0-.5.2-.5.5v.1c.3 1.6 1.3 2.7 3.4 3v1.5c0 .3.2.5.6.6h1c.3 0 .5-.2.6-.6v-1.5c1.9-.3 3.1-1.6 3.1-3.3z");

/** The USDC mark in a `size` square at x, y: blue disc, the two open rings and the dollar sign. */
export function drawUsdc(g: CanvasRenderingContext2D, x: number, y: number, size: number) {
  const k = size / 38;
  g.save(); g.translate(x, y); g.scale(k, k);
  g.fillStyle = "#2775ca"; g.beginPath(); g.arc(19, 19, 19, 0, Math.PI * 2); g.fill();
  g.strokeStyle = "#fff"; g.lineWidth = 2.1; g.lineCap = "round";
  g.beginPath(); g.arc(19, 19, 13.6, Math.PI * 0.62, Math.PI * 1.38); g.stroke();
  g.beginPath(); g.arc(19, 19, 13.6, -Math.PI * 0.38, Math.PI * 0.38); g.stroke();
  g.fillStyle = "#fff"; g.fill(USDC_DOLLAR);
  g.restore();
}

/** The XLM mark in a `size` square at x, y: dark disc, the tilted orbit and its two dots. */
export function drawXlm(g: CanvasRenderingContext2D, x: number, y: number, size: number) {
  const k = size / 38;
  g.save(); g.translate(x, y); g.scale(k, k);
  g.fillStyle = "#171b26"; g.beginPath(); g.arc(19, 19, 19, 0, Math.PI * 2); g.fill();
  g.strokeStyle = "#fff"; g.lineWidth = 1.8;
  g.beginPath(); g.ellipse(19, 19, 10, 4.2, (-28 * Math.PI) / 180, 0, Math.PI * 2); g.stroke();
  g.fillStyle = "#fff"; g.beginPath(); g.arc(19, 19, 2.4, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.arc(27.6, 14.2, 1.8, 0, Math.PI * 2); g.fill();
  g.restore();
}

/** True when a remote logo loaded and can be drawn onto a canvas. */
export const loaded = (img: HTMLImageElement) => img.complete && img.naturalWidth > 0;
