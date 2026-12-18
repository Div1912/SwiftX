import type { CatRig } from "./CatModel";
import type { CatLocomotionState } from "./types";

/**
 * Multi-joint procedural tail controller adapted for quadruped standing, walking balance,
 * playful stretch arch, seated curl, and curled sleeping wrap.
 */
export class CatTailController {
  private t = 0;
  private curSpeed = 1.6;
  private curAmpZ = 0.14;
  private curAmpX = 0.05;
  private curBaseX = -0.82;
  private curBaseZ = -0.28;
  private curCurl = 0.22;

  public update(rig: CatRig, dt: number, state: CatLocomotionState, speedNorm: number, hovered: boolean) {
    let speed = 1.5;
    let ampZ = 0.14;
    let ampX = 0.04;
    let baseX = -0.78;
    let baseZ = -0.22;
    let curl = 0.22;

    const isWalking =
      state === "WALKING" ||
      state === "CURIOUS_WALKING" ||
      state === "APPROACHING_TARGET" ||
      state === "RETURNING_HOME";

    if (isWalking) {
      // High cheerful confident question-mark tail while walking!
      speed = 3.2 + speedNorm * 2.8;
      ampZ = 0.16 + speedNorm * 0.12;
      ampX = 0.08;
      baseX = -0.42;
      baseZ = 0;
      curl = 0.28;
    } else if (state === "STRETCHING") {
      // Joyful vertical arch during play-bow stretch!
      speed = 2.4;
      ampZ = 0.08;
      ampX = 0.04;
      baseX = -0.18;
      baseZ = 0;
      curl = 0.34;
    } else if (state === "CELEBRATING") {
      speed = 6.5;
      ampZ = 0.30;
      ampX = 0.12;
      baseX = -0.35;
      baseZ = 0;
      curl = 0.32;
    } else if (state === "SLEEPING") {
      speed = 0.5;
      ampZ = 0.025;
      ampX = 0.02;
      baseX = -1.42;
      baseZ = -0.88;
      curl = 0.48;
    } else if (state === "WAKING_UP" || state === "STANDING") {
      speed = 3.0;
      ampZ = 0.18;
      ampX = 0.06;
      baseX = -0.52;
      baseZ = 0;
      curl = 0.24;
    } else if (state === "POINTING" || state === "EXPLAINING" || state === "LOOKING_AT_TARGET") {
      speed = 2.2;
      ampZ = 0.14;
      ampX = 0.05;
      baseX = -0.68;
      baseZ = -0.30;
      curl = 0.24;
    } else if (hovered) {
      speed = 4.2;
      ampZ = 0.24;
      ampX = 0.08;
      baseX = -0.48;
      baseZ = -0.22;
      curl = 0.26;
    }

    const k = 1 - Math.exp(-dt * 5.2);
    this.curSpeed += (speed - this.curSpeed) * k;
    this.curAmpZ += (ampZ - this.curAmpZ) * k;
    this.curAmpX += (ampX - this.curAmpX) * k;
    this.curBaseX += (baseX - this.curBaseX) * k;
    this.curBaseZ += (baseZ - this.curBaseZ) * k;
    this.curCurl += (curl - this.curCurl) * k;
    this.t += dt * this.curSpeed;

    const joints = rig.tailJoints;
    for (let i = 0; i < joints.length; i++) {
      const j = joints[i];
      const phase = this.t - i * 0.68;
      const w = 0.55 + i * 0.16;
      if (i === 0) {
        j.rotation.x = this.curBaseX + Math.sin(phase * 0.7) * this.curAmpX;
        j.rotation.y = Math.cos(phase * 0.5) * 0.1;
        j.rotation.z = this.curBaseZ + Math.sin(phase) * this.curAmpZ * 0.75;
      } else {
        const s = i === 1 ? -this.curCurl * 0.45 : i === 2 ? this.curCurl * 0.3 : this.curCurl * 0.55;
        j.rotation.x = s * 0.45 + Math.cos(phase * 0.8) * this.curAmpX * w;
        j.rotation.z = s * 0.6 + Math.sin(phase) * this.curAmpZ * w;
      }
    }
  }
}
