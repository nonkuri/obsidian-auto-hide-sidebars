import { apiVersion, setIcon, setTooltip, View, WorkspaceSidedock, type Events, type Workspace } from "obsidian";
import { containsPoint, perSide, type Bounds, type Origin, type Point, type Side } from "./types";
import { MINIMUM_RESIZE_WIDTH } from "./widths";

const DOCK = ".workspace-split.mod-sidedock";
const HANDLE = ":scope > .workspace-leaf-resize-handle";
const RIBBON = ".workspace-ribbon.mod-primary, .workspace-ribbon.mod-left";
const FRAME = ".titlebar, .titlebar-button-container, .titlebar-button, .window-controls, .status-bar";
const TOGGLE = ".sidebar-toggle-button";
const RIBBON_ACTION = ".clickable-icon, .side-dock-ribbon-action, button, a, [role='button'], [tabindex]";
const MODAL = ".modal-container, dialog[open], .prompt, .setting-modal, .lightbox";
const MENU = ".menu, [role='menu']";
const SUGGESTION = ".suggestion-container, .cm-tooltip-autocomplete, .suggestion-bg";
const PREVIEW = ".hover-popover";
const OPEN_POPOVER = "[popover]:popover-open";
const POPUP = `.popover:not(.tooltip), ${OPEN_POPOVER}`;
export const FLOATING_UI = [MODAL, MENU, SUGGESTION, PREVIEW, POPUP].join(", ");

export interface FloatingUi {
  element: HTMLElement;
  kind: "modal" | "menu" | "suggestion" | "preview" | "popup";
}

export interface DockLayout {
  side: Side;
  dock: WorkspaceSidedock;
  element: HTMLElement;
  handle: HTMLElement;
  host: HTMLElement;
  initialWidth: number;
  minimumWidth: number | null;
  setSize: (width: number) => void;
  toggle: HTMLElement | null;
}

export interface LayoutGeometry {
  center: Bounds;
  top: number;
  bottom: number;
  ribbon: HTMLElement | null;
  ribbonBounds: Bounds | null;
  frame: Bounds[];
}

/** The workspace window, with the constructors this plugin creates per window. */
export type HostWindow = Window & {
  AbortController: typeof AbortController;
  MutationObserver: typeof MutationObserver;
  ResizeObserver: typeof ResizeObserver;
};

function isNode(value: unknown): value is Node {
  return typeof (value as Partial<Node> | null | undefined)?.instanceOf === "function";
}

/** Cross-window element checks that also accept values of unknown shape. */
export function isElement(value: unknown): value is Element {
  return isNode(value) && value.instanceOf(Element);
}

export function isHtmlElement(value: unknown): value is HTMLElement {
  return isNode(value) && value.instanceOf(HTMLElement);
}

type NativeDock = WorkspaceSidedock & { containerEl?: HTMLElement; size?: number; setSize?: (width: number) => void };
type NativeRoot = Workspace["rootSplit"] & { containerEl?: HTMLElement };
type NativeWorkspace = Workspace & { leftSidebarToggleButtonEl?: HTMLElement; rightSidebarToggleButtonEl?: HTMLElement };

interface ToggleBinding {
  element: HTMLElement;
  label: HTMLElement;
  keys: AbortController;
  attributes: Map<string, { previous: string | null; current: string }>;
}

function visibleRect(element: HTMLElement): DOMRect | null {
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 && element.checkVisibility({ visibilityProperty: true }) ? rect : null;
}

function pixels(value: string): number {
  return value.endsWith("px") ? Number.parseFloat(value) || 0 : 0;
}

function classification(element: HTMLElement): FloatingUi["kind"] {
  if (element.matches(MODAL)) return "modal";
  if (element.matches(PREVIEW)) return "preview";
  if (element.matches(MENU)) return "menu";
  if (element.matches(SUGGESTION)) return "suggestion";
  return "popup";
}

export class LayoutAdapter {
  readonly win: HostWindow;
  readonly doc: Document;
  private readonly toggles = new Map<Side, ToggleBinding>();
  private readonly scrollbars = perSide<{ hit: Element; triggerWidth: number; bounds: Bounds | null } | null>(() => null);

  constructor(private readonly workspace: Workspace) {
    this.doc = workspace.rootSplit.doc;
    this.win = workspace.rootSplit.win as HostWindow;
  }

  observeHoverLinks(callback: (target: Element) => void) {
    const events: Events = this.workspace;
    return events.on("hover-link", (payload: unknown) => {
      if (payload && typeof payload === "object" && "targetEl" in payload &&
        isElement(payload.targetEl) && payload.targetEl.ownerDocument === this.doc) callback(payload.targetEl);
    });
  }

