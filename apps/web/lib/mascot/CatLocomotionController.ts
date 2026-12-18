import { CatExpressionController } from "./CatExpressionController";
import { CatEyeTracking } from "./CatEyeTracking";
import type { CatLegRig, CatRig } from "./CatModel";
import { CatTailController } from "./CatTailController";
import type { CatExpression, CatLocomotionState, GazeTarget } from "./types";

/**
 * 2-bone analytical IK solver for a cat leg in the hip's sagittal plane (Y up, Z forward).
 * Keeps paws planted cleanly on the ground plane during stance and lifts them smoothly in swing!
 */
function solveLegIK(leg: CatLegRig, targetDz: number, targetDy: number, pawAngleX = 0) {
  const L1 = leg.upperLen;
  const L2 = leg.lowerLen;
  const maxReach = (L1 + L2) * 0.992;
  const minReach = 0.11;

  const distRaw = Math.hypot(targetDz, targetDy);
  const dist = Math.max(minReach, Math.min(maxReach, distRaw));

  // Base angle from straight down (-Y) toward forward (+Z): atan2(dz, -dy)
  // Remember Three.js right-hand rotation around +X: -rx swings (0,-1,0) toward +Z!
  const dirAngle = Math.atan2(targetDz, -targetDy);

  // Law of cosines for knee bend angle
  const cosKnee = Math.max(-1, Math.min(1, (L1 * L1 + L2 * L2 - dist * dist) / (2 * L1 * L2)));
  const kneeInterior = Math.acos(cosKnee);
  const bend = Math.PI - kneeInterior;

  const cosHipOffset = Math.max(-1, Math.min(1, (L1 * L1 + dist * dist - L2 * L2) / (2 * L1 * dist)));
  const hipOffset = Math.acos(cosHipOffset);

  let hipRx: number;
  let kneeRx: number;

  if (leg.isFront) {
    // Front leg: elbow bends gently BACKWARD (-Z) -> upper swings forward (-), knee bends forward (+)
    hipRx = -(dirAngle - hipOffset * 0.55);
    kneeRx = -bend * 0.65;
  } else {
    // Hind leg: knee points FORWARD (+Z) -> upper swings forward (-), hock/lower bends back (+)
    hipRx = -(dirAngle + hipOffset * 0.85);
    kneeRx = bend * 0.92;
  }

  leg.hipPivot.rotation.x = hipRx;
  leg.kneePivot.rotation.x = kneeRx;
  // Counter-rotate paw so sole stays level with ground!
  leg.pawPivot.rotation.x = -(hipRx + kneeRx) + pawAngleX;
}

/**
 * Core quadruped animation & gait engine:
 * - Stride-locked diagonal 4-beat feline walking cycle (paws NEVER slide!)
 * - Seamless morphing between seated, play-bow stretch, 4-legged stand, walk, point, celebrate & sleep!
 * - Smooth 3D heading turns matching movement direction.
 */
export class CatLocomotionController {
  private state: CatLocomotionState = "IDLE_SITTING";
  private gaitPhase = 0; // advances strictly with real ground distance traveled!
  private time = 0;
  private stateTime = 0;
  private sitBlend = 1.0; // 1 = seated upright, 0 = standing on all four legs
  private stretchBlend = 0.0;
  private sleepBlend = 0.0;
  private earTwitchTimer = 2.6;
  private earTwitchSide: -1 | 1 = 1;
  private earTwitchPhase = 0;
  private hovered = false;
  private reducedMotion = false;
  private currentHeadingY = -0.18;
  private targetHeadingY = -0.18;

  public readonly expressions = new CatExpressionController();
  public readonly eyeTracking = new CatEyeTracking();
  public readonly tail = new CatTailController();

  constructor() {
    if (typeof window !== "undefined" && window.matchMedia) {
      this.reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    }
  }

  public setState(next: CatLocomotionState, expr?: CatExpression) {
    if (next !== this.state) {
      this.state = next;
      this.stateTime = 0;
    }
    if (expr) {
      this.expressions.setExpression(expr);
      return;
    }
    const defaultExpr: Record<CatLocomotionState, CatExpression> = {
      IDLE_SITTING: "neutral",
      WAKING_UP: "surprised",
      STRETCHING: "happy",
      STANDING: "curious",
      WALKING: "happy",
      CURIOUS_WALKING: "curious",
      APPROACHING_TARGET: "curious",
      TURNING: "curious",
      LOOKING_AT_TARGET: "curious",
      POINTING: "happy",
      SITTING: "neutral",
      EXPLAINING: "happy",
      WAITING_FOR_USER: "neutral",
      CELEBRATING: "excited",
      RETURNING_HOME: "neutral",
      SLEEPING: "sleepy",
    };
    this.expressions.setExpression(defaultExpr[next]);
  }

