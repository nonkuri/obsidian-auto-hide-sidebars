import { getLanguage, Notice, Plugin } from "obsidian";
import { registerCommands } from "./commands";
import { en, type Messages } from "./i18n/en";
import { ja } from "./i18n/ja";
import { SidebarSettingTab } from "./settings";
import { readSettings } from "./settings-data";
import { SidebarController } from "./sidebar-controller";
import { perSide, type CompatibilityIssue, type Settings, type Side, type SideSettings } from "./types";

export default class AutoHideSidebars extends Plugin {
  override settings = readSettings();
  messages: Messages = en;
  readonly compatibility = perSide<CompatibilityIssue | null>(() => null);
  private controller: SidebarController | null = null;
  private tab: SidebarSettingTab | null = null;
  private paused = false;
  private unloaded = false;
  private saving = false;
  private dirty = false;

  override async onload(): Promise<void> {
    const raw: unknown = await this.loadData();
    if (this.unloaded) return;
    this.settings = readSettings(raw);
    this.messages = getLanguage() === "ja" ? ja : en;
    this.tab = new SidebarSettingTab(this.app, this);
    this.addSettingTab(this.tab);
    registerCommands(this);
    const { workspace } = this.app;
    workspace.onLayoutReady(() => {
      if (this.unloaded) return;
      const controller = new SidebarController(workspace, this.settings, this.paused, {
        unpin: side => {
          this.change({
            ...this.settings,
            sides: { ...this.settings.sides, [side]: { ...this.settings.sides[side], pinned: false } },
          }, false, side);
          this.tab?.update();
        },
        togglePin: side => this.togglePin(side),
        pinLabel: side => this.messages.pinButton[side],
        saveWidth: (side, preferredWidth) => this.setSide(side, { preferredWidth }),
        toggleLabel: (side, visible) => this.messages.toggle[side][visible ? "close" : "open"],
        compatibility: (side, issue) => {
          if (this.compatibility[side] === issue) return;
          this.compatibility[side] = issue;
          this.tab?.refreshCompatibility(side);
          if (issue && this.settings.debug) console.debug("[Auto Hide Sidebars]", side, issue);
        },
      });
      this.controller = controller;
      this.registerEvent(workspace.on("layout-change", () => controller.queueLayout()));
      this.registerEvent(workspace.on("resize", () => controller.queueLayout()));
      this.registerEvent(workspace.on("css-change", () => controller.queueLayout()));
      this.registerEvent(controller.adapter.observeHoverLinks(target => controller.hoverLink(target)));
    });
  }

  override onunload(): void {
    this.unloaded = true;
    this.tab?.closeReset();
    this.tab = null;
    this.controller?.dispose();
    this.controller = null;
  }

  setCommon(patch: Partial<Omit<Settings, "sides">>): void {
    this.change({ ...this.settings, ...patch });
  }

  setSide(side: Side, patch: Partial<SideSettings>, refresh = false): void {
    const current = this.settings.sides[side];
    if (Object.entries(patch).every(([key, value]) => current[key as keyof SideSettings] === value)) return;
    this.change({
      ...this.settings,
      sides: { ...this.settings.sides, [side]: { ...current, ...patch } },
    });
    if (refresh) this.tab?.update();
  }

  togglePin(side: Side): void {
    const { enabled, pinned } = this.settings.sides[side];
    if (enabled) this.setSide(side, { pinned: !pinned }, true);
  }

  pinBoth(pinned: boolean): void {
    const sides = perSide(side => {
      const setting = this.settings.sides[side];
      return setting.enabled && setting.pinned !== pinned ? { ...setting, pinned } : setting;
    });
    if (sides.left === this.settings.sides.left && sides.right === this.settings.sides.right) return;
    this.change({ ...this.settings, sides });
    this.tab?.update();
  }

  togglePaused(): void {
    this.paused = !this.paused;
    this.controller?.setPaused(this.paused);
    new Notice(this.paused ? this.messages.paused : this.messages.resumed);
  }

  collapseUnpinned(): void {
    this.controller?.collapseUnpinned();
  }

  reset(): void {
    this.change(readSettings(), true);
    this.tab?.update();
  }

  private change(settings: Settings, reset = false, manualUnpin?: Side): void {
    this.settings = settings;
    this.controller?.configure(settings, reset, manualUnpin);
    this.dirty = true;
    void this.saveSettings();
  }

  private async saveSettings(): Promise<void> {
    if (this.saving) return;
    this.saving = true;
    try {
      while (this.dirty) {
        this.dirty = false;
        await this.saveData(this.settings);
      }
    } catch {
      if (!this.unloaded) new Notice(this.messages.saveFailed);
    } finally {
      this.saving = false;
      if (this.dirty) void this.saveSettings();
    }
  }
}
