"use strict";
// The browser an Orchestrator works in, handed over with the job.
const F = require("../../projects/format.js");
const { failure, clip } = require("../../projects/store.js");

function addBrowser(orch) {
  // ---------- Orchestrator Lines ----------
  // An orchestrator is a Line of its own, marked so: its Ask is the person's job, word for word, and its agent gets the brief below.
  function summarizeAttachedBrowser(win) {
    if (!win) return "";
    const url = String(win.url || "").trim();
    const title = String(win.title || "").trim();
    const tabCount = Array.isArray(win.tabs) ? win.tabs.length : 1;
    const parts = [];
    if (url && url !== "about:blank") {
      parts.push(title && title !== url && title !== "New Tab" ? `${clip(title, 80)} (${clip(url, 300)})` : clip(url, 300));
    } else {
      parts.push("blank tab");
    }
    if (tabCount > 1) parts.push(`${tabCount} tabs`);
    if (win.incognito) parts.push("incognito");
    return parts.join(" · ");
  }
  async function ensureOrchestratorBrowserReady(project, browserSource = `${project.id}/orchestrator`) {
    const ws = typeof orch.getBrowserWorkspace === "function" ? orch.getBrowserWorkspace() : null;
    if (!ws || !project?.id) {
      throw failure("BROWSER_ATTACH_FAILED", "Could not attach the embedded browser because PenEcho's desktop browser is unavailable.", 503);
    }
    let state;
    try {
      state = await ws.dispatch({ action:"windows" }, { fromUi:true });
    } catch (error) {
      throw failure("BROWSER_ATTACH_FAILED", error?.message || "Could not reach PenEcho's embedded browser.", error?.status || 503);
    }
    const ready = Array.isArray(state?.windows) && state.windows.some(w => w?.conversationId === browserSource);
    if (!ready) {
      throw failure("BROWSER_ATTACH_FAILED", "Could not attach the embedded browser because it is no longer open. Open the browser again and retry.", 409);
    }
  }
  async function transferOrchestratorBrowser(project, slug, browserSource = `${project.id}/orchestrator`) {
    const ws = typeof orch.getBrowserWorkspace === "function" ? orch.getBrowserWorkspace() : null;
    if (!ws || !project?.id || !slug) {
      throw failure("BROWSER_ATTACH_FAILED", "Could not attach the embedded browser because PenEcho's desktop browser is unavailable.", 503);
    }
    let res;
    try {
      res = await ws.dispatch({
        action:"transfer",
        fromConversationId:browserSource,
        toConversationId:`${project.id}/${slug}`,
      }, { fromUi:true });
    } catch (error) {
      throw failure("BROWSER_ATTACH_FAILED", error?.message || "Could not transfer the embedded browser to the new Task.", error?.status || 503);
    }
    if (!res?.transferred) {
      throw failure("BROWSER_ATTACH_FAILED", "Could not attach the embedded browser because it is no longer open. Open the browser again and retry.", 409);
    }
    const summary = summarizeAttachedBrowser(res.window);
    if (summary) {
      try {
        orch.service.writeDoc(project, slug, F.setFront(orch.service.readDoc(project, slug), { "attached browser":summary }));
      } catch { /* Non-fatal if frontmatter write fails. */ }
    }
    return { transferred:true, window:res.window || null, summary };
  }
  const starts = new Map(), priceStarts = new Map();
  const QUICK_START_BROWSER = "quick-lines/__new-line__";
  Object.assign(orch, { ensureOrchestratorBrowserReady, transferOrchestratorBrowser, starts, priceStarts, QUICK_START_BROWSER });
}

module.exports = { addBrowser };
