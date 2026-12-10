import type { Workspace } from "obsidian";
import { InteractionGuard } from "./interaction-guard";
import { LayoutAdapter, type DockLayout, type LayoutGeometry } from "./layout-adapter";
import { OverlayController } from "./overlay-controller";
import { PointerTracker, type PointerZones } from "./pointer-tracker";
import { ManualHold, SidebarState, type Intent } from "./sidebar-state";
import { SIDES, perSide, type CompatibilityIssue, type Settings, type Side } from "./types";
import { allocateWidths, draggedWidth, MINIMUM_RESIZE_WIDTH } from "./widths";

interface ManagedSide {
  layout: DockLayout;
  overlay: OverlayController;
  state: SidebarState;
  hold: ManualHold;
  pinButton: HTMLButtonElement;
  nativeVisible: boolean;
  syncing: boolean;
  restoreVisible: boolean;
  permitUnknownHide: boolean;
}

interface ResizeDrag {
  view: ManagedSide;
  id: number;
  startX: number;
  startPreferred: number;
  startWidth: number;
  candidate: number;
}

interface Hooks {
  unpin(side: Side): void;
  togglePin(side: Side): void;
  pinLabel(side: Side): string;
  saveWidth(side: Side, width: number): void;
  compatibility(side: Side, issue: CompatibilityIssue | null): void;
  toggleLabel(side: Side, visible: boolean): string;
}

export class SidebarController {
  readonly adapter: LayoutAdapter;
  private readonly views = perSide<ManagedSide | null>(() => null);
  private readonly pointer: PointerTracker;
  private readonly guard: InteractionGuard;
  private readonly listeners: AbortController;
  private readonly mutations: MutationObserver;
  private readonly resizes: ResizeObserver;
  private readonly motion: MediaQueryList;
  private readonly observed = new Set<Element>();
  private geometry: LayoutGeometry | null = null;
  private widths = perSide(() => 0);
  private drag: ResizeDrag | null = null;
  private frame: number | null = null;
  private needsLayout = false;
  private active: boolean;
  private paused: boolean;
  private disposed = false;

  constructor(workspace: Workspace, private settings: Settings, paused: boolean, private readonly hooks: Hooks) {
    this.adapter = new LayoutAdapter(workspace);
    const { doc, win } = this.adapter;
    this.active = doc.hasFocus();
    this.paused = paused;
    this.pointer = new PointerTracker(this.adapter);
    this.guard = new InteractionGuard(this.adapter, () => this.evaluate());
    this.motion = win.matchMedia("(prefers-reduced-motion: reduce)");
    this.listeners = new win.AbortController();
    this.resizes = new win.ResizeObserver(() => this.queueLayout());
    this.mutations = new win.MutationObserver(records => {
      this.adapter.invalidateScrollbars();
      this.checkNative();
      if (records.some(record => this.layoutMutation(record))) this.queueLayout();
    });
    this.mutations.observe(doc.body, {
      subtree: true, childList: true, attributes: true,
      attributeFilter: ["class", "style", "hidden", "dir"],
    });
    this.mutations.observe(doc.head, { childList: true });
    this.listen();
    this.refresh();
  }

  queueLayout(): void {
    this.needsLayout = true;
    this.queue();
  }

  hoverLink(target: Element): void {
    this.guard.link(target);
  }

  configure(settings: Settings, reset: boolean, manualUnpin?: Side): void {
    const previous = this.settings;
    this.settings = settings;
    if (this.drag && (reset || previous.sides[this.drag.view.layout.side] !== settings.sides[this.drag.view.layout.side])) {
      this.endDrag(false);
    }
    for (const side of SIDES) {
      const view = this.views[side];
      const before = previous.sides[side];
      const after = settings.sides[side];
      if (!view || side === manualUnpin || (before === after && previous.animation === settings.animation &&
        previous.shadow === settings.shadow && !reset)) continue;
      this.finish(view);
      if (reset) this.adapter.commitWidth(view.layout, view.layout.initialWidth);
      if (!after.enabled) continue;
      if (after.pinned && (!before.pinned || reset)) {
        view.hold.clear();
        this.transition(view, true, true);
      } else if (!after.pinned && before.pinned) {
        view.hold.clear();
        view.permitUnknownHide = true;
      }
    }
    this.refresh();
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.cancelWaits();
    if (!paused) this.evaluate();
  }

