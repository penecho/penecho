"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadConfirmDeleteNode({ hosted = false } = {}) {
  const src = require("../helpers/source.js").source("apps/web/lines/line.js");
  const start = src.indexOf("const removedWord =");
  assert.ok(start >= 0, "missing removedWord in line.js");
  const end = src.indexOf("\nfunction restoreYours", start);
  assert.ok(end > start, "missing restoreYours after confirmDeleteNode");
  const code = src.slice(start, end);

  const dialogs = [];
  const makeDialog = () => {
    const listeners = {};
    const form = { onsubmit: null };
    const cancelBtn = { onclick: null, focused: false, focus() { this.focused = true; } };
    const submitBtn = { disabled: false, textContent: "Delete", attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; } };
    const errorEl = { hidden: true, textContent: "" };
    let html = "";
    const dialog = {
      className: "",
      attrs: {},
      open: false,
      removed: false,
      setAttribute(k, v) { this.attrs[k] = v; },
      addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
      showModal() { this.open = true; },
      close() {
        this.open = false;
        for (const fn of listeners.close || []) fn();
      },
      remove() { this.removed = true; },
      get innerHTML() { return html; },
      set innerHTML(v) {
        html = String(v);
        errorEl.hidden = true;
        errorEl.textContent = "";
        submitBtn.disabled = false;
        submitBtn.textContent = /Yes, delete/.test(html) ? "Yes, delete" : "Delete";
        submitBtn.attrs = {};
        cancelBtn.focused = false;
      },
      _parts: { form, cancelBtn, submitBtn, errorEl },
    };
    return dialog;
  };

  const ctx = {
    HOSTED: hosted,
    esc: s => String(s ?? ""),
    isWork: s => s.kind === "work",
    stepLabel: s => s.label || "Work 1",
    askOnly: s => String(s || ""),
    threadStations: l => l.stations || [],
    isOrchReview: () => false,
    document: {
      createElement(tag) {
        assert.equal(tag, "dialog");
        return makeDialog();
      },
      body: {
        append(el) { dialogs.push(el); },
      },
    },
    $(sel, root) {
      if (sel === "[data-cancel]") return root._parts.cancelBtn;
      if (sel === "form") return root._parts.form;
      if (sel === 'button[type="submit"]') return root._parts.submitBtn;
      if (sel === ".command-error") return root.innerHTML.includes("command-error") ? root._parts.errorEl : null;
      return null;
    },
  };
  vm.runInNewContext(`${code}\nthis.confirmDeleteNode = confirmDeleteNode;`, ctx);
  return { confirmDeleteNode: ctx.confirmDeleteNode, dialogs };
}

test("deleting an unsent draft prompts only once and deletes on first submit", async () => {
  const { confirmDeleteNode, dialogs } = loadConfirmDeleteNode();
  const s = { id: "ask-2", kind: "ask", unsent: true, when: "2026-12-09 14:35", text: "Draft ask to delete" };
  const l = { stations: [{ id: "ask-1", kind: "ask", unsent: false }, s] };
  const runs = [];
  confirmDeleteNode(l, s, null, async seen => { runs.push(seen); });

  assert.equal(dialogs.length, 1);
  const dialog = dialogs[0];
  assert.equal(dialog.open, true);
  assert.match(dialog.innerHTML, /Delete Ask\?/);
  assert.match(dialog.innerHTML, /Draft ask to delete/);
  assert.match(dialog.innerHTML, /It can’t be brought back\./);
  assert.doesNotMatch(dialog.innerHTML, /Are you sure\?/);
  assert.equal(dialog._parts.cancelBtn.focused, true);

  let prevented = false;
  await dialog._parts.form.onsubmit({ preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].kind, "ask");
  assert.equal(dialog.open, false);
  assert.equal(dialog.removed, true);
});

