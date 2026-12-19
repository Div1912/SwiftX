// Scroll position (0..1) to what the shared credit story shows. No three.js here, so the page can use it at once.
export const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const win = (x: number, a: number, b: number) => clamp((x - a) / (b - a));
export const smooth = (t: number) => t * t * (3 - 2 * t);

/** What the card and the page both show at a given scroll position. */
export function sharedState(p: number) {
  const used = 20 * smooth(win(p, 0.32, 0.47));
  const declined = p > 0.54 && p < 0.74, revoked = p > 0.815;
  return { used, left: 50 - used, declined, revoked, step: p < 0.25 ? 0 : p < 0.52 ? 1 : p < 0.755 ? 2 : 3 };
}
