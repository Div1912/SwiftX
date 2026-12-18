import type { CatRig } from "./CatModel";
import type { CatExpression } from "./types";

interface ExpressionPose {
  leftUpperLid: number; // -1.25 open ... 0.05 closed
  rightUpperLid: number;
  leftLowerLid: number; // 1.28 open ... 0.25 smiling squint
  rightLowerLid: number;
  pupilScale: number;
  smileScaleY: number;
  smileOffsetY: number;
  mouthOpenY: number;
  mouthOpenX: number;
  leftEarZOffset: number;
  rightEarZOffset: number;
  leftEarXOffset: number;
  rightEarXOffset: number;
  leftBrowY: number;
  rightBrowY: number;
  leftBrowZ: number;
  rightBrowZ: number;
  headTiltZ: number;
  headPitchX: number;
}

const POSES: Record<CatExpression, ExpressionPose> = {
  neutral: {
    leftUpperLid: -1.52,
    rightUpperLid: -1.52,
    leftLowerLid: 1.52,
    rightLowerLid: 1.52,
    pupilScale: 1.0,
    smileScaleY: 1.05,
    smileOffsetY: 0,
    mouthOpenY: 0.001,
    mouthOpenX: 0.001,
    leftEarZOffset: 0,
    rightEarZOffset: 0,
    leftEarXOffset: 0,
    rightEarXOffset: 0,
    leftBrowY: 0,
    rightBrowY: 0,
    leftBrowZ: 0.06,
    rightBrowZ: -0.06,
    headTiltZ: 0,
    headPitchX: 0,
  },
  happy: {
    leftUpperLid: -1.42,
    rightUpperLid: -1.42,
    leftLowerLid: 1.06,
    rightLowerLid: 1.06,
    pupilScale: 1.12,
    smileScaleY: 1.28,
    smileOffsetY: 0.008,
    mouthOpenY: 0.26,
    mouthOpenX: 0.72,
    leftEarZOffset: 0.05,
    rightEarZOffset: -0.05,
    leftEarXOffset: 0.06,
    rightEarXOffset: 0.06,
    leftBrowY: 0.022,
    rightBrowY: 0.022,
    leftBrowZ: 0.14,
    rightBrowZ: -0.14,
    headTiltZ: 0.03,
    headPitchX: -0.02,
  },
  excited: {
    leftUpperLid: -1.62,
    rightUpperLid: -1.62,
    leftLowerLid: 1.38,
    rightLowerLid: 1.38,
    pupilScale: 1.22,
    smileScaleY: 1.35,
    smileOffsetY: 0.012,
    mouthOpenY: 0.80,
    mouthOpenX: 1.0,
    leftEarZOffset: 0.12,
    rightEarZOffset: -0.12,
    leftEarXOffset: 0.12,
    rightEarXOffset: 0.12,
    leftBrowY: 0.038,
    rightBrowY: 0.038,
    leftBrowZ: 0.20,
    rightBrowZ: -0.20,
    headTiltZ: 0,
    headPitchX: -0.05,
  },
  curious: {
    leftUpperLid: -1.56,
    rightUpperLid: -1.42,
    leftLowerLid: 1.50,
    rightLowerLid: 1.44,
    pupilScale: 1.12,
    smileScaleY: 0.95,
    smileOffsetY: 0,
    mouthOpenY: 0.10,
    mouthOpenX: 0.34,
    leftEarZOffset: 0.12,
    rightEarZOffset: -0.03,
    leftEarXOffset: 0.12,
    rightEarXOffset: 0.02,
    leftBrowY: 0.038,
    rightBrowY: -0.008,
    leftBrowZ: 0.22,
    rightBrowZ: 0.02,
    headTiltZ: 0.14,
    headPitchX: -0.03,
  },
  thinking: {
    leftUpperLid: -1.32,
    rightUpperLid: -1.26,
    leftLowerLid: 1.32,
    rightLowerLid: 1.32,
    pupilScale: 0.94,
    smileScaleY: 0.78,
    smileOffsetY: -0.004,
    mouthOpenY: 0.001,
    mouthOpenX: 0.001,
    leftEarZOffset: -0.04,
    rightEarZOffset: 0.05,
    leftEarXOffset: -0.04,
    rightEarXOffset: 0.06,
    leftBrowY: -0.012,
    rightBrowY: 0.028,
    leftBrowZ: -0.14,
    rightBrowZ: -0.18,
    headTiltZ: -0.10,
    headPitchX: -0.10,
  },
  confused: {
    leftUpperLid: -1.16,
    rightUpperLid: -1.38,
    leftLowerLid: 1.24,
    rightLowerLid: 1.40,
    pupilScale: 0.88,
    smileScaleY: 0.62,
    smileOffsetY: -0.01,
    mouthOpenY: 0.14,
    mouthOpenX: 0.40,
    leftEarZOffset: -0.20,
    rightEarZOffset: 0.06,
    leftEarXOffset: -0.06,
    rightEarXOffset: 0.04,
    leftBrowY: -0.014,
    rightBrowY: 0.034,
    leftBrowZ: -0.24,
    rightBrowZ: -0.22,
    headTiltZ: 0.16,
    headPitchX: 0.03,
  },
  sleepy: {
    leftUpperLid: -0.52,
    rightUpperLid: -0.52,
    leftLowerLid: 0.92,
    rightLowerLid: 0.92,
    pupilScale: 0.95,
    smileScaleY: 0.78,
    smileOffsetY: -0.005,
    mouthOpenY: 0.001,
    mouthOpenX: 0.001,
    leftEarZOffset: -0.24,
    rightEarZOffset: 0.24,
    leftEarXOffset: -0.12,
    rightEarXOffset: -0.12,
    leftBrowY: -0.022,
    rightBrowY: -0.022,
    leftBrowZ: -0.12,
    rightBrowZ: 0.12,
    headTiltZ: 0.06,
    headPitchX: 0.09,
  },
  surprised: {
    leftUpperLid: -1.66,
    rightUpperLid: -1.66,
    leftLowerLid: 1.58,
    rightLowerLid: 1.58,
    pupilScale: 0.78,
    smileScaleY: 0.75,
    smileOffsetY: 0.008,
    mouthOpenY: 0.74,
    mouthOpenX: 0.72,
    leftEarZOffset: 0.14,
    rightEarZOffset: -0.14,
    leftEarXOffset: 0.14,
    rightEarXOffset: 0.14,
    leftBrowY: 0.048,
    rightBrowY: 0.048,
    leftBrowZ: 0.24,
    rightBrowZ: -0.24,
    headTiltZ: 0,
    headPitchX: -0.06,
  },
  concerned: {
    leftUpperLid: -1.24,
    rightUpperLid: -1.24,
    leftLowerLid: 1.44,
    rightLowerLid: 1.44,
    pupilScale: 0.98,
    smileScaleY: 0.58,
    smileOffsetY: -0.012,
    mouthOpenY: 0.001,
    mouthOpenX: 0.001,
    leftEarZOffset: -0.24,
    rightEarZOffset: 0.24,
    leftEarXOffset: -0.10,
    rightEarXOffset: -0.10,
    leftBrowY: 0.015,
    rightBrowY: 0.015,
    leftBrowZ: -0.28,
    rightBrowZ: 0.28,
    headTiltZ: -0.08,
    headPitchX: 0.06,
  },
  proud: {
    leftUpperLid: -1.36,
    rightUpperLid: -1.36,
    leftLowerLid: 1.12,
    rightLowerLid: 1.12,
    pupilScale: 1.06,
    smileScaleY: 1.30,
    smileOffsetY: 0.009,
    mouthOpenY: 0.001,
    mouthOpenX: 0.001,
    leftEarZOffset: 0.08,
    rightEarZOffset: -0.08,
    leftEarXOffset: 0.06,
    rightEarXOffset: 0.06,
    leftBrowY: 0.024,
    rightBrowY: 0.024,
    leftBrowZ: 0.16,
    rightBrowZ: -0.16,
    headTiltZ: -0.05,
    headPitchX: -0.10,
  },
  playful: {
    leftUpperLid: -1.56,
    rightUpperLid: -0.34,
    leftLowerLid: 1.50,
    rightLowerLid: 0.78,
    pupilScale: 1.14,
    smileScaleY: 1.32,
    smileOffsetY: 0.01,
    mouthOpenY: 0.34,
    mouthOpenX: 0.62,
    leftEarZOffset: 0.10,
    rightEarZOffset: 0.14,
    leftEarXOffset: 0.10,
    rightEarXOffset: -0.08,
    leftBrowY: 0.032,
    rightBrowY: -0.010,
    leftBrowZ: 0.22,
    rightBrowZ: 0.12,
    headTiltZ: -0.12,
    headPitchX: -0.04,
  },
};

