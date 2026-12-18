import type { CatRig } from "./CatModel";
import type { GazeTarget } from "./types";

/**
 * Controlled eye + head gaze tracking with smooth damping,
 * upward thinking glance, downward sleepy drift, and clean return-to-neutral.
 */
export class CatEyeTracking {
  private curX = 0;
  private curY = 0;
  private targetX = 0;
  private targetY = 0;
  private idleGlanceTimer = 3.2;
  private idleX = 0;
  private idleY = 0;

  public update(
    rig: CatRig,
    dt: number,
    gaze: GazeTarget,
    mode: { thinking?: boolean; sleepy?: boolean; sleeping?: boolean }
  ): { headYaw: number; headPitch: number } {
    if (mode.sleeping) {
      this.targetX = 0;
      this.targetY = -0.35;
    } else if (mode.thinking) {
      this.targetX = 0.25;
      this.targetY = 0.62;
    } else if (mode.sleepy) {
      this.targetX = 0;
      this.targetY = -0.28;
    } else if (gaze.active) {
      this.targetX = Math.max(-1, Math.min(1, gaze.x));
      this.targetY = Math.max(-1, Math.min(1, gaze.y));
    } else {
      // Gentle occasional curious glance while idle
      this.idleGlanceTimer -= dt;
      if (this.idleGlanceTimer <= 0) {
        if (Math.random() < 0.45) {
          this.idleX = 0;
          this.idleY = 0;
          this.idleGlanceTimer = 2.4 + Math.random() * 2.6;
        } else {
          this.idleX = (Math.random() - 0.5) * 0.72;
          this.idleY = (Math.random() - 0.42) * 0.38;
          this.idleGlanceTimer = 1.6 + Math.random() * 2.0;
        }
      }
      this.targetX = this.idleX;
      this.targetY = this.idleY;
    }

    const damp = 1 - Math.exp(-dt * 8.2);
    this.curX += (this.targetX - this.curX) * damp;
    this.curY += (this.targetY - this.curY) * damp;

    // Move pupils subtly inside the curved anime iris (clamped naturally)
    const px = this.curX * 0.036;
    const py = this.curY * 0.030;
    for (const eye of [rig.leftEye, rig.rightEye]) {
      eye.pupil.position.x = px;
      eye.pupil.position.y = 0.004 + py;
      eye.catchGroup.position.x = px * 0.3;
      eye.catchGroup.position.y = py * 0.3;
    }

    return {
      headYaw: this.curX * 0.28,
      headPitch: -this.curY * 0.20,
    };
  }
}
