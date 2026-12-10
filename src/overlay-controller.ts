import type { DockLayout, LayoutGeometry } from "./layout-adapter";

const PROPERTIES = ["x", "y", "width", "height", "duration"] as const;
const CLASSES = ["ahs-overlay", "ahs-left", "ahs-right", "ahs-open", "ahs-hidden", "ahs-shadow"] as const;

export class OverlayController {
  private timer: number | null = null;
  private transition: Animation | null = null;
  private readonly wasInert: boolean;

  constructor(
    private readonly win: Window,
    readonly layout: DockLayout,
    private readonly onSettled: () => void,
  ) {
    this.wasInert = layout.element.inert;
  }

  install(visible: boolean): boolean {
    const { element, side } = this.layout;
    element.classList.add("ahs-overlay", side === "left" ? "ahs-left" : "ahs-right");
    this.applyTarget(visible, 0);
    return this.win.getComputedStyle(element).position === "fixed";
  }

  size(geometry: LayoutGeometry, width: number, shadow: boolean): void {
    const { side, element } = this.layout;
    const x = side === "left" ? geometry.center.left : geometry.center.right - width;
    this.set("x", `${x}px`);
    this.set("y", `${geometry.top}px`);
    this.set("width", `${width}px`);
    this.set("height", `${geometry.bottom - geometry.top}px`);
    element.classList.toggle("ahs-shadow", shadow);
  }

  applyTarget(visible: boolean, duration: number): void {
    this.cancelTimer();
    const { element } = this.layout;
    this.set("duration", `${duration}ms`);
    element.inert = !visible || this.wasInert;
    if (visible) element.classList.remove("ahs-hidden");
    element.classList.toggle("ahs-open", visible);
    if (!duration) {
      element.classList.toggle("ahs-hidden", !visible);
      return;
    }
    const animation = element.getAnimations().find(candidate =>
      "transitionProperty" in candidate && candidate.transitionProperty === "transform");
    if (!animation) {
      element.classList.toggle("ahs-hidden", !visible);
      this.onSettled();
      return;
    }
    this.transition = animation;
    const complete = () => {
      if (this.transition !== animation) return;
      this.cancelTimer();
      element.classList.toggle("ahs-hidden", !visible);
      this.onSettled();
    };
    void animation.finished.then(complete, () => {});
    this.timer = this.win.setTimeout(() => {
      complete();
    }, duration + 34);
  }

  finish(visible: boolean): void {
    this.applyTarget(visible, 0);
    // Flush the zero-duration target before another transition can start.
    this.win.getComputedStyle(this.layout.element).getPropertyValue("transform");
  }

  dispose(): void {
    this.cancelTimer();
    const { element } = this.layout;
    element.classList.remove(...CLASSES);
    for (const property of PROPERTIES) element.style.removeProperty(`--ahs-${property}`);
    if (element.inert) element.inert = this.wasInert;
  }

  private set(property: (typeof PROPERTIES)[number], value: string): void {
    const name = `--ahs-${property}`;
    const { style } = this.layout.element;
    if (style.getPropertyValue(name) !== value) style.setProperty(name, value);
  }

  private cancelTimer(): void {
    if (this.timer !== null) this.win.clearTimeout(this.timer);
    this.timer = null;
    this.transition = null;
  }
}
