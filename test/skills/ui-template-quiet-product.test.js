"use strict";
require("../helpers/safety.js");

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

const UI_TEMPLATES_MOD = require("../../modules/design/ui-templates.js");
const { suggestTemplates } = require("../../modules/design/template-match.js");

const ROOT = path.resolve(__dirname, "../..");

test("Quiet Product UI template is registered as the last default template with matching palettes, assets, and anti-slop rules", () => {
  const { UI_TEMPLATES, templateById, defaultPalette, paletteById, templateFile, rulesText } = UI_TEMPLATES_MOD;

  const tpl = templateById("quiet-product");
  assert.ok(tpl, "quiet-product exists in UI_TEMPLATES");
  assert.equal(tpl.label, "Quiet Product");
  assert.equal(UI_TEMPLATES.at(-1)?.id, "quiet-product", "quiet-product is the last default template in the gallery");
  assert.equal(templateById("penecho-design"), null, "penecho-design is no longer a default template");

  assert.equal(defaultPalette("quiet-product")?.id, "paper-teal");
  const expectedPalettes = ["paper-teal", "slate-indigo", "oat-sienna", "graphite-sage"];
  assert.deepEqual(tpl.palettes.map(p => p.id), expectedPalettes);
  for (const pid of expectedPalettes) {
    assert.ok(paletteById("quiet-product", pid), `palette ${pid} resolves`);
  }

  const htmlPath = templateFile("quiet-product");
  assert.ok(htmlPath && fs.existsSync(htmlPath), "quiet-product.html exists");
  const jpgPath = path.join(ROOT, "public/lines/ui-templates/quiet-product.jpg");
  assert.ok(fs.existsSync(jpgPath) && fs.statSync(jpgPath).size > 5000, "quiet-product.jpg thumbnail exists");

  const html = fs.readFileSync(htmlPath, "utf8");
  assert.match(html, /<html lang="en" data-penecho-prototype data-palette="paper-teal">/);
  for (const pid of expectedPalettes) {
    assert.match(html, new RegExp(`html\\[data-palette="${pid}"\\]`));
  }
  assert.doesNotMatch(html, /https?:\/\//i, "self-contained template makes zero external HTTP requests");
  assert.doesNotMatch(html, /linear-gradient|-webkit-background-clip:\s*text/i, "no gradient background or gradient-clipped text");

  const makeJs = require("../helpers/source.js").source("apps/web/lines/make.js");
  const quietIdx = makeJs.indexOf("id:'quiet-product'");
  assert.ok(quietIdx > 0, "make.js registers quiet-product");
  assert.equal(makeJs.indexOf("id:'penecho-design'"), -1, "make.js no longer registers penecho-design");

  const i18nJs = require("../helpers/source.js").source("apps/web/lines/make/names-zh.js");
  assert.match(i18nJs, /'Quiet Product':\s*'素雅产品页'/);

  const rules = rulesText();
  assert.match(rules, /### Quiet Product \(`quiet-product`\)/);
});

test("Template matcher routes English and Chinese anti-slop / quiet product asks to quiet-product", () => {
  const enPicks = suggestTemplates("ui", "Design a grounded SaaS landing page with no AI slop for a small team decision log");
  assert.equal(enPicks[0]?.id, "quiet-product");

  const zhPicks = suggestTemplates("ui", "帮我设计一个去 AI 味、反平均的小团队工具素雅产品页");
  assert.equal(zhPicks[0]?.id, "quiet-product");
});

test("Quiet Product enforces locked 4-step CSS type scale, CJK stack, zero gradients/left-bars, honest metrics, and group ARIA", () => {
  const htmlPath = UI_TEMPLATES_MOD.templateFile("quiet-product");
  const html = fs.readFileSync(htmlPath, "utf8");
  const styleMatch = html.match(/<style>([\s\S]*?)<\/style>/i);
  assert.ok(styleMatch, "stylesheet exists");
  const css = styleMatch[1];

  // 1. :root 4-step CSS custom properties + 30px narrow mobile override
  assert.match(css, /:root\s*\{[^}]*--type-meta\s*:\s*13px\b/);
  assert.match(css, /:root\s*\{[^}]*--type-body\s*:\s*15px\b/);
  assert.match(css, /:root\s*\{[^}]*--type-heading\s*:\s*18px\b/);
  assert.match(css, /:root\s*\{[^}]*--type-display\s*:\s*36px\b/);
  assert.match(css, /@media\s*\(max-width\s*:\s*600px\)\s*\{[^}]*:root\s*\{[^}]*--type-display\s*:\s*30px\b/);

  // Every font-size declaration in the stylesheet uses one of the 4 --type-* tokens
  const fontSizeDecls = [...css.matchAll(/font-size\s*:\s*([^;}\n]+)/gi)].map(m => m[1].trim());
  assert.ok(fontSizeDecls.length >= 20, "stylesheet declares component font sizes");
  for (const val of fontSizeDecls) {
    assert.match(val, /^var\(--type-(meta|body|heading|display)\)$/, `unexpected ad-hoc font-size: ${val}`);
  }

  // Strictly 400-600 weights, zero decorative gradients, zero left accent bars (PE-1984)
  assert.doesNotMatch(css, /font-weight\s*:\s*(?:[789]\d\d|bold)\b/i, "weights stay within 400-600");
  assert.doesNotMatch(html, /(?:linear|radial|conic)-gradient\(|-webkit-background-clip:\s*text/i, "zero decorative CSS gradients");
  assert.doesNotMatch(css, /\bborder-left\s*:/i, "zero decorative left vertical accent bars (PE-1984)");
  assert.doesNotMatch(css, /\btext-decoration\s*:\s*underline/i, "zero underline button styling (PE-1984)");

  // CJK stack and upright CJK enforcement
  assert.match(css, /"Noto Sans SC"[^;]*"Noto Sans CJK SC"|"Noto Sans CJK SC"[^;]*"Noto Sans SC"/);
  assert.match(css, /:lang\(zh\)\s*,\s*:lang\(ja\)\s*,\s*:lang\(ko\)\s*\{\s*font-style\s*:\s*normal\s*;?\s*\}/);

  // Header comment item 6 & ui-templates.js tokens consistency
  const headerComment = html.match(/<!--([\s\S]*?)-->/g)?.[1] || "";
  assert.match(headerComment, /13px.*15px.*18px.*36px.*30px|13\/15\/18\/36px.*30px/s, "HTML comment documents 13/15/18/36px and 30px narrow display");
  const tpl = UI_TEMPLATES_MOD.templateById("quiet-product");
  assert.match(tpl.tokens, /13\/15\/18\/36px.*30px/);

  // Zero hardcoded unverified telemetry/claims; sample workspace disclosure present
  const bodyAndScript = html.replace(/<style>[\s\S]*?<\/style>/i, "");
  for (const banned of [/\b142\b/, /\b586\b/, /\+24 vs last week/, /\b68%/, /\$6 per active member/, /38 ms local search/, /Compare 7-day \/ 30-day usage/]) {
    assert.doesNotMatch(bodyAndScript, banned, `must remove unverified claim/string: ${banned}`);
  }
  assert.match(html, /Sample workspace data/i, "discloses illustrative records as sample workspace data");

  // #previewList group ARIA & aria-pressed semantics
  assert.match(html, /<div[^>]*id="previewList"[^>]*role="group"[^>]*aria-label="Decision records"/);
  assert.doesNotMatch(html, /role="listbox"|role="option"|aria-selected/);
  assert.match(css, /\.p-row\[aria-pressed="true"\]/);

  // Required interactive hooks
  for (const id of ["heroReviewBtn", "heroMdToggle", "mdExportPreview", "overviewTotalCount", "kpiTotal"]) {
    assert.match(html, new RegExp(`id="${id}"`), `missing required #${id}`);
  }
});

test("Quiet Product interactive script syncs counts, pending CTA, preview focus & aria-pressed, and live .md export", async () => {
  const html = fs.readFileSync(UI_TEMPLATES_MOD.templateFile("quiet-product"), "utf8");
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/i);
  assert.ok(scriptMatch, "inline script exists");

  const { document, window } = parseHTML(html);

  // Track activeElement & focus() across DOM mutations in linkedom
  let activeEl = document.body;
  let elProto = Object.getPrototypeOf(document.createElement("div"));
  while (elProto && elProto.constructor?.name !== "Element") elProto = Object.getPrototypeOf(elProto);
  assert.ok(elProto, "Element prototype found");
  elProto.focus = function focus() { activeEl = this; };
  Object.defineProperty(document, "activeElement", {
    configurable: true,
    get() { return activeEl && activeEl.isConnected ? activeEl : document.body; },
  });

  let copiedText = "";
  const ctx = vm.createContext({
    document,
    window,
    navigator: { clipboard: { writeText: async t => { copiedText = String(t); } } },
    setTimeout,
    clearTimeout,
    Date,
    console,
  });
  vm.runInContext(scriptMatch[1], ctx);

  const $ = id => document.getElementById(id);
  const click = el => el.dispatchEvent(new window.Event("click", { bubbles: true }));

  // Initial synchronized state (3 pending, 4 confirmed, 7 total)
  assert.equal($("heroReviewBtn").textContent.trim(), "Review 3 pending decisions");
  assert.equal($("navPendingCount").textContent.trim(), "3");
  assert.equal($("wsPendingHeadline").textContent.trim(), "3");
  assert.equal($("wsHeading").textContent.trim(), "3 decisions awaiting confirmation");
  assert.equal($("kpiPending").textContent.trim(), "3");
  assert.equal($("kpiConfirmed").textContent.trim(), "4");
  assert.equal($("kpiTotal").textContent.trim(), "7");
  assert.equal($("overviewTotalCount").textContent.trim(), "7");
  assert.match($("kpiOutcomePct").textContent, /100%/);
  assert.match($("queryLog").textContent, /Stripe payout reconciliation cutoff/);

  // #previewList ARIA & focus preservation when picking a row
  const row1 = $("previewList").querySelector('[data-pick="d1"]');
  const row2 = $("previewList").querySelector('[data-pick="d2"]');
  assert.equal(row1.getAttribute("aria-pressed"), "true");
  assert.equal(row2.getAttribute("aria-pressed"), "false");
  assert.equal(row1.getAttribute("role"), null);
  assert.equal(row1.getAttribute("aria-selected"), null);

  row2.focus();
  click(row2);
  assert.equal(document.activeElement.dataset.pick, "d2", "selecting a preview row preserves keyboard focus");
  assert.equal($("previewList").querySelector('[data-pick="d2"]').getAttribute("aria-pressed"), "true");
  assert.equal($("previewList").querySelector('[data-pick="d1"]').getAttribute("aria-pressed"), "false");
  assert.match($("previewOutcome").textContent, /Tomasz K\./);

  // Inspect plain .md toggle & live sync
  assert.equal($("mdExportPreview").hidden, true);
  assert.equal($("heroMdToggle").getAttribute("aria-expanded"), "false");
  click($("heroMdToggle"));
  assert.equal($("mdExportPreview").hidden, false);
  assert.equal($("heroMdToggle").getAttribute("aria-expanded"), "true");
  assert.match($("mdExportCode").textContent, /Webhook retry backoff contract/);
  assert.match($("mdExportCode").textContent, /status:\s*pending/);

  // Selecting another row updates open .md preview live
  click($("previewList").querySelector('[data-pick="d1"]'));
  assert.match($("mdExportCode").textContent, /Q4 checkout cutover checklist/);
  click($("mdCopyBtn"));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(copiedText, $("mdExportCode").textContent);
  assert.equal($("mdCopyBtn").textContent.trim(), "Copied");
  assert.equal($("mdCopyStatus").hidden, true);
  click($("mdCloseBtn"));
  assert.equal($("mdExportPreview").hidden, true);
  assert.equal($("heroMdToggle").getAttribute("aria-expanded"), "false");
  assert.equal(document.activeElement.id, "heroMdToggle");

  // Search for a non-matching term in Workspace, return to Overview, then click #heroReviewBtn -> search clears and pending items show
  click(document.querySelector('[data-nav="workspace"]'));
  $("queueSearch").value = "zzzzzz";
  $("queueSearch").dispatchEvent(new window.Event("input", { bubbles: true }));
  assert.equal($("queueList").querySelectorAll(".q-item").length, 0);
  assert.equal($("emptyState").hidden, false);
  click(document.querySelector('[data-nav="overview"]'));

  // Hero primary CTA jumps to Workspace filtered to pending and clears stale search
  click($("heroReviewBtn"));
  assert.equal($("pageOverview").hidden, true);
  assert.equal($("pageWorkspace").hidden, false);
  assert.equal($("queueSearch").value, "");
  assert.equal($("emptyState").hidden, true);
  assert.equal($("tabPending").getAttribute("aria-pressed"), "true");
  assert.equal($("tabAll").getAttribute("aria-pressed"), "false");
  assert.equal($("queueList").querySelectorAll(".q-item").length, 3);

  // Confirming records updates all counts & grammar together (3 -> 2 -> 1 -> 0)
  click($("queueList").querySelector('[data-toggle-id="d1"]'));
  assert.equal($("heroReviewBtn").textContent.trim(), "Review 2 pending decisions");
  assert.equal($("navPendingCount").textContent.trim(), "2");
  assert.equal($("wsPendingHeadline").textContent.trim(), "2");
  assert.equal($("kpiPending").textContent.trim(), "2");
  assert.equal($("kpiConfirmed").textContent.trim(), "5");
  assert.equal($("kpiTotal").textContent.trim(), "7");
  assert.equal($("overviewTotalCount").textContent.trim(), "7");
  assert.match($("queryLog").textContent, /Q4 checkout cutover checklist/);
  assert.match($("mdExportCode").textContent, /status:\s*confirmed/);

  click($("queueList").querySelector('[data-toggle-id="d2"]'));
  assert.equal($("heroReviewBtn").textContent.trim(), "Review 1 pending decision");
  assert.equal($("wsHeading").textContent.trim(), "1 decision awaiting confirmation");

  click($("queueList").querySelector('[data-toggle-id="d3"]'));
  assert.equal($("heroReviewBtn").textContent.trim(), "Browse 7 confirmed decisions");
  assert.equal($("wsHeading").textContent.trim(), "0 decisions awaiting confirmation");
  assert.equal($("kpiPending").textContent.trim(), "0");
  assert.equal($("kpiConfirmed").textContent.trim(), "7");

  // Clicking hero CTA at 0 pending opens Workspace on All
  click($("heroReviewBtn"));
  assert.equal($("tabAll").getAttribute("aria-pressed"), "true");
  assert.equal($("queueList").querySelectorAll(".q-item").length, 7);

  // Undo restores pending=1
  click($("toastUndo"));
  assert.equal($("heroReviewBtn").textContent.trim(), "Review 1 pending decision");
  assert.equal($("kpiPending").textContent.trim(), "1");
  assert.equal($("kpiConfirmed").textContent.trim(), "6");
  assert.equal($("kpiTotal").textContent.trim(), "7");

  // Adding a new record updates pending, total, hero CTA, nav badge, and overview count
  $("decTitle").value = "Publish offline export checklist";
  $("decOutcome").value = "Include frontmatter metadata in every plain Markdown export.";
  $("composerForm").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  assert.equal($("heroReviewBtn").textContent.trim(), "Review 2 pending decisions");
  assert.equal($("navPendingCount").textContent.trim(), "2");
  assert.equal($("wsPendingHeadline").textContent.trim(), "2");
  assert.equal($("kpiPending").textContent.trim(), "2");
  assert.equal($("kpiConfirmed").textContent.trim(), "6");
  assert.equal($("kpiTotal").textContent.trim(), "8");
  assert.equal($("overviewTotalCount").textContent.trim(), "8");
});

test("Quiet Product Markdown copy never falsely reports Copied on clipboard rejection or absence and offers manual-copy fallback", async () => {
  const html = fs.readFileSync(UI_TEMPLATES_MOD.templateFile("quiet-product"), "utf8");
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/i);
  assert.ok(scriptMatch, "inline script exists");

  for (const mode of ["rejected", "unavailable"]) {
    const { document, window } = parseHTML(html);
    let activeEl = document.body;
    let selectedNode = null;
    let elProto = Object.getPrototypeOf(document.createElement("div"));
    while (elProto && elProto.constructor?.name !== "Element") elProto = Object.getPrototypeOf(elProto);
    elProto.focus = function focus() { activeEl = this; };
    Object.defineProperty(document, "activeElement", {
      configurable: true,
      get() { return activeEl && activeEl.isConnected ? activeEl : document.body; },
    });
    document.createRange = () => ({
      node: null,
      selectNodeContents(node) { this.node = node; },
    });
    window.getSelection = () => ({
      removeAllRanges() { selectedNode = null; },
      addRange(range) { selectedNode = range.node; },
    });

    const ctx = vm.createContext({
      document,
      window,
      navigator: mode === "rejected"
        ? { clipboard: { writeText: () => Promise.reject(new Error("Clipboard denied")) } }
        : {},
      setTimeout,
      clearTimeout,
      Date,
      console,
    });
    vm.runInContext(scriptMatch[1], ctx);

    const $ = id => document.getElementById(id);
    const click = el => el.dispatchEvent(new window.Event("click", { bubbles: true }));

    click($("heroMdToggle"));
    assert.equal($("mdExportPreview").hidden, false);
    assert.equal($("mdCopyStatus").hidden, true);

    click($("mdCopyBtn"));
    await new Promise(resolve => setImmediate(resolve));

    assert.notEqual($("mdCopyBtn").textContent.trim(), "Copied", `${mode}: must not falsely display Copied`);
    assert.equal($("mdCopyBtn").textContent.trim(), "Copy manually", `${mode}: button indicates manual copy`);
    assert.equal($("mdCopyStatus").hidden, false, `${mode}: manual-copy guidance is shown`);
    assert.match($("mdCopyStatus").textContent, /Ctrl\/Cmd\+C/i, `${mode}: guidance mentions manual shortcut`);
    assert.equal(selectedNode, $("mdExportCode"), `${mode}: selects #mdExportCode contents for manual copy`);
    assert.equal(document.activeElement.id, "mdExportCode", `${mode}: focuses #mdExportCode`);

    // Switching preview rows resets copy status cleanly
    click($("previewList").querySelector('[data-pick="d2"]'));
    assert.equal($("mdCopyBtn").textContent.trim(), "Copy .md");
    assert.equal($("mdCopyStatus").hidden, true);
    assert.equal($("mdCopyStatus").textContent, "");
  }
});
