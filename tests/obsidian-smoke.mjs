import assert from "node:assert/strict";
import { copyFile, mkdir, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { extendedSmoke } from "./obsidian-extended.mjs";

const pluginId = "auto-hide-sidebars";
const vault = resolve(".local-test/vault");
const port = Number(process.env.AHS_DEBUG_PORT ?? 9247);
const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then(response => response.json());
const target = targets.find(item => item.type === "page" && item.url === "app://obsidian.md/index.html");
assert(target, "Start Obsidian with the isolated test vault and local debugging enabled.");
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((accept, reject) => {
  socket.onopen = accept;
  socket.onerror = reject;
});
const requests = new Map();
const exceptions = [];
let sequence = 0;
socket.onmessage = ({ data }) => {
  const message = JSON.parse(data);
  if (message.method === "Runtime.exceptionThrown") exceptions.push(message.params.exceptionDetails);
  requests.get(message.id)?.(message);
};

async function cdp(method, params = {}, sessionId) {
  return new Promise((accept, reject) => {
    const id = ++sequence;
    const timeout = setTimeout(() => {
      requests.delete(id);
      reject(new Error(`DevTools timeout: ${method}`));
    }, 8000);
    requests.set(id, message => {
      clearTimeout(timeout);
      requests.delete(id);
      if (message.error) reject(new Error(message.error.message));
      else accept(message.result);
    });
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });
}

async function evaluate(expression) {
  const { result, exceptionDetails } = await cdp("Runtime.evaluate", {
    expression, awaitPromise: true, returnByValue: true, userGesture: true,
  });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
}

async function until(expression, message, timeout = 2500) {
  const end = Date.now() + timeout;
  do {
    if (await evaluate(expression)) return;
    await delay(20);
  } while (Date.now() < end);
  throw new Error(message);
}

function dock(side) {
  return `app.workspace.${side}Split.containerEl`;
}

function isOpen(side) {
  return `${dock(side)}.classList.contains("ahs-open")`;
}

function command(id, plugin = true) {
  const name = plugin ? `${pluginId}:${id}` : id;
  return evaluate(`app.commands.executeCommandById(${JSON.stringify(name)})`);
}

function mouse(type, x, y, button = "none", buttons = 0) {
  return cdp("Input.dispatchMouseEvent", { type, x, y, button, buttons, clickCount: button === "none" ? 0 : 1 });
}

async function report(name, test) {
  await test();
  console.log(`PASS ${name}`);
}

function compareGeometry(reference, actual) {
  assert.equal(actual.panes.length, reference.panes.length);
  for (const [index, rect] of [actual.root, ...actual.panes].entries()) {
    const expected = [reference.root, ...reference.panes][index];
    rect.forEach((value, key) => assert(Math.abs(value - expected[key]) <= 1, `Geometry drift: ${expected} → ${rect}`));
  }
  assert(Math.abs(actual.scroll - reference.scroll) <= 1, `Scroll drift: ${reference.scroll} → ${actual.scroll}`);
  assert.deepEqual(actual.selection, reference.selection);
  assert.deepEqual(actual.wraps, reference.wraps);
  assert.equal(actual.editorFocused, reference.editorFocused);
}

function fixturePdf() {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = pdf.length;
  pdf += `xref\n0 4\n0000000000 65535 f \n${offsets.map(offset =>
    `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}`;
  return `${pdf}trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}

const snapshot = `(() => {
  const workspace = app.workspace;
  const root = workspace.rootSplit.containerEl;
  const leaf = workspace.getMostRecentLeaf(workspace.rootSplit);
  const content = leaf.view.containerEl;
  const scroller = content.querySelector(".cm-scroller, .markdown-preview-view");
  const rect = element => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return [x, y, width, height];
  };
  return {
    root: rect(root),
    panes: [...root.querySelectorAll(".workspace-leaf:not([style*='display: none']) .view-content, .pdf-container, .canvas-wrapper, .graph-view-container")]
      .filter(element => element.checkVisibility()).map(rect),
    selection: leaf.view.editor?.listSelections() ?? [],
    scroll: scroller?.scrollTop ?? 0,
    wraps: [...content.querySelectorAll(".cm-line")].slice(0, 8).map(element => element.offsetHeight),
    editorFocused: root.contains(document.activeElement),
  };
})()`;