  public getState(): CatLocomotionState {
    return this.state;
  }

  public setHovered(h: boolean) {
    if (h && !this.hovered) {
      this.earTwitchSide = Math.random() > 0.5 ? 1 : -1;
      this.earTwitchPhase = 0.001;
    }
    this.hovered = h;
  }

  public setTargetHeading(radY: number) {
    this.targetHeadingY = radY;
  }

  public update(
    rig: CatRig,
    dt: number,
    opts: {
      speedPx: number;
      maxSpeedPx: number;
      headingRadY: number;
      gaze: GazeTarget;
      pointSide: -1 | 1;
    }
  ) {
    const safeDt = Math.min(dt, 0.05);
    this.time += safeDt;
    this.stateTime += safeDt;
    const motion = this.reducedMotion ? 0.25 : 1.0;

    // Determine target body posture blends
    const isWalking =
      this.state === "WALKING" ||
      this.state === "CURIOUS_WALKING" ||
      this.state === "APPROACHING_TARGET" ||
      this.state === "RETURNING_HOME" ||
      opts.speedPx > 14;

    const sitGoal =
      isWalking || this.state === "STANDING" || this.state === "STRETCHING" || this.state === "TURNING"
        ? 0.0
        : 1.0;
    const stretchGoal = this.state === "STRETCHING" ? 1.0 : 0.0;
    const sleepGoal = this.state === "SLEEPING" ? 1.0 : 0.0;

    const postureK = 1 - Math.exp(-safeDt * 8.2);
    this.sitBlend += (sitGoal - this.sitBlend) * postureK;
    this.stretchBlend += (stretchGoal - this.stretchBlend) * postureK;
    this.sleepBlend += (sleepGoal - this.sleepBlend) * postureK;

    // Smooth shortest-angle heading rotation
    this.targetHeadingY = opts.headingRadY;
    let deltaAngle = this.targetHeadingY - this.currentHeadingY;
    while (deltaAngle > Math.PI) deltaAngle -= Math.PI * 2;
    while (deltaAngle < -Math.PI) deltaAngle += Math.PI * 2;
    this.currentHeadingY += deltaAngle * (1 - Math.exp(-safeDt * 9.5));
    rig.root.rotation.y = this.currentHeadingY;

    // Stride-locked gait phase! One full cycle ≈ 88px of horizontal cat travel -> zero foot sliding!
    const speedNorm = Math.min(1, opts.speedPx / Math.max(opts.maxSpeedPx, 1));
    if (opts.speedPx > 6) {
      this.gaitPhase = (this.gaitPhase + (opts.speedPx / 92) * safeDt * Math.PI * 2) % (Math.PI * 2);
    }

    // Expressions, eye tracking & multi-joint tail balance
    const expr = this.expressions.update(rig, safeDt, {
      talking: this.state === "EXPLAINING",
      sleeping: this.state === "SLEEPING",
    });

    const eyeLook = this.eyeTracking.update(rig, safeDt, opts.gaze, {
      thinking: this.expressions.getExpression() === "thinking",
      sleepy: this.expressions.getExpression() === "sleepy",
      sleeping: this.state === "SLEEPING",
    });

    this.tail.update(rig, safeDt, this.state, speedNorm, this.hovered);

    // Random subtle ear twitching
    this.earTwitchTimer -= safeDt;
    if (this.earTwitchTimer <= 0 && this.state !== "SLEEPING") {
      this.earTwitchSide = Math.random() > 0.5 ? 1 : -1;
      this.earTwitchPhase = 0.001;
      this.earTwitchTimer = 2.6 + Math.random() * 4.4;
    }
    let twitchL = 0;
    let twitchR = 0;
    if (this.earTwitchPhase > 0) {
      this.earTwitchPhase += safeDt;
      const p = this.earTwitchPhase / 0.24;
      if (p >= 1) this.earTwitchPhase = 0;
      else {
        const flick = Math.sin(p * Math.PI * 2) * (1 - p) * 0.24;
        if (this.earTwitchSide === 1) twitchL = flick;
        else twitchR = -flick;
      }
    }

    // ── Body height, spine pitch & subtle gait bounce ────────────────────────
    const breath = Math.sin(this.time * 2.2) * 0.012 * motion;
    const walkBob = isWalking ? Math.abs(Math.sin(this.gaitPhase * 2)) * 0.036 * speedNorm * motion : 0;
    const walkRoll = isWalking ? Math.sin(this.gaitPhase) * 0.045 * speedNorm * motion : 0;
    const walkPitch = isWalking ? Math.cos(this.gaitPhase * 2) * 0.032 * speedNorm * motion : 0;

    let hopY = 0;
    if (this.state === "CELEBRATING") {
      hopY = Math.abs(Math.sin(this.stateTime * Math.PI * 3.4)) * 0.26 * Math.max(0, 1 - this.stateTime / 2.2) * motion;
    } else if (this.state === "WAKING_UP") {
      hopY = Math.sin(Math.min(1, this.stateTime / 0.45) * Math.PI) * 0.06 * motion;
    }

    const baseHeightStand = 0.42;
    const baseHeightSit = 0.34;
    const baseHeightStretch = 0.33;
    const baseHeightSleep = 0.26;

    let bodyY =
      baseHeightStand * (1 - this.sitBlend) + baseHeightSit * this.sitBlend;
    bodyY = bodyY * (1 - this.stretchBlend) + baseHeightStretch * this.stretchBlend;
    bodyY = bodyY * (1 - this.sleepBlend) + baseHeightSleep * this.sleepBlend;
    bodyY += walkBob + hopY + breath * 0.5;

    const spinePitchSit = -0.56; // upright proud seated kitten!
    const spinePitchStretch = 0.38; // real cat play-bow stretch!
    const spinePitchSleep = -0.10;
    let bodyRx = spinePitchSit * this.sitBlend;
    bodyRx = bodyRx * (1 - this.stretchBlend) + spinePitchStretch * this.stretchBlend;
    bodyRx = bodyRx * (1 - this.sleepBlend) + spinePitchSleep * this.sleepBlend;
    bodyRx += walkPitch;

    rig.bodyPivot.position.y = bodyY;
    rig.bodyPivot.rotation.x = bodyRx;
    rig.bodyPivot.rotation.z = walkRoll;
    rig.bodyPivot.scale.set(
      1 - breath * 0.6 + this.sleepBlend * 0.05,
      1 + breath * 0.9 - this.sleepBlend * 0.08,
      1 + this.stretchBlend * 0.08
    );

    // Ground shadow scales softly during jumps
    const sh = Math.max(0.62, 1 - hopY * 0.9);
    rig.shadowMesh.scale.set(1.0 + (1 - this.sitBlend) * 0.16, sh, 1);

    // ── Neck & Head Stabilization (keeps eyes level while walking/sitting/stretching!) ─
    rig.neckPivot.rotation.x = -bodyRx * 0.92;
    rig.headPivot.rotation.x = -bodyRx * 0.08 + eyeLook.headPitch + expr.headPitchX + (this.sleepBlend * 0.34);
    rig.headPivot.rotation.y = eyeLook.headYaw * (isWalking ? 0.45 : 0.9);
    rig.headPivot.rotation.z =
      expr.headTiltZ +
      (this.state === "EXPLAINING" ? Math.sin(this.time * 2.6) * 0.05 : 0) +
      Math.sin(this.time * 0.85) * 0.025 * motion +
      this.sleepBlend * 0.14;

    // Gentle head bob counter-stabilization during walk (matches graceful taller neck!)
    rig.headPivot.position.y = 0.14 - walkBob * 0.35;

    // Ears
    const baseEarZ = 0.26;
    const baseEarX = 0.10;
    rig.leftEarPivot.rotation.z = -(baseEarZ - expr.leftEarZOffset) + twitchL;
    rig.rightEarPivot.rotation.z = baseEarZ + expr.rightEarZOffset + twitchR;
    rig.leftEarPivot.rotation.x = baseEarX + expr.leftEarXOffset + (this.state === "WAKING_UP" ? 0.18 : 0);
    rig.rightEarPivot.rotation.x = baseEarX + expr.rightEarXOffset + (this.state === "WAKING_UP" ? 0.18 : 0);

    // Subtle secondary whisker bounce
    const wb = Math.sin(this.time * 2.2 - 0.8) * 0.025 * motion;
    rig.whiskersLeft.rotation.z = wb + Math.abs(twitchL) * 0.2;
    rig.whiskersRight.rotation.z = -wb - Math.abs(twitchR) * 0.2;

    // ── Articulated 4-Leg IK Gait & Poses ────────────────────────────────────
    // Diagonal 4-beat feline sequence: FL 0.0, HR 0.25, FR 0.50, HL 0.75
    const phases: Record<"fl" | "fr" | "hl" | "hr", number> = {
      fl: 0,
      hr: Math.PI * 0.5,
      fr: Math.PI,
      hl: Math.PI * 1.5,
    };

    const strideLen = 0.165 * speedNorm;
    const liftMax = 0.085 * speedNorm;
    const allLegs: CatLegRig[] = [rig.legs.fl, rig.legs.fr, rig.legs.hl, rig.legs.hr];

    for (const leg of allLegs) {
      // 1) Walking target (hip-relative sagittal plane, compensating for torso pitch)
      const p = (this.gaitPhase + phases[leg.name]) % (Math.PI * 2);
      const u = p / (Math.PI * 2); // 0..1 cycle
      const stanceFrac = 0.62;
      let walkDz = 0;
      let walkDy = -0.37;
      let walkPawTilt = 0;

      if (u < stanceFrac) {
        // Planted stance: paw sweeps smoothly BACKWARD at ground plane y = 0!
        const s = u / stanceFrac;
        walkDz = strideLen * (1 - 2 * s);
        walkDy = -0.375;
      } else {
        // Swing phase: paw lifts cleanly in a curved arc & swings forward!
        const s = (u - stanceFrac) / (1 - stanceFrac);
        walkDz = strideLen * (-1 + 2 * (s * s * (3 - 2 * s)));
        walkDy = -0.375 + Math.sin(s * Math.PI) * liftMax;
        walkPawTilt = Math.sin(s * Math.PI) * -0.35;
      }

      // 2) Seated pose targets (hind tucked snugly along flanks, front planted neatly in front)
      let sitHipDz = leg.isFront ? 0.06 : 0.15;
      let sitHipDy = leg.isFront ? -0.36 : -0.18;
      let sitPawTilt = leg.isFront ? -spinePitchSit : 0.25;

      // 3) Stretch play-bow targets (front paws extended far forward, rump high!)
      const stDz = leg.isFront ? 0.24 : -0.06;
      const stDy = leg.isFront ? -0.25 : -0.39;

      // Blend target seamlessly across standing/walk <-> sit <-> stretch
      let targetDz = walkDz * (1 - this.sitBlend) + sitHipDz * this.sitBlend;
      let targetDy = walkDy * (1 - this.sitBlend) + sitHipDy * this.sitBlend;
      let pawTilt = walkPawTilt * (1 - this.sitBlend) + sitPawTilt * this.sitBlend;

      targetDz = targetDz * (1 - this.stretchBlend) + stDz * this.stretchBlend;
      targetDy = targetDy * (1 - this.stretchBlend) + stDy * this.stretchBlend;

      // Counter-rotate slight bodyPitch into standing leg frame
      leg.hipPivot.rotation.z = 0;

      // Override raised waving / pointing paw!
      const isPointPaw =
        this.state === "POINTING" &&
        leg.isFront &&
        ((opts.pointSide < 0 && leg.name === "fr") || (opts.pointSide >= 0 && leg.name === "fl"));
      const isCelebratePaw = this.state === "CELEBRATING" && leg.isFront;
      const isGreetWave =
        this.state === "EXPLAINING" && leg.isFront && leg.name === "fr" && this.stateTime < 1.3;

      if (isPointPaw) {
        const pulse = Math.sin(this.time * 4.5) * 0.08;
        leg.hipPivot.rotation.x = -1.12 + pulse;
        leg.hipPivot.rotation.z = opts.pointSide * 0.22;
        leg.kneePivot.rotation.x = -0.25;
        leg.pawPivot.rotation.x = 0.25;
      } else if (isCelebratePaw) {
        const w = Math.sin(this.time * 12) * 0.22;
        leg.hipPivot.rotation.x = -1.35 + w;
        leg.hipPivot.rotation.z = leg.side * 0.28;
        leg.kneePivot.rotation.x = -0.3;
        leg.pawPivot.rotation.x = 0.2;
      } else if (isGreetWave) {
        const w = Math.sin(this.time * 10) * 0.28;
        leg.hipPivot.rotation.x = -1.18;
        leg.hipPivot.rotation.z = -0.28 + w;
        leg.kneePivot.rotation.x = -0.32;
        leg.pawPivot.rotation.x = 0.22;
      } else {
        // Regular IK solver for grounded walking, standing, sitting & stretching!
        solveLegIK(leg, targetDz, targetDy, pawTilt);
      }

      // Sleeping curl tucks paws neatly underneath
      if (this.sleepBlend > 0.02 && !isCelebratePaw) {
        if (leg.isFront) {
          leg.hipPivot.rotation.x += 0.35 * this.sleepBlend;
          leg.kneePivot.rotation.x -= 0.45 * this.sleepBlend;
        }
      }
    }
  }
}
