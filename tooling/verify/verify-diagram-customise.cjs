"use strict";
// Live acceptance for customising Canvas diagrams: line text, themes, add/remove a line, describe a box.
// Walks checks 1–7 and 9 of files/current-our-canvas-supports-workflow/customise-diagrams-plan.md §3
// with real mouse double-clicks and clicks, and reloads the Canvas to prove each edit was saved.
// Real server + real Canvas bundle in an isolated state folder; nothing in ~/.penecho or port 3888 is touched.
// Run: PENECHO_PLAYWRIGHT=<path to playwright> node tooling/verify/verify-diagram-customise.cjs [output-folder] [theme-picture-folder]
const { chromium } = require(process.env.PENECHO_PLAYWRIGHT || "playwright");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), assert = require("node:assert/strict");
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-diagram-customise-"));
const output = process.argv[2] || path.join(directory, "shots");
const themeOutput = process.argv[3] || output;
fs.mkdirSync(output, { recursive:true }); fs.mkdirSync(themeOutput, { recursive:true });
Object.assign(process.env, { NODE_ENV:"test", PENECHO_TEST_OPEN_ACCESS:"1", PENECHO_STATE_DIR:path.join(directory,"state"), HOST:"127.0.0.1", PORT:"0", AI_PROVIDER:"api", AI_API_KEY:"test", AI_API_URL:"http://127.0.0.1:1/v1", AI_API_MODEL:"test", PENECHO_CANVAS_AGENT_AUTO_OPEN:"false", PENECHO_REQUEST_TRACE:"false", PENECHO_JEVISION_ENABLED:"false" });
const server = require("../../server.js");
const { workflowHtml } = require("../../packages/diagrams/workflow/schema.js"), { sequenceHtml } = require("../../packages/diagrams/sequence/schema.js"), { architectureHtml } = require("../../packages/diagrams/architecture/schema.js");
const root = path.resolve(__dirname, "../..");
const fixture = (kind, name) => JSON.parse(fs.readFileSync(path.join(root, "test/fixtures/diagrams", kind, name + ".json"), "utf8"));
const names = "state,restoreWidgets,serializedWidgets,save,undo,redo,render,enterWidgetInteraction,setWidgetInteraction,setCanvasViewMode,applyLanguage,canvasDocumentsReady";
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const report = { checks:[], errors:[] };
const problems = [];
const fail = (name, detail) => { problems.push({ name, ...(detail ? { detail } : {}) }); console.log("✗", name, detail ? JSON.stringify(detail) : ""); };
const pass = (name, detail) => { report.checks.push({ name, ...(detail ? { detail } : {}) }); console.log("✓", name, detail ? JSON.stringify(detail) : ""); };

// The screenshot's workflow: Approved? → No → Revise, Yes → Publish, Revise → Resubmit loop.
const simple = { version:1, title:"Simple Workflow", direction:"DOWN", nodes:[{ id:"start", label:"Start", type:"start" }, { id:"draft", label:"Create Draft", type:"process" }, { id:"ok", label:"Approved?", type:"decision" }, { id:"revise", label:"Revise", type:"process" }, { id:"publish", label:"Publish", type:"process" }, { id:"done", label:"Done", type:"end" }],
  edges:[{ from:"start", to:"draft" }, { from:"draft", to:"ok" }, { from:"ok", to:"revise", label:"No" }, { from:"ok", to:"publish", label:"Yes" }, { from:"revise", to:"ok", label:"Resubmit", kind:"loop" }, { from:"publish", to:"done" }] };
const E = { start:0, draft:1, no:2, yes:3, resubmit:4, done:5 };

