import { FLOATING_UI, type FloatingUi, type LayoutAdapter } from "./layout-adapter";
import { containsPoint, type Origin, type Point, type Side } from "./types";

const EDITOR = "textarea, input:not([type]), input:is([type='text'], [type='search'], [type='email'], [type='url'], [type='tel'], [type='password'], [type='number']), [contenteditable]:not([contenteditable='false'])";

interface OwnedUi extends FloatingUi {
  owner: Origin;
}

export class InteractionGuard {
  private down = false;
  private dragging = false;
  private keyboard: Side | null = null;
  private composing: Side | null = null;
  private keyboardInput = false;
  private action: Origin = "unknown";
  private actionTimer: number | null = null;
  private hover: Origin = "unknown";
  private hoverLink: { target: Element; owner: Origin } | null = null;
  private readonly floating = new Map<Element, OwnedUi>();
  private readonly observer: MutationObserver;

  constructor(private readonly adapter: LayoutAdapter, private readonly changed: () => void) {
    const { doc, win } = adapter;
    this.observer = new win.MutationObserver(this.onMutations);
    this.observer.observe(doc.body, {
      subtree: true, childList: true, attributes: true,
      attributeFilter: ["class", "style", "open", "hidden", "aria-hidden"],
    });
    this.addFloating(adapter.floatingUi(doc.body));
  }

  pointerDown(target: Element | null): void {
    this.dragging = false;
    this.down = true;
    this.keyboardInput = false;
    if (!target?.closest(EDITOR)) this.keyboard = null;
    this.noteAction(this.origin(target));
  }

  pointerMove(buttons: number): void {
    // The browser resumes pointer input after native drag-and-drop ends,
    // including drops in a different document that never reach this one.
    this.dragging = false;
    this.down = buttons !== 0;
  }

  pointerEnd(buttons: number): void {
    this.down = buttons !== 0;
  }

  drag(active: boolean): void {
    this.dragging = active;
  }

  blur(): void {
    this.down = false;
    this.dragging = false;
    this.composing = null;
    this.hover = "unknown";
    this.hoverLink = null;
    this.clearAction();
  }

  keyDown(target: Element | null): void {
    this.keyboardInput = true;
    const origin = this.origin(target);
    const focused = this.adapter.focusOrigin(target);
    if (focused === "left" || focused === "right") this.keyboard = focused;
    this.noteAction(origin);
  }

  protectInitialFocus(side: Side): void {
    this.keyboard = side;
  }

  focus(target: Element | null, previous: Element | null): Side | null {
    const origin = this.adapter.focusOrigin(target);
    const prior = this.adapter.focusOrigin(previous);
    const returned = origin === "center" && prior === this.keyboard ? this.keyboard : null;
    if (origin === "left" || origin === "right") {
      this.keyboard = this.keyboardInput || this.keyboard === origin ? origin : null;
    } else {
      this.keyboard = null;
    }
    if (prior !== origin && this.composing === prior) this.composing = null;
    return returned;
  }

  composition(target: Element | null, active: boolean): void {
    const where = this.origin(target);
    if (active && (where === "left" || where === "right")) this.composing = where;
    if (!active) this.composing = null;
  }

  mouseOver(target: Element | null): void {
    this.hover = this.origin(target);
    if (this.hoverLink && !this.hoverLink.target.contains(target)) this.hoverLink = null;
  }

  link(target: Element): void {
    if (target.ownerDocument === this.adapter.doc) this.hoverLink = { target, owner: this.origin(target) };
  }

  contextMenu(target: Element | null): void {
    this.noteAction(this.origin(target));
  }

  suppresses(side: Side): boolean {
    const active = this.adapter.doc.activeElement;
    if (this.keyboard && this.adapter.focusOrigin(active) !== this.keyboard) this.keyboard = null;
    if (this.down || this.dragging || this.keyboard === side || this.composing === side) return true;
    if (active?.closest(EDITOR) && this.origin(active) === side) return true;
    for (const ui of this.floating.values()) {
      if (ui.kind === "preview" || !this.adapter.isFloatingVisible(ui)) continue;
      if (ui.kind === "modal" || ui.owner === side || ui.owner === "unknown") return true;
    }
    return false;
  }

  retains(side: Side, point: Point): boolean {
    for (const ui of this.floating.values()) {
      if (ui.kind === "preview" && ui.owner === side && this.adapter.isFloatingVisible(ui) &&
        containsPoint(ui.element.getBoundingClientRect(), point)) return true;
    }
    return false;
  }

  dispose(): void {
    this.observer.disconnect();
    this.clearAction();
    this.floating.clear();
    this.hoverLink = null;
  }

  private readonly onMutations = (records: MutationRecord[]): void => {
    let changed = false;
    const { win } = this.adapter;
    for (const record of records) {
      const target = record.target;
      if (record.type === "attributes" && target instanceof win.HTMLElement) {
        if (this.floating.has(target) && target.matches(FLOATING_UI)) {
          changed = true;
        } else if (target.matches(FLOATING_UI)) {
          changed = this.addFloating(this.adapter.floatingUi(target)) || changed;
        } else if (this.floating.delete(target)) {
          changed = true;
        }
      }
      for (const added of record.addedNodes) {
        if (!(added instanceof win.HTMLElement) || !added.isConnected) continue;
        if (added.matches(FLOATING_UI) || !this.adapter.root?.contains(added)) {
          changed = this.addFloating(this.adapter.floatingUi(added)) || changed;
        }
      }
    }
    for (const [element, ui] of this.floating) {
      if (!element.isConnected) {
        this.floating.delete(element);
        changed = true;
      } else if (!changed && records.some(record => record.type === "attributes" &&
        record.target instanceof win.HTMLElement && record.target.contains(ui.element))) {
        changed = true;
      }
    }
    if (changed) this.changed();
  };

  private addFloating(items: FloatingUi[]): boolean {
    let added = false;
    for (const ui of items) {
      if (this.floating.has(ui.element)) continue;
      const container = this.adapter.origin(ui.element);
      let owner = container;
      if (owner === "unknown") {
        if (ui.kind === "preview") {
          owner = this.hoverLink?.target.isConnected ? this.hoverLink.owner : this.hover;
          this.hoverLink = null;
        } else if (ui.kind === "suggestion") {
          owner = this.origin(this.adapter.doc.activeElement);
          if (owner === "unknown") owner = this.action;
        } else {
          owner = this.action;
        }
      }
      this.floating.set(ui.element, { ...ui, owner });
      added = true;
    }
    return added;
  }

  private origin(target: Element | null): Origin {
    const floating = target?.closest(FLOATING_UI);
    return (floating && this.floating.get(floating)?.owner) || this.adapter.origin(target);
  }

  private noteAction(origin: Origin): void {
    this.clearAction();
    this.action = origin;
    this.actionTimer = this.adapter.win.setTimeout(() => this.clearAction(), 0);
  }

  private clearAction(): void {
    if (this.actionTimer !== null) this.adapter.win.clearTimeout(this.actionTimer);
    this.actionTimer = null;
    this.action = "unknown";
  }
}