async function observeFrames(action, reference, frames = 22) {
  const result = evaluate(`new Promise(done => {
    const samples = [];
    function sample() {
      samples.push(${snapshot});
      if (samples.length < ${frames}) requestAnimationFrame(sample);
      else done(samples);
    }
    requestAnimationFrame(sample);
  })`);
  await action();
  for (const frame of await result) compareGeometry(reference, frame);
}

const fixtureNote = "AHS markdown check.md";
const navigatorStart = "AHS navigator starting point.md";
try {
  assert.equal(resolve(await evaluate("app.vault.adapter.basePath")), vault, "Refusing to modify a non-test vault");
  await cdp("Runtime.enable");
  await cdp("Page.bringToFront");
  await cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
  const directory = join(vault, ".obsidian", "plugins", pluginId);
  await mkdir(directory, { recursive: true });
  await Promise.all(["main.js", "manifest.json", "styles.css"].map(name => copyFile(name, join(directory, name))));
  await writeFile(join(directory, "data.json"), "{}");
  const paragraph = "Alpha beta gamma delta epsilon zeta eta theta iota kappa lambda. ".repeat(5);
  await writeFile(join(vault, fixtureNote), Array.from({ length: 130 }, (_, i) => `${i + 1}. ${paragraph}\n`).join("\n"));
  await writeFile(join(vault, navigatorStart), "Starting note for the navigator test.\n");
  await writeFile(join(vault, "AHS verification.pdf"), fixturePdf());
  await writeFile(join(vault, "AHS verification.canvas"), JSON.stringify({
    nodes: [{ id: "fixture", type: "text", text: "Overlay geometry fixture", x: 0, y: 0, width: 300, height: 160 }],
    edges: [],
  }));

  await evaluate(`(async () => {
    await app.plugins.disablePlugin("${pluginId}");
    if (!app.plugins.isEnabled()) await app.plugins.setEnable(true);
    await app.plugins.loadManifests();
    app.workspace.leftSplit.collapse();
    app.workspace.rightSplit.collapse();
    app.workspace.leftSplit.setSize(300);
    app.workspace.rightSplit.setSize(300);
  })()`);
  if (process.env.AHS_THEME !== undefined) {
    await evaluate(`app.customCss.setTheme(${JSON.stringify(process.env.AHS_THEME)})`);
    await delay(230);
  }
  await until(`app.vault.getFileByPath("${fixtureNote}") !== null`, "Test note was not indexed");
  await evaluate(`(async () => {
    const leaf = app.workspace.getMostRecentLeaf(app.workspace.rootSplit);
    const extraLeaves = [];
    app.workspace.iterateRootLeaves(other => {
      if (other !== leaf) extraLeaves.push(other);
    });
    for (const other of extraLeaves) other.detach();
    await leaf.openFile(app.vault.getFileByPath("${fixtureNote}"), { active: true });
    app.workspace.setActiveLeaf(leaf, { focus: true });
    leaf.view.editor.setSelection({ line: 10, ch: 3 }, { line: 10, ch: 14 });
    leaf.view.editor.scrollIntoView({ from: { line: 10, ch: 3 }, to: { line: 10, ch: 14 } }, true);
  })()`);
  await delay(350);
  const reference = await evaluate(snapshot);
  assert(reference.scroll > 0);
  assert(reference.editorFocused);
  assert.equal(await evaluate(`app.plugins.enablePlugin("${pluginId}")`), true);
  await until(`document.querySelectorAll(".ahs-overlay.ahs-hidden").length === 2`, "Both overlays failed to initialize");
  compareGeometry(reference, await evaluate(snapshot));
  const { w, y } = await evaluate("({ w: innerWidth, y: 180 })");
  const dataFile = join(directory, "data.json");
  const workspaceFile = join(vault, ".obsidian", "workspace.json");
  await delay(1200);
  const beforeHover = (await stat(workspaceFile)).mtimeMs;
  const beforeSettings = (await stat(dataFile)).mtimeMs;

  await report("left hover, animation, wrap, selection and focus", async () => {
    await observeFrames(() => mouse("mouseMoved", 1, y), reference);
    await until(isOpen("left"), "Left edge did not reveal the dock");
    await observeFrames(() => mouse("mouseMoved", 500, y), reference, 38);
    await until(`!${isOpen("left")}`, "Left dock did not hide");
  });

  await report("dragleave keeps the dock open until the drag ends or pointer input resumes", async () => {
    const dragEvent = type => evaluate(`app.workspace.rootSplit.containerEl.dispatchEvent(
      new DragEvent("${type}", { bubbles: true, relatedTarget: null }))`);
    for (const start of ["dragstart", "dragenter"]) {
      await mouse("mouseMoved", 1, y);
      await until(isOpen("left"), "Left dock did not open before dragging");
      await dragEvent(start);
      await dragEvent("dragleave");
      await delay(550);
      assert.equal(await evaluate(isOpen("left")), true);
      if (start === "dragstart") await dragEvent("dragend");
      await mouse("mouseMoved", 500, y);
      await until(`!${isOpen("left")}`, "Drag suppression survived the end of the drag");
    }
  });

  await report("right scrollbar and adjacent trigger band", async () => {
    const scroll = await evaluate(`(() => {
      const plugin = app.plugins.getPlugin("${pluginId}");
      const track = plugin.controller.adapter.scrollbar({ x: innerWidth - 1, y: ${y} }, "right", 20);
      return track && { left: track.left, right: track.right };
    })()`);
    assert(scroll && scroll.right > scroll.left, "Expected a measured right scrollbar");
    await mouse("mouseMoved", w - 1, y);
    await delay(220);
    assert.equal(await evaluate(isOpen("right")), false, "Hovering the scrollbar opened the dock");
    await observeFrames(() => mouse("mouseMoved", Math.floor(scroll.left - 5), y), reference);
    await until(isOpen("right"), "Right trigger band did not reveal the dock");
    await mouse("mouseMoved", 500, y);
    await until(`!${isOpen("right")}`, "Right dock did not hide");
  });

  await delay(1400);
  assert.equal((await stat(dataFile)).mtimeMs, beforeSettings, "Hover wrote plugin settings");
  console.log(`Native workspace file changed after hover: ${(await stat(workspaceFile)).mtimeMs > beforeHover}`);

  await report("permanent menu and popover elements inside a dock allow auto-hide", async () => {
    await mouse("mouseMoved", 1, y);
    await until(isOpen("left"), "Left dock did not open before testing inline content");
    try {
      assert.equal(await evaluate(`(() => {
        const content = ${dock("left")};
        const inline = content.createDiv({ cls: "popover", attr: { id: "ahs-inline-menu", role: "menu" } });
        inline.style.cssText = "display: block !important; position: static; width: 40px; min-height: 20px; visibility: visible !important";
        return inline.checkVisibility() && inline.getBoundingClientRect().height > 0;
      })()`), true);
      await mouse("mouseMoved", 500, y);
      await until(`!${isOpen("left")}`, "Permanent inline content held the sidebar open");
    } finally {
      await evaluate(`document.getElementById("ahs-inline-menu")?.remove()`);
    }
  });

  await report("a closing dock reverses promptly on reentry into the panel, but ignores its leave margin", async () => {
    const plugin = `app.plugins.getPlugin("${pluginId}")`;
    const hidden = `${dock("left")}.classList.contains("ahs-hidden")`;
    const state = `${plugin}.controller.views.left.state.visibility`;
    const settings = await evaluate(`${plugin}.settings.sides.left`);
    try {
      await until(hidden, "Left dock did not finish closing");
      for (const showDelay of [0, 1000]) {
        await evaluate(`${plugin}.setSide("left", ${JSON.stringify({ showDelay, hideDelay: 0, leaveMargin: 40, animationDuration: 750 })})`);
        await mouse("mouseMoved", 1, y);
        await until(`${state} === "Visible"`, "Left dock did not finish opening");
        const [left, right] = await evaluate(`(() => {
          const r = ${dock("left")}.getBoundingClientRect();
          return [r.left, r.right];
        })()`);
        await mouse("mouseMoved", 500, y);
        await until(`${state} === "Hiding"`, "Left dock did not start closing");
        if (showDelay === 0) {
          await mouse("mouseMoved", right + 20, y);
          await until(hidden, "The leave margin reopened the dock");
        } else {
          await mouse("mouseMoved", left + 15, y);
          await until(isOpen("left"), "Reentry waited for the full show delay", 400);
          await mouse("mouseMoved", 500, y);
          await until(hidden, "Left dock did not finish closing after reversal");
        }
      }
    } finally {
      await evaluate(`${plugin}.setSide("left", ${JSON.stringify(settings)})`);
    }
  });

  await report("standard command and button toggle once", async () => {
    assert.equal(await evaluate('app.workspace.leftSidebarToggleButtonEl.getAttribute("aria-expanded")'), "false");
    assert.equal(await command("app:toggle-left-sidebar", false), true);
    await until(isOpen("left"), "Native command did not reveal the left dock");
    assert.equal(await evaluate('app.workspace.leftSidebarToggleButtonEl.getAttribute("aria-expanded")'), "true");
    await delay(500);
    assert.equal(await evaluate(isOpen("left")), true, "Manual reveal hid before a visit");
    const button = await evaluate(`[...document.querySelectorAll(".sidebar-toggle-button.mod-left .clickable-icon")]
      .filter(e => e.checkVisibility()).map(e => e.getBoundingClientRect()).filter(r => r.width)
      .map(r => [r.x + r.width / 2, r.y + r.height / 2]).at(-1)`);
    assert(button, "Native left toggle is missing");
    await mouse("mousePressed", ...button, "left", 1);
    await mouse("mouseReleased", ...button, "left");
    await until(`!${isOpen("left")}`, "Native button did not close the left dock");
    await command("app:toggle-right-sidebar", false);
    await until(isOpen("right"), "Native right command did not reveal the right dock");
  });

  await report("sidebar pin button toggles its own side and restores auto-hide", async () => {
    const rightDock = dock("right");
    const button = `${rightDock}.querySelector(".ahs-pin-button")`;
    const pressed = `${button}.getAttribute("aria-pressed")`;
    const leftPressed = `${dock("left")}.querySelector(".ahs-pin-button").getAttribute("aria-pressed")`;
    await until(`(() => {
      const r = ${button}.getBoundingClientRect();
      return !${rightDock}.getAnimations().length &&
        ${button}.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    })()`, "Right pin button was not reachable");
    const position = await evaluate(`(() => {
      const r = ${button}.getBoundingClientRect();
      return [r.x + r.width / 2, r.y + r.height / 2];
    })()`);
    assert.equal(await evaluate(pressed), "false");
    await mouse("mouseMoved", ...position);
    await mouse("mousePressed", ...position, "left", 1);
    await mouse("mouseReleased", ...position, "left");
    assert.equal(await evaluate(pressed), "true");
    assert.equal(await evaluate(leftPressed), "false");
    await mouse("mouseMoved", Math.round(w / 3), y);
    await delay(600);
    assert.equal(await evaluate(isOpen("right")), true);
    assert.equal(await evaluate(`(async () => JSON.parse(await app.vault.adapter.read(
      ".obsidian/plugins/${pluginId}/data.json")).sides.right.pinned)()`), true);

    await evaluate(`${button}.focus()`);
    assert.equal(await evaluate(`document.activeElement === ${button}`), true);
    await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: 13 });
    await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await until(`${pressed} === "false"`, "Enter did not unpin the right sidebar");
    await evaluate("app.workspace.setActiveLeaf(app.workspace.getMostRecentLeaf(app.workspace.rootSplit), { focus: true })");
    await until(`!${isOpen("right")}`, "Unpinning did not restore auto-hide");
  });

  await report("manual close unpins and waits for a new edge entry", async () => {
    await command("toggle-left-sidebar-pin");
    const button = `${dock("left")}.querySelector(".ahs-pin-button")`;
    assert.equal(await evaluate(`${button}.getAttribute("aria-pressed")`), "true");
    await mouse("mouseMoved", 1, y);
    await command("app:toggle-left-sidebar", false);
    await until(`!${isOpen("left")}`, "Native command did not close a pinned sidebar");
    await delay(220);
    assert.equal(await evaluate(isOpen("left")), false);
    assert.equal(await evaluate(`app.plugins.getPlugin("${pluginId}").settings.sides.left.pinned`), false);
    assert.equal(await evaluate(`${button}.getAttribute("aria-pressed")`), "false");
    await mouse("mouseMoved", 500, y);
    await delay(40);
    await mouse("mouseMoved", 1, y);
    await until(isOpen("left"), "Fresh entry did not restore automatic opening");
  });

  await report("both pins and native handle drags preserve the central view", async () => {
    await command("pin-both-sidebars");
    await until(`${isOpen("left")} && ${isOpen("right")}`, "Both pins did not reveal both docks");
    await delay(220);
    const geometry = await evaluate(snapshot);
    for (const side of ["left", "right"]) {
      const before = await evaluate(`${dock(side)}.getBoundingClientRect().width`);
      const handle = await evaluate(`(() => {
        const r = ${dock(side)}.querySelector(":scope > .workspace-leaf-resize-handle").getBoundingClientRect();
        return { x: r.x + r.width / 2, y: 220 };
      })()`);
      const end = handle.x + (side === "left" ? 25 : -25);
      await observeFrames(async () => {
        await mouse("mouseMoved", handle.x, handle.y);
        await mouse("mousePressed", handle.x, handle.y, "left", 1);
        await mouse("mouseMoved", end, handle.y, "none", 1);
        await mouse("mouseReleased", end, handle.y, "left");
      }, geometry);
      const after = await evaluate(`${dock(side)}.getBoundingClientRect().width`);
      assert(after > before, `${side} did not widen: ${before} → ${after}`);
    }
  });

  await report("cancelled resize preserves the preferred width", async () => {
    const before = await evaluate(`${dock("right")}.getBoundingClientRect().width`);
    const x = await evaluate(`${dock("right")}.querySelector(":scope > .workspace-leaf-resize-handle").getBoundingClientRect().x + 2`);
    await mouse("mouseMoved", x, y);
    await mouse("mousePressed", x, y, "left", 1);
    await mouse("mouseMoved", x + 30, y, "none", 1);
    assert(await evaluate(`${dock("right")}.getBoundingClientRect().width < ${before}`));
    await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await mouse("mouseReleased", x + 30, y, "left");
    assert.equal(await evaluate(`${dock("right")}.getBoundingClientRect().width`), before);
  });

  await report("pen and touch resize before release and respect the drag minimum", async () => {
    const width = side => `${dock(side)}.getBoundingClientRect().width`;
    const handleX = side => evaluate(`(() => {
      const r = ${dock(side)}.querySelector(":scope > .workspace-leaf-resize-handle").getBoundingClientRect();
      return r.x + r.width / 2;
    })()`);
    const left = await evaluate(width("left"));
    const x = await handleX("left");
    const pen = (type, x, button, buttons) => cdp("Input.dispatchMouseEvent", {
      pointerType: "pen", type, x, y, button, buttons, clickCount: button === "none" ? 0 : 1,
    });
    await pen("mousePressed", x, "left", 1);
    await pen("mouseMoved", x - 180, "none", 1);
    assert.equal(await evaluate(width("left")), 200);
    await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await pen("mouseReleased", x - 180, "left", 0);
    assert.equal(await evaluate(width("left")), left);

    const right = await evaluate(width("right"));
    const touchX = await handleX("right");
    await cdp("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: touchX, y }] });
    await cdp("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: touchX - 30, y }] });
    assert.equal(await evaluate(width("right")), right + 30);
    await cdp("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
    assert.equal(await evaluate(width("right")), right);
  });

  await report("pause and resume restart hover waits", async () => {
    await command("unpin-both-sidebars");
    await command("collapse-unpinned-sidebars");
    await mouse("mouseMoved", 500, y);
    await until(`${dock("left")}.classList.contains("ahs-hidden")`, "Left dock did not finish closing");
    await mouse("mouseMoved", 1, y);
    await command("toggle-automatic-sidebar-control");
    await delay(230);
    assert.equal(await evaluate(isOpen("left")), false);
    await command("toggle-automatic-sidebar-control");
    await until(isOpen("left"), "Resume did not start a new hover wait");
  });

  await report("unload releases overlay and retains committed native width", async () => {
    await evaluate(`app.plugins.disablePlugin("${pluginId}")`);
    await delay(220);
    assert.equal(await evaluate('document.querySelectorAll(".ahs-overlay").length'), 0);
    assert.equal(await evaluate("app.workspace.leftSplit.containerEl.inert"), false);
    assert.equal(await evaluate('document.querySelectorAll("[id^=ahs-][id$=-toggle-label]").length'), 0);
    assert.equal(await evaluate('document.querySelectorAll(".ahs-pin-button").length'), 0);
    assert.equal(await evaluate("app.workspace.leftSplit.collapsed"), true);
    assert.equal(Math.round(await evaluate("app.workspace.leftSplit.size")), 325);
    assert.equal(Math.round(await evaluate("app.workspace.rightSplit.size")), 325);
  });

  await report("hover leaves the initial restore state and a native command updates it", async () => {
    await evaluate(`app.workspace.leftSplit.expand(); app.workspace.rightSplit.collapse()`);
    await delay(220);
    await evaluate(`app.plugins.enablePlugin("${pluginId}")`);
    await until('document.querySelectorAll(".ahs-overlay.ahs-hidden").length === 2', "Overlay did not reinitialize");
    await mouse("mouseMoved", 1, y);
    await until(isOpen("left"), "Hover after re-enable failed");
    await mouse("mouseMoved", 500, y);
    await until(`!${isOpen("left")}`, "Hover closed state was not reached");
    await command("app:toggle-right-sidebar", false);
    await until(isOpen("right"), "Native command after re-enable failed");
    await evaluate(`app.plugins.disablePlugin("${pluginId}")`);
    await delay(230);
    assert.equal(await evaluate("app.workspace.leftSplit.collapsed"), false);
    assert.equal(await evaluate("app.workspace.rightSplit.collapsed"), false);
  });

  await report("visual-only probe cannot invert from a hover-open state", async () => {
    await evaluate(`app.workspace.leftSplit.collapse(); app.workspace.rightSplit.collapse()`);
    await delay(250);
    try {
      await evaluate(`(() => {
        const root = app.workspace.rootSplit.containerEl.getBoundingClientRect();
        const style = document.head.createEl("style", { attr: { id: "ahs-probe" } });
        style.textContent = ".ahs-probe { position: fixed !important; display: flex !important; " +
          "top: 40px; height: 550px; width: 300px !important; z-index: 10; left: " + root.left + "px; }";
        ${dock("left")}.classList.add("ahs-probe");
      })()`);
      assert.equal(await evaluate("app.workspace.leftSplit.collapsed"), true);
      assert.equal(await evaluate(`${dock("left")}.getBoundingClientRect().width`), 300);
      await command("app:toggle-left-sidebar", false);
      assert.equal(await evaluate("app.workspace.leftSplit.collapsed"), false);
      assert.equal(await evaluate(`${dock("left")}.getBoundingClientRect().width`), 300);
    } finally {
      await evaluate(`document.getElementById("ahs-probe").remove(); ${dock("left")}.classList.remove("ahs-probe"); app.workspace.leftSplit.collapse()`);
    }
  });

  await report("source and reading panes keep their dimensions in a split layout", async () => {
    const id = await evaluate(`(async () => {
      const ws = app.workspace;
      const leaf = ws.getMostRecentLeaf(ws.rootSplit);
      const state = leaf.getViewState();
      await leaf.setViewState({ ...state, state: { ...state.state, source: true, mode: "source" } });
      const preview = ws.createLeafBySplit(leaf, "vertical");
      await preview.setViewState({ type: "markdown", state: { file: "${fixtureNote}", mode: "preview" } });
      ws.setActiveLeaf(leaf, { focus: true });
      leaf.view.editor.setSelection({ line: 9, ch: 2 }, { line: 9, ch: 12 });
      return preview.id;
    })()`);
    try {
      await delay(250);
      assert.equal(await evaluate("app.workspace.getMostRecentLeaf(app.workspace.rootSplit).getViewState().state.source"), true);
      assert.equal(await evaluate(`app.workspace.getLeafById("${id}").view.getMode()`), "preview");
      const split = await evaluate(snapshot);
      assert.equal(split.panes.length, 2);
      await evaluate(`app.plugins.enablePlugin("${pluginId}")`);
      await until('document.querySelectorAll(".ahs-overlay.ahs-hidden").length === 2', "Split overlays failed to initialize");
      await observeFrames(() => mouse("mouseMoved", 1, y), split);
      await until(isOpen("left"), "Split source layout did not reveal the overlay");
      await observeFrames(() => command("pin-both-sidebars"), split);
    } finally {
      await command("unpin-both-sidebars");
      await evaluate(`app.plugins.disablePlugin("${pluginId}").then(()=>app.workspace.getLeafById("${id}").detach())`);
    }
  });

  await report("incompatible host structure releases its side and recovers when restored", async () => {
    await evaluate(`app.plugins.enablePlugin("${pluginId}")`);
    await until('document.querySelectorAll(".ahs-overlay").length === 2', "Overlays unavailable before structural probe");
    try {
      await evaluate(`(() => {
        const dock = ${dock("left")};
        window.ahsTestHandle = dock.querySelector(":scope > .workspace-leaf-resize-handle");
        window.ahsTestHandle.remove();
      })()`);
      await until(`app.plugins.getPlugin("${pluginId}").compatibility.left === "structure"`, "Unsupported structure was not detected");
      assert.equal(await evaluate(`${dock("left")}.classList.contains("ahs-overlay")`), false);
      assert.equal(await evaluate(`${dock("right")}.classList.contains("ahs-overlay")`), true);
    } finally {
      await evaluate(`${dock("left")}.prepend(window.ahsTestHandle); delete window.ahsTestHandle`);
    }
    await until(`app.plugins.getPlugin("${pluginId}").compatibility.left === null && ${dock("left")}.classList.contains("ahs-overlay")`,
      "Left overlay did not recover");
    await evaluate(`app.plugins.disablePlugin("${pluginId}")`);
  });

  await report("PDF, Canvas and graph retain the dimensions of their central views", async () => {
    try {
      for (const [type, extension] of [["pdf", "pdf"], ["canvas", "canvas"], ["graph", ""]]) {
        await evaluate(`(async () => {
          app.workspace.leftSplit.collapse();
          app.workspace.rightSplit.collapse();
          const leaf = app.workspace.getMostRecentLeaf(app.workspace.rootSplit);
          await leaf.setViewState({ type: "${type}", state: ${extension ? `{ file: "AHS verification.${extension}" }` : "{}"}, active: true });
        })()`);
        await until(`app.workspace.getMostRecentLeaf(app.workspace.rootSplit).view.getViewType() === "${type}"`, `${type} did not load`);
        await delay(320);
        const baseline = await evaluate(snapshot);
        assert(baseline.panes.length > 0, `${type} has no measurable view`);
        await evaluate(`app.plugins.enablePlugin("${pluginId}")`);
        await until('document.querySelectorAll(".ahs-overlay.ahs-hidden").length === 2', `${type} overlays did not initialize`);
        await observeFrames(() => command("pin-both-sidebars"), baseline);
        await command("unpin-both-sidebars");
        await evaluate(`app.plugins.disablePlugin("${pluginId}")`);
      }
    } finally {
      await evaluate(`(async () => {
        await app.plugins.disablePlugin("${pluginId}");
        const leaf = app.workspace.getMostRecentLeaf(app.workspace.rootSplit);
        await leaf.openFile(app.vault.getFileByPath("${fixtureNote}"), { active: true });
      })()`);
    }
  });

  if (process.env.AHS_NOTEBOOK_NAVIGATOR === "1") {
    await report("Notebook Navigator files remain clickable and the overlay closes on departure", async () => {
      await cdp("Network.enable");
      await cdp("Network.setBlockedURLs", { urls: ["http://*", "https://*"] });
      try {
        assert(await evaluate(`(async () => {
          await app.plugins.loadManifests();
          if (!await app.plugins.enablePlugin("notebook-navigator")) return false;
          return app.plugins.enablePlugin("${pluginId}");
        })()`));
        await command("unpin-both-sidebars");
        await evaluate(`(() => {
          const leaf = app.workspace.getMostRecentLeaf(app.workspace.rootSplit);
          return leaf.openFile(app.vault.getFileByPath("${navigatorStart}"), { active: true });
        })()`);
        await command("notebook-navigator:open", false);
        await until(isOpen("left"), "Notebook Navigator did not open the left sidebar");
        await until(`! ${dock("left")}.getAnimations().length`, "Notebook Navigator overlay did not finish opening");
        if (await evaluate('!!document.querySelector(".modal-container")')) {
          await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
          await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
        }
        const file = `[...document.querySelectorAll(".ahs-left .nn-file-name")].find(e => e.textContent.includes(${JSON.stringify(fixtureNote.slice(0, -3))}))`;
        await until(`!!(${file})?.checkVisibility()`, "Notebook Navigator did not list the fixture note");
        const position = await evaluate(`(() => {
          const r = (${file}).getBoundingClientRect();
          return [r.x + r.width / 2, r.y + r.height / 2];
        })()`);
        await mouse("mouseMoved", ...position);
        await mouse("mousePressed", ...position, "left", 1);
        await mouse("mouseReleased", ...position, "left");
        await until(`app.workspace.getActiveFile()?.name === "${fixtureNote}"`, "Notebook Navigator did not open the selected note");
        await mouse("mouseMoved", 500, y);
        try {
          await until(`!${isOpen("left")}`, "Notebook Navigator held the sidebar open after a pointer click");
        } catch (error) {
          console.error(await evaluate(`(() => {
            const c = app.plugins.getPlugin("${pluginId}").controller;
            return { point: c.pointer.point, active: document.activeElement.className,
              hold: c.views.left.hold.phase, width: c.widths.left,
              pinned: c.settings.sides.left.pinned, keyboard: c.guard.keyboard,
              floating: [...c.guard.floating.values()].map(ui => [ui.kind, ui.owner, ui.element.className]) };
          })()`));
          throw error;
        }
      } finally {
        await evaluate(`app.plugins.disablePlugin("notebook-navigator").then(()=>app.plugins.disablePlugin("${pluginId}"))`);
        await cdp("Network.setBlockedURLs", { urls: [] });
      }
    });
  }
  if (process.env.AHS_EXTENDED === "1") {
    await extendedSmoke({ evaluate, cdp, until, mouse, report, command, isOpen });
  }
  assert.deepEqual(exceptions, []);
  console.log(await evaluate("({ title: document.title, theme: app.customCss.theme || 'default', devicePixelRatio })"));
} finally {
  socket.close();
}
