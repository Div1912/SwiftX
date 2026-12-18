import { clampToViewport } from "./CatPathPlanner";
import type { ResolvedTarget, SectionStop } from "./types";

/**
 * Resolves a real DOM section/element into a safe adjacent stand/sit coordinate
 * where Mochi sits right beside the content without covering text, buttons, or images.
 */
export function resolveTargetStop(
  stop: SectionStop,
  vw: number,
  vh: number,
  isMobile: boolean
): ResolvedTarget | null {
  if (typeof document === "undefined") return null;
  const el = document.querySelector(stop.selector) as HTMLElement | null;
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  if (rect.width < 12 || rect.height < 12) return null;

  // Focus element inside the section (e.g., primary button Mochi points toward)
  const focusEl = stop.focusSelector
    ? ((document.querySelector(stop.focusSelector) as HTMLElement | null) ?? el)
    : el;
  const fRect = focusEl.getBoundingClientRect();
  const focusPos = {
    x: fRect.left + fRect.width * 0.5,
    y: Math.max(80, Math.min(vh - 80, fRect.top + fRect.height * 0.5)),
  };

  // On mobile choose a clear lower/upper edge near the visible section
  if (isMobile) {
    const mobileY = Math.min(vh - 96, Math.max(118, rect.bottom + 18));
    const side: -1 | 1 = rect.left + rect.width * 0.5 > vw * 0.5 ? -1 : 1;
    const rawX = side === 1 ? vw - 66 : 66;
    return {
      id: stop.id,
      standPos: clampToViewport({ x: rawX, y: mobileY }, vw, vh, true),
      focusPos,
      side,
      element: el,
    };
  }

  // On desktop sit neatly beside the element on whichever side has more breathing room
  const margin = 84;
  const spaceRight = vw - rect.right;
  const spaceLeft = rect.left;

  let side: -1 | 1;
  if (stop.preferSide === "right" && spaceRight > 130) side = 1;
  else if (stop.preferSide === "left" && spaceLeft > 130) side = -1;
  else side = spaceRight >= spaceLeft ? 1 : -1;

  // If element spans almost the entire viewport width, perch comfortably at its lower-right/left safe margin
  let rawX: number;
  if (side === 1 && spaceRight >= 120) {
    rawX = rect.right + margin;
  } else if (side === -1 && spaceLeft >= 120) {
    rawX = rect.left - margin;
  } else {
    rawX = side === 1 ? vw - 108 : 108;
  }

  // Vertical anchor aligned near the lower open margin when full-width, otherwise beside the card's lower-middle
  const isFullWidth = rect.width > vw * 0.78;
  const visibleTop = Math.max(96, rect.top);
  const visibleBottom = Math.min(vh - 38, rect.bottom);
  const rawY = isFullWidth
    ? vh - 44
    : visibleBottom > visibleTop
      ? Math.min(vh - 46, Math.max(140, visibleTop + (visibleBottom - visibleTop) * 0.78))
      : vh - 62;

  return {
    id: stop.id,
    standPos: clampToViewport({ x: rawX, y: rawY }, vw, vh, false),
    focusPos,
    side,
    element: el,
  };
}
