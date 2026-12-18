import type { GazeTarget } from "./types";

/**
 * Tracks desktop cursor position, hover, touch activity, and inactivity timer
 * so the cat naturally follows the user, reacts on hover, and falls gently asleep when idle.
 */
export class CatInteractionController {
  private gaze: GazeTarget = { x: 0, y: 0, active: false };
  private explicitTarget: { x: number; y: number } | null = null;
  private lastActivity = Date.now();
  private canvasEl: HTMLElement | null = null;
  private onWake?: () => void;
  private isTouch = false;

  private readonly handleMove = (e: PointerEvent) => {
    if (e.pointerType === "touch") return;
    this.lastActivity = Date.now();
    this.onWake?.();
    if (!this.canvasEl) return;
    const rect = this.canvasEl.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.44;
    const nx = (e.clientX - cx) / Math.max(window.innerWidth * 0.42, 220);
    const ny = (cy - e.clientY) / Math.max(window.innerHeight * 0.42, 220);
    this.gaze = {
      x: Math.max(-1, Math.min(1, nx)),
      y: Math.max(-1, Math.min(1, ny)),
      active: true,
    };
  };

  private readonly handleLeave = () => {
    this.gaze = { x: 0, y: 0, active: false };
  };

  private readonly handleTouchOrKey = () => {
    this.lastActivity = Date.now();
    this.onWake?.();
  };

  constructor(onWake?: () => void) {
    this.onWake = onWake;
    if (typeof window !== "undefined") {
      this.isTouch = window.matchMedia?.("(pointer: coarse)").matches ?? false;
      if (!this.isTouch) {
        window.addEventListener("pointermove", this.handleMove, { passive: true });
        document.addEventListener("pointerleave", this.handleLeave);
      }
      window.addEventListener("pointerdown", this.handleTouchOrKey, { passive: true });
      window.addEventListener("keydown", this.handleTouchOrKey, { passive: true });
    }
  }

  public setAnchorElement(el: HTMLElement | null) {
    this.canvasEl = el;
  }

  /** Direct cat's gaze toward a real DOM element center (used during spotlight tours / pointing). */
  public setExplicitTargetScreen(pos: { x: number; y: number } | null) {
    this.explicitTarget = pos;
    if (pos) {
      this.lastActivity = Date.now();
      this.onWake?.();
    }
  }

  public getGazeTarget(): GazeTarget {
    if (this.explicitTarget && this.canvasEl) {
      const rect = this.canvasEl.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.44;
      return {
        x: Math.max(-1, Math.min(1, (this.explicitTarget.x - cx) / Math.max(window.innerWidth * 0.32, 180))),
        y: Math.max(-1, Math.min(1, (cy - this.explicitTarget.y) / Math.max(window.innerHeight * 0.32, 180))),
        active: true,
        screenX: this.explicitTarget.x,
        screenY: this.explicitTarget.y,
      };
    }
    return this.gaze;
  }

  public getIdleSeconds(): number {
    return (Date.now() - this.lastActivity) / 1000;
  }

  public wake() {
    this.lastActivity = Date.now();
  }

  public dispose() {
    if (typeof window !== "undefined") {
      window.removeEventListener("pointermove", this.handleMove);
      document.removeEventListener("pointerleave", this.handleLeave);
      window.removeEventListener("pointerdown", this.handleTouchOrKey);
      window.removeEventListener("keydown", this.handleTouchOrKey);
    }
  }
}
