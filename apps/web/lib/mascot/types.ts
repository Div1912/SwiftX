export type CatAppearance = "light" | "dark";

export type CatLocomotionState =
  | "IDLE_SITTING"
  | "WAKING_UP"
  | "STRETCHING"
  | "STANDING"
  | "WALKING"
  | "CURIOUS_WALKING"
  | "APPROACHING_TARGET"
  | "TURNING"
  | "LOOKING_AT_TARGET"
  | "POINTING"
  | "SITTING"
  | "EXPLAINING"
  | "WAITING_FOR_USER"
  | "CELEBRATING"
  | "RETURNING_HOME"
  | "SLEEPING";

export type CatExpression =
  | "neutral"
  | "happy"
  | "excited"
  | "curious"
  | "thinking"
  | "confused"
  | "sleepy"
  | "surprised"
  | "concerned"
  | "proud"
  | "playful";

export type MascotMood =
  | "neutral"
  | "happy"
  | "excited"
  | "curious"
  | "thinking"
  | "confused"
  | "warning"
  | "celebrate"
  | "proud"
  | "playful";

export interface Point2D {
  x: number;
  y: number;
}

export interface GazeTarget {
  x: number;
  y: number;
  active: boolean;
  screenX?: number;
  screenY?: number;
}

export interface SectionStop {
  id: string;
  selector: string;
  message: string;
  mood: MascotMood;
  preferSide?: "left" | "right" | "auto";
  pointAt?: boolean;
  /** Optional secondary selector inside the section to gaze/point directly at (e.g. a button). */
  focusSelector?: string;
}

export interface ResolvedTarget {
  id: string;
  /** Safe screen-space coordinate where Mochi's paws will stop & sit. */
  standPos: Point2D;
  /** Center of the DOM element Mochi looks/points at. */
  focusPos: Point2D;
  /** Side relative to focusPos (-1 = Mochi sits on left looking right; +1 = right looking left). */
  side: -1 | 1;
  element: HTMLElement;
}

export interface MascotMessage {
  id: string;
  role: "mascot" | "user";
  text: string;
  mood?: MascotMood;
  at: number;
}

export interface MascotAppSnapshot {
  connected: boolean;
  address?: string;
  hasPositionA?: boolean;
  hasPositionB?: boolean;
  debtA?: string;
  debtB?: string;
  lowestHf?: number | null;
  radarAlert?: boolean;
  hasUsdc?: boolean;
  xlmBalance?: string;
  usdcBalance?: string;
}

export interface MascotEventDetail {
  type: "tx_start" | "tx_confirmed" | "tx_error" | "wallet_connected" | "wallet_error" | "info";
  title?: string;
  message?: string;
}