  isCurrent(layout: DockLayout): boolean {
    const current = layout.side === "left" ? this.workspace.leftSplit : this.workspace.rightSplit;
    return current === layout.dock && (current as NativeDock).containerEl === layout.element && layout.element.isConnected;
  }

  get root(): HTMLElement | null {
    const root = (this.workspace.rootSplit as NativeRoot).containerEl;
    if (!root?.isConnected || root.ownerDocument !== this.doc ||
      !root.matches(".workspace-split.mod-root") || !root.parentElement?.matches(".workspace")) return null;
    return root;
  }

  resolve(side: Side): DockLayout | null {
    const root = this.root;
    const host = root?.parentElement;
    const dock = side === "left" ? this.workspace.leftSplit : this.workspace.rightSplit;
    if (!host || !(dock instanceof WorkspaceSidedock)) return null;

    const { containerEl: element, size, setSize } = dock as NativeDock;
    if (!isHtmlElement(element) || element.parentElement !== host ||
      !element.matches(`${DOCK}.mod-${side}-split`) ||
      typeof size !== "number" || !Number.isFinite(size) || size <= 0 || typeof setSize !== "function") return null;
    const handle = element.querySelector<HTMLElement>(HANDLE);
    if (!handle || !("inert" in element) || typeof element.checkVisibility !== "function") return null;
    const native = this.workspace as NativeWorkspace;
    const toggle = side === "left" ? native.leftSidebarToggleButtonEl : native.rightSidebarToggleButtonEl;
    return {
      side, dock, element, handle, host,
      initialWidth: Math.round(size),
      // This is the native pointer resize minimum in the verified desktop build.
      minimumWidth: apiVersion === "1.15.1" ? MINIMUM_RESIZE_WIDTH : null,
      setSize: width => setSize.call(dock, width),
      toggle: isHtmlElement(toggle) && toggle.matches(`${TOGGLE}.mod-${side}`) &&
        toggle.ownerDocument === this.doc ? toggle : null,
    };
  }

  bindToggle(layout: DockLayout): void {
    const element = layout.toggle;
    if (!element) return;
    const label = this.doc.body.createSpan({ attr: { id: `ahs-${layout.side}-toggle-label`, hidden: true } });
    const keys = new this.win.AbortController();
    const binding: ToggleBinding = { element, label, keys, attributes: new Map() };
    this.toggles.set(layout.side, binding);
    this.toggleAttribute(binding, "aria-labelledby", label.id);
    if (element.tabIndex < 0 && !element.hasAttribute("tabindex") && !element.matches("button, a[href]")) {
      this.toggleAttribute(binding, "tabindex", "0");
      if (!element.hasAttribute("role")) this.toggleAttribute(binding, "role", "button");
      element.addEventListener("keydown", event => {
        if (event.target !== element || (event.key !== "Enter" && event.key !== " ")) return;
        event.preventDefault();
        if (!event.repeat) element.click();
      }, { signal: keys.signal });
    }
  }

  updateToggle(side: Side, visible: boolean, name: string): void {
    const binding = this.toggles.get(side);
    if (!binding) return;
    binding.label.textContent = name;
    this.toggleAttribute(binding, "aria-expanded", String(visible));
  }

  unbindToggle(side: Side): void {
    const binding = this.toggles.get(side);
    if (!binding) return;
    this.toggles.delete(side);
    binding.keys.abort();
    binding.label.remove();
    for (const [attribute, value] of binding.attributes) {
      if (binding.element.getAttribute(attribute) !== value.current) continue;
      if (value.previous === null) binding.element.removeAttribute(attribute);
      else binding.element.setAttribute(attribute, value.previous);
    }
  }

  createPinButton(label: string, toggle: () => void): HTMLButtonElement {
    const button = createEl("button", {
      cls: ["clickable-icon", "ahs-pin-button"],
      attr: { type: "button", "aria-label": label },
    });
    setTooltip(button, label);
    button.addEventListener("click", toggle);
    return button;
  }

  updatePinButton(layout: DockLayout, button: HTMLButtonElement, pinned: boolean): void {
    const header = layout.element.querySelector(".workspace-tabs > .workspace-tab-header-container");
    if (header && button.parentElement !== header) header.append(button);
    if (!header) button.remove();

    const pressed = String(pinned);
    if (button.getAttribute("aria-pressed") === pressed) return;
    button.setAttribute("aria-pressed", pressed);
    setIcon(button, pinned ? "lucide-pin" : "lucide-pin-off");
  }

