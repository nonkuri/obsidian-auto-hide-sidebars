import type { PerSide } from "./types";

// Use the verified native minimum when a desktop build has no known value.
export const MINIMUM_RESIZE_WIDTH = 200;

export interface WidthRequest {
  preferred: number;
  pinned: boolean;
  minimum: number | null;
}

export function allocateWidths(available: number, { left, right }: PerSide<WidthRequest | null>): PerSide<number> {
  const space = Math.max(0, Math.floor(available));
  if (!left || !right || left.preferred + right.preferred <= space) {
    return {
      left: Math.min(space, left?.preferred ?? 0),
      right: Math.min(space, right?.preferred ?? 0),
    };
  }

  let leftWidth: number;
  if (left.pinned !== right.pinned && left.minimum !== null && right.minimum !== null &&
      left.minimum + right.minimum <= space) {
    leftWidth = left.pinned
      ? Math.min(left.preferred, space - right.minimum)
      : space - Math.min(right.preferred, space - left.minimum);
  } else {
    leftWidth = space * (left.preferred / (left.preferred + right.preferred));
  }
  const rounded = Math.round(leftWidth);
  return { left: rounded, right: space - rounded };
}

export function draggedWidth(start: number, displacement: number, minimum: number | null): number {
  return Math.min(Number.MAX_SAFE_INTEGER, Math.max(minimum ?? MINIMUM_RESIZE_WIDTH, Math.round(start + displacement)));
}
