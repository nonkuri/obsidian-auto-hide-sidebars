import { perSide, type Settings, type SideSettings } from "./types";

export const NUMERIC_SETTINGS = {
  triggerWidth: { initial: 20, min: 1, max: 100 },
  showDelay: { initial: 100, min: 0, max: 2000 },
  hideDelay: { initial: 400, min: 0, max: 5000 },
  leaveMargin: { initial: 8, min: 0, max: 50 },
  animationDuration: { initial: 150, min: 0, max: 1000 },
} as const;

export type NumericSetting = keyof typeof NUMERIC_SETTINGS;
export const NUMERIC_KEYS = Object.keys(NUMERIC_SETTINGS) as NumericSetting[];

export function settingNumber(key: NumericSetting, value: unknown): number {
  const { initial, min, max } = NUMERIC_SETTINGS[key];
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, Math.round(value)))
    : initial;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

function boolean(value: unknown, initial: boolean): boolean {
  return typeof value === "boolean" ? value : initial;
}

function sideSettings(value: unknown): SideSettings {
  const raw = record(value);
  const width = raw.preferredWidth;
  const result: SideSettings = {
    enabled: boolean(raw.enabled, true),
    pinned: boolean(raw.pinned, false),
    triggerWidth: settingNumber("triggerWidth", raw.triggerWidth),
    showDelay: settingNumber("showDelay", raw.showDelay),
    hideDelay: settingNumber("hideDelay", raw.hideDelay),
    leaveMargin: settingNumber("leaveMargin", raw.leaveMargin),
    animationDuration: settingNumber("animationDuration", raw.animationDuration),
  };
  if (typeof width === "number" && Number.isSafeInteger(Math.round(width)) && width > 0) {
    result.preferredWidth = Math.max(1, Math.round(width));
  }
  return result;
}

export function readSettings(value?: unknown): Settings {
  const raw = record(value);
  const sides = record(raw.sides);
  return {
    animation: boolean(raw.animation, true),
    shadow: boolean(raw.shadow, true),
    debug: boolean(raw.debug, false),
    sides: perSide(side => sideSettings(sides[side])),
  };
}
