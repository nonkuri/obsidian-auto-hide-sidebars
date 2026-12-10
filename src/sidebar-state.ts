export type Visibility = "Hidden" | "PendingShow" | "Showing" | "Visible" | "PendingHide" | "Hiding";
export type Intent = "show" | "hide";

interface Clock {
  setTimeout(callback: () => void, delay: number): number;
  clearTimeout(id: number): void;
}

export class SidebarState {
  targetVisible: boolean;
  private animation: "Showing" | "Hiding" | null = null;
  private pending: { intent: Intent; timer: number } | null = null;

  constructor(private readonly clock: Clock, visible: boolean) {
    this.targetVisible = visible;
  }

  get visibility(): Visibility {
    if (this.animation) return this.animation;
    if (this.pending) return this.pending.intent === "show" ? "PendingShow" : "PendingHide";
    return this.targetVisible ? "Visible" : "Hidden";
  }

  get occupiesWidth(): boolean {
    return this.targetVisible || this.animation === "Hiding";
  }

  wait(intent: Intent | null, delay: number, recheck: () => Intent | null, run: () => void): void {
    if (intent && this.pending?.intent === intent) return;
    this.cancelWait();
    if (!intent) return;
    if (delay === 0) {
      if (recheck() === intent) run();
      return;
    }
    const pending = {
      intent,
      timer: this.clock.setTimeout(() => {
        if (this.pending !== pending) return;
        this.pending = null;
        if (recheck() === intent) run();
      }, delay),
    };
    this.pending = pending;
  }

  cancelWait(): void {
    if (this.pending) this.clock.clearTimeout(this.pending.timer);
    this.pending = null;
  }

  move(visible: boolean, animate: boolean): void {
    this.cancelWait();
    this.targetVisible = visible;
    this.animation = animate ? (visible ? "Showing" : "Hiding") : null;
  }

  settle(): void {
    this.animation = null;
  }
}

export class ManualHold {
  private phase: "none" | "visit" | "exit" | "leave-trigger" | "enter-trigger" = "none";

  opened(entered: boolean): void {
    this.phase = entered ? "exit" : "visit";
  }

  closed(inTrigger: boolean): void {
    this.phase = inTrigger ? "leave-trigger" : "enter-trigger";
  }

  observe(inTrigger: boolean, entered: boolean, retained: boolean, hasPoint: boolean): void {
    if (!hasPoint) return;
    switch (this.phase) {
      case "visit":
        if (entered) this.phase = "exit";
        break;
      case "exit":
        if (!retained) this.clear();
        break;
      case "leave-trigger":
        if (!inTrigger) this.phase = "enter-trigger";
        break;
      case "enter-trigger":
        if (inTrigger) this.clear();
        break;
    }
  }

  keyboardReturned(): boolean {
    if (this.phase !== "visit" && this.phase !== "exit") return false;
    this.clear();
    return true;
  }

  get active(): boolean {
    return this.phase !== "none";
  }

  clear(): void {
    this.phase = "none";
  }
}
