import { clampToViewport, planCatPath } from "./CatPathPlanner";
import type { Point2D } from "./types";

export interface PositionStepResult {
  pos: Point2D;
  speedPx: number;
  headingRadY: number;
  arrived: boolean;
}

/** Compute the comfortable home resting spot (bottom-right corner, safely clear of mobile tab bars). */
export function getHomePosition(vw: number, vh: number, isMobile: boolean): Point2D {
  return clampToViewport(
    {
      x: isMobile ? vw - 68 : vw - 104,
      y: isMobile ? vh - 96 : vh - 38,
    },
    vw,
    vh,
    isMobile
  );
}

/**
 * Integrates continuous smooth screen-space locomotion along planned waypoints.
 * Reports exact instantaneous ground speed so the quadruped IK gait locks to real distance!
 */
export class CatPositionController {
  private pos: Point2D;
  private waypoints: Point2D[] = [];
  private speed = 0;
  private maxSpeed = 165; // px/s (gentle, purposeful, adorable kitten stroll!)
  private headingRadY = -0.18; // Three.js root.rotation.y (0 = +Z front toward viewer)
  private isMoving = false;

  constructor(initial: Point2D) {
    this.pos = { ...initial };
  }

  public getPosition(): Point2D {
    return { ...this.pos };
  }

  public getSpeed(): number {
    return this.speed;
  }

  public getMaxSpeed(): number {
    return this.maxSpeed;
  }

  public getHeading(): number {
    return this.headingRadY;
  }

  public isWalking(): boolean {
    return this.isMoving;
  }

  public setImmediate(pos: Point2D) {
    this.pos = { ...pos };
    this.waypoints = [];
    this.speed = 0;
    this.isMoving = false;
  }

  public setDestination(goal: Point2D, vw: number, vh: number, isMobile: boolean, speedPx?: number) {
    this.maxSpeed = speedPx ?? (isMobile ? 128 : 178);
    this.waypoints = planCatPath(this.pos, goal, vw, vh, isMobile);
    this.isMoving = this.waypoints.length > 0;
  }

  public stop() {
    this.waypoints = [];
    this.speed = 0;
    this.isMoving = false;
  }

  public faceTarget(focus: Point2D) {
    const dx = focus.x - this.pos.x;
    if (Math.abs(dx) < 8) {
      this.headingRadY = -0.12;
      return;
    }
    // Turn 3/4 toward the content while still showing Mochi's adorable face to the visitor!
    this.headingRadY = dx > 0 ? 0.52 : -0.52;
  }

  public faceVisitor() {
    this.headingRadY = -0.14;
  }

  public update(dt: number, vw: number, vh: number, isMobile: boolean): PositionStepResult {
    const safeDt = Math.min(dt, 0.05);

    if (this.waypoints.length === 0) {
      this.speed *= Math.exp(-safeDt * 12);
      if (this.speed < 2) this.speed = 0;
      this.isMoving = false;
      this.pos = clampToViewport(this.pos, vw, vh, isMobile);
      return {
        pos: { ...this.pos },
        speedPx: this.speed,
        headingRadY: this.headingRadY,
        arrived: true,
      };
    }

    const wp = this.waypoints[0];
    const dx = wp.x - this.pos.x;
    const dy = wp.y - this.pos.y;
    const dist = Math.hypot(dx, dy);

    // Total remaining distance for smooth deceleration near final stop
    let totalDist = dist;
    for (let i = 1; i < this.waypoints.length; i++) {
      totalDist += Math.hypot(
        this.waypoints[i].x - this.waypoints[i - 1].x,
        this.waypoints[i].y - this.waypoints[i - 1].y
      );
    }

    if (dist < 10) {
      this.pos = { ...wp };
      this.waypoints.shift();
      if (this.waypoints.length === 0) {
        this.speed = 0;
        this.isMoving = false;
        return {
          pos: { ...this.pos },
          speedPx: 0,
          headingRadY: this.headingRadY,
          arrived: true,
        };
      }
      return {
        pos: { ...this.pos },
        speedPx: this.speed,
        headingRadY: this.headingRadY,
        arrived: false,
      };
    }

    // Smooth acceleration & gentle arrival braking
    const desiredSpeed = Math.min(this.maxSpeed, Math.max(46, totalDist * 2.4));
    this.speed += (desiredSpeed - this.speed) * (1 - Math.exp(-safeDt * 7.5));

    const step = Math.min(dist, this.speed * safeDt);
    const nx = dx / dist;
    const ny = dy / dist;
    this.pos.x += nx * step;
    this.pos.y += ny * step;
    this.pos = clampToViewport(this.pos, vw, vh, isMobile);

    // 3D walking orientation: show side-profile / 3/4 view clearly along travel direction so ALL 4 legs shine!
    if (Math.abs(nx) > 0.14) {
      // Moving right -> +PI/2 (slightly angled toward viewer: 1.18 rad), Moving left -> -1.18 rad
      const sign = nx >= 0 ? 1 : -1;
      this.headingRadY = sign * (1.16 - Math.min(0.28, Math.abs(ny) * 0.35));
    } else if (ny > 0.25) {
      this.headingRadY = 0;
    } else {
      this.headingRadY = -0.15;
    }

    this.isMoving = true;
    return {
      pos: { ...this.pos },
      speedPx: this.speed,
      headingRadY: this.headingRadY,
      arrived: false,
    };
  }
}
