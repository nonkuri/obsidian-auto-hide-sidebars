import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

export async function extendedSmoke({ evaluate, cdp, until, mouse, report, command, isOpen }) {
  const plugin = 'app.plugins.getPlugin("auto-hide-sidebars")';
  const left = isOpen("left");
  const right = isOpen("right");
  const y = 190;
  const center = 'app.workspace.rootSplit.containerEl';
  const openSearch = 'app.commands.executeCommandById("global-search:open")';
  const expectWidth = (actual, expected) => assert(Math.abs(actual - expected) <= 1, `${actual} instead of ${expected} CSS px`);
  const settings = (side, values) => evaluate(`${plugin}.setSide(${JSON.stringify(side)},${JSON.stringify(values)})`);

  await evaluate('app.customCss.setTheme(""); app.plugins.enablePlugin("auto-hide-sidebars")');
  await until('document.querySelectorAll(".ahs-overlay").length === 2', "Extended tests require both overlays");
  await command("unpin-both-sidebars");
  try {
    await report("native window resize, both narrow-width priorities and wide restoration", async () => {
      const initial = await evaluate("electronWindow.getBounds()");
      await command("toggle-automatic-sidebar-control");
      try {
        await settings("left", { preferredWidth: 380, pinned: true });
        await settings("right", { preferredWidth: 340, pinned: true });
        await until(`${left} && ${right}`, "Expected both panels");
        await evaluate(`electronWindow.setBounds(${JSON.stringify({ ...initial, width: 575 })})`);
        await until(`${center}.getBoundingClientRect().width < 610`, "Window did not reach the constrained width");
        const widths = () => evaluate(`[
          ${center}.getBoundingClientRect().width,
          app.workspace.leftSplit.containerEl.getBoundingClientRect().width,
          app.workspace.rightSplit.containerEl.getBoundingClientRect().width
        ]`);
        await settings("right", { pinned: false });
        const [available, leftWidth, rightWidth] = await widths();
        assert(available >= 400 && available < 720);
        expectWidth(leftWidth, Math.min(380, Math.floor(available) - 200));
        expectWidth(rightWidth + leftWidth, available);
        await settings("right", { pinned: true });
        await settings("left", { pinned: false });
        const [, narrowLeft, narrowRight] = await widths();
        expectWidth(narrowRight, Math.min(340, Math.floor(available) - 200));
        expectWidth(narrowRight + narrowLeft, available);
        assert.deepEqual(await evaluate(`["left","right"].map(side=>${plugin}.settings.sides[side].preferredWidth)`), [380, 340]);

        await evaluate("electronWindow.maximize()");
        await until("electronWindow.isMaximized()", "Native maximize failed");
        await evaluate("electronWindow.unmaximize()");
        await until("!electronWindow.isMaximized()", "Native restore failed");
        await evaluate(`electronWindow.setBounds(${JSON.stringify(initial)})`);
        await until(`${center}.getBoundingClientRect().width > 720`, "Original wide bounds were not restored");
        await until('Math.abs(app.workspace.leftSplit.containerEl.getBoundingClientRect().width - 380) <= 1 && Math.abs(app.workspace.rightSplit.containerEl.getBoundingClientRect().width - 340) <= 1', "Preferred widths did not return");
      } finally {
        await evaluate(`electronWindow.unmaximize(); electronWindow.setBounds(${JSON.stringify(initial)})`);
        await command("unpin-both-sidebars");
        await command("collapse-unpinned-sidebars");
        await command("toggle-automatic-sidebar-control");
      }
    });

    await report("application zoom and ribbon changes preserve the collapsed baseline", async () => {
      await command("toggle-automatic-sidebar-control");
      try {
        await command("window:zoom-in", false);
        await delay(300);
        for (let pass = 0; pass < 2; pass++) {
          const base = await evaluate(`${center}.getBoundingClientRect().toJSON()`);
          await command("pin-both-sidebars");
          await until(`${left} && ${right}`, "Pinning after zoom or ribbon change failed");
          const overlay = await evaluate(`${center}.getBoundingClientRect().toJSON()`);
          for (const key of ["x", "y", "width", "height"]) expectWidth(overlay[key], base[key]);
          await command("unpin-both-sidebars");
          await command("collapse-unpinned-sidebars");
          await until('document.querySelectorAll(".ahs-hidden").length === 2', "Expected the collapsed baseline");
          await command("app:toggle-ribbon", false);
          await delay(220);
        }
      } finally {
        await command("window:reset-zoom", false);
        await command("toggle-automatic-sidebar-control");
      }
    });

    const monitors = await evaluate("electron.remote?.screen?.getAllDisplays()?.length ?? 0");
    if (monitors > 1) {
      await report("moving the native window to another display preserves edge detection", async () => {
        const original = await evaluate("electronWindow.getBounds()");
        try {
          await settings("left", { showDelay: 100 });
          const targetDisplay = await evaluate(`(() => {
            const screen = electron.remote.screen;
            const current = screen.getDisplayMatching(electronWindow.getBounds());
            const next = screen.getAllDisplays().find(display => display.id !== current.id);
            const { x, y, width, height } = next.workArea;
            electronWindow.setBounds({ x: x + 25, y: y + 25, width: Math.min(width - 50, 920), height: Math.min(height - 50, 720) });
            return next.id;
          })()`);
          await until(`electron.remote.screen.getDisplayMatching(electronWindow.getBounds()).id === ${targetDisplay}`, "Window did not reach the other monitor");
          await delay(250);
          await mouse("mouseMoved", 500, y);
          await mouse("mouseMoved", 1, y);
          await until(left, "The edge on the other display did not reveal the dock");
        } finally {
          await evaluate(`electronWindow.setBounds(${JSON.stringify(original)})`);
          await command("collapse-unpinned-sidebars");
          await mouse("mouseMoved", 500, y);
        }
      });
    }

    const verifyPopout = () => report("popped-out window input does not operate the main sidebar", async () => {
      let sessionId;
      try {
        await evaluate("electronWindow.focus()");
        await until("document.hasFocus()", "Cannot focus the main test window");
        await delay(120);
        await settings("left", { showDelay: 850, triggerWidth: 30 });
        await command("collapse-unpinned-sidebars");
        await mouse("mouseMoved", 500, y);
        await delay(80);
        await mouse("mouseMoved", 3, y);
        try {
          await until(`${plugin}.controller.views.left.state.visibility === "PendingShow"`, "Expected a pending hover before opening the pop-out");
        } catch (error) {
          console.error(await evaluate(`(() => {
            const c = ${plugin}.controller, v = c.views.left;
            return { focus: document.hasFocus(), active: c.active, point: c.pointer.point,
              state: v.state.visibility, hold: v.hold.phase, zones: c.zones(v), paused: c.paused,
              suppressed: c.guard.suppresses("left") };
          })()`));
          throw error;
        }
        const known = new Set((await cdp("Target.getTargets")).targetInfos.map(target => target.targetId));
        await evaluate(`window.ahsTestPopout = app.workspace.openPopoutLeaf().getContainer().win;
          window.ahsTestPopout.focus()`);
        await cdp("Emulation.setFocusEmulationEnabled", { enabled: false });
        await until("!document.hasFocus()", "Main window did not lose focus to the pop-out");
        const targets = (await cdp("Target.getTargets")).targetInfos.filter(target => target.type === "page" && !known.has(target.targetId));
        assert.equal(targets.length, 1, "Expected one test pop-out target");
        ({ sessionId } = await cdp("Target.attachToTarget", { targetId: targets[0].targetId, flatten: true }));
        await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y }, sessionId);
        await delay(1000);
        assert.equal(await evaluate(left), false, "Main sidebar opened while the pop-out had focus");
        await cdp("Target.detachFromTarget", { sessionId });
        sessionId = undefined;
        await evaluate("window.ahsTestPopout.close(); delete window.ahsTestPopout; electronWindow.focus()");
        await until("document.hasFocus()", "Main window did not regain focus");
        await delay(1000);
        assert.equal(await evaluate(left), false, "Main sidebar reopened with a stale pointer position");
        await cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
        await mouse("mouseMoved", 3, y + 1);
        await until(left, "New main-window movement did not reveal the sidebar");
      } finally {
        if (sessionId) await cdp("Target.detachFromTarget", { sessionId }).catch(() => {});
        await evaluate("window.ahsTestPopout?.close(); delete window.ahsTestPopout");
        await cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
        await mouse("mouseMoved", 500, y);
        await command("collapse-unpinned-sidebars");
      }
    });

    await report("Chromium Japanese composition keeps a sidebar search open", async () => {
      await settings("left", { hideDelay: 200, showDelay: 80 });
      await command("collapse-unpinned-sidebars");
      await mouse("mouseMoved", 540, y);
      await mouse("mouseMoved", 1, y);
      await until(left, "Left overlay did not open for search");
      await evaluate(openSearch);
      await until('document.activeElement?.tagName === "INPUT" && !!document.activeElement.closest(".mod-left-split")', "Search input not focused");
      await evaluate(`window.ahsCompositionEvents = [];
        for (const name of ["compositionstart","compositionupdate","compositionend"]) {
          document.addEventListener(name, event => window.ahsCompositionEvents.push([name,event.isTrusted]), { once: true, capture: true });
        }`);
      await cdp("Input.imeSetComposition", { text: "にほん", selectionStart: 0, selectionEnd: 3 });
      await mouse("mouseMoved", 530, y);
      await delay(450);
      assert.equal(await evaluate(left), true, "Sidebar closed during composition");
      await cdp("Input.insertText", { text: "日本" });
      await until('window.ahsCompositionEvents.some(([name])=>name==="compositionend")', "Chromium did not finish composition");
      const events = await evaluate("window.ahsCompositionEvents.splice(0)");
      assert(events.some(([event, trusted]) => event === "compositionstart" && trusted));
      assert(events.some(([event]) => event === "compositionend"));
      assert.equal(await evaluate("document.activeElement?.value"), "日本");
      await mouse("mousePressed", 530, y, "left", 1);
      await mouse("mouseReleased", 530, y, "left");
      await until(`!${left}`, "Sidebar remained open after search lost focus");
      await evaluate("delete window.ahsCompositionEvents");
    });

    await report("reduced motion skips animation while retaining hover delay", async () => {
      try {
        await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
        await settings("left", { showDelay: 180 });
        await mouse("mouseMoved", 520, y);
        await mouse("mouseMoved", 1, y);
        await delay(75);
        assert.equal(await evaluate(left), false);
        await until(left, "Left side did not open after the hover delay");
        assert.equal(await evaluate('app.workspace.leftSplit.containerEl.getAnimations().some(a=>a.transitionProperty==="transform")'), false);
      } finally {
        await cdp("Emulation.setEmulatedMedia", { features: [] });
        await command("collapse-unpinned-sidebars");
      }
    });
    await verifyPopout();
  } finally {
    await evaluate('app.plugins.disablePlugin("auto-hide-sidebars")');
  }
}