(async () => {
  let browser;
  try {
    await new Promise(resolve => server.listening ? resolve() : server.once("listening", resolve));
    browser = await chromium.launch({ headless:true });
    const page = await browser.newPage({ viewport:{ width:1600, height:1000 }, acceptDownloads:true });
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
    const hideSavedElsewhere = () => app.evaluate(() => { const drop = () => document.getElementById("projectLinesElsewhere")?.remove(); drop(); if (!window.__dropSavedElsewhere) { window.__dropSavedElsewhere = new MutationObserver(drop); window.__dropSavedElsewhere.observe(document.body, { childList:true, subtree:true }); } });
    await hideSavedElsewhere();
    const js = (fn, arg) => app.evaluate(fn, arg);
    await js(async () => { await editTest.canvasDocumentsReady?.(); document.querySelector("#tourSkip")?.click(); document.querySelector("#changelogClose")?.click(); const welcome = document.querySelector("#canvasWelcome"); if (welcome) welcome.hidden = true; editTest.state.auto = false; });

    const widgets = [
      { id:"widget-1", kind:"workflow", html:workflowHtml(simple) },
      { id:"widget-2", kind:"sequence", html:sequenceHtml(fixture("sequence", "payment")) },
      { id:"widget-3", kind:"architecture", html:architectureHtml(fixture("architecture", "mcp")) },
    ].map((w, i) => ({ id:w.id, pluginId:"general", title:w.kind, html:w.html, x:60 + (i % 2) * 1260, y:60 + Math.floor(i / 2) * 900, w:1200, h:820, contentW:1200, contentH:820, refreshSeconds:0 }));
    await pause(3000);
    for (let attempt = 0; attempt < 5; attempt++) {
      await js(items => { const t = editTest, s = t.state; s.scale = 0.6; s.panX = 0; s.panY = 0; s.history = []; s.future = []; t.restoreWidgets(items); t.render(); }, widgets);
      await pause(1500);
      if ((await js(() => editTest.state.widgets.length)) === widgets.length) break;
    }
    await app.waitForFunction(() => editTest.state.widgets.every(w => w.hostReady), null, { timeout:30000 });
    await hideSavedElsewhere();
    await pause(1500);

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
      throw Error(`No ready ${kind} frame ${title || ""}`);
    }
    const sourceOf = (id, kind) => js(([id, kind]) => { const w = editTest.state.widgets.find(x => x.id === id); return w.html.match(new RegExp(`data-${kind}-source[^>]*>([\\s\\S]*?)</script>`))[1]; }, [id, kind]);
    const jsonOf = async (id, kind) => JSON.parse(await sourceOf(id, kind));
    const enter = async id => { await js(id => { const t = editTest, s = t.state, w = s.widgets.find(x => x.id === id); s.panX = 20 - w.x * s.scale; s.panY = 20 - w.y * s.scale; t.render(); t.enterWidgetInteraction(w, { maximized:false }); t.render(); }, id); await pause(500); };
    const leave = () => js(() => { editTest.setWidgetInteraction(null); editTest.render(); });
    const waitIdle = frame => frame.waitForFunction(() => !document.querySelector("[data-diagram-edit-busy]"), null, { timeout:15000 });
    const themeShot = async (frame, name) => { await pause(250); await (await frame.frameElement()).screenshot({ path:path.join(themeOutput, name + ".png") }); };
    const shot = async (name, folder = output) => { await pause(250); await page.screenshot({ path:path.join(folder, name + ".png") }); };
    const status = frame => frame.evaluate(() => ({ text:document.querySelector(".pa-edit-status")?.textContent || "", code:document.querySelector("[data-penecho-workflow],[data-penecho-sequence],[data-penecho-architecture]").dataset.diagramEditCode || "" }));
    // Saves reach the Canvas as diagram changes; count them where they land (the diagram frame may not patch its parent).
    const posted = () => js(() => window.__diagramChanges || 0);
    const countChanges = () => js(() => { if (window.__diagramSpy) return; window.__diagramSpy = true; window.__diagramChanges = 0; addEventListener("message", event => { if (event.data?.type === "penecho-diagram-change") window.__diagramChanges++; }, true); });
    const frameOffset = async frame => { const el = await frame.frameElement(), b = await el.boundingBox(); const inner = await frame.evaluate(() => innerWidth); return { x:b.x, y:b.y, k:b.width / inner }; };
    // Page coordinates of the middle of the first element a selector finds inside a frame.
    async function centre(frame, selector) {
      const r = await frame.evaluate(s => { const el = document.querySelector(s); if (!el) return null; el.scrollIntoView?.({ block:"nearest", inline:"nearest" }); const b = el.getBoundingClientRect(); return { x:b.x + b.width / 2, y:b.y + b.height / 2 }; }, selector);
      assert.ok(r, `nothing matches ${selector}`);
      const o = await frameOffset(frame);
      return [o.x + r.x * o.k, o.y + r.y * o.k];
    }
    // A point on a line's hit path, away from its text and its ends.
    async function onLine(frame, index) {
      const r = await frame.evaluate(i => { const p = document.querySelector(`[data-edge-hit="${i}"]`), n = p.getTotalLength(), at = p.getPointAtLength(n * 0.3), m = p.getScreenCTM(); return { x:at.x * m.a + at.y * m.c + m.e, y:at.x * m.b + at.y * m.d + m.f }; }, index);
      const o = await frameOffset(frame);
      return [o.x + r.x * o.k, o.y + r.y * o.k];
    }
    const dbl = async (frame, selector) => { await page.mouse.dblclick(...await centre(frame, selector)); await pause(120); };
    const clickAt = async (frame, selector) => { await page.mouse.click(...await centre(frame, selector)); await pause(120); };
    const fieldState = frame => frame.evaluate(() => { const f = document.querySelector(".pa-edit-name"); return f ? { value:f.value, from:f.selectionStart, to:f.selectionEnd, focused:document.activeElement === f, link:f.dataset.linkIndex ?? null } : null; });
    const button = (frame, action) => frame.click(`[data-edit-action="${action}"]`).then(() => pause(80)).then(() => waitIdle(frame));

    // ── Workflow ──────────────────────────────────────────────
    let flow = await frameFor("workflow", "Simple Workflow");
    await js(() => { editTest.state.mode = "pen"; editTest.render(); });
    await pause(300);
    assert.equal(await flow.evaluate(() => Boolean(document.querySelector("[data-theme-group]") && document.querySelector("[data-theme-group]").getBoundingClientRect().width > 0)), false);
    await dbl(flow, `[data-edge-label][data-edge-index="${E.no}"]`);
    assert.equal(await fieldState(flow), null, "no text field before the Widget is entered");
    pass("V viewer: no Theme, Link or Describe controls and double-click opens nothing");

    await enter("widget-1");
    flow = await frameFor("workflow", "Simple Workflow");
    await flow.waitForFunction(() => !document.querySelector(".pa-arrange").hidden);
    await countChanges(flow);

    // 1. Line text: double-click "No" → field with "No" selected; type, Enter → saved.
    await dbl(flow, `[data-edge-label][data-edge-index="${E.no}"] text`);
    let field = await fieldState(flow);
    assert.deepEqual(field, { value:"No", from:0, to:2, focused:true, link:String(E.no) });
    await shot("1a-line-field");
    await page.keyboard.type("Rejected"); await page.keyboard.press("Enter"); await waitIdle(flow);
    assert.equal((await jsonOf("widget-1", "workflow")).edges[E.no].label, "Rejected");
    assert.equal(await flow.evaluate(i => document.querySelector(`[data-edge-label][data-edge-index="${i}"]`).textContent.trim(), E.no), "Rejected");
    pass("1 double-click \"No\": field opens with \"No\" selected; Rejected + Enter is drawn and saved", field);
    await shot("1b-line-renamed");

    // 1. Escape leaves it as it was and posts nothing.
    let sent = await posted(flow), kept = await sourceOf("widget-1", "workflow");
    await dbl(flow, `[data-edge-label][data-edge-index="${E.yes}"] text`);
    assert.equal((await fieldState(flow))?.value, "Yes");
    await page.keyboard.type("Nope"); await page.keyboard.press("Escape"); await pause(200);
    assert.equal(await fieldState(flow), null);
    assert.equal(await sourceOf("widget-1", "workflow"), kept); assert.equal(await posted(flow), sent);
    pass("1 Escape closes the field and leaves the line text as it was");

    // 2. A line without text: the empty target opens an empty field; typing gives it a text.
    assert.equal(await flow.evaluate(i => Boolean(document.querySelector(`[data-edge-label][data-edge-index="${i}"][data-edge-empty]`)), E.start), true);
    await dbl(flow, `[data-edge-label][data-edge-index="${E.start}"] rect`);
    field = await fieldState(flow);
    assert.equal(field?.value, ""); assert.equal(field?.link, String(E.start));
    await page.keyboard.type("Begin"); await page.keyboard.press("Enter"); await waitIdle(flow);
    assert.equal((await jsonOf("widget-1", "workflow")).edges[E.start].label, "Begin");
    // Double-clicking the line itself (not its text) works too.
    await page.mouse.dblclick(...await onLine(flow, E.done)); await pause(120);
    field = await fieldState(flow);
    assert.equal(field?.value, ""); assert.equal(field?.link, String(E.done));
    await page.keyboard.press("Escape"); await pause(100);
    pass("2 a line without text opens an empty field on its middle or on the line; typing gives it a text");

    // 7. Refused: emptying a decision's way out.
    sent = await posted(flow); kept = await sourceOf("widget-1", "workflow");
    await dbl(flow, `[data-edge-label][data-edge-index="${E.yes}"] text`);
    await page.keyboard.press("Backspace"); await page.keyboard.press("Enter"); await waitIdle(flow);
    let said = await status(flow);
    assert.equal(said.code, "labelNeeded"); assert.equal(said.text, "This line needs a text.");
    assert.equal(await sourceOf("widget-1", "workflow"), kept);
    // The refused text stays in its field so it is not lost; Escape gives it up.
    assert.equal((await fieldState(flow))?.value, "");
    await page.keyboard.press("Escape"); await pause(120);
    assert.equal(await fieldState(flow), null); assert.equal(await sourceOf("widget-1", "workflow"), kept);
    pass("7 emptying a decision's line is refused with a sentence; the source is unchanged", said);

    // 5. Remove a line: a click selects it, Delete removes only it, Undo brings it back.
    let before = await jsonOf("widget-1", "workflow");
    await page.mouse.click(...await onLine(flow, E.done)); await pause(150);
    assert.deepEqual(await flow.evaluate(i => [...document.querySelectorAll("[data-edge-selected]")].map(p => p.dataset.edgeIndex), E.done), [String(E.done)]);
    await shot("5a-line-selected");
    await page.keyboard.press("Delete"); await waitIdle(flow);
    let after = await jsonOf("widget-1", "workflow");
    assert.equal(after.edges.length, before.edges.length - 1);
    assert.equal(after.edges.some(e => e.from === "publish" && e.to === "done"), false);
    assert.deepEqual(after.nodes.map(n => n.id), before.nodes.map(n => n.id));
    await button(flow, "undo");
    assert.deepEqual((await jsonOf("widget-1", "workflow")).edges, before.edges);
    // A click elsewhere clears the selection.
    await page.mouse.click(...await onLine(flow, E.done)); await pause(120);
    await clickAt(flow, '[data-node-id="publish"]');
    assert.equal(await flow.evaluate(() => document.querySelectorAll("[data-edge-selected]").length), 0);
    await flow.evaluate(() => document.querySelector("[data-close]")?.click());
    pass("5 a clicked line shows selected; Delete removes only it; Undo brings it back; a click elsewhere clears it");

    // 4. Link: select Publish, Link, click Revise → a loop with a text; one Undo step.
    before = await jsonOf("widget-1", "workflow");
    await clickAt(flow, '[data-node-id="publish"]');
    assert.equal(await flow.evaluate(() => document.querySelector('[data-edit-action="link"]').disabled), false);
    await button(flow, "link");
    assert.equal(await flow.evaluate(() => document.querySelector("[data-penecho-workflow]").dataset.diagramLinking), "publish");
    said = await status(flow);
    assert.ok(said.text.length > 5 && !said.code, "the hint is shown, not a refusal");
    await shot("4a-linking");
    await clickAt(flow, '[data-node-id="revise"]'); await waitIdle(flow);
    after = await jsonOf("widget-1", "workflow");
    const added = after.edges.find(e => e.from === "publish" && e.to === "revise");
    assert.ok(added, "a line from Publish to Revise");
    assert.equal(after.edges.length, before.edges.length + 1);
    field = await fieldState(flow);
    assert.ok(field && field.link === String(after.edges.indexOf(added)), "the new line's text field opens");
    await page.keyboard.press("Escape"); await pause(100);
    await shot("4b-linked");
    await button(flow, "undo");
    assert.deepEqual(await jsonOf("widget-1", "workflow"), before);
    pass("4 Link from Publish, click Revise: a line appears (Publish becomes a decision; the text field of the new line opens); one Undo removes it", { added });

    // 4. Link from a step with one way out turns it into a decision with two labelled ways out; Undo puts it back.
    await clickAt(flow, '[data-node-id="draft"]');
    await button(flow, "link");
    await clickAt(flow, '[data-node-id="publish"]'); await waitIdle(flow);
    after = await jsonOf("widget-1", "workflow");
    const draft = after.nodes.find(n => n.id === "draft"), outs = after.edges.filter(e => e.from === "draft");
    assert.equal(draft.type, "decision"); assert.equal(outs.length, 2); assert.equal(new Set(outs.map(e => e.label)).size, 2);
    if (await fieldState(flow)) { await page.keyboard.press("Escape"); await pause(100); }
    await button(flow, "undo");
    assert.equal((await jsonOf("widget-1", "workflow")).nodes.find(n => n.id === "draft").type, "process");
    pass("4 a second way out turns a step into a decision with two different texts; one Undo puts it back", { labels:outs.map(e => e.label) });

    // 4/7. Link out of an end is refused with a sentence; Escape in link mode posts nothing.
    sent = await posted(flow); kept = await sourceOf("widget-1", "workflow");
    await clickAt(flow, '[data-node-id="done"]');
    await button(flow, "link");
    await clickAt(flow, '[data-node-id="publish"]'); await waitIdle(flow);
    said = await status(flow);
    assert.equal(said.code, "endNoOut"); assert.equal(said.text, "Nothing can follow an end.");
    assert.equal(await sourceOf("widget-1", "workflow"), kept);
    await flow.evaluate(() => document.querySelector("[data-close]")?.click());
    await clickAt(flow, '[data-node-id="publish"]');
    await button(flow, "link");
    const focusBeforeEscape = await flow.evaluate(() => document.activeElement?.tagName.toLowerCase());
    await page.keyboard.press("Escape"); await pause(150);
    assert.equal(await flow.evaluate(() => document.querySelector("[data-penecho-workflow]").dataset.diagramLinking ?? null), null);
    assert.equal(await posted(flow), sent);
    pass("7 a line out of an end is refused with a sentence; Escape ends link mode without saving", said);
    // Click a box (its popover takes focus), press Link, press Escape: only link mode should end, not the Widget.
    if (await flow.evaluate(() => document.querySelector("[data-diagram-edit]").hidden)) {
      fail("4 Escape after Link leaves the whole Widget: starting Link closes the popover that held focus, so the Escape reaches the Canvas", { focus:focusBeforeEscape });
      await enter("widget-1");
      flow = await frameFor("workflow", "Simple Workflow");
      await flow.waitForFunction(() => !document.querySelector(".pa-arrange").hidden);
    } else pass("4 Escape after Link ends link mode and the Widget stays entered");

    // 6. Describe: select a box, Describe, subtitle + description, Save; a click shows it.
    await flow.evaluate(() => document.querySelector("[data-close]")?.click());
    await clickAt(flow, '[data-node-id="revise"]');
    await pause(500);
    await button(flow, "describe");
    await flow.waitForSelector("[data-describe-form]");
    await flow.fill("[data-describe-subtitle]", "Back to the author");
    await flow.fill("[data-describe-text]", "Fix the comments\n\n  Send it again  ");
    await shot("6a-describe");
    // The form must fit in the Widget: Save has to be reachable with the mouse.
    const saveAt = await flow.evaluate(() => { const b = document.querySelector("[data-describe-save]").getBoundingClientRect(); return { bottom:Math.round(b.bottom), height:innerHeight, reachable:b.bottom <= innerHeight && document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)?.closest("[data-describe-save]") != null }; });
    if (saveAt.reachable) { await flow.click("[data-describe-save]"); pass("6 the Describe form fits in the Widget; Save is clicked", saveAt); }
    else {
      fail("6 the Describe form runs past the bottom of the Widget, so Save cannot be clicked (the popover is not placed again after it grows)", saveAt);
      await flow.focus("[data-describe-subtitle]"); await page.keyboard.press("Enter");
    }
    await waitIdle(flow);
    let revise = (await jsonOf("widget-1", "workflow")).nodes.find(n => n.id === "revise");
    assert.equal(revise.subtitle, "Back to the author"); assert.deepEqual(revise.details, ["Fix the comments", "Send it again"]);
    await flow.evaluate(() => document.querySelector("[data-close]")?.click()); await pause(100);
    await clickAt(flow, '[data-node-id="revise"]');
    let pop = await flow.evaluate(() => { const p = document.querySelector(".pa-popover"); return { open:!p.hidden, text:p.innerText, pencil:Boolean(p.querySelector("[data-describe]")) }; });
    assert.ok(pop.open && pop.text.includes("Back to the author") && pop.text.includes("Fix the comments") && pop.text.includes("Send it again") && pop.pencil);
    await shot("6b-description-shown");
    // The pencil in the popover opens the same form, prefilled.
    await flow.click(".pa-popover [data-describe]"); await flow.waitForSelector("[data-describe-form]");
    assert.equal(await flow.inputValue("[data-describe-text]"), "Fix the comments\nSend it again");
    // Escape in the form is taken by the diagram and cancels it; the Widget stays entered.
    const escapeLeaves = await flow.evaluate(() => { const e = new KeyboardEvent("keydown", { key:"Escape", bubbles:true, cancelable:true }); document.querySelector("[data-describe-subtitle]").dispatchEvent(e); return !e.defaultPrevented; });
    if (escapeLeaves) fail("6 Escape in the Describe form is not taken by the diagram, so the Canvas leaves the Widget with the form still open");
    await pause(600); await enter("widget-1"); flow = await frameFor("workflow", "Simple Workflow");
    await flow.waitForFunction(() => !document.querySelector(".pa-arrange").hidden, null, { timeout:15000 });
    if (await flow.$("[data-describe-cancel]")) await flow.evaluate(() => document.querySelector("[data-describe-cancel]").click());
    await flow.evaluate(() => document.querySelector("[data-close]")?.click());
    pass("6 Describe saves a subtitle and description lines; a click on the box shows them; the pencil reopens them", revise);

    // 3. Themes: exactly four; each recolours and is saved; Slate removes the key.
    const themes = await flow.evaluate(() => [...document.querySelectorAll("[data-theme-group] [data-theme]")].map(b => [b.dataset.theme, b.textContent.trim(), b.getAttribute("aria-pressed")]));
    assert.deepEqual(themes, [["slate", "Slate", "true"], ["vivid", "Vivid", "false"], ["ocean", "Ocean", "false"], ["sand", "Sand", "false"]]);
    const look = () => flow.evaluate(() => { const svg = document.querySelector(".pa-map svg"), box = svg.querySelector('[data-node-id="revise"] [data-node-box]'), line = svg.querySelector('[data-edge-index="5"]:not([data-edge-label])'); return { theme:svg.dataset.theme, fill:getComputedStyle(box).fill, line:getComputedStyle(line).stroke }; });
    const looks = { slate:await look() };
    await themeShot(flow, "theme-slate");
    for (const id of ["vivid", "ocean", "sand"]) {
      await flow.click(`[data-theme-group] [data-theme="${id}"]`); await pause(80); await waitIdle(flow);
      assert.equal((await jsonOf("widget-1", "workflow")).theme, id);
      assert.equal(await flow.evaluate(id => document.querySelector(`[data-theme-group] [data-theme="${id}"]`).getAttribute("aria-pressed"), id), "true");
      looks[id] = await look();
      assert.equal(looks[id].theme, id);
      await themeShot(flow, `theme-${id}`);
    }
    assert.equal(new Set(Object.values(looks).map(l => l.fill)).size, 4, "four different box colours");
    assert.equal(new Set(Object.values(looks).map(l => l.line)).size, 4, "four different line colours");
    pass("3 four named looks; each recolours boxes and lines and is saved in the diagram", looks);

    // 3. Export: SVG carries the theme and no editing marks; PNG downloads.
    await page.mouse.click(...await onLine(flow, E.done)); await pause(120);
    const [svgDownload] = await Promise.all([page.waitForEvent("download", { timeout:15000 }), flow.click('[data-export="svg"]')]);
    const svgText = fs.readFileSync(await svgDownload.path(), "utf8");
    assert.ok(svgText.includes('data-theme="sand"'));
    assert.ok(!/data-edit-only|data-edge-selected=|data-edge-hit/.test(svgText), "no editing marks in the export");
    const [pngDownload] = await Promise.all([page.waitForEvent("download", { timeout:15000 }), flow.click('[data-export="png"]')]);
    const png = fs.readFileSync(await pngDownload.path());
    assert.equal(png.subarray(1, 4).toString(), "PNG"); assert.ok(png.length > 5000);
    pass("3 the SVG export carries the Sand theme without hit paths or selection; the PNG export downloads", { svg:svgText.length, png:png.length });
    await page.mouse.click(...await centre(flow, ".pa-map")); await pause(80);
    await leave();

    // ── Sequence ─────────────────────────────────────────────
    await enter("widget-2");
    let seq = await frameFor("sequence");
    await seq.waitForFunction(() => !document.querySelector(".pa-arrange").hidden);
    await countChanges(seq);
    const seqBefore = await jsonOf("widget-2", "sequence");
    await dbl(seq, '[data-message-id="message-0"] [data-message-label]');
    field = await fieldState(seq);
    assert.equal(field?.value, seqBefore.messages[0].label); assert.equal(field?.link, "0");
    assert.equal(await seq.evaluate(() => document.querySelector(".pa-popover").hidden), true, "the double-click does not open the popover");
    await page.keyboard.type("Place order"); await page.keyboard.press("Enter"); await waitIdle(seq);
    assert.equal((await jsonOf("widget-2", "sequence")).messages[0].label, "Place order");
    pass("2 sequence: double-clicking a message's text edits that message; the popover stays shut", { from:seqBefore.messages[0].label });
    // Emptying a message's text is refused.
    kept = await sourceOf("widget-2", "sequence");
    await dbl(seq, '[data-message-id="message-1"] [data-message-label]');
    await page.keyboard.press("Backspace"); await page.keyboard.press("Enter"); await waitIdle(seq);
    assert.equal((await status(seq)).code, "labelNeeded"); assert.equal(await sourceOf("widget-2", "sequence"), kept);
    await page.keyboard.press("Escape"); await pause(120);
    // A single click still opens the popover (after the double-click wait).
    await clickAt(seq, '[data-message-id="message-2"] [data-message-label]'); await pause(400);
    assert.equal(await seq.evaluate(() => !document.querySelector(".pa-popover").hidden), true);
    await seq.evaluate(() => document.querySelector("[data-close]")?.click());
    // Link: a new message at the end.
    await clickAt(seq, '[data-node-id="bank"]');
    await button(seq, "link");
    await clickAt(seq, '[data-node-id="app"]'); await waitIdle(seq);
    let seqAfter = await jsonOf("widget-2", "sequence");
    assert.equal(seqAfter.messages.length, seqBefore.messages.length + 1);
    assert.deepEqual([seqAfter.messages.at(-1).from, seqAfter.messages.at(-1).to, seqAfter.messages.at(-1).label], ["bank", "app", "New message"]);
    field = await fieldState(seq);
    assert.equal(field?.link, String(seqAfter.messages.length - 1));
    await page.keyboard.type("Settled"); await page.keyboard.press("Enter"); await waitIdle(seq);
    assert.equal((await jsonOf("widget-2", "sequence")).messages.at(-1).label, "Settled");
    await shot("4c-sequence-linked");
    // Remove: select the message, Delete, Undo.
    const last = seqAfter.messages.length - 1;
    await seq.evaluate(() => document.querySelector("[data-close]")?.click());
    await clickAt(seq, `[data-message-id="message-${last}"] [data-message-label]`); await pause(400);
    await seq.evaluate(() => document.querySelector(".pa-map").focus());
    await page.keyboard.press("Delete"); await waitIdle(seq);
    assert.equal((await jsonOf("widget-2", "sequence")).messages.length, seqBefore.messages.length);
    await button(seq, "undo");
    assert.equal((await jsonOf("widget-2", "sequence")).messages.at(-1).label, "Settled");
    pass("4/5 sequence: Link adds a message at the end with its text field open; Delete removes the selected message; Undo returns it");
    await clickAt(seq, '[data-theme-group] [data-theme="ocean"]'); await waitIdle(seq);
    assert.equal((await jsonOf("widget-2", "sequence")).theme, "ocean");
    assert.equal(await seq.evaluate(() => document.querySelector(".pa-map svg").dataset.theme), "ocean");
    pass("3 sequence: Ocean is saved and drawn");
    await shot("3-sequence-ocean");
    await clickAt(seq, '[data-theme-group] [data-theme="vivid"]'); await waitIdle(seq);
    const seqColours = await seq.evaluate(() => [...document.querySelectorAll(".pa-map svg [data-node-id] [data-node-box]")].map(b => b.getAttribute("stroke")));
    assert.equal((await jsonOf("widget-2", "sequence")).theme, "vivid");
    assert.ok(new Set(seqColours).size >= Math.min(3, seqColours.length), "each participant has its own colour");
    pass("3 sequence: Vivid gives each participant its own colour", seqColours);
    await themeShot(seq, "theme-sequence-vivid");
    await leave();

    // ── Architecture ─────────────────────────────────────────
    await enter("widget-3");
    let arch = await frameFor("architecture");
    await arch.waitForFunction(() => !document.querySelector(".pa-arrange").hidden);
    await countChanges(arch);
    const archBefore = await jsonOf("widget-3", "architecture");
    const labelled = archBefore.edges.findIndex(e => e.label);
    await dbl(arch, `[data-edge-label][data-edge-index="${labelled}"] text`);
    assert.equal((await fieldState(arch))?.value, archBefore.edges[labelled].label);
    await page.keyboard.type("calls"); await page.keyboard.press("Enter"); await waitIdle(arch);
    assert.equal((await jsonOf("widget-3", "architecture")).edges[labelled].label, "calls");
    // An architecture line's text may be emptied.
    await dbl(arch, `[data-edge-label][data-edge-index="${labelled}"] text`);
    await page.keyboard.press("Backspace"); await page.keyboard.press("Enter"); await waitIdle(arch);
    assert.equal("label" in (await jsonOf("widget-3", "architecture")).edges[labelled], false);
    pass("1 architecture: a line's text is changed by double-click, and emptying it removes it");
    // Link guidance → documents, then the same again is refused.
    await clickAt(arch, '[data-node-id="guidance"]');
    await button(arch, "link");
    await clickAt(arch, '[data-node-id="documents"]'); await waitIdle(arch);
    let archAfter = await jsonOf("widget-3", "architecture");
    assert.ok(archAfter.edges.some(e => e.from === "guidance" && e.to === "documents"));
    assert.equal(await fieldState(arch), null, "an architecture line needs no text");
    kept = await sourceOf("widget-3", "architecture");
    await clickAt(arch, '[data-node-id="guidance"]');
    await button(arch, "link");
    await clickAt(arch, '[data-node-id="documents"]'); await waitIdle(arch);
    said = await status(arch);
    assert.equal(said.code, "linkExists"); assert.equal(await sourceOf("widget-3", "architecture"), kept);
    await arch.evaluate(() => document.querySelector("[data-close]")?.click());
    pass("4/7 architecture: Link adds a line; the same line again is refused with a sentence", said);
    // Remove the new line with the Remove button.
    const newIndex = archAfter.edges.findIndex(e => e.from === "guidance" && e.to === "documents");
    await page.mouse.click(...await onLine(arch, newIndex)); await pause(150);
    await button(arch, "remove");
    assert.deepEqual((await jsonOf("widget-3", "architecture")).edges.length, archAfter.edges.length - 1);
    assert.deepEqual((await jsonOf("widget-3", "architecture")).nodes.length, archBefore.nodes.length);
    pass("5 architecture: a selected line is removed by the Remove button, boxes untouched");
    // Describe + theme.
    await clickAt(arch, '[data-node-id="agent"]');
    await button(arch, "describe");
    await arch.waitForSelector("[data-describe-form]");
    await arch.fill("[data-describe-text]", "Runs inside the person's agent");
    await arch.click("[data-describe-save]"); await waitIdle(arch);
    assert.deepEqual((await jsonOf("widget-3", "architecture")).nodes.find(n => n.id === "agent").details, ["Runs inside the person's agent"]);
    await arch.evaluate(() => document.querySelector("[data-close]")?.click());
    await clickAt(arch, '[data-theme-group] [data-theme="sand"]'); await waitIdle(arch);
    assert.equal((await jsonOf("widget-3", "architecture")).theme, "sand");
    pass("6/3 architecture: Describe saves; Sand is saved");
    await shot("3-architecture-sand");

    // 9. 中文 for the new words.
    await js(() => { editTest.state.language = "zh"; editTest.applyLanguage(); });
    await pause(600);
    const zh = await arch.evaluate(() => ({ buttons:[...document.querySelectorAll('[data-edit-action="link"],[data-edit-action="describe"]')].map(b => b.textContent), themes:[...document.querySelectorAll("[data-theme-group] [data-theme]")].map(b => b.textContent.trim()) }));
    assert.deepEqual(zh, { buttons:["连线", "描述"], themes:["石墨", "缤纷", "海蓝", "暖沙"] });
    await clickAt(arch, '[data-node-id="client"]');
    await button(arch, "link");
    assert.ok(/[一-鿿]/.test((await status(arch)).text), "the link hint is in Chinese");
    await page.keyboard.press("Escape"); await pause(100);
    await arch.evaluate(() => document.querySelector("[data-close]")?.click());
    pass("9 中文: Link, Describe, theme names and the link hint", zh);
    await js(() => { editTest.state.language = "en"; editTest.applyLanguage(); });
    await leave();

    // 6. A viewer sees the description; the pencil is not offered.
    await js(() => { editTest.setCanvasViewMode(true); editTest.render(); });
    await pause(400);
    await enter("widget-1");
    flow = await frameFor("workflow", "Simple Workflow");
    assert.equal(await flow.evaluate(() => { const r = document.querySelector("[data-theme-group]"); return Boolean(r && r.getBoundingClientRect().width > 0); }), false);
    await flow.evaluate(() => document.querySelector('[data-node-id="revise"]').dispatchEvent(new MouseEvent("click", { bubbles:true })));
    await pause(200);
    pop = await flow.evaluate(() => { const p = document.querySelector(".pa-popover"); return { open:!p.hidden, text:p.innerText, pencil:Boolean(p.querySelector("[data-describe]")) }; });
    assert.ok(pop.open && pop.text.includes("Fix the comments") && !pop.pencil);
    await dbl(flow, `[data-edge-label][data-edge-index="${E.yes}"] text`);
    assert.equal(await fieldState(flow), null);
    pass("6 view only: a click shows the description, no pencil, no controls, double-click edits nothing");
    await flow.evaluate(() => document.querySelector("[data-close]")?.click());
    await js(() => { editTest.setCanvasViewMode(false); editTest.render(); });
    await leave();

    // Reload: every edit is still there and drawn.
    const expected = { flow:await sourceOf("widget-1", "workflow"), seq:await sourceOf("widget-2", "sequence"), arch:await sourceOf("widget-3", "architecture") };
    await pause(4500);
    await page.reload({ waitUntil:"domcontentloaded" });
    app = await findApp(); await hideSavedElsewhere();
    await app.waitForFunction(() => editTest.state.widgets.length >= 3, null, { timeout:20000 });
    assert.equal(await sourceOf("widget-1", "workflow"), expected.flow);
    assert.equal(await sourceOf("widget-2", "sequence"), expected.seq);
    assert.equal(await sourceOf("widget-3", "architecture"), expected.arch);
    flow = await frameFor("workflow", "Simple Workflow");
    const reloaded = await flow.evaluate(([no, start]) => ({ theme:document.querySelector(".pa-map svg").dataset.theme, no:document.querySelector(`[data-edge-label][data-edge-index="${no}"]`).textContent.trim(), start:document.querySelector(`[data-edge-label][data-edge-index="${start}"]`).textContent.trim() }), [E.no, E.start]);
    assert.deepEqual(reloaded, { theme:"sand", no:"Rejected", start:"Begin" });
    assert.equal((await frameFor("sequence")).url(), "about:srcdoc");
    assert.equal(await (await frameFor("architecture")).evaluate(() => document.querySelector(".pa-map svg").dataset.theme), "sand");
    pass("1/3/6 after a reload the line texts, themes and descriptions are still there and drawn", reloaded);
    await shot("10-after-reload");

    // 7. Every saved source passes its kind's validator.
    const { validateWorkflow } = require("../../packages/diagrams/workflow/schema.js"), { validateSequence } = require("../../packages/diagrams/sequence/schema.js"), { validateArchitecture } = require("../../packages/diagrams/architecture/schema.js");
    for (const [check, text] of [[validateWorkflow, expected.flow], [validateSequence, expected.seq], [validateArchitecture, expected.arch]]) if (typeof check === "function") check(JSON.parse(text));
    pass("7 every saved source passes its kind's validator");

    assert.deepEqual(report.errors.filter(e => !/ResizeObserver|favicon|Failed to fetch/.test(e)), []);
    pass("no page errors");
    report.problems = problems;
    if (problems.length) { console.log(`${problems.length} check(s) failed`); process.exitCode = 1; }
    fs.writeFileSync(path.join(output, "report.json"), JSON.stringify(report, null, 2));
    console.log("Screenshots:", output, "Theme pictures:", themeOutput);
  } catch (error) {
    console.error(error); process.exitCode = 1;
    fs.writeFileSync(path.join(output, "report.json"), JSON.stringify({ ...report, failure:String(error.stack || error) }, null, 2));
  } finally {
    await browser?.close(); server.close(); setTimeout(() => process.exit(process.exitCode || 0), 200).unref();
  }
})();

