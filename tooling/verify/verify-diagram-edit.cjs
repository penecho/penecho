"use strict";
// Live acceptance for adding, renaming and removing boxes in Canvas diagrams.
// Real server + real Canvas bundle in an isolated state folder; nothing in ~/.penecho is touched.
// Run: PENECHO_PLAYWRIGHT=<path to playwright> node tooling/verify/verify-diagram-edit.cjs [output-folder]
const { chromium } = require(process.env.PENECHO_PLAYWRIGHT || "playwright");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), assert = require("node:assert/strict");
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-diagram-edit-"));
const output = process.argv[2] || path.join(directory, "shots");
fs.mkdirSync(output, { recursive:true });
Object.assign(process.env, { NODE_ENV:"test", PENECHO_TEST_OPEN_ACCESS:"1", PENECHO_STATE_DIR:path.join(directory,"state"), HOST:"127.0.0.1", PORT:"0", AI_PROVIDER:"api", AI_API_KEY:"test", AI_API_URL:"http://127.0.0.1:1/v1", AI_API_MODEL:"test", PENECHO_CANVAS_AGENT_AUTO_OPEN:"false", PENECHO_REQUEST_TRACE:"false", PENECHO_JEVISION_ENABLED:"false" });
const server = require("../../server.js");
const { workflowHtml } = require("../../packages/diagrams/workflow/schema.js"), { sequenceHtml } = require("../../packages/diagrams/sequence/schema.js"), { architectureHtml } = require("../../packages/diagrams/architecture/schema.js");
const root = path.resolve(__dirname, "../..");
const fixture = (kind, name) => JSON.parse(fs.readFileSync(path.join(root, "test/fixtures/diagrams", kind, name + ".json"), "utf8"));
const names = "state,restoreWidgets,serializedWidgets,save,undo,redo,render,enterWidgetInteraction,setWidgetInteraction,setCanvasViewMode,applyLanguage,canvasDocumentsReady";
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const report = { checks:[], errors:[] };
const pass = (name, detail) => { report.checks.push({ name, ...(detail ? { detail } : {}) }); console.log("✓", name, detail ? JSON.stringify(detail) : ""); };