  collapseUnpinned(): void {
    for (const side of SIDES) {
      const view = this.views[side];
      if (view && !this.settings.sides[side].pinned) {
        view.restoreVisible = false;
        this.manual(view, false);
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    this.listeners.abort();
    this.mutations.disconnect();
    this.resizes.disconnect();
    this.guard.dispose();
    if (this.frame !== null) this.adapter.win.cancelAnimationFrame(this.frame);
    this.frame = null;
    this.endDrag(false);
    for (const side of SIDES) this.release(side);
    this.observed.clear();
    this.geometry = null;
  }

  private refresh(): void {
    if (this.disposed) return;
    this.needsLayout = false;
    this.adapter.invalidateScrollbars();
    this.checkNative();
    for (const side of SIDES) {
      if (!this.settings.sides[side].enabled) {
        this.release(side);
        this.hooks.compatibility(side, null);
        continue;
      }
      const layout = this.adapter.resolve(side);
      const current = this.views[side];
      if (!layout || current?.layout.element !== layout.element || current.layout.handle !== layout.handle ||
        current.layout.dock !== layout.dock || current.layout.toggle !== layout.toggle) this.release(side);
      let issue: CompatibilityIssue | null = null;
      if (!layout) issue = "structure";
      else if (!this.adapter.supportsFixedPosition(layout.element) ||
        (this.views[side] && this.adapter.win.getComputedStyle(layout.element).position !== "fixed") ||
        (!this.views[side] && !this.attach(layout))) issue = "geometry";
      if (issue) this.release(side);
      const view = this.views[side];
      if (view) this.adapter.updatePinButton(view.layout, view.pinButton, this.settings.sides[side].pinned);
      this.hooks.compatibility(side, issue);
    }
    this.geometry = this.adapter.geometry();
    if (this.geometry) {
      const elements = new Set(this.adapter.observedElements(this.geometry));
      for (const element of this.observed) {
        if (!elements.has(element)) {
          this.resizes.unobserve(element);
          this.observed.delete(element);
        }
      }
      for (const element of elements) {
        if (this.observed.has(element)) continue;
        this.observed.add(element);
        this.resizes.observe(element);
      }
    } else {
      this.resizes.disconnect();
      this.observed.clear();
    }
    this.size();
    this.evaluate();
  }

  private attach(layout: DockLayout): boolean {
    const { side, element, dock } = layout;
    const original = !dock.collapsed;
    const focused = original && element.contains(this.adapter.doc.activeElement);
    const visible = this.settings.sides[side].pinned || focused;
    const state = new SidebarState(this.adapter.win, visible);
    const overlay = new OverlayController(this.adapter.win, layout, () => {
      state.settle();
      this.size();
      this.evaluate();
    });
    if (!overlay.install(visible)) {
      overlay.dispose();
      return false;
    }
    const view: ManagedSide = {
      layout, overlay, state, hold: new ManualHold(),
      pinButton: this.adapter.createPinButton(this.hooks.pinLabel(side), () => this.hooks.togglePin(side)),
      nativeVisible: original, syncing: false, restoreVisible: original, permitUnknownHide: focused,
    };
    this.views[side] = view;
    this.adapter.bindToggle(layout);
    if (focused) this.guard.protectInitialFocus(side);
    this.setNative(view, visible);
    this.adapter.updateToggle(side, visible, this.hooks.toggleLabel(side, visible));
    return true;
  }

  private release(side: Side): void {
    const view = this.views[side];
    if (!view) return;
    if (this.drag?.view === view) this.endDrag(false);
    this.views[side] = null;
    view.state.cancelWait();
    const actual = !view.layout.dock.collapsed;
    if (actual !== view.nativeVisible) view.restoreVisible = actual;
    if (this.adapter.isCurrent(view.layout)) {
      this.setNative(view, view.restoreVisible);
    }
    this.adapter.unbindToggle(side);
    view.pinButton.remove();
    view.overlay.dispose();
  }

  private setNative(view: ManagedSide, visible: boolean): void {
    const { dock, element } = view.layout;
    view.nativeVisible = !dock.collapsed;
    if (view.nativeVisible === visible) return;
    const wasFocused = element.contains(this.adapter.doc.activeElement);
    view.syncing = true;
    try {
      if (visible) {
        dock.expand();
      } else {
        this.adapter.moveFocusBeforeClose(view.layout);
        dock.collapse();
        this.adapter.finishFocusAfterClose(view.layout, wasFocused);
      }
    } finally {
      view.syncing = false;
      view.nativeVisible = !dock.collapsed;
    }
  }

  private checkNative(): void {
    for (const side of SIDES) {
      const view = this.views[side];
      if (!view || view.syncing || !this.adapter.isCurrent(view.layout) ||
        view.layout.host !== this.adapter.root?.parentElement) continue;
      const visible = !view.layout.dock.collapsed;
      if (visible === view.nativeVisible) continue;
      view.nativeVisible = visible;
      view.restoreVisible = visible;
      this.manual(view, visible);
    }
  }

  private manual(view: ManagedSide, visible: boolean): void {
    if (this.drag?.view === view) this.endDrag(false);
    const { side, element } = view.layout;
    view.state.cancelWait();
    const zones = this.zones(view);
    if (visible) {
      view.hold.opened(zones.entered);
    } else {
      view.hold.closed(zones.trigger);
      view.permitUnknownHide = false;
      // Obsidian's own close normally hands off focus. Handle remaining DOM
      // focus even when the active workspace leaf belongs to another pane.
      if (element.contains(this.adapter.doc.activeElement)) {
        this.adapter.moveFocusBeforeClose(view.layout);
        this.adapter.finishFocusAfterClose(view.layout, true);
      }
    }
    this.transition(view, visible);
    if (visible && this.zones(view).entered) view.hold.opened(true);
    if (!visible && this.settings.sides[side].pinned) this.hooks.unpin(side);
  }

  private finish(view: ManagedSide): void {
    view.state.cancelWait();
    view.state.settle();
    view.overlay.finish(view.state.targetVisible);
  }

  private transition(view: ManagedSide, visible: boolean, immediate = false): void {
    if (view.state.targetVisible === visible) return;
    const { side } = view.layout;
    const duration = !immediate && this.settings.animation && !this.motion.matches ?
      this.settings.sides[side].animationDuration : 0;
    view.state.move(visible, duration > 0);
    this.setNative(view, visible);
    this.adapter.updateToggle(side, visible, this.hooks.toggleLabel(side, visible));
    this.size();
    view.overlay.applyTarget(visible, duration);
    if (this.settings.debug) console.debug("[Auto Hide Sidebars]", side, view.state.visibility);
  }

  private size(): void {
    if (!this.geometry) return;
    const available = Math.max(0, this.geometry.center.right - this.geometry.center.left);
    const widths = allocateWidths(available, perSide(side => {
      const view = this.views[side];
      return view?.state.occupiesWidth ? {
        preferred: this.preferred(view), pinned: this.settings.sides[side].pinned,
        minimum: view.layout.minimumWidth,
      } : null;
    }));
    this.widths = widths;
    for (const side of SIDES) {
      const view = this.views[side];
      if (!view) continue;
      const width = view.state.occupiesWidth ? widths[side] : Math.min(Math.floor(available), this.preferred(view));
      view.overlay.size(this.geometry, width, this.settings.shadow);
    }
  }

  private preferred(view: ManagedSide): number {
    if (this.drag?.view === view) return this.drag.candidate;
    const { side, initialWidth, minimumWidth } = view.layout;
    return Math.max(minimumWidth ?? MINIMUM_RESIZE_WIDTH, this.settings.sides[side].preferredWidth ?? initialWidth);
  }

  private zones(view: ManagedSide, target = this.pointer.target()): PointerZones {
    const { side } = view.layout;
    return this.pointer.zones(
      view.layout, this.geometry, this.settings.sides[side], this.widths[side],
      view.state.occupiesWidth, (side, point) => this.guard.retains(side, point), target,
    );
  }

  private intent(view: ManagedSide, zones: PointerZones): Intent | null {
    const { side } = view.layout;
    view.hold.observe(zones.trigger, zones.entered, zones.retained, this.pointer.sampled);
    if (!this.active || !this.adapter.doc.hasFocus() || this.paused || this.settings.sides[side].pinned ||
      view.hold.active || this.drag || this.guard.suppresses(side)) return null;
    if (view.state.targetVisible) {
      return (this.pointer.sampled || view.permitUnknownHide) && !zones.retained ? "hide" : null;
    }
    return this.pointer.sampled &&
      (zones.trigger || (view.state.visibility === "Hiding" && zones.reopen)) ? "show" : null;
  }

  private evaluate(): void {
    if (this.disposed) return;
    this.checkNative();
    const target = this.pointer.target();
    for (const side of SIDES) {
      const view = this.views[side];
      if (!view || view.syncing) continue;
      const intent = this.intent(view, this.zones(view, target));
      const { showDelay, hideDelay } = this.settings.sides[side];
      const delay = intent === "show" ? (view.state.visibility === "Hiding" ? 0 : showDelay) : hideDelay;
      view.state.wait(intent, delay, () => {
        this.checkNative();
        if (delay > 0) this.adapter.invalidateScrollbars();
        return this.views[side] === view ? this.intent(view, this.zones(view)) : null;
      }, () => this.transition(view, intent === "show"));
    }
  }

  private queue(): void {
    if (this.frame !== null || this.disposed) return;
    this.frame = this.adapter.win.requestAnimationFrame(() => {
      this.frame = null;
      if (this.needsLayout) this.refresh();
      else this.evaluate();
    });
  }

  private cancelWaits(): void {
    for (const side of SIDES) this.views[side]?.state.cancelWait();
  }

  private layoutMutation(record: MutationRecord): boolean {
    const { win, doc } = this.adapter;
    const target = record.target;
    if (!(target instanceof win.HTMLElement)) return false;
    const host = this.adapter.root?.parentElement;
    if (record.type === "attributes") {
      return target === doc.body || target === doc.documentElement || this.observed.has(target) ||
        (!!host && target.contains(host)) ||
        (record.attributeName === "class" && !!host && target.parentElement === host);
    }
    return !host || target === doc.head || target === host || target.parentElement === host || target.contains(host) ||
      (target.matches(".workspace-split, .workspace-tabs, .workspace-tab-header-container") &&
        !!target.closest(".ahs-overlay"));
  }

  private beginDrag(event: PointerEvent): void {
    if (event.button !== 0 || this.drag) return;
    for (const side of SIDES) {
      const view = this.views[side];
      if (!view?.state.targetVisible || event.target !== view.layout.handle) continue;
      event.stopImmediatePropagation();
      event.preventDefault();
      const width = this.preferred(view);
      this.drag = {
        view, id: event.pointerId, startX: event.clientX,
        startPreferred: width, startWidth: this.widths[side], candidate: width,
      };
      view.layout.handle.setPointerCapture(event.pointerId);
      view.layout.handle.classList.add("ahs-resizing");
      return;
    }
  }

  private moveDrag(event: PointerEvent): void {
    const drag = this.drag;
    if (!drag || drag.id !== event.pointerId) return;
    const { side, minimumWidth } = drag.view.layout;
    const delta = event.clientX - drag.startX;
    drag.candidate = draggedWidth(drag.startPreferred, side === "left" ? delta : -delta, minimumWidth);
    this.size();
  }

  private endDrag(commit: boolean): void {
    const drag = this.drag;
    if (!drag) return;
    this.drag = null;
    const { layout } = drag.view;
    layout.handle.classList.remove("ahs-resizing");
    if (layout.handle.hasPointerCapture(drag.id)) layout.handle.releasePointerCapture(drag.id);
    if (commit && drag.candidate !== drag.startPreferred && this.widths[layout.side] !== drag.startWidth) {
      this.adapter.commitWidth(layout, drag.candidate);
      this.hooks.saveWidth(layout.side, drag.candidate);
    }
    this.size();
  }

  private element(target: EventTarget | null): Element | null {
    return target instanceof this.adapter.win.Element ? target : null;
  }

  private listen(): void {
    const { doc, win } = this.adapter;
    const signal = this.listeners.signal;
    const capture = { capture: true, signal };
    win.addEventListener("resize", () => this.queueLayout(), { signal });
    win.addEventListener("blur", () => {
      this.active = false;
      this.pointer.reset();
      this.guard.blur();
      this.cancelWaits();
      this.endDrag(false);
    }, { signal });
    win.addEventListener("focus", () => {
      this.active = true;
      this.pointer.reset();
      this.queueLayout();
    }, { signal });
    this.motion.addEventListener("change", () => {
      for (const side of SIDES) {
        const view = this.views[side];
        if (view) this.finish(view);
      }
      this.size();
      this.evaluate();
    }, { signal });

    doc.addEventListener("pointermove", event => {
      if (!this.active) return;
      if (this.drag?.id === event.pointerId) {
        if (event.buttons & 1) this.moveDrag(event);
        else this.endDrag(false);
      }
      if (event.pointerType !== "mouse") return;
      this.pointer.move(event);
      this.guard.pointerMove(event.buttons);
      // Preserve a completed manual visit even if entry and departure land
      // in the same animation frame.
      const target = this.element(event.target);
      for (const side of SIDES) {
        const view = this.views[side];
        if (!view?.hold.active) continue;
        const zones = this.zones(view, this.drag ? this.pointer.target() : target);
        view.hold.observe(zones.trigger, zones.entered, zones.retained, true);
      }
      this.queue();
    }, capture);
    doc.addEventListener("pointerover", event => {
      if (event.pointerType === "mouse") this.guard.mouseOver(this.element(event.target));
    }, capture);
    doc.addEventListener("pointerout", event => {
      if (event.pointerType !== "mouse" || event.relatedTarget !== null) return;
      this.pointer.leave();
      this.queue();
    }, capture);
    doc.addEventListener("pointerdown", event => {
      this.guard.pointerDown(this.element(event.target));
      this.cancelWaits();
      this.beginDrag(event);
    }, capture);
    doc.addEventListener("pointerup", event => {
      if (this.drag?.id === event.pointerId) {
        if (event.clientX !== this.drag.startX || this.drag.candidate !== this.drag.startPreferred) this.moveDrag(event);
        this.endDrag(true);
      }
      this.guard.pointerEnd(event.buttons);
      this.queue();
    }, capture);
    const cancelPointer = (event: PointerEvent) => {
      if (this.drag?.id === event.pointerId) this.endDrag(false);
      this.guard.pointerEnd(event.buttons);
      this.queue();
    };
    doc.addEventListener("pointercancel", cancelPointer, capture);
    doc.addEventListener("lostpointercapture", cancelPointer, capture);
    doc.addEventListener("dragstart", () => {
      this.guard.drag(true);
      this.cancelWaits();
    }, capture);
    doc.addEventListener("dragenter", () => {
      this.guard.drag(true);
      this.cancelWaits();
    }, capture);
    const endDrop = () => {
      this.guard.drag(false);
      this.guard.pointerEnd(0);
      this.queue();
    };
    doc.addEventListener("dragend", endDrop, capture);
    doc.addEventListener("drop", endDrop, capture);
    doc.addEventListener("keydown", event => {
      this.guard.keyDown(this.element(event.target));
      if (event.key === "Escape" && this.drag) this.endDrag(false);
      this.queue();
    }, capture);
    doc.addEventListener("focusin", event => {
      const side = this.guard.focus(this.element(event.target), this.element(event.relatedTarget));
      const view = side ? this.views[side] : null;
      if (view?.hold.keyboardReturned()) view.permitUnknownHide = true;
      this.evaluate();
    }, capture);
    doc.addEventListener("focusout", () => this.queue(), capture);
    doc.addEventListener("compositionstart", event => {
      this.guard.composition(this.element(event.target), true);
      this.evaluate();
    }, capture);
    doc.addEventListener("compositionend", event => {
      this.guard.composition(this.element(event.target), false);
      this.queue();
    }, capture);
    doc.addEventListener("contextmenu", event => this.guard.contextMenu(this.element(event.target)), capture);
    doc.addEventListener("scroll", () => {
      this.adapter.invalidateScrollbars();
      this.queue();
    }, { ...capture, passive: true });
  }
}
