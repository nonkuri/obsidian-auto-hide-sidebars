import { App, Modal, PluginSettingTab, Setting, type SettingDefinitionItem } from "obsidian";
import type AutoHideSidebars from "./main";
import { NUMERIC_KEYS, NUMERIC_SETTINGS, settingNumber } from "./settings-data";
import { perSide, SIDES, type Side } from "./types";

export class SidebarSettingTab extends PluginSettingTab {
  private resetModal: Modal | null = null;
  private readonly status = perSide<HTMLElement | null>(() => null);

  constructor(app: App, private readonly plugin: AutoHideSidebars) {
    super(app, plugin);
  }

  override getSettingDefinitions(): SettingDefinitionItem[] {
    const { messages } = this.plugin;
    return [
      { name: messages.animation, render: setting => {
        setting.addToggle(toggle => toggle.setValue(this.plugin.settings.animation)
          .onChange(animation => this.plugin.setCommon({ animation })));
      } },
      { name: messages.shadow, render: setting => {
        setting.addToggle(toggle => toggle.setValue(this.plugin.settings.shadow)
          .onChange(shadow => this.plugin.setCommon({ shadow })));
      } },
      ...SIDES.map(side => this.sideGroup(side)),
      { type: "group", heading: messages.advanced, items: [
        { name: messages.debug, render: setting => {
          setting.addToggle(toggle => toggle.setValue(this.plugin.settings.debug)
            .onChange(debug => this.plugin.setCommon({ debug })));
        } },
        { name: messages.reset, render: setting => {
          setting.addButton(button => button.setButtonText(messages.reset).onClick(() => this.confirmReset()));
        } },
      ] },
    ];
  }

  override getControlValue(key: string): unknown {
    if (key === "left" || key === "right") return this.plugin.settings.sides[key].pinned;
    return undefined;
  }

  override setControlValue(key: string, value: unknown): void {
    if ((key === "left" || key === "right") && typeof value === "boolean" && this.plugin.settings.sides[key].enabled) {
      this.plugin.setSide(key, { pinned: value });
    }
  }

  refreshCompatibility(side: Side): void {
    const element = this.status[side];
    if (!element) return;
    const issue = this.plugin.compatibility[side];
    element.closest(".setting-item")?.toggleClass("ahs-status-hidden", !issue);
    element.hidden = !issue;
    element.textContent = issue ? this.plugin.messages.issue[issue] : "";
  }

  closeReset(): void {
    this.resetModal?.close();
    this.resetModal = null;
  }

  private sideGroup(side: Side): SettingDefinitionItem {
    const { messages } = this.plugin;
    return {
      type: "group", heading: messages.sidebar[side],
      items: [
        { name: "", searchable: false, render: setting => {
          const status = setting.nameEl.createSpan({ attr: { role: "status" } });
          this.status[side] = status;
          this.refreshCompatibility(side);
          return () => {
            if (this.status[side] === status) this.status[side] = null;
          };
        } },
        { name: messages.enabled, render: setting => {
          setting.addToggle(toggle => toggle.setValue(this.plugin.settings.sides[side].enabled).onChange(enabled => {
            this.plugin.setSide(side, { enabled });
            this.refreshDomState();
          }));
        } },
        { name: messages.pinned, control: { type: "toggle", key: side, disabled: () => !this.plugin.settings.sides[side].enabled } },
        ...NUMERIC_KEYS.map(key => {
          const { min, max } = NUMERIC_SETTINGS[key];
          return { name: messages.numeric[key], desc: `${min}–${max}`, render: (setting: Setting) => {
            setting.addText(text => {
              const input = text.inputEl;
              input.type = "number";
              input.min = String(min);
              input.max = String(max);
              input.step = "1";
              input.setAttribute("aria-label", messages.numeric[key]);
              text.setValue(String(this.plugin.settings.sides[side][key]));
              input.addEventListener("change", () => {
                const value = settingNumber(key, input.valueAsNumber);
                text.setValue(String(value));
                this.plugin.setSide(side, { [key]: value });
              });
            });
          } };
        }),
      ],
    };
  }

  private confirmReset(): void {
    this.closeReset();
    const { messages } = this.plugin;
    const modal = new Modal(this.app);
    this.resetModal = modal;
    modal.setTitle(messages.reset);
    modal.contentEl.createEl("p", { text: messages.resetQuestion });
    new Setting(modal.contentEl)
      .addButton(button => button.setButtonText(messages.cancel).onClick(() => this.closeReset()))
      .addButton(button => button.setButtonText(messages.reset).setDestructive().onClick(() => {
        this.closeReset();
        this.plugin.reset();
      }));
    modal.open();
  }
}
