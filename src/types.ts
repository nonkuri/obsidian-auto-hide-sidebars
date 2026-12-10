export const SIDES = ["left", "right"] as const;
export type Side = (typeof SIDES)[number];
export type PerSide<T> = Record<Side, T>;
export type Origin = Side | "center" | "unknown";

export interface Point {
  x: number;
  y: number;
}

export interface Bounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface SideSettings {
  enabled: boolean;
  pinned: boolean;
  triggerWidth: number;
  showDelay: number;
  hideDelay: number;
  leaveMargin: number;
  animationDuration: number;
  preferredWidth?: number;
}

export interface Settings {
  animation: boolean;
  shadow: boolean;
  debug: boolean;
  sides: PerSide<SideSettings>;
}

export type CompatibilityIssue = "structure" | "geometry";

export function perSide<T>(make: (side: Side) => T): PerSide<T> {
  return { left: make("left"), right: make("right") };
}

export function containsPoint(rect: Bounds, point: Point): boolean {
  return point.x >= rect.left && point.x <= rect.right &&
    point.y >= rect.top && point.y < rect.bottom;
}
