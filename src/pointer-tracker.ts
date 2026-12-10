import type { DockLayout, LayoutAdapter, LayoutGeometry } from "./layout-adapter";
import { containsPoint, type Point, type Side, type SideSettings } from "./types";

export interface PointerZones {
  trigger: boolean;
  entered: boolean;
  retained: boolean;
  reopen: boolean;
}

const OUTSIDE: PointerZones = { trigger: false, entered: false, retained: false, reopen: false };

export class PointerTracker {
  point: Point | null = null;
  sampled = false;

  constructor(private readonly adapter: LayoutAdapter) {}

  move(event: PointerEvent): void {
    this.point = { x: event.clientX, y: event.clientY };
    this.sampled = true;
  }

  leave(): void {
    this.point = null;
  }

  reset(): void {
    this.leave();
    this.sampled = false;
  }

  target(): Element | null {
    const { point } = this;
    return point ? this.adapter.doc.elementFromPoint(point.x, point.y) : null;
  }

  zones(
    layout: DockLayout,
    geometry: LayoutGeometry | null,
    settings: SideSettings,
    width: number,
    occupiesWidth: boolean,
    previews: (side: Side, point: Point) => boolean,
    target: Element | null,
  ): PointerZones {
    const point = this.point;
    if (!point || !geometry) return OUTSIDE;
    const { side, element } = layout;
    const { center, top, bottom, ribbonBounds } = geometry;
    const insideHeight = point.y >= top && point.y < bottom;
    let trigger = false;
    if (insideHeight && !geometry.frame.some(frame => containsPoint(frame, point)) &&
      !this.adapter.triggerExcluded(target)) {
      const win = this.adapter.win;
      const distance = side === "left" ? point.x : win.innerWidth - point.x;
      const edgeSample = side === "left" ? 0 : Math.max(0, win.innerWidth - 1);
      const scroll = edgeSample >= center.left && edgeSample < center.right
        ? this.adapter.scrollbar(point, side, settings.triggerWidth) : null;
      if (scroll && point.y >= scroll.top && point.y < scroll.bottom) {
        const boundary = side === "left" ? scroll.right : scroll.left;
        const offset = side === "left" ? point.x - boundary : boundary - point.x;
        trigger = offset > 0 && offset <= settings.triggerWidth;
      } else {
        trigger = distance >= 0 && distance <= settings.triggerWidth;
      }
    }
    if (!occupiesWidth) return { trigger, entered: trigger, retained: trigger, reopen: trigger };

    let panel = !!target && element.contains(target);
    if (!panel && element.inert && !element.classList.contains("ahs-hidden")) {
      const visible = element.getBoundingClientRect();
      panel = containsPoint({
        left: Math.max(center.left, visible.left), right: Math.min(center.right, visible.right),
        top: visible.top, bottom: visible.bottom,
      }, point);
    }
    const margin = side === "left"
      ? containsPoint({ top, bottom, left: center.left + width, right: center.left + width + settings.leaveMargin }, point)
      : containsPoint({ top, bottom, left: center.right - width - settings.leaveMargin, right: center.right - width }, point);
    const ribbon = side === "left" && !!ribbonBounds && containsPoint(ribbonBounds, point);
    const entered = trigger || panel;
    const reopen = entered || ribbon || previews(side, point) || this.adapter.pointInHandle(layout, point);
    return {
      trigger,
      entered,
      retained: reopen || margin,
      reopen,
    };
  }
}
