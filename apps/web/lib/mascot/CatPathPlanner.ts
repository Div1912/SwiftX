import type { Point2D } from "./types";

/** Clamp a cat stand coordinate comfortably inside the visible viewport so paws & ears never clip. */
export function clampToViewport(pos: Point2D, vw: number, vh: number, isMobile: boolean): Point2D {
  const padX = isMobile ? 56 : 86;
  const padTop = isMobile ? 96 : 118;
  const padBottom = isMobile ? 86 : 36;
  return {
    x: Math.max(padX, Math.min(vw - padX, pos.x)),
    y: Math.max(padTop, Math.min(vh - padBottom, pos.y)),
  };
}

/**
 * Generates smooth curved waypoints from start -> goal while gently arcing away from
 * the center of content so Mochi strolls around cards/text rather than bulldozing across them.
 */
export function planCatPath(
  start: Point2D,
  goal: Point2D,
  vw: number,
  vh: number,
  isMobile: boolean
): Point2D[] {
  const safeGoal = clampToViewport(goal, vw, vh, isMobile);
  const dx = safeGoal.x - start.x;
  const dy = safeGoal.y - start.y;
  const dist = Math.hypot(dx, dy);

  if (dist < 16) return [safeGoal];

  // For longer journeys add a gentle organic curve biased away from the horizontal middle of the page
  if (dist > 140) {
    const midX = (start.x + safeGoal.x) * 0.5;
    const midY = (start.y + safeGoal.y) * 0.5;
    const arcPush = Math.min(84, dist * 0.16);
    const perpX = -dy / dist;
    const perpY = dx / dist;
    // Choose whichever arc bends slightly closer to the nearest side edge/gutter
    const candA = clampToViewport({ x: midX + perpX * arcPush, y: midY + perpY * arcPush }, vw, vh, isMobile);
    const candB = clampToViewport({ x: midX - perpX * arcPush, y: midY - perpY * arcPush }, vw, vh, isMobile);
    const edgeScore = (p: Point2D) => Math.abs(p.x - vw * 0.5);
    const mid = edgeScore(candA) >= edgeScore(candB) ? candA : candB;

    return [mid, safeGoal];
  }

  return [safeGoal];
}
