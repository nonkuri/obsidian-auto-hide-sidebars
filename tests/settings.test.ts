import { describe, expect, it } from "vitest";
import { readSettings, settingNumber } from "../src/settings-data";

describe("settings", () => {
  it("starts with independent side defaults", () => {
    const settings = readSettings();
    expect(settings).toEqual({
      animation: true, shadow: true, debug: false,
      sides: {
        left: { enabled: true, pinned: false, triggerWidth: 20, showDelay: 100, hideDelay: 400, leaveMargin: 8, animationDuration: 150 },
        right: { enabled: true, pinned: false, triggerWidth: 20, showDelay: 100, hideDelay: 400, leaveMargin: 8, animationDuration: 150 },
      },
    });
    expect(settings.sides.left).not.toBe(settings.sides.right);
  });

  it("normalizes individual values and preserves dormant pins and widths", () => {
    const settings = readSettings({
      animation: "false", shadow: false, debug: true,
      sides: {
        left: { enabled: false, pinned: true, triggerWidth: 1000, showDelay: -10, hideDelay: 41.8, leaveMargin: Infinity, preferredWidth: 299.6 },
        right: { showDelay: "200", animationDuration: NaN, preferredWidth: -6 },
      },
    });
    expect(settings).toMatchObject({
      animation: true, shadow: false, debug: true,
      sides: {
        left: { enabled: false, pinned: true, triggerWidth: 100, showDelay: 0, hideDelay: 42, leaveMargin: 8, preferredWidth: 300 },
        right: { showDelay: 100, animationDuration: 150 },
      },
    });
    expect(settings.sides.right.preferredWidth).toBeUndefined();
    expect(settingNumber("triggerWidth", 0)).toBe(1);
    expect(settingNumber("animationDuration", 1500)).toBe(1000);
  });
});