  private toggleAttribute(binding: ToggleBinding, name: string, current: string): void {
    const existing = binding.element.getAttribute(name);
    const assigned = binding.attributes.get(name);
    const previous = assigned?.current === existing ? assigned.previous : existing;
    if (existing !== current) binding.element.setAttribute(name, current);
    binding.attributes.set(name, { previous, current });
  }

  supportsFixedPosition(element: HTMLElement): boolean {
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      const css = this.win.getComputedStyle(parent);
      if (css.transform !== "none" || css.translate !== "none" || css.rotate !== "none" ||
          css.scale !== "none" || css.perspective !== "none" || css.filter !== "none" ||
          css.backdropFilter !== "none" || css.contentVisibility === "auto" ||
          /(?:transform|translate|rotate|scale|perspective|filter|contain)/.test(css.willChange)) return false;
      if (/(?:layout|paint|strict|content)/.test(css.contain)) {
        // Obsidian gives body strict containment. Its padding edge still
        // coincides with the client origin in the supported desktop layout.
        if (parent !== this.doc.body) return false;
        const rect = parent.getBoundingClientRect();
        if (rect.left + parent.clientLeft !== 0 || rect.top + parent.clientTop !== 0 ||
          parent.scrollLeft !== 0 || parent.scrollTop !== 0) return false;
      }
    }
    return true;
  }

  geometry(): LayoutGeometry | null {
    const root = this.root;
    if (!root) return null;
    const center = root.getBoundingClientRect();
    const ribbon = root.parentElement?.querySelector<HTMLElement>(`:scope > :is(${RIBBON})`) ?? null;
    const frame: Bounds[] = [];
    let top = Math.max(0, center.top);
    let bottom = Math.min(this.win.innerHeight, center.bottom);
    for (const element of this.doc.querySelectorAll<HTMLElement>(FRAME)) {
      const rect = visibleRect(element);
      if (!rect || rect.right <= center.left || rect.left >= center.right) continue;
      frame.push(rect);
      if (element.matches(".status-bar")) {
        bottom = Math.min(bottom, rect.top);
      } else {
        top = Math.max(top, rect.bottom);
      }
    }
    return { center, top, bottom: Math.max(top, bottom), frame, ribbon, ribbonBounds: ribbon && visibleRect(ribbon) };
  }

  observedElements(geometry: LayoutGeometry): Element[] {
    const root = this.root;
    return [
      ...(root ? [root, root.parentElement!] : []),
      ...(geometry.ribbon ? [geometry.ribbon] : []),
      ...this.doc.querySelectorAll(FRAME),
    ];
  }

  origin(target: Element | null): Origin {
    if (!target?.isConnected) return "unknown";
    const root = this.root;
    const panel = target.closest<HTMLElement>(DOCK);
    if (root?.contains(target)) return "center";
    if (panel?.parentElement === root?.parentElement && panel) {
      if (panel.matches(".mod-left-split")) return "left";
      if (panel.matches(".mod-right-split")) return "right";
    }
    if (root && target.closest(RIBBON)?.parentElement === root.parentElement) return "left";
    return "unknown";
  }

  focusOrigin(target: Element | null): Origin {
    const origin = this.origin(target);
    return target?.closest(RIBBON) ? "unknown" : origin;
  }

  triggerExcluded(target: Element | null): boolean {
    return !!target && (!!target.closest(`${FRAME}, ${TOGGLE}`) ||
      (!!target.closest(RIBBON) && !!target.closest(RIBBON_ACTION)));
  }

  toggleTarget(side: Side): HTMLElement | null {
    const host = this.root?.parentElement;
    if (!host) return null;
    const selector = `${TOGGLE}.mod-${side}`;
    for (const toggle of host.querySelectorAll<HTMLElement>(selector)) {
      if (!visibleRect(toggle) || toggle.closest("[inert]")) continue;
      const button = toggle.matches("[tabindex], button") ? toggle :
        toggle.querySelector<HTMLElement>("[tabindex], button, [role='button']");
      return button ?? toggle;
    }
    return null;
  }

  moveFocusBeforeClose(layout: DockLayout): void {
    const inPanel = layout.element.contains(this.doc.activeElement);
    // Native collapse focuses the most recent central leaf when the current
    // workspace leaf is in this dock, even if its DOM focus has moved away.
    const activeInPanel = this.workspace.getActiveViewOfType(View)?.leaf.getRoot() === layout.dock;
    if (!inPanel && !activeInPanel) return;
    const root = this.workspace.rootSplit;
    const leaf = this.workspace.getMostRecentLeaf(root);
    if (leaf) this.workspace.setActiveLeaf(leaf, { focus: inPanel });
  }

  finishFocusAfterClose(layout: DockLayout, wasFocused: boolean): void {
    if (!wasFocused || (this.doc.activeElement !== this.doc.body &&
      !layout.element.contains(this.doc.activeElement))) return;
    const toggle = this.toggleTarget(layout.side);
    if (!toggle) return;
    const temporaryTabIndex = toggle.tabIndex < 0 && !toggle.hasAttribute("tabindex");
    if (temporaryTabIndex) toggle.tabIndex = -1;
    toggle.focus({ preventScroll: true });
    if (temporaryTabIndex && toggle.getAttribute("tabindex") === "-1") toggle.removeAttribute("tabindex");
  }

  commitWidth(layout: DockLayout, width: number): void {
    layout.setSize(width);
    this.workspace.requestSaveLayout();
  }

  floatingUi(root: Element): FloatingUi[] {
    const elements = [
      ...(root.matches(FLOATING_UI) ? [root] : []),
      ...root.querySelectorAll(FLOATING_UI),
    ];
    return elements.filter((element): element is HTMLElement => element.instanceOf(HTMLElement) &&
      !element.closest(".tooltip:not(.cm-tooltip-autocomplete)")).map(element => ({ element, kind: classification(element) }));
  }

  isFloatingVisible({ element, kind }: FloatingUi): boolean {
    // Inline view content can use menu and popover semantics permanently.
    if ((kind === "menu" || kind === "popup") && element.closest(`${DOCK}, .workspace-leaf-content`) &&
      !element.matches(OPEN_POPOVER)) return false;
    return element.isConnected && !!visibleRect(element) &&
      this.win.getComputedStyle(element).visibility === "visible";
  }

  invalidateScrollbars(): void {
    this.scrollbars.left = null;
    this.scrollbars.right = null;
  }

  scrollbar(point: Point, side: Side, triggerWidth: number): Bounds | null {
    const root = this.root;
    if (!root) return null;
    const edge = side === "left" ? 0 : this.win.innerWidth;
    const x = side === "left" ? 0 : Math.max(0, edge - 1);
    const top = this.doc.elementFromPoint(x, point.y);
    const hit = top && root.contains(top) ? top : this.doc.elementsFromPoint(x, point.y).find(element => root.contains(element));
    if (!hit) return null;
    const cached = this.scrollbars[side];
    if (cached?.hit === hit && cached.triggerWidth === triggerWidth) return cached.bounds;
    const bounds = this.measureScrollbar(root, hit, side, edge, triggerWidth);
    this.scrollbars[side] = { hit, triggerWidth, bounds };
    return bounds;
  }

  // Inspect the scrollable ancestors of the edge hit. This includes CodeMirror,
  // reading views and custom views without enumerating leaves or scrollbar nodes.
  private measureScrollbar(root: HTMLElement, hit: Element, side: Side, edge: number, triggerWidth: number): Bounds | null {
    for (let node: Element | null = hit; node && root.contains(node); node = node.parentElement) {
      if (!node.instanceOf(HTMLElement) || node.scrollHeight <= node.clientHeight) continue;
      const style = this.win.getComputedStyle(node);
      if (!/^(auto|scroll|overlay)$/.test(style.overflowY) || style.scrollbarWidth === "none") continue;
      const rect = node.getBoundingClientRect();
      const borderLeft = pixels(style.borderLeftWidth);
      const borderRight = pixels(style.borderRightWidth);
      const width = node.offsetWidth - node.clientWidth - borderLeft - borderRight;
      const trackOnLeft = width > 0 ? node.clientLeft > borderLeft + 0.5 : style.direction === "rtl";
      if (trackOnLeft !== (side === "left")) continue;
      const outer = trackOnLeft ? rect.left + borderLeft : rect.right - borderRight;
      if (Math.abs(edge - outer) > Math.max(2, triggerWidth + Math.max(0, width))) continue;
      const styled = this.win.getComputedStyle(node, "::-webkit-scrollbar");
      const measured = width > 0 ? width : styled.display === "none" ? 0 : pixels(styled.width);
      if (measured <= 0) continue;
      return {
        left: trackOnLeft ? outer : outer - measured,
        right: trackOnLeft ? outer + measured : outer,
        top: rect.top + pixels(style.borderTopWidth),
        bottom: rect.bottom - pixels(style.borderBottomWidth),
      };
    }
    return null;
  }

  pointInHandle(layout: DockLayout, point: Point): boolean {
    const rect = visibleRect(layout.handle);
    return !!rect && containsPoint(rect, point);
  }
}
