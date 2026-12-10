import type { CompatibilityIssue, PerSide } from "../types";
import type { NumericSetting } from "../settings-data";

export interface Messages {
  animation: string;
  shadow: string;
  sidebar: PerSide<string>;
  toggle: PerSide<{ open: string; close: string }>;
  pinButton: PerSide<string>;
  enabled: string;
  pinned: string;
  numeric: Record<NumericSetting, string>;
  advanced: string;
  debug: string;
  reset: string;
  resetQuestion: string;
  cancel: string;
  paused: string;
  resumed: string;
  saveFailed: string;
  issue: Record<CompatibilityIssue, string>;
  commands: {
    pause: string;
    autoHide: PerSide<string>;
    pin: PerSide<string>;
    pinBoth: string;
    unpinBoth: string;
    collapse: string;
  };
}

export const en: Messages = {
  animation: "Animate sidebars",
  shadow: "Show sidebar shadows",
  sidebar: { left: "Left sidebar", right: "Right sidebar" },
  toggle: {
    left: { open: "Open left sidebar", close: "Close left sidebar" },
    right: { open: "Open right sidebar", close: "Close right sidebar" },
  },
  pinButton: { left: "Pin left sidebar", right: "Pin right sidebar" },
  enabled: "Auto-hide",
  pinned: "Pin open",
  numeric: {
    triggerWidth: "Edge detection width (px)",
    showDelay: "Open delay (ms)",
    hideDelay: "Close delay (ms)",
    leaveMargin: "Keep-open margin (px)",
    animationDuration: "Animation duration (ms)",
  },
  advanced: "Advanced",
  debug: "Debug logging",
  reset: "Restore defaults",
  resetQuestion: "Restore all plugin settings to their defaults? Both pins and saved widths will be reset.",
  cancel: "Cancel",
  paused: "Automatic sidebar control paused",
  resumed: "Automatic sidebar control resumed",
  saveFailed: "Auto Hide Sidebars could not save its settings.",
  issue: {
    structure: "Automatic control is unavailable because the native sidebar structure was not recognized.",
    geometry: "Automatic control is unavailable because the sidebar cannot be positioned over this layout.",
  },
  commands: {
    pause: "Toggle automatic sidebar control",
    autoHide: { left: "Toggle left sidebar auto-hide", right: "Toggle right sidebar auto-hide" },
    pin: { left: "Toggle left sidebar pin", right: "Toggle right sidebar pin" },
    pinBoth: "Pin both sidebars",
    unpinBoth: "Unpin both sidebars",
    collapse: "Collapse unpinned sidebars",
  },
};
