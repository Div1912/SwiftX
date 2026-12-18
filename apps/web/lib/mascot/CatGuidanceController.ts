import { getHomePosition, type CatPositionController } from "./CatPositionController";
import { resolveTargetStop } from "./CatTargetResolver";
import type { CatExpression, CatLocomotionState, MascotMood, Point2D, SectionStop } from "./types";

export interface GuidanceSnapshot {
  locomotion: CatLocomotionState;
  expression?: CatExpression;
  bubbleText: string | null;
  mood: MascotMood;
  focusPos: Point2D | null;
  pointSide: -1 | 1;
  activeStopId: string | null;
}

type SequencePhase =
  | "IDLE_HOME"
  | "WAKING"
  | "STRETCHING"
  | "STANDING"
  | "WALKING_TO_STOP"
  | "ARRIVED_EXPLAINING"
  | "RETURNING_HOME"
  | "CELEBRATING";

function moodToExpression(mood: MascotMood): CatExpression {
  switch (mood) {
    case "happy":
      return "happy";
    case "excited":
    case "celebrate":
      return "excited";
    case "curious":
      return "curious";
    case "thinking":
      return "thinking";
    case "confused":
      return "confused";
    case "warning":
      return "concerned";
    case "proud":
      return "proud";
    case "playful":
      return "playful";
    default:
      return "neutral";
  }
}

/**
 * Orchestrates Mochi's living story:
 * Home sit -> Wake up -> Play-bow stretch -> Stand on all 4 legs -> Walk smoothly to target ->
 * Turn toward content -> Sit down -> Look / paw-gesture -> Show compact attached speech bubble!
 */
export class CatGuidanceController {
  private phase: SequencePhase = "IDLE_HOME";
  private phaseTime = 0;
  private pendingStop: SectionStop | null = null;
  private activeStop: SectionStop | null = null;
  private activeFocus: Point2D | null = null;
  private activeSide: -1 | 1 = 1;
  private bubbleText: string | null = null;
  private mood: MascotMood = "happy";
  private paused = false;
  private visitedIds = new Set<string>();
  private hasDoneFirstStretch = false;
  private posCtrl: CatPositionController;

  constructor(posCtrl: CatPositionController) {
    this.posCtrl = posCtrl;
  }

  public setPaused(p: boolean) {
    this.paused = p;
    if (p) {
      this.posCtrl.stop();
      this.phase = "IDLE_HOME";
      this.phaseTime = 0;
    }
  }

  public isPaused(): boolean {
    return this.paused;
  }

  public clearVisited() {
    this.visitedIds.clear();
  }

  public dismissBubble() {
    this.bubbleText = null;
  }

  /** Direct Mochi to physically wake up, stretch (first time), stand, walk to a section, sit & explain! */
  public commandGoToStop(stop: SectionStop, force = false) {
    if (this.paused && !force) return;
    if (!force && this.activeStop?.id === stop.id && this.phase === "ARRIVED_EXPLAINING") return;

    this.pendingStop = stop;
    this.bubbleText = null;

    if (this.posCtrl.isWalking()) {
      // Already standing & moving: turn smoothly straight toward the new target without dropping back down!
      this.beginWalkToPending();
      return;
    }

    if (!this.hasDoneFirstStretch && !force) {
      this.hasDoneFirstStretch = true;
      this.phase = "WAKING";
      this.phaseTime = 0;
    } else if (!this.hasDoneFirstStretch) {
      this.hasDoneFirstStretch = true;
      this.phase = "WAKING";
      this.phaseTime = 0;
    } else {
      // Quick stand-up transition before walking
      this.phase = "STANDING";
      this.phaseTime = 0;
    }
  }

  public commandGoHome(vw: number, vh: number, isMobile: boolean) {
    this.pendingStop = null;
    this.activeStop = null;
    this.activeFocus = null;
    this.bubbleText = null;
    this.phase = "RETURNING_HOME";
    this.phaseTime = 0;
    this.posCtrl.setDestination(getHomePosition(vw, vh, isMobile), vw, vh, isMobile, isMobile ? 120 : 165);
  }

  public commandCelebrate(message: string) {
    this.bubbleText = message;
    this.mood = "celebrate";
    this.phase = "CELEBRATING";
    this.phaseTime = 0;
    this.posCtrl.faceVisitor();
  }

  public commandSpeak(message: string, mood: MascotMood = "happy") {
    this.bubbleText = message;
    this.mood = mood;
    this.posCtrl.faceVisitor();
  }