test("deleting an unsent draft shows errors inline in the single prompt if delete fails", async () => {
  const { confirmDeleteNode, dialogs } = loadConfirmDeleteNode();
  const s = { id: "ask-1", kind: "ask", unsent: true, when: "2026-12-09 14:35", text: "Only draft" };
  const l = { stations: [s], noBranch: true };
  confirmDeleteNode(l, s, null, async () => { throw new Error("Server busy"); });

  const dialog = dialogs[0];
  assert.match(dialog.innerHTML, /Nothing else is on the Task, so the Task goes too\./);

  await dialog._parts.form.onsubmit({ preventDefault() {} });
  assert.equal(dialog.open, true);
  assert.equal(dialog._parts.errorEl.hidden, false);
  assert.equal(dialog._parts.errorEl.textContent, "Server busy");
  assert.equal(dialog._parts.submitBtn.disabled, false);
  assert.equal(dialog._parts.submitBtn.textContent, "Delete");
  assert.equal(dialog._parts.submitBtn.attrs["aria-busy"], undefined);
});

test("confirmDeleteNode shows Deleting… while in flight", async () => {
  const { confirmDeleteNode, dialogs } = loadConfirmDeleteNode();
  const s = { id: "ask-1", kind: "ask", unsent: true, when: "2026-12-09 14:35", text: "Only draft" };
  const l = { stations: [s], noBranch: true };
  let finish;
  confirmDeleteNode(l, s, null, () => new Promise(resolve => { finish = resolve; }));

  const dialog = dialogs[0];
  const pending = dialog._parts.form.onsubmit({ preventDefault() {} });
  assert.equal(dialog._parts.submitBtn.disabled, true);
  assert.equal(dialog._parts.submitBtn.textContent, "Deleting…");
  assert.equal(dialog._parts.submitBtn.attrs["aria-busy"], "true");
  finish();
  await pending;
  assert.equal(dialog.open, false);
});

test("server drop-unsent reports lineDeleted accurately", async t => {
  const os = require("node:os");
  const { Service } = require("../../modules/lines/service.js");
  const F = require("../../modules/projects/format.js");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "drop-unsent-flag-"));
  const service = new Service({ directory: path.join(root, "state"), autoWatch: false });
  const project = service.store.create({ name: "Drafts", docsPath: path.join(root, "docs") });
  project.follow = false;
  service.store.save();
  t.after(() => { service.close(); fs.rmSync(root, { recursive: true, force: true }); });

  service.writeDoc(project, "multi", F.initialLine({
    title: "Multi",
    status: "done",
    steps: [F.askStep({ words: "First" }), { ...F.workStep({ who: "codex" }), done: true, out: "Done" }, F.askStep({ words: "Draft", via: F.NOT_SENT })],
  }));
  service.writeDoc(project, "solo", F.initialLine({
    title: "Solo",
    status: "waiting",
    why: F.NOT_SENT,
    steps: [F.askStep({ words: "Only draft", via: F.NOT_SENT })],
  }));
  service.sync(project);

  const r1 = await service.act(project, "multi", "drop-unsent", { step: "ask-2" });
  assert.deepEqual(r1, { ok: true, lineDeleted: false });

  const r2 = await service.act(project, "solo", "drop-unsent", { step: "ask-1" });
  assert.deepEqual(r2, { ok: true, lineDeleted: true });
});

test("deleting a sent node still prompts twice before deleting", async () => {
  const { confirmDeleteNode, dialogs } = loadConfirmDeleteNode();
  const s = { id: "ask-1", kind: "ask", unsent: false, when: "2026-12-09 14:35", text: "Sent ask" };
  const l = { stations: [s] };
  const runs = [];
  confirmDeleteNode(l, s, null, async seen => { runs.push(seen); });

  const dialog = dialogs[0];
  assert.match(dialog.innerHTML, /Delete Ask\?/);
  assert.doesNotMatch(dialog.innerHTML, /Are you sure\?/);

  await dialog._parts.form.onsubmit({ preventDefault() {} });
  assert.equal(runs.length, 0, "first submit only advances to confirmation");
  assert.equal(dialog.open, true);
  assert.match(dialog.innerHTML, /Are you sure\?/);
  assert.match(dialog.innerHTML, /Yes, delete/);

  await dialog._parts.form.onsubmit({ preventDefault() {} });
  assert.equal(runs.length, 1, "second submit executes delete");
  assert.equal(dialog.open, false);
  assert.equal(dialog.removed, true);
});