(async () => {
  let browser;
  try {
    await new Promise(resolve => server.listening ? resolve() : server.once("listening", resolve));
    browser = await chromium.launch({ headless:true });
    const page = await browser.newPage({ viewport:{ width:1600, height:1000 } });
    page.on("pageerror", error => report.errors.push(error.message));
    const source = require("../build/web.cjs").readable("app.js").replace(/\}\)\(\);\s*$/, `window.editTest={${names}};})();`);
    await page.route(/^https:\/\//, route => route.abort());
    await page.route("**/app.js*", route => route.fulfill({ contentType:"application/javascript", body:source }));
    await page.addInitScript(() => { if (window.top === window) { localStorage.setItem("penecho-language", "en"); } });
    await page.goto(`http://127.0.0.1:${server.address().port}`, { waitUntil:"domcontentloaded" });
    let app = null;
    async function findApp() {
      const deadline = Date.now() + 30000;
      while (Date.now() < deadline) {
        for (const frame of page.frames()) if (await frame.evaluate(() => Boolean(window.editTest)).catch(() => false)) return frame;
        await pause(100);
      }
      throw Error("Canvas app frame with test hooks not found");
    }
    app = await findApp();
    // This page and its shell both save the test Canvas; the "saved from another page" bar that follows would cover the diagram's controls.
    const hideSavedElsewhere = () => app.evaluate(() => { const drop = () => document.getElementById("projectLinesElsewhere")?.remove(); drop(); if (!window.__dropSavedElsewhere) { window.__dropSavedElsewhere = new MutationObserver(drop); window.__dropSavedElsewhere.observe(document.body, { childList:true, subtree:true }); } });
    await hideSavedElsewhere();
    const js = (fn, arg) => app.evaluate(fn, arg);
    await js(async () => { await editTest.canvasDocumentsReady?.(); document.querySelector("#tourSkip")?.click(); document.querySelector("#changelogClose")?.click(); const welcome = document.querySelector("#canvasWelcome"); if (welcome) welcome.hidden = true; editTest.state.auto = false; });

    const tiny = { version:1, title:"Two people", participants:[{ id:"a", label:"Alice" }, { id:"b", label:"Bob" }], messages:[{ from:"a", to:"b", label:"Hello" }] };
    const widgets = [
      { id:"widget-1", kind:"workflow", html:workflowHtml(fixture("workflow", "samples").linear) },
      { id:"widget-2", kind:"sequence", html:sequenceHtml(fixture("sequence", "payment")) },
      { id:"widget-3", kind:"architecture", html:architectureHtml({ version:1, title:"Small system", nodes:[{ id:"web", label:"Web" }, { id:"api", label:"API" }], edges:[{ from:"web", to:"api" }] }) },
      // Stored with Windows line endings inside its source script.
      { id:"widget-4", kind:"sequence", html:sequenceHtml(tiny).replace(/(<script\b[^>]*data-sequence-source[^>]*>)[\s\S]*?(<\/script>)/, (_, open, close) => `${open}\r\n${JSON.stringify(tiny, null, 2).replace(/\n/g, "\r\n")}\r\n${close}`) },
    ].map((w, i) => ({ id:w.id, pluginId:"general", title:w.kind, html:w.html, x:60 + (i % 2) * 1260, y:60 + Math.floor(i / 2) * 900, w:1200, h:820, contentW:1200, contentH:820, refreshSeconds:0 }));
    const items4 = widgets.length;
    await pause(3000);
    for (let attempt = 0; attempt < 5; attempt++) {
      await js(items => { const t = editTest, s = t.state; s.scale = 0.6; s.panX = 0; s.panY = 0; s.history = []; s.future = []; t.restoreWidgets(items); t.render(); }, widgets);
      await pause(1500);
      if ((await js(() => editTest.state.widgets.length)) === items4) break;
    }
    await app.waitForFunction(() => editTest.state.widgets.every(w => w.hostReady), null, { timeout:30000 });
    await hideSavedElsewhere();
    await pause(1500);
    console.log(JSON.stringify(await js(() => editTest.state.widgets.map(w => ({ id:w.id, ready:w.hostReady, init:w.initialized, frame:Boolean(w.frame), active:w.renderActive, x:w.x, y:w.y })))));

    async function frameFor(kind, title) {
      const deadline = Date.now() + 20000;
      while (Date.now() < deadline) {
        for (const frame of page.frames()) {
          if (frame.url() !== "about:srcdoc") continue;
          const ok = await frame.evaluate(([k, t]) => { const r = document.querySelector(`[data-penecho-${k}]`); return Boolean(r && r.dataset[`${k}Ready`] === "true" && (!t || r.querySelector("h1")?.textContent === t)); }, [kind, title]).catch(() => false);
          if (ok) return frame;
        }
        await pause(100);
      }
      await page.screenshot({ path:path.join(output, "debug.png") });
      const info = [];
      for (const frame of page.frames()) info.push([frame.url().slice(0, 80), await frame.evaluate(() => { const r = document.querySelector("[data-penecho-workflow],[data-penecho-sequence],[data-penecho-architecture]"); return r ? { ...r.dataset, text:r.innerText.slice(0, 200) } : null; }).catch(e => String(e).slice(0, 80))]);
      console.error(JSON.stringify(info, null, 1));
      throw Error(`No ready ${kind} frame ${title || ""}`);
    }
    const sourceOf = (id, kind) => js(([id, kind]) => { const w = editTest.state.widgets.find(x => x.id === id); return w.html.match(new RegExp(`data-${kind}-source[^>]*>([\\s\\S]*?)</script>`))[1]; }, [id, kind]);
    const jsonOf = async (id, kind) => JSON.parse(await sourceOf(id, kind));
    const enter = async id => { await js(id => { const t = editTest, s = t.state, w = s.widgets.find(x => x.id === id); s.panX = 20 - w.x * s.scale; s.panY = 20 - w.y * s.scale; t.render(); t.enterWidgetInteraction(w, { maximized:false }); t.render(); }, id); await pause(500); };
    const leave = () => js(() => { editTest.setWidgetInteraction(null); editTest.render(); });
    const controlsVisible = frame => frame.evaluate(() => { const nav = document.querySelector("[data-diagram-edit]"); return Boolean(nav && !nav.hidden && nav.getBoundingClientRect().width > 0); });
    const waitIdle = frame => frame.waitForFunction(() => !document.querySelector("[data-diagram-edit-busy]"), null, { timeout:15000 });
    const shot = async name => { await pause(200); await page.screenshot({ path:path.join(output, name + ".png") }); };
    const click = async (frame, action) => { await frame.click(`[data-edit-action="${action}"]`); await pause(50); await waitIdle(frame); };
    const nodeIds = frame => frame.evaluate(() => [...document.querySelectorAll("svg [data-node-id]")].map(n => n.dataset.nodeId));

    // C6: before entering the Widget, no edit controls anywhere.
    let flow = await frameFor("workflow");
    await js(() => { editTest.state.mode = "pen"; editTest.render(); });
    await pause(300);
    assert.equal(await controlsVisible(flow), false);
    pass("C6 no controls before entering the Widget");

    // C1: add with nothing selected → unconnected box with the name field open.
    await enter("widget-1");
    await flow.waitForFunction(() => !document.querySelector("[data-diagram-edit]").hidden);
    assert.equal(await controlsVisible(await frameFor("sequence")), false, "only the entered Widget is editable");
    await shot("1-workflow-entered");
    const before = await nodeIds(flow);
    await click(flow, "add");
    const field = await flow.evaluate(() => { const f = document.activeElement; return { input:f?.classList.contains("pa-edit-name"), value:f?.value, selected:f ? f.value.slice(f.selectionStart, f.selectionEnd) : "" }; });
    assert.deepEqual(field, { input:true, value:"New step", selected:"New step" });
    await page.keyboard.type("Prepare data");
    await page.keyboard.press("Enter");
    await waitIdle(flow);
    let data = await jsonOf("widget-1", "workflow");
    const added = data.nodes.find(n => n.label === "Prepare data");
    assert.ok(added && !data.edges.some(e => e.from === added.id || e.to === added.id), "unconnected");
    assert.ok((await nodeIds(flow)).includes(added.id));
    assert.equal(await flow.evaluate(id => document.querySelector(`[data-node-id="${id}"] title`).textContent, added.id), "Prepare data");
    pass("C1 add with nothing selected: unconnected, name field focused with default selected, rename saved", { added:added.id, nodes:before.length + 1 });
    await shot("2-workflow-added-unconnected");

    // C1: add after a selected box → joined after it.
    const firstProcess = data.nodes.find(n => n.type === "process").id;
    const nextOf = data.edges.find(e => e.from === firstProcess).to;
    await flow.click(`[data-node-id="${firstProcess}"]`);
    await click(flow, "add");
    await page.keyboard.press("Enter");
    await waitIdle(flow);
    data = await jsonOf("widget-1", "workflow");
    const joined = data.nodes.find(n => n.label === "New step").id;
    assert.deepEqual(data.edges.filter(e => e.from === firstProcess).map(e => e.to), [joined]);
    assert.deepEqual(data.edges.filter(e => e.from === joined).map(e => e.to), [nextOf]);
    pass("C1 add after a selected box splits its line", { after:firstProcess, added:joined, next:nextOf });
    await shot("3-workflow-added-after");

    // C2: Delete key removes the selected box and reconnects its neighbours.
    await flow.evaluate(id => document.querySelector(`[data-node-id="${id}"]`).focus(), joined);
    await page.keyboard.press("Delete");
    await waitIdle(flow);
    data = await jsonOf("widget-1", "workflow");
    assert.ok(!data.nodes.some(n => n.id === joined));
    assert.ok(!data.edges.some(e => e.from === joined || e.to === joined));
    assert.deepEqual(data.edges.filter(e => e.from === firstProcess).map(e => e.to), [nextOf]);
    assert.ok(!(await nodeIds(flow)).includes(joined));
    pass("C2 Delete removes the box and its lines; neighbours rejoined; layout redrawn");

    // C4: undo/redo inside the diagram (keyboard and buttons).
    await flow.focus(".pa-map");
    await page.keyboard.press("Control+z"); await waitIdle(flow);
    assert.ok((await jsonOf("widget-1", "workflow")).nodes.some(n => n.id === joined), "undo restores");
    await page.keyboard.press("Control+Shift+z"); await waitIdle(flow);
    assert.ok(!(await jsonOf("widget-1", "workflow")).nodes.some(n => n.id === joined), "redo removes again");
    await click(flow, "undo");
    assert.ok((await jsonOf("widget-1", "workflow")).nodes.some(n => n.id === joined));
    await click(flow, "redo");
    assert.ok(!(await jsonOf("widget-1", "workflow")).nodes.some(n => n.id === joined));
    pass("C4 Ctrl+Z / Ctrl+Shift+Z and the Undo/Redo buttons step back and forward");

    // C4: the Canvas Undo button restores the earlier source and the diagram redraws from it.
    const historyBefore = await js(() => editTest.state.history.length);
    await js(() => editTest.undo());
    assert.ok((await jsonOf("widget-1", "workflow")).nodes.some(n => n.id === joined), "Canvas undo restored the source");
    flow = await frameFor("workflow");
    await flow.waitForFunction(id => Boolean(document.querySelector(`[data-node-id="${id}"]`)), joined, { timeout:20000 });
    await js(() => editTest.redo());
    flow = await frameFor("workflow");
    await flow.waitForFunction(id => !document.querySelector(`[data-node-id="${id}"]`), joined, { timeout:20000 });
    pass("C4 Canvas Undo/Redo restore the diagram source and redraw", { historyEntries:historyBefore });

    // C2 + C5 on a sequence: remove participant with its messages; last messaging participant refused.
    await enter("widget-4");
    let tinyFrame = await frameFor("sequence", "Two people");
    await tinyFrame.waitForFunction(() => !document.querySelector("[data-diagram-edit]").hidden);
    const tinyBefore = await sourceOf("widget-4", "sequence");
    await tinyFrame.evaluate(() => document.querySelector('[data-node-id="a"]').focus());
    await page.keyboard.press("Delete"); await waitIdle(tinyFrame);
    const refusal = await tinyFrame.evaluate(() => document.querySelector(".pa-edit-status").textContent);
    assert.equal(refusal, "A sequence needs at least one message.");
    assert.equal(await sourceOf("widget-4", "sequence"), tinyBefore, "byte-identical after refusal");
    pass("C5 removing the last messaging participant is refused, source unchanged", { message:refusal });
    assert.ok(tinyBefore.includes("\r\n"), "the stored source really has CRLF line endings");
    await tinyFrame.click('[data-node-id="b"]'); await click(tinyFrame, "add"); await page.keyboard.press("Enter"); await waitIdle(tinyFrame);
    assert.equal(await tinyFrame.evaluate(() => document.querySelector(".pa-edit-status").textContent), "");
    assert.deepEqual((await jsonOf("widget-4", "sequence")).participants.map(p => p.label), ["Alice", "Bob", "New participant"]);
    await click(tinyFrame, "undo");
    pass("C3 a source stored with CRLF line endings saves an edit");
    await shot("4-sequence-refused");

    await enter("widget-2");
    const seq = await frameFor("sequence", fixture("sequence", "payment").title);
    await seq.waitForFunction(() => !document.querySelector("[data-diagram-edit]").hidden);
    let sdata = await jsonOf("widget-2", "sequence");
    const first = sdata.participants[0].id;
    await seq.click(`[data-node-id="${first}"]`);
    await click(seq, "add"); await page.keyboard.press("Enter"); await waitIdle(seq);
    sdata = await jsonOf("widget-2", "sequence");
    const newP = sdata.participants[1];
    assert.equal(newP.label, "New participant");
    assert.deepEqual([sdata.messages.at(-1).from, sdata.messages.at(-1).to, sdata.messages.at(-1).label], [first, newP.id, "New message"]);
    pass("C1 sequence: new participant in the next column with a message from the selected one");
    await seq.click(`[data-node-id="${newP.id}"]`);
    await click(seq, "remove");
    sdata = await jsonOf("widget-2", "sequence");
    assert.ok(!sdata.participants.some(p => p.id === newP.id) && !sdata.messages.some(m => m.from === newP.id || m.to === newP.id));
    pass("C2 Remove button takes the participant's messages with it");
    // fill to 16 participants, then the 17th is refused
    await seq.evaluate(() => document.querySelector(".pa-map").focus());
    for (let n = sdata.participants.length; n < 16; n++) { await click(seq, "add"); await page.keyboard.press("Escape"); await waitIdle(seq); }
    assert.equal((await jsonOf("widget-2", "sequence")).participants.length, 16);
    const full = await sourceOf("widget-2", "sequence");
    await click(seq, "add");
    const tooMany = await seq.evaluate(() => document.querySelector(".pa-edit-status").textContent);
    assert.equal(tooMany, "A diagram can have at most 16 boxes.");
    assert.equal(await sourceOf("widget-2", "sequence"), full);
    pass("C5 17th participant refused, source byte-identical", { message:tooMany });
    await shot("5-sequence-16");

    // C5: removing the last box.
    await enter("widget-3");
    let arch = await frameFor("architecture");
    await arch.waitForFunction(() => !document.querySelector("[data-diagram-edit]").hidden);
    await arch.click('[data-node-id="api"]'); await click(arch, "remove");
    let adata = await jsonOf("widget-3", "architecture");
    assert.deepEqual(adata.nodes.map(n => n.id), ["web"]); assert.deepEqual(adata.edges, []);
    const one = await sourceOf("widget-3", "architecture");
    await arch.evaluate(() => document.querySelector('[data-node-id="web"]').focus());
    await page.keyboard.press("Backspace"); await waitIdle(arch);
    assert.equal(await arch.evaluate(() => document.querySelector(".pa-edit-status").textContent), "A diagram needs at least one box.");
    assert.equal(await sourceOf("widget-3", "architecture"), one);
    pass("C5 removing the last box is refused");

    // C7: Chinese text, and a keyboard-only add → rename → remove → undo.
    await js(() => { editTest.state.language = "zh"; editTest.applyLanguage(); });
    await arch.waitForFunction(() => document.querySelector('[data-edit-action="add"]').textContent === "添加组件");
    const zh = await arch.evaluate(() => [...document.querySelectorAll(".pa-edit [data-edit-action]")].map(b => b.textContent));
    assert.deepEqual(zh, ["添加组件", "重命名", "连线", "描述", "删除", "撤销", "重做"]);
    assert.equal(await arch.evaluate(() => document.querySelector(".pa-edit-status").textContent), "图表至少需要一个框。");
    await arch.evaluate(() => document.querySelector('[data-node-id="web"]').focus());
    await page.keyboard.press("Control+Enter"); await waitIdle(arch);
    assert.equal(await arch.evaluate(() => document.activeElement.value), "新组件");
    await page.keyboard.type("缓存"); await page.keyboard.press("Enter"); await waitIdle(arch);
    adata = await jsonOf("widget-3", "architecture");
    const cache = adata.nodes.find(n => n.label === "缓存");
    assert.ok(cache && adata.edges.some(e => e.from === "web" && e.to === cache.id));
    await arch.evaluate(id => document.querySelector(`[data-node-id="${id}"]`).focus(), cache.id);
    await page.keyboard.press("F2"); await page.keyboard.type("Redis"); await page.keyboard.press("Enter"); await waitIdle(arch);
    assert.equal((await jsonOf("widget-3", "architecture")).nodes.find(n => n.id === cache.id).label, "Redis");
    // A box reached by keyboard focus only (not clicked) stays the target when a toolbar button is clicked with the mouse.
    // The new box is the selected one; focus the other box ("web") by keyboard only.
    await arch.evaluate(() => document.querySelector('[data-node-id="web"]').focus());
    await arch.click('[data-edit-action="rename"]');
    assert.deepEqual(await arch.evaluate(() => ({ field:document.activeElement?.classList.contains("pa-edit-name"), value:document.activeElement?.value })), { field:true, value:"Web" });
    await page.keyboard.press("Escape"); await waitIdle(arch);
    pass("C7 mouse click on Rename acts on a box focused with the keyboard");
    await shot("6-architecture-zh");
    await arch.evaluate(id => document.querySelector(`[data-node-id="${id}"]`).focus(), cache.id);
    await page.keyboard.press("Delete"); await waitIdle(arch);
    assert.ok(!(await jsonOf("widget-3", "architecture")).nodes.some(n => n.id === cache.id));
    await page.keyboard.press("Control+z"); await waitIdle(arch);
    assert.equal((await jsonOf("widget-3", "architecture")).nodes.find(n => n.id === cache.id)?.label, "Redis");
    pass("C7 Chinese controls and refusal; keyboard-only add, type name, F2 rename, Delete, Ctrl+Z");
    await js(() => { editTest.state.language = "en"; editTest.applyLanguage(); });

    // C6: View mode hides the controls, and a hand-posted change is dropped by widget-host.
    await js(() => { editTest.setCanvasViewMode(true); editTest.render(); });
    await pause(400);
    arch = await frameFor("architecture");
    assert.equal(await controlsVisible(arch), false);
    const kept = await sourceOf("widget-3", "architecture");
    const { sourceHash } = await import("../../packages/diagrams/editor/edit.mjs");
    const liveHash = sourceHash(await arch.evaluate(() => document.querySelector("script[data-architecture-source]").textContent));
    assert.equal(liveHash, sourceHash(kept), "the forged change carries the current, valid hash");
    await arch.evaluate(hash => parent.postMessage({ type:"penecho-diagram-change", kind:"architecture", index:0, revision:99, baseHash:hash, source:{ version:1, title:"Hacked", nodes:[{ id:"x", label:"X" }], edges:[] } }, "*"), liveHash);
    await pause(400);
    assert.equal(await sourceOf("widget-3", "architecture"), kept);
    pass("C6 View mode: no controls, and a hand-posted change is dropped");
    await js(() => { editTest.setCanvasViewMode(false); editTest.render(); });
    await leave();
    await pause(300);
    assert.equal(await controlsVisible(await frameFor("architecture")), false);
    assert.equal(await (await frameFor("sequence", "Two people")).evaluate(() => document.querySelector(".pa-edit-status").textContent), "", "refusals clear once the Widget is no longer editable");
    pass("C6 leaving the Widget hides the controls again and clears refusals");

    // C3 in Hand mode: click into the Widget (which selects it on the Canvas), edit, and reload with no Save.
    await js(() => { const t = editTest, s = t.state, w = s.widgets.find(x => x.id === "widget-1"); s.mode = "hand"; s.panX = 20 - w.x * s.scale; s.panY = 20 - w.y * s.scale; t.render(); });
    await pause(500);
    flow = await frameFor("workflow");
    const box = await (await flow.frameElement()).boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height - 40);
    await pause(500);
    assert.deepEqual(await js(() => ({ hand:editTest.state.mode === "hand", widgetEdit:editTest.state.widgetEdit?.id || null, changed:editTest.state.widgetEdit?.changed ?? null })), { hand:true, widgetEdit:"widget-1", changed:false });
    await flow.waitForFunction(() => !document.querySelector("[data-diagram-edit]").hidden);
    await click(flow, "add"); await page.keyboard.type("Hand step"); await page.keyboard.press("Enter"); await waitIdle(flow);
    assert.ok((await jsonOf("widget-1", "workflow")).nodes.some(n => n.label === "Hand step"));
    assert.ok(await js(() => Boolean(editTest.state.widgetEdit)), "the Widget is still selected on the Canvas");
    pass("C1 Hand mode: clicking into the diagram selects the Widget and the add still saves");

    // C3: a name typed without Enter survives clicking Add again (the review's P0).
    const countBefore = (await jsonOf("widget-1", "workflow")).nodes.length;
    await click(flow, "add"); await page.keyboard.type("Typed step"); await click(flow, "add"); await waitIdle(flow);
    await page.keyboard.press("Enter"); await waitIdle(flow);
    const typed = await jsonOf("widget-1", "workflow");
    assert.equal(typed.nodes.length, countBefore + 2, "both Adds ran");
    assert.ok(typed.nodes.some(n => n.label === "Typed step"), "the typed name was saved before the second Add");
    pass("C3 a name typed without Enter is saved when Add is clicked again", { nodes:typed.nodes.length });

    // C3: reload with no explicit Save; the recovery copy must already hold every edit, including the Hand-mode one.
    const expected = { flow:await sourceOf("widget-1", "workflow"), arch:await sourceOf("widget-3", "architecture") };
    await pause(4500);
    await page.reload({ waitUntil:"domcontentloaded" });
    app = await findApp(); await hideSavedElsewhere();
    await app.waitForFunction(() => editTest.state.widgets.length >= 4, null, { timeout:20000 });
    assert.equal(await sourceOf("widget-1", "workflow"), expected.flow);
    assert.equal(await sourceOf("widget-3", "architecture"), expected.arch);
    flow = await frameFor("workflow");
    assert.deepEqual(await flow.evaluate(() => ["Prepare data", "Hand step", "Typed step"].map(label => [...document.querySelectorAll("svg [data-node-id] title")].some(t => t.textContent === label))), [true, true, true]);
    pass("C3 after a plain reload (no Save) the edited sources and drawn boxes are still there, Hand-mode edit included");
    await shot("7-after-reload");

    assert.deepEqual(report.errors.filter(e => !/ResizeObserver|favicon|Failed to fetch/.test(e)), []);
    pass("no page errors");
    fs.writeFileSync(path.join(output, "report.json"), JSON.stringify(report, null, 2));
    console.log("Screenshots:", output);
  } catch (error) {
    console.error(error); process.exitCode = 1;
    fs.writeFileSync(path.join(output, "report.json"), JSON.stringify({ ...report, failure:String(error.stack || error) }, null, 2));
  } finally {
    await browser?.close(); server.close(); setTimeout(() => process.exit(process.exitCode || 0), 200).unref();
  }
})();
