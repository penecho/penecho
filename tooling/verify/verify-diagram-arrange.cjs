"use strict";
// Live acceptance for arranging Canvas diagrams: drag, direction, Arrange to fit.
// Real server + real Canvas bundle in an isolated state folder; nothing in ~/.penecho is touched.
// Run: PENECHO_PLAYWRIGHT=<path to playwright> node tooling/verify/verify-diagram-arrange.cjs [output-folder]
const { chromium } = require(process.env.PENECHO_PLAYWRIGHT || "playwright");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), assert = require("node:assert/strict");
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-diagram-arrange-"));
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

    const simple = { version:1, title:"Simple Workflow", direction:"DOWN", nodes:[{ id:"start", label:"Start", type:"start" }, { id:"draft", label:"Create Draft", type:"process" }, { id:"ok", label:"Approved?", type:"decision" }, { id:"revise", label:"Revise", type:"process" }, { id:"publish", label:"Publish", type:"process" }, { id:"done", label:"Done", type:"end" }],
      edges:[{ from:"start", to:"draft" }, { from:"draft", to:"ok" }, { from:"ok", to:"revise", label:"No" }, { from:"ok", to:"publish", label:"Yes" }, { from:"revise", to:"ok", label:"Resubmit", kind:"loop" }, { from:"publish", to:"done" }] };
    const widgets = [
      { id:"widget-1", kind:"workflow", html:workflowHtml(simple) },
      { id:"widget-2", kind:"sequence", html:sequenceHtml(fixture("sequence", "payment")) },
      { id:"widget-3", kind:"architecture", html:architectureHtml(fixture("architecture", "mcp")) },
      { id:"widget-4", kind:"workflow", html:workflowHtml(fixture("workflow", "wf-07-onboarding-groups")) },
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


    const box = (frame, id) => frame.evaluate(id => { const r = document.querySelector(`svg [data-node-id="${id}"] [data-node-box]`).getBoundingClientRect(); return { x:r.x, y:r.y, w:r.width, h:r.height, cx:r.x + r.width / 2, cy:r.y + r.height / 2 }; }, id);
    const frameOffset = async frame => { const el = await frame.frameElement(), b = await el.boundingBox(); const inner = await frame.evaluate(() => innerWidth); return { x:b.x, y:b.y, k:b.width / inner }; };
    async function drag(frame, id, dx, dy, { hold = false } = {}) {
      const b = await box(frame, id), o = await frameOffset(frame);
      const at = (x, y) => [o.x + x * o.k, o.y + y * o.k];
      await page.mouse.move(...at(b.cx, b.cy)); await page.mouse.down();
      for (let i = 1; i <= 8; i++) { await page.mouse.move(...at(b.cx + dx * i / 8, b.cy + dy * i / 8)); await pause(30); }
      if (hold) return async () => { await page.mouse.up(); await pause(80); await waitIdle(frame); };
      await page.mouse.up(); await pause(80); await waitIdle(frame);
    }
    const pathsOf = (frame, id) => frame.evaluate(id => [...document.querySelectorAll(`svg path[data-from="${id}"],svg path[data-to="${id}"]`)].map(p => p.getAttribute("d")), id);
    const rowState = frame => frame.evaluate(() => ({ visible:(() => { const r = document.querySelector(".pa-arrange"); return Boolean(r && !r.hidden && r.getBoundingClientRect().width > 0); })(),
      direction:[...document.querySelectorAll("[data-direction]")].map(b => [b.textContent, b.getAttribute("aria-pressed"), b.disabled]),
      fit:document.querySelector('[data-edit-action="fit"]')?.disabled, every:document.querySelector("[data-arrange-resize]")?.checked, stale:!document.querySelector(".pa-stale")?.hidden,
      buttons:[...document.querySelectorAll(".pa-edit [data-edit-action]")].map(b => b.textContent), mode:document.querySelector("[data-layout-mode]")?.dataset.layoutMode }));

    // View only: nothing to arrange with, and a drag does nothing.
    let flow = await frameFor("workflow", "Simple Workflow");
    await js(() => { editTest.state.mode = "pen"; editTest.render(); });
    await pause(300);
    assert.equal((await rowState(flow)).visible, false);
    pass("A6 no arrange controls before entering the Widget");

    await enter("widget-1");
    await flow.waitForFunction(() => !document.querySelector(".pa-arrange").hidden);
    let row = await rowState(flow);
    assert.deepEqual(row.direction, [["Auto", "false", false], ["Across", "false", false], ["Down", "true", false]]);
    assert.deepEqual(row.buttons, ["Add step", "Rename", "Link", "Describe", "Remove", "Undo", "Redo"]);
    assert.equal(await flow.evaluate(() => document.querySelector('.pa-layout [data-edit-action="reset"]')?.textContent), "Reset positions");
    assert.equal(row.every, true); assert.equal(row.fit, true); assert.equal(row.mode, "down");
    pass("A1 the arrange row shows the diagram's direction, Arrange to fit, Every time I resize and the edit buttons", row);
    await shot("1-row");

    // Direction: Across, saved in the source, drawn across; Auto removes it.
    await flow.click('[data-direction="RIGHT"]'); await pause(50); await waitIdle(flow);
    let data = await jsonOf("widget-1", "workflow");
    assert.equal(data.direction, "RIGHT");
    let a = await box(flow, "start"), b = await box(flow, "done");
    assert.ok(b.cx - a.cx > 300 && (await rowState(flow)).mode === "right", "drawn across");
    pass("A2 Across is saved in the source and the diagram is drawn left to right");
    await shot("2-across");
    await flow.click('[data-direction="auto"]'); await pause(50); await waitIdle(flow);
    assert.equal("direction" in (await jsonOf("widget-1", "workflow")), false);
    await flow.click('[data-direction="DOWN"]'); await pause(50); await waitIdle(flow);
    a = await box(flow, "start"); b = await box(flow, "done");
    assert.ok(b.cy - a.cy > 200 && (await jsonOf("widget-1", "workflow")).direction === "DOWN");
    pass("A2 Auto clears the direction; Down draws top to bottom");

    // Drag: lines follow while the pointer is still down, the box stays where it was dropped, the place is saved.
    const before = await box(flow, "revise"), linesBefore = await pathsOf(flow, "revise"), others = await box(flow, "publish");
    const release = await drag(flow, "revise", -150, 60, { hold:true });
    const during = await box(flow, "revise"), linesDuring = await pathsOf(flow, "revise");
    assert.ok(Math.abs(during.cx - before.cx + 150) < 6 && Math.abs(during.cy - before.cy - 60) < 6, "the box follows the pointer");
    assert.notDeepEqual(linesDuring, linesBefore, "its lines are redrawn while dragging");
    await shot("3-dragging");
    await release();
    data = await jsonOf("widget-1", "workflow");
    const offset = data.arrange?.moved?.revise;
    assert.ok(offset && offset[0] < -60 && offset[1] > 20, "the offset is saved in the source");
    assert.deepEqual(data.nodes.map(n => n.id), ["start", "draft", "ok", "revise", "publish", "done"]);
    const kept = await flow.evaluate(() => ({ mark:Boolean(document.querySelector('svg [data-node-id="revise"] [data-moved-mark]')), popover:!document.querySelector(".pa-popover").hidden, lines:document.querySelectorAll('svg path[data-from="revise"],svg path[data-to="revise"]').length }));
    assert.deepEqual(kept, { mark:true, popover:false, lines:2 });
    pass("A3 a dragged box follows the pointer with its lines, stays where it was dropped with a mark, and its place is saved", { offset });
    await shot("4-dropped");

    // Arrow keys nudge the focused box.
    await flow.focus('svg [data-node-id="revise"]');
    await page.keyboard.press("ArrowDown"); await pause(80); await waitIdle(flow);
    assert.deepEqual((await jsonOf("widget-1", "workflow")).arrange.moved.revise, [offset[0], offset[1] + 12]);
    pass("A3 arrow keys move the focused box");

    // Undo twice puts the box back; redo and Reset.
    await click(flow, "undo"); await click(flow, "undo");
    assert.equal("arrange" in (await jsonOf("widget-1", "workflow")), false);
    const back = await box(flow, "revise"), stay = await box(flow, "publish");
    assert.ok(Math.abs(back.cx - before.cx) < 2 && Math.abs(back.cy - before.cy) < 2 && Math.abs(stay.cx - others.cx) < 2, "back to the automatic place");
    await click(flow, "redo");
    assert.ok((await jsonOf("widget-1", "workflow")).arrange.moved.revise);
    await click(flow, "reset");
    assert.equal("arrange" in (await jsonOf("widget-1", "workflow")), false);
    assert.equal(await flow.evaluate(() => document.querySelector('[data-edit-action="reset"]').disabled), true);
    pass("A4 Undo, Redo and Reset work on moved boxes");

    // Keep my arrangement: Every time I resize off, resize the Widget, Arrange to fit.
    await drag(flow, "publish", 120, 0);
    await flow.click("[data-arrange-resize]"); await pause(80); await waitIdle(flow);
    data = await jsonOf("widget-1", "workflow");
    assert.ok(data.arrange.width > 0 && data.arrange.moved.publish);
    const count = await flow.evaluate(() => Number(document.querySelector("[data-layout-count]").dataset.layoutCount));
    await js(() => { const w = editTest.state.widgets.find(x => x.id === "widget-1"); w.w = 760; w.contentW = 760; editTest.render(); });
    await pause(900);
    row = await rowState(flow);
    assert.equal(row.stale, true); assert.equal(row.fit, false);
    assert.equal(await flow.evaluate(() => Number(document.querySelector("[data-layout-count]").dataset.layoutCount)), count, "not arranged again on resize");
    await shot("5-resized-kept");
    await click(flow, "fit");
    row = await rowState(flow);
    assert.equal(row.stale, false); assert.equal(row.fit, true);
    assert.ok((await jsonOf("widget-1", "workflow")).arrange.width < data.arrange.width);
    pass("A5 with Every time I resize off the diagram keeps its arrangement and offers Arrange to fit", { from:data.arrange.width, to:(await jsonOf("widget-1", "workflow")).arrange.width });
    await shot("6-fitted");
    await leave();

    // Grouped workflow: a box dragged out of its frame takes the frame with it.
    await enter("widget-4");
    const grouped = await frameFor("workflow", fixture("workflow", "wf-07-onboarding-groups").title);
    await grouped.waitForFunction(() => !document.querySelector(".pa-arrange").hidden);
    const member = fixture("workflow", "wf-07-onboarding-groups").nodes.find(n => n.group);
    await drag(grouped, member.id, 60, 90);
    assert.ok((await jsonOf("widget-4", "workflow")).arrange.moved[member.id]);
    assert.equal(await grouped.evaluate(() => document.querySelector("[data-penecho-workflow]").dataset.workflowError || ""), "");
    pass("A3 a box inside a group can be moved", { id:member.id });
    await shot("7-group-moved");
    await leave();

    // Architecture: drag and direction.
    await enter("widget-3");
    const arch = await frameFor("architecture");
    await arch.waitForFunction(() => !document.querySelector(".pa-arrange").hidden);
    const archNode = fixture("architecture", "mcp").nodes[0].id;
    await drag(arch, archNode, 40, 70);
    assert.ok((await jsonOf("widget-3", "architecture")).arrange.moved[archNode]);
    await arch.click('[data-direction="DOWN"]'); await pause(50); await waitIdle(arch);
    const archData = await jsonOf("widget-3", "architecture");
    const archError = await arch.evaluate(() => document.querySelector(".pa-edit-status").textContent);
    assert.ok(archData.direction === "DOWN" && !archData.arrange || archError, "Down is applied, or refused with a message");
    pass("A7 architecture: a component can be dragged and the direction chosen", { direction:archData.direction || "auto", message:archError });
    await shot("8-architecture");
    await leave();

    // Sequence: drag a participant to change the order; no direction to choose.
    await enter("widget-2");
    const seq = await frameFor("sequence");
    await seq.waitForFunction(() => !document.querySelector(".pa-arrange").hidden);
    row = await rowState(seq);
    assert.deepEqual(row.direction, [], "a sequence always reads across: no direction buttons");
    const order = (await jsonOf("widget-2", "sequence")).participants.map(p => p.id);
    const p0 = await box(seq, order[0]), p1 = await box(seq, order[1]);
    await drag(seq, order[0], p1.cx - p0.cx + 30, 0);
    assert.deepEqual((await jsonOf("widget-2", "sequence")).participants.map(p => p.id).slice(0, 2), [order[1], order[0]]);
    const drawn = await seq.evaluate(() => [...document.querySelectorAll("svg [data-node-id]")].sort((x, y) => x.getBoundingClientRect().x - y.getBoundingClientRect().x).map(n => n.dataset.nodeId).slice(0, 2));
    assert.deepEqual(drawn, [order[1], order[0]]);
    pass("A8 sequence: dragging a participant past its neighbour changes the order; direction is off", { order:drawn });
    await shot("9-sequence");

    // 中文
    await js(() => { editTest.state.language = "zh"; editTest.applyLanguage(); });
    await pause(600);
    const zh = await seq.evaluate(() => [document.querySelector(".pa-fit").textContent, document.querySelector(".pa-check span").textContent, document.querySelector('[data-edit-action="add"]').textContent]);
    assert.deepEqual(zh, ["适应宽度", "自动适应", "添加参与者"]);
    pass("A9 中文 controls", zh);
    await shot("9b-sequence-zh");
    await js(() => { editTest.state.language = "en"; editTest.applyLanguage(); });
    await leave();

    // Reload: the arrangement is still there.
    const expected = await sourceOf("widget-1", "workflow");
    await pause(4500);
    await page.reload({ waitUntil:"domcontentloaded" });
    app = await findApp(); await hideSavedElsewhere();
    await app.waitForFunction(() => editTest.state.widgets.length >= 4, null, { timeout:20000 });
    assert.equal(await sourceOf("widget-1", "workflow"), expected);
    flow = await frameFor("workflow", "Simple Workflow");
    assert.equal(await flow.evaluate(() => Boolean(document.querySelector('svg [data-node-id="publish"] [data-moved-mark]'))), true);
    pass("A10 after a reload the moved box is still where it was put");
    await shot("10-after-reload");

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
