import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ManualHold, SidebarState, type Intent } from "../src/sidebar-state";

const clock = {
  setTimeout: (callback: () => void, delay: number) => Number(setTimeout(callback, delay)),
  clearTimeout: (id: number) => clearTimeout(id),
};

describe("visibility", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("keeps the first deadline in one zone and rechecks at expiry", () => {
    const state = new SidebarState(clock, false);
    let intent: Intent | null = "show";
    const show = vi.fn(() => state.move(true, true));
    state.wait(intent, 100, () => intent, show);
    expect(state.visibility).toBe("PendingShow");
    vi.advanceTimersByTime(90);
    state.wait(intent, 100, () => intent, show);
    vi.advanceTimersByTime(10);
    expect(show).toHaveBeenCalledOnce();
    expect(state.visibility).toBe("Showing");
    state.settle();
    expect(state.visibility).toBe("Visible");

    intent = "hide";
    const hide = vi.fn();
    state.wait(intent, 400, () => intent, hide);
    expect(state.visibility).toBe("PendingHide");
    intent = null;
    vi.advanceTimersByTime(400);
    expect(hide).not.toHaveBeenCalled();
    expect(state.visibility).toBe("Visible");
  });

  it("cancels pending work and supports immediate movement and reversal", () => {
    const state = new SidebarState(clock, true);
    const close = vi.fn(() => state.move(false, true));
    state.wait("hide", 100, () => "hide", close);
    state.cancelWait();
    vi.runAllTimers();
    expect(close).not.toHaveBeenCalled();
    state.wait("hide", 0, () => "hide", close);
    expect(state.visibility).toBe("Hiding");
    expect(state.occupiesWidth).toBe(true);
    state.move(true, true);
    expect(state.visibility).toBe("Showing");
    state.move(false, false);
    expect(state.visibility).toBe("Hidden");
    expect(state.occupiesWidth).toBe(false);
  });
});

describe("manual hold", () => {
  it("holds open until after a visit and departure", () => {
    const hold = new ManualHold();
    hold.opened(false);
    hold.observe(false, false, false, true);
    expect(hold.active).toBe(true);
    hold.observe(false, true, true, true);
    hold.observe(false, false, true, true);
    expect(hold.active).toBe(true);
    hold.observe(false, false, false, true);
    expect(hold.active).toBe(false);
  });

  it("allows keyboard return before a mouse sample", () => {
    const hold = new ManualHold();
    hold.opened(false);
    expect(hold.keyboardReturned()).toBe(true);
    expect(hold.active).toBe(false);
  });

  it("requires a fresh entry after a manual close inside the trigger", () => {
    const hold = new ManualHold();
    hold.closed(true);
    hold.observe(true, true, true, true);
    hold.observe(false, false, false, false);
    hold.observe(true, true, true, true);
    expect(hold.active).toBe(true);
    hold.observe(false, false, false, true);
    expect(hold.active).toBe(true);
    hold.observe(true, true, true, true);
    expect(hold.active).toBe(false);
  });
});
