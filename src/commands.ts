import type AutoHideSidebars from "./main";
import { SIDES } from "./types";

export function registerCommands(plugin: AutoHideSidebars): void {
  const { commands } = plugin.messages;
  plugin.addCommand({ id: "toggle-automatic-sidebar-control", name: commands.pause, callback: () => plugin.togglePaused() });
  for (const side of SIDES) {
    plugin.addCommand({
      id: `toggle-${side}-sidebar-auto-hide`, name: commands.autoHide[side],
      callback: () => plugin.setSide(side, { enabled: !plugin.settings.sides[side].enabled }, true),
    });
    plugin.addCommand({
      id: `toggle-${side}-sidebar-pin`, name: commands.pin[side],
      checkCallback: checking => {
        const settings = plugin.settings.sides[side];
        if (!settings.enabled) return false;
        if (!checking) plugin.setSide(side, { pinned: !settings.pinned }, true);
        return true;
      },
    });
  }
  plugin.addCommand({ id: "pin-both-sidebars", name: commands.pinBoth, callback: () => plugin.pinBoth(true) });
  plugin.addCommand({ id: "unpin-both-sidebars", name: commands.unpinBoth, callback: () => plugin.pinBoth(false) });
  plugin.addCommand({ id: "collapse-unpinned-sidebars", name: commands.collapse, callback: () => plugin.collapseUnpinned() });
}