  private beginWalkToPending() {
    if (!this.pendingStop || typeof window === "undefined") return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const isMobile = vw < 640;

    const resolved = resolveTargetStop(this.pendingStop, vw, vh, isMobile);
    if (!resolved) {
      // Target not currently visible; explain from current safe position
      this.activeStop = this.pendingStop;
      this.pendingStop = null;
      this.bubbleText = this.activeStop.message;
      this.mood = this.activeStop.mood;
      this.phase = "ARRIVED_EXPLAINING";
      this.phaseTime = 0;
      this.posCtrl.faceVisitor();
      return;
    }

    this.activeStop = this.pendingStop;
    this.activeFocus = resolved.focusPos;
    this.activeSide = resolved.side;
    this.visitedIds.add(this.pendingStop.id);
    this.pendingStop = null;
    this.phase = "WALKING_TO_STOP";
    this.phaseTime = 0;
    this.posCtrl.setDestination(resolved.standPos, vw, vh, isMobile);
  }

  public update(dt: number, vw: number, vh: number, isMobile: boolean, arrived: boolean): GuidanceSnapshot {
    this.phaseTime += dt;

    let locomotion: CatLocomotionState = "IDLE_SITTING";
    let expression: CatExpression | undefined;

    if (this.phase === "WAKING") {
      locomotion = "WAKING_UP";
      expression = "surprised";
      if (this.phaseTime > 0.72) {
        this.phase = "STRETCHING";
        this.phaseTime = 0;
      }
    } else if (this.phase === "STRETCHING") {
      locomotion = "STRETCHING";
      expression = "happy";
      if (this.phaseTime > 1.25) {
        this.phase = "STANDING";
        this.phaseTime = 0;
      }
    } else if (this.phase === "STANDING") {
      locomotion = "STANDING";
      expression = "curious";
      if (this.phaseTime > 0.36) {
        this.beginWalkToPending();
      }
    } else if (this.phase === "WALKING_TO_STOP") {
      locomotion = this.activeStop?.mood === "curious" ? "CURIOUS_WALKING" : "APPROACHING_TARGET";
      expression = moodToExpression(this.activeStop?.mood ?? "happy");
      if (arrived) {
        if (this.activeFocus) {
          this.posCtrl.faceTarget(this.activeFocus);
        } else {
          this.posCtrl.faceVisitor();
        }
        this.phase = "ARRIVED_EXPLAINING";
        this.phaseTime = 0;
        if (this.activeStop) {
          this.bubbleText = this.activeStop.message;
          this.mood = this.activeStop.mood;
        }
      }
    } else if (this.phase === "ARRIVED_EXPLAINING") {
      const wantsPoint = Boolean(this.activeStop?.pointAt);
      if (wantsPoint && this.phaseTime < 4.5) {
        locomotion = "POINTING";
      } else if (this.phaseTime < 3.6) {
        locomotion = "EXPLAINING";
      } else {
        locomotion = "WAITING_FOR_USER";
      }
      expression = moodToExpression(this.mood);

      // Keep gently facing target while explaining, then glance softly back at visitor!
      if (this.activeFocus && this.phaseTime < 2.2) {
        this.posCtrl.faceTarget(this.activeFocus);
      } else {
        this.posCtrl.faceVisitor();
      }
    } else if (this.phase === "RETURNING_HOME") {
      locomotion = "RETURNING_HOME";
      expression = "neutral";
      if (arrived) {
        this.posCtrl.faceVisitor();
        this.phase = "IDLE_HOME";
        this.phaseTime = 0;
      }
    } else if (this.phase === "CELEBRATING") {
      locomotion = "CELEBRATING";
      expression = "excited";
      if (this.phaseTime > 2.4) {
        this.phase = "ARRIVED_EXPLAINING";
        this.phaseTime = 3.8;
      }
    } else {
      locomotion = "IDLE_SITTING";
      expression = undefined;
    }

    // Re-sync live focus coordinate softly while stopped beside a visible section
    if (this.phase === "ARRIVED_EXPLAINING" && this.activeStop) {
      const r = resolveTargetStop(this.activeStop, vw, vh, isMobile);
      if (r) {
        this.activeFocus = r.focusPos;
        this.activeSide = r.side;
      }
    }

    return {
      locomotion,
      expression,
      bubbleText: this.bubbleText,
      mood: this.mood,
      focusPos: this.activeFocus,
      // Point toward the element side (opposite side of where Mochi sits!)
      pointSide: (this.activeSide * -1) as -1 | 1,
      activeStopId: this.activeStop?.id ?? null,
    };
  }
}
