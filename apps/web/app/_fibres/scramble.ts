const GLYPHS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+-*/";

/**
 * Renders a deterministic left-to-right glyph scramble for a given elapsed time (seconds).
 * Unresolved characters render at 45% opacity; spaces are preserved.
 */
export function scrambleLine(
  target: string,
  elapsedSec: number,
  seedOffset = 0,
  instant = false,
): { resolved: string; pending: string; done: boolean } {
  if (instant || elapsedSec >= target.length * 0.028) {
    return { resolved: target, pending: "", done: true };
  }
  if (elapsedSec <= 0) {
    let pending = "";
    for (let i = 0; i < target.length; i++) {
      const ch = target[i];
      pending += ch === " " ? " " : GLYPHS[(i * 7 + seedOffset) % GLYPHS.length];
    }
    return { resolved: "", pending, done: false };
  }

  const resolvedCount = Math.min(target.length, Math.floor(elapsedSec / 0.028));
  const resolved = target.slice(0, resolvedCount);
  const tick = Math.floor(elapsedSec * 24);
  let pending = "";
  for (let i = resolvedCount; i < target.length; i++) {
    const ch = target[i];
    if (ch === " ") {
      pending += " ";
    } else {
      const idx = (i * 13 + tick * 5 + seedOffset) % GLYPHS.length;
      pending += GLYPHS[idx];
    }
  }
  return { resolved, pending, done: resolvedCount >= target.length };
}