export interface ExpressionResult {
  headTiltZ: number;
  headPitchX: number;
  leftEarZOffset: number;
  rightEarZOffset: number;
  leftEarXOffset: number;
  rightEarXOffset: number;
}

export class CatExpressionController {
  private current: ExpressionPose = { ...POSES.neutral };
  private target: CatExpression = "neutral";
  private blinkTimer = 2.4;
  private blinkPhase = 0; // 0 = awake, >0 = closing/opening cycle
  private blinkDuration = 0.18;
  private doubleBlinkQueued = false;
  private talkPhase = 0;
  private sleepingClose = 0;

  public setExpression(expr: CatExpression) {
    this.target = expr;
  }

  public getExpression(): CatExpression {
    return this.target;
  }

  public triggerBlink() {
    if (this.blinkPhase <= 0) {
      this.blinkPhase = 0.001;
    }
  }

  public update(
    rig: CatRig,
    dt: number,
    opts: { talking?: boolean; sleeping?: boolean }
  ): ExpressionResult {
    const goal = POSES[this.target];
    const k = 1 - Math.exp(-dt * 9.5);

    for (const key of Object.keys(this.current) as Array<keyof ExpressionPose>) {
      this.current[key] += (goal[key] - this.current[key]) * k;
    }

    // Smooth eye shut when sleeping
    const sleepTarget = opts.sleeping ? 1 : 0;
    this.sleepingClose += (sleepTarget - this.sleepingClose) * (1 - Math.exp(-dt * 4.5));

    // Irregular natural blinking
    this.blinkTimer -= dt;
    if (this.blinkTimer <= 0 && !opts.sleeping) {
      this.blinkPhase = 0.001;
      this.blinkDuration = this.target === "sleepy" ? 0.36 : 0.17;
      if (this.doubleBlinkQueued) {
        this.doubleBlinkQueued = false;
        this.blinkTimer = 0.24;
      } else {
        this.doubleBlinkQueued = Math.random() < 0.18;
        this.blinkTimer = this.target === "sleepy" ? 1.8 + Math.random() * 1.4 : 2.3 + Math.random() * 3.8;
      }
    }

    let blinkAmt = 0;
    if (this.blinkPhase > 0) {
      this.blinkPhase += dt;
      const p = this.blinkPhase / this.blinkDuration;
      if (p >= 1) {
        this.blinkPhase = 0;
        blinkAmt = 0;
      } else {
        // Fast close, soft open
        blinkAmt = p < 0.42 ? p / 0.42 : 1 - (p - 0.42) / 0.58;
        blinkAmt = Math.sin(blinkAmt * Math.PI * 0.5);
      }
    }

    const totalClose = Math.min(1, Math.max(blinkAmt, this.sleepingClose));
    const closedUpper = -0.02;
    const closedLower = 0.52;

    rig.leftEye.upperLid.rotation.x =
      this.current.leftUpperLid + (closedUpper - this.current.leftUpperLid) * totalClose;
    rig.rightEye.upperLid.rotation.x =
      this.current.rightUpperLid + (closedUpper - this.current.rightUpperLid) * totalClose;

    rig.leftEye.lowerLid.rotation.x =
      this.current.leftLowerLid + (closedLower - this.current.leftLowerLid) * totalClose * 0.55;
    rig.rightEye.lowerLid.rotation.x =
      this.current.rightLowerLid + (closedLower - this.current.rightLowerLid) * totalClose * 0.55;

    // Classic Disney eyebrow animation!
    rig.leftBrowPivot.position.y = 0.445 + this.current.leftBrowY;
    rig.rightBrowPivot.position.y = 0.445 + this.current.rightBrowY;
    rig.leftBrowPivot.rotation.z = this.current.leftBrowZ;
    rig.rightBrowPivot.rotation.z = this.current.rightBrowZ;

    // Gentle pupil dilation (classic Disney crisp round pupil inside emerald iris)
    const pScale = this.current.pupilScale;
    rig.leftEye.pupil.scale.set(0.96 * pScale, 1.06 * pScale, 1);
    rig.rightEye.pupil.scale.set(0.96 * pScale, 1.06 * pScale, 1);

    // Expressive smile + subtle talking animation
    let talkOpen = 0;
    if (opts.talking) {
      this.talkPhase += dt * 11.5;
      talkOpen = Math.max(0, Math.sin(this.talkPhase) * 0.5 + Math.sin(this.talkPhase * 1.7) * 0.32) * 0.6;
    } else {
      this.talkPhase = 0;
    }

    rig.mouthSmile.scale.y = this.current.smileScaleY;
    rig.mouthSmile.position.y = this.current.smileOffsetY;

    const openY = Math.max(this.current.mouthOpenY, talkOpen);
    const openX = Math.max(this.current.mouthOpenX, talkOpen > 0.05 ? 0.62 : 0.001);
    if (openY < 0.03) {
      rig.mouthOpen.scale.set(0.001, 0.001, 0.001);
    } else {
      rig.mouthOpen.scale.set(openX, openY, 0.35);
    }

    return {
      headTiltZ: this.current.headTiltZ,
      headPitchX: this.current.headPitchX,
      leftEarZOffset: this.current.leftEarZOffset,
      rightEarZOffset: this.current.rightEarZOffset,
      leftEarXOffset: this.current.leftEarXOffset,
      rightEarXOffset: this.current.rightEarXOffset,
    };
  }
}
