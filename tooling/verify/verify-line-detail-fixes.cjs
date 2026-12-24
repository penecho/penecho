"use strict";
// Isolated Line Detail acceptance against the built app using PENECHO_BROWSER_HELPER.
(async function verifyLineDetail() {
  const assert = require("node:assert/strict");
  const { execFile } = require("node:child_process");
  const fs = require("node:fs");
  const http = require("node:http");
  const os = require("node:os");
  const path = require("node:path");
  const { promisify } = require("node:util");
  const { createProjectLines } = require("../../modules/lines/http.js");
  const F = require("../../modules/projects/format.js");
  const helper = process.env.PENECHO_BROWSER_HELPER;
  assert.ok(helper, "Set PENECHO_BROWSER_HELPER to PenEcho's browser helper.");
  const run = promisify(execFile);
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-line-detail-"));
  const publicDir = path.resolve(__dirname, "../../public");
  const slug = "line-detail-browser";
  const folder = `files/${slug}`;
  const now = "Reading work-outputs.js";
  const thought = "The latest thought identifies the layout cause. I am checking the composer and viewer together. The result will stay in context.";
  const png = fs.readFileSync(path.join(publicDir, "penecho-mark.png"));
  const send = (res, code, value) => { res.writeHead(code, { "content-type":"application/json" }); res.end(JSON.stringify(value)); };
  const api = createProjectLines({
    directory:path.join(temp, "state"),
    agents:{ available:() => [], describe:() => [], nameOf:id => id, desktop:() => null, terminal:() => "" },
    serviceOptions:{ autoWatch:false, memory:{ home:path.join(temp, "home"), env:{} } },
    isThisComputer:() => true, authorizeRead:() => null, authorizeWrite:() => null,
    async readJson(req) { let body = ""; for await (const chunk of req) body += chunk; return JSON.parse(body || "{}"); },
    send,
  });
  const s = api.service;
  const p = s.store.create({ name:"Line Detail browser fixture", docsPath:path.join(temp, "docs") });
  Object.assign(p, { follow:false, autoWake:false, offerSkill:false });
  s.store.save();
  const names = ["detailed-paper.html", "compact-page.html", "result-image.png", "result-canvas.png", "notes.md", "details.txt", "rows.csv", "settings.json", "example.js", "print.pdf"];
  const write = (rel, bytes) => {
    const file = path.join(p.docsPath, rel);
    fs.mkdirSync(path.dirname(file), { recursive:true });
    fs.writeFileSync(file, bytes);
  };
  for (const name of names.slice(0, 2)) {
    const title = name === names[0] ? "A carefully composed title that must stay on a single line at any preview width" : "Compact preview";
    write(`${folder}/${name}`, `<!doctype html><html data-penecho-prototype><title>${title}</title><body style="background:#e9edf8;color:#252746;font:24px system-ui;padding:24px"><h1>${title}</h1><p>Interactive page fixture</p></body></html>`);
  }
  for (const name of [...names.slice(2, 4), "ask-image.png"]) write(`${folder}/${name}`, png);
  write(`${folder}/result-canvas.penecho.json`, JSON.stringify({ title:"Canvas fixture", strokes:[], images:[] }));
  write(`${folder}/notes.md`, "# Browser acceptance notes\n\nMarkdown file fixture.");
  write(`${folder}/details.txt`, "Line output opens as plain text.");
  write(`${folder}/rows.csv`, "name,value\nfixture,7\n");
  write(`${folder}/settings.json`, '{"fixture":true}\n');
  write(`${folder}/example.js`, 'const label = "fixture";\n');
  write(`${folder}/print.pdf`, "%PDF-1.4\n%%EOF\n");
  const ask = F.askStep({
    words:Array.from({ length:8 }, (_, i) => `Paragraph ${i + 1} asks for the current visual output, plain-text files, and an easy way to get back from Canvas.`).join("\n"),
    refs:[`![Ask image](../${folder}/ask-image.png)`],
  });
  const result = [
    "The finished result has four visual outputs and six supporting files.",
    "",
    ...names.map(name => `- [${name}](../../${folder}/${name})`),
    "",
    ...Array.from({ length:22 }, (_, i) => `Section ${i + 1} confirms the rendered result and carries enough content to exercise scrolling in the Line and the Work panel.`),
  ].join("\n\n");
  const first = F.closeStep({ ...F.workStep({ who:"codex" }), id:"work-1" }, { slug, took:"1 min", summary:"Finished the output fixtures." });
  s.writeDoc(p, slug, F.initialLine({ title:"Verify Line Detail", status:"working", who:"@codex", steps:[
    ask, first, F.askStep({ words:"Check the live prose while I review the earlier result." }), F.workStep({ who:"codex" }),
  ] }));
  s.store.writeText(p, F.detailPath(slug, "work-1"), F.setResult(F.initialDetail({ slug, title:"Verify Line Detail", label:"Work 1", who:"codex", started:"", now:"" }), result));
  s.sync(p);
  const runKey = s.key(p, slug), started = Date.now() - 4000;
  s.runs.set(runKey, { stepId:"work-2", started, agent:"codex", launchId:"fixture", now });
  s.activity.add(p, slug, { kind:"start", step:"work-2", agent:"codex" });
  s.activity.add(p, slug, { kind:"say", step:"work-2", text:"An earlier spoken update must give way to the latest thought." });
  s.activity.add(p, slug, { kind:"say", step:"work-2", text:thought, thinking:true });
  s.activity.add(p, slug, { kind:"tool", step:"work-2", verb:"Read", target:"work-outputs.js", state:"done" });
  const mime = { ".html":"text/html", ".js":"text/javascript", ".css":"text/css", ".png":"image/png", ".svg":"image/svg+xml", ".json":"application/json", ".woff2":"font/woff2" };
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://127.0.0.1");
      if (url.pathname === "/api/config.js") { res.writeHead(200, { "content-type":"text/javascript" }); res.end("window.PENECHO_CONFIG = { runtime:'local' };"); return; }
      if (url.pathname === "/api/config") return send(res, 200, {});
      if (await api.handle(req, res, url)) return;
      const file = path.resolve(publicDir, `.${url.pathname === "/" ? "/index.html" : url.pathname}`);
      if (!file.startsWith(publicDir + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { "content-type":mime[path.extname(file)] || "application/octet-stream" });
      fs.createReadStream(file).pipe(res);
    } catch (err) {
      console.error(err);
      if (!res.headersSent) send(res, 500, { error:err.message });
      else res.end();
    }
  });
  let session, checks = 0;
  const browser = async args => {
    const { stdout } = await run(process.execPath, [helper, JSON.stringify({ screenshot:false, includeText:false, ...args })], { maxBuffer:3 * 1024 * 1024, timeout:45000 });
    const data = JSON.parse(stdout);
    assert.ok(data.ok, JSON.stringify(data));
    return data;
  };
  const inspect = (steps, config = {}) => browser({ sessionId:session, keepSession:true, layoutCheck:false, steps, ...config });
  const js = fn => ({ op:"eval", expression:`(${fn})()` });
  const value = step => typeof step.result === "string" ? (() => { try { return JSON.parse(step.result); } catch { return step.result; } })() : step.result;
  const assess = async (label, fn, expected) => {
    const data = value((await inspect([js(fn)])).steps[0]);
    assert.deepEqual(data, expected, label);
    console.log(`ok ${label} ${JSON.stringify(data)}`);
    checks++;
  };
  const evalPage = async fn => value((await inspect([js(fn)])).steps[0]);
  const click = async selector => inspect([{ op:"click", selector }]);
  const press = async key => inspect([{ op:"press", key }]);
  const ready = async selector => inspect([], { waitFor:selector });
  try {
    await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
    const boot = await browser({
      url:`http://127.0.0.1:${server.address().port}/projects.html`,
      viewport:{ width:1540, height:950 }, keepSession:true, waitFor:'#railList [data-act="open-line"]', waitUntil:"domcontentloaded",
    });
    session = boot.sessionId;
    assert.ok(session, "Browser session opens");
    await inspect([{ op:"eval", expression:`location.hash = ${JSON.stringify(`#${p.id}/line/${slug}`)}` }]);
    await ready("#linePage");
    await ready("#lpTasks .lt-page-strip .lt-page-thumb");
    await assess("four desktop cards share one row with 16:10 previews and one-line titles", () => {
      const strip = document.querySelector("#lpTasks .lt-page-strip");
      const cards = [...strip.querySelectorAll(".lt-page-thumb")], title = cards[0].querySelector(".lt-page-name"), css = getComputedStyle(title);
      return {
        columns:getComputedStyle(strip).gridTemplateColumns.split(" ").length,
        count:cards.length, rows:new Set(cards.map(c => c.offsetTop + c.parentElement.offsetTop)).size,
        ratio:getComputedStyle(cards[0].querySelector(".lt-page-stage")).aspectRatio, title:[css.whiteSpace, css.overflow, css.textOverflow, css.fontSize],
        tooltip:title.title === title.textContent, foot:cards.every(c => c.querySelector(".lt-page-foot").textContent.trim() === c.title),
      };
    }, { columns:4, count:4, rows:1, ratio:"16 / 10", title:["nowrap","hidden","ellipsis","12.5px"], tooltip:true, foot:true });
    if (process.argv.includes("--screenshot")) {
      const shot = await inspect([{ op:"scroll", selector:".lt-page-strip" }, { op:"wait", ms:700 }], { screenshot:true });
      console.log(`Preview screenshot ${shot.png}`);
    }
    const targets = [
      ["detailed-paper.html", "#lightbox .fv-frame"], ["compact-page.html", "#lightbox .fv-frame"], ["result-image.png", "#lightbox .lb-image-viewport"], ["result-canvas.png", "#lightbox .lb-image-viewport"],
      ["notes.md", "#lightbox .fv-doc-in"], ["details.txt", "#lightbox .fv-text"], ["rows.csv", "#lightbox .fv-text"], ["settings.json", "#lightbox .fv-text"], ["example.js", "#lightbox .fv-text"], ["print.pdf", "#lightbox .fv"],
    ];
    for (const [name, popup] of targets) {
      await click(`#lpTasks :is(.lt-page-thumb,.lt-out-open)[data-path$="/${name}"]`);
      await ready(popup);
      const contents = await evalPage(() => {
        const box = document.querySelector("#lightbox");
        return { open:!box.hidden, text:box.querySelector(".fv-text,.fv-doc-in")?.textContent?.trim() || "" };
      });
      assert.equal(contents.open, true, name);
      if (/\.(txt|csv|json|js|md)$/.test(name)) assert.ok(contents.text.includes(name === "notes.md" ? "Markdown file fixture" : name === "details.txt" ? "plain text" : "fixture"), name);
      await press("Escape");
      console.log(`ok ${name} opens ${popup}${contents.text ? ` with ${JSON.stringify(contents.text.slice(0, 85))}` : ""}`);
      checks++;
    }
    await click('#lpTasks .lt-out-open[data-path$="/rows.csv"]');
    await press("ArrowRight");
    await assess("Right moves to the next scoped file", () => document.querySelector("#lightbox .fl-path").textContent.split("/").pop(), "print.pdf");
    await press("ArrowLeft");
    await assess("Left goes back to the CSV", () => document.querySelector("#lightbox .fl-path").textContent.split("/").pop(), "rows.csv");
    await press("Escape");
    await evalPage(() => {
      const p = project();
      // Start this click from a lightweight client snapshot with no cached Files payload.
      sentStates.delete(p.id);
      S.data[p.id] = { ...p, partial:true, parts:(p.parts || []).filter(part => part !== "files"), files:[] };
      document.querySelector('#lpTasks .lt-out-open[data-path$="/details.txt"]').click();
    });
    await ready("#lightbox .fv-text");
    await assess("clicking an output reloads a missing Files index", () => [listsFiles(project()), document.querySelector("#lightbox .fl-path").textContent.split("/").pop()], [true, "details.txt"]);
    await press("Escape");
    const layout = await inspect([
      { op:"viewport", viewport:{ width:820, height:900 } }, { op:"wait", ms:240 },
      js(() => getComputedStyle(document.querySelector("#lpTasks .lt-page-strip")).gridTemplateColumns.split(" ").length),
      { op:"viewport", viewport:{ width:390, height:844 } }, { op:"wait", ms:240 },
      js(() => getComputedStyle(document.querySelector("#lpTasks .lt-page-strip")).gridTemplateColumns.split(" ").length),
      { op:"viewport", viewport:{ width:1540, height:950 } }, { op:"wait", ms:240 },
    ]);
    assert.deepEqual([value(layout.steps[2]), value(layout.steps[5])], [3, 2], "responsive columns");
    console.log("ok 820px = 3 columns, 390px = 2 columns");
    checks++;
    await assess("dark theme keeps a distinct title divider and card border", () => {
      linesTheme.set("light");
      const card = document.querySelector(".lt-page-thumb"), foot = card.querySelector(".lt-page-foot");
      const light = getComputedStyle(card).backgroundColor;
      linesTheme.set("dark");
      const dark = getComputedStyle(card), divider = getComputedStyle(foot);
      const measured = dark.backgroundColor !== light && dark.borderTopColor !== dark.backgroundColor && divider.borderTopWidth === "1px";
      linesTheme.set("system");
      return measured;
    }, true);

    await assess("Line Detail shows only the latest thought paragraph", () => {
      const active = document.querySelector("#lpTasks .ln-run.is-live");
      return [active.querySelector(".ln-prog").textContent, active.querySelector(".ln-say")?.textContent || "", active.querySelector(".wf-live-more")?.textContent || ""];
    }, [thought, "", ""]);
    const keyRead = js(() => document.querySelector("#lpScroll").scrollTop);
    const keys = ["a","b","c","d","e","f","g","h","Shift+Enter","i","Shift+Enter","j","Backspace","Backspace"];
    const typing = await inspect([
      js(() => { stopLineBottom(); document.querySelector("#lpScroll").scrollTop = 100; document.querySelector(".lp-dock .cmp-input").focus({ preventScroll:true }); }),
      keyRead,
      ...keys.flatMap(key => [{ op:"press", key }, keyRead]),
    ]);
    const offsets = typing.steps.filter(x => x.op === "eval").slice(1).map(value);
    assert.deepEqual(offsets, Array(keys.length + 1).fill(100));
    const typed = await evalPage(() => document.querySelector(".lp-dock .cmp-input").value);
    assert.equal(typed, "abcdefgh\ni");
    console.log(`ok composer scrollTop with trusted keys, newlines and deletion ${JSON.stringify(offsets)}`);
    checks++;

    const bubble = "#lt-task-ask-1 .ln-said";
    await click(`${bubble} .ln-ask`);
    await assess("Ask words expand the bubble", () => document.querySelector("#lt-task-ask-1 .lt-ask-toggle").getAttribute("aria-expanded") === "true", true);
    await click(bubble);
    await assess("Ask background folds the bubble", () => document.querySelector("#lt-task-ask-1 .lt-ask-toggle").getAttribute("aria-expanded") === "false", true);
    await assess("an Ask selection keeps the bubble folded", () => {
      const words = document.querySelector("#lt-task-ask-1 .ln-ask");
      document.activeElement.blur();
      const selection = getSelection(), range = document.createRange();
      const text = document.createTreeWalker(words, NodeFilter.SHOW_TEXT).nextNode();
      range.setStart(text, 0); range.setEnd(text, 12);
      selection.removeAllRanges(); selection.addRange(range);
      const selected = selection.toString();
      words.click();
      selection.removeAllRanges();
      return [selected, document.querySelector("#lt-task-ask-1 .lt-ask-toggle").getAttribute("aria-expanded") === "false"];
    }, ["Paragraph 1 ", true]);
    await click(`${bubble} .pic-preview`);
    await ready("#lightbox .lb-image-viewport");
    await assess("clicking the Ask picture opens its viewer without expanding the bubble", () => document.querySelector("#lt-task-ask-1 .lt-ask-toggle").getAttribute("aria-expanded") === "false", true);
    await press("Escape");
    await click(`${bubble} .lt-ask-toggle`);
    await assess("the Ask toggle still expands independently", () => document.querySelector("#lt-task-ask-1 .lt-ask-toggle").getAttribute("aria-expanded") === "true", true);

    const more = "#lpTasks [data-act='lt-result-menu'][data-step='work-1']";
    await click(more);
    const menu = await evalPage(() => [...document.querySelectorAll("#menu [role='menuitem']")].map(b => b.textContent.trim()));
    assert.ok(menu.includes("Open Work file") && menu.includes("Refer in reply") && menu.includes("Copy file paths"));
    assert.ok(!menu.includes("Open node details") && !menu.includes("Review with another agent"));
    await assess("action bar keeps Copy, both feedback votes, and More", () => [...document.querySelectorAll("#lpTasks .lt-act-bar button")].map(b => b.dataset.act), ["lt-copy-result","lt-thumb-rate","lt-thumb-rate","lt-result-menu"]);
    await evalPage(() => [...document.querySelectorAll("#menu button")].find(b => b.textContent.trim() === "Open Work file").click());
    await ready("#lightbox .viewer-card");
    await assess("the Work modal contains the full saved report", () => document.querySelector("#lightbox").textContent.includes("The finished result has four visual outputs"), true);
    await press("Escape");
    await assess("closing Work file restores focus to More", () => document.activeElement.dataset.act, "lt-result-menu");
    await click(more);
    await evalPage(() => {
      Object.defineProperty(navigator.clipboard, "writeText", { configurable:true, value:async text => { window.copiedFixturePaths = text; } });
      const p = project(), l = lineById(p, S.route.line);
      const anchor = document.querySelector("#lpTasks [data-act='lt-result-menu']");
      window.originalFixtureAnchor = anchor;
      const running = l.stations.find(x => x.id === "work-2");
      running.startedAt -= 3000;
      paintLineLifecycle(p, l);
      window.fixtureAnchorSurvived = anchor.isConnected;
      anchor.replaceWith(anchor.cloneNode(true));
      [...document.querySelectorAll("#menu button")].find(b => b.textContent.trim() === "Copy file paths").click();
    });
    const copied = await evalPage(() => ({
      paths:window.copiedFixturePaths,
      surviving:window.fixtureAnchorSurvived,
      toast:document.querySelector("#toast").textContent,
      above:document.querySelector("#toast").getBoundingClientRect().bottom <= document.querySelector(".lp-dock").getBoundingClientRect().top,
    }));
    assert.ok(copied.surviving && copied.above);
    assert.match(copied.paths, /works\/line-detail-browser\/work-1\.md/);
    assert.match(copied.paths, /lines\/line-detail-browser\.md/);
    assert.match(copied.toast, /Copied the Work and Line file paths/);
    console.log(`ok Copy file paths survives repaint and anchor replacement, then confirms above composer ${JSON.stringify(copied)}`);
    checks++;
    await click(more);
    await evalPage(() => [...document.querySelectorAll("#menu button")].find(b => b.textContent.trim() === "Refer in reply").click());
    await assess("Refer in reply adds the finished Work to the composer", () => document.querySelector(".lp-dock .cmp-refer .lp-quote")?.dataset.step, "work-1");
    await click('#lpTasks [data-act="lt-thumb-rate"][data-rating="bad"]');
    await ready('#lpTasks .lt-fb-tray');
    await assess("Thumbs Down still opens the feedback tray", () => document.querySelectorAll("#lpTasks .lt-fb-tray .lt-fb-chip").length, 4);

    console.log(`Passed ${checks} live browser checks before Canvas.`);
    // Canvas uses the app's actual iframe and closing protocol.
    const attach = await evalPage(() => {
      const form = document.querySelector(".lp-dock .composer");
      const file = project().files.find(f => f.path.endsWith("/ask-image.png"));
      const c = comp(form.dataset.comp);
      c.files.push({ id:"canvas-fixture", name:"Ask image", type:"image/png", path:file.path, url:assetUrl(project(), file.path), projectId:project().id });
      syncComposer(form);
      return !!form.querySelector('[data-act="cmp-edit-draw"]');
    });
    assert.equal(attach, true);
    await click("#lt-task-ask-1 .lt-res-head");
    await ready("#lpPanel #lppScroll");
    await evalPage(() => {
      const list = document.querySelector("#lpList");
      list.style.maxHeight = "74px";
    });
    const snapshot = () => {
      const panel = document.querySelector("#lppScroll"), list = document.querySelector("#lpList");
      const main = document.querySelector("#lpScroll");
      main.scrollTop = 100;
      if (panel) panel.scrollTop = 170;
      list.scrollTop = 60;
      window.fixtureLine = document.querySelector("#linePage");
      return [main.scrollTop, panel?.scrollTop ?? null, list.scrollTop];
    };
    const returnState = () => ({
      same:window.fixtureLine === document.querySelector("#linePage"),
      offsets:["#lpScroll", "#lppScroll", "#lpList"].map(sel => document.querySelector(sel)?.scrollTop ?? null),
      active:PenEchoCanvasShell.active,
    });
    const enterCanvas = async selector => value((await inspect([{ op:"eval", expression:`(() => {
      const offsets = (${snapshot})();
      document.querySelector(${JSON.stringify(selector)}).click();
      return offsets;
    })()` }])).steps[0]);
    const before = await enterCanvas(".lp-dock [data-act='cmp-edit-draw']");
    assert.ok(before.every(top => top > 0), `exercise all three scroll positions: ${JSON.stringify(before)}`);
    await ready("body.canvas-open #canvasStage iframe");
    await assess("Canvas Done uses the real app return control", async () => {
      for (let i = 0; i < 60; i++) {
        const frame = document.querySelector("#canvasStage iframe");
        const done = frame?.contentDocument?.querySelector('[data-project-lines-link][aria-label="Done"]:not([hidden])');
        if (done) { done.click(); return true; }
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      return false;
    }, true);
    await ready("body:not(.canvas-open) #linePage");
    await inspect([{ op:"wait", ms:850 }]);
    await assess("composer attachment Canvas Done restores the same Line at all three offsets", returnState, { same:true, offsets:before, active:false });

    const askBefore = await enterCanvas("#lt-task-ask-1 [data-act='draw-picture']");
    await ready("body.canvas-open #canvasStage iframe");
    await evalPage(() => history.back());
    await ready("body:not(.canvas-open) #linePage");
    await inspect([{ op:"wait", ms:850 }]);
    await assess("Ask picture Edit on canvas returns to the same Line and offsets", returnState, { same:true, offsets:askBefore, active:false });
    console.log(`Passed ${checks} live browser checks.`);
  } finally {
    if (session) await browser({ action:"close", sessionId:session }).catch(() => {});
    s.runs.delete(runKey);
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    s.close?.();
    fs.rmSync(temp, { recursive:true, force:true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
