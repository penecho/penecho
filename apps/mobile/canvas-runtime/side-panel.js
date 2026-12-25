// Clean iPad Canvas top bar AI controls, iPadOS 16 popover fix, and the right sidebar ("Notes & AI" + "Pages").
import { bearer, cloudJson, guestStatus } from "../shared/cloud.js";
// A guest iPad gets GUEST_DAILY_LIMIT free Canvas AI requests a day, within GUEST_FREE_LIMIT in total.
import { GUEST_DAILY_LIMIT, GUEST_FREE_LIMIT } from "../shared/config.js";
const LIMIT_CODES = new Set(["guest_limit", "app_guest_daily_limit", "app_guest_trial_used"]);

// The tool rail sits on the left: its popovers open to its right, level with the tool that opened them.
function placeBesideRail(pop, trigger) {
  if (!pop || !trigger || pop.hidden) return;
  const rail = trigger.closest(".primary-tools")?.getBoundingClientRect();
  const at = trigger.getBoundingClientRect();
  if (!rail || !at.height) return;
  const height = pop.offsetHeight || 0, top = Math.max(56, Math.min(innerHeight - height - 12, at.top + at.height / 2 - height / 2));
  pop.style.setProperty("left", `${Math.round(rail.right + 10)}px`, "important");
  pop.style.setProperty("top", `${Math.round(top)}px`, "important");
  pop.style.setProperty("bottom", "auto", "important");
  pop.style.setProperty("right", "auto", "important");
  pop.style.setProperty("transform", "none", "important");
}

function wireRailPopovers() {
  const pairs = [
    ["#eraserToolMenu", "#eraserToolBtn"],
    ["#inkColorPopover", '[data-color-control="ink"] .color-orb-trigger'],
  ];
  const placeAll = () => {
    for (const [popSel, triggerSel] of pairs) placeBesideRail(document.querySelector(popSel), document.querySelector(triggerSel));
    const size = document.querySelector("#penSizePopover");
    if (size?.classList.contains("ipad-open")) placeBesideRail(size, document.querySelector("#penSizeTrigger"));
  };
  const observer = new MutationObserver(() => requestAnimationFrame(placeAll));
  for (const [popSel] of pairs) {
    const pop = document.querySelector(popSel);
    if (pop) observer.observe(pop, { attributes:true, attributeFilter:["hidden", "style", "class"] });
  }
  addEventListener("resize", () => requestAnimationFrame(placeAll));
  return placeAll;
}

function guestNumbers(status) {
  const total = Number(status?.total) || GUEST_FREE_LIMIT;
  const remaining = Number.isFinite(status?.remaining) ? status.remaining : null;
  const todayLimit = Number(status?.todayLimit) || GUEST_DAILY_LIMIT;
  const today = Number.isFinite(status?.todayRemaining) ? status.todayRemaining : null;
  const now = remaining === null ? today : today === null ? Math.min(remaining, todayLimit) : Math.min(remaining, today);
  return { total, remaining, todayLimit, today, now };
}
import { fs } from "../shared/fs.js";
import {
  appendLocalStation,
  findLocalLineForCanvas,
  listLocalLines,
  readLocalLine,
  titleFromText,
} from "../shared/local-lines.js";
import { canvasTitle } from "./context.js";

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, ch => (
    { "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[ch]
  ));
}

function slugify(text, fallback = "page") {
  const s = String(text || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 56).replace(/-+$/, "");
  return s || fallback;
}

function shortTime(iso) {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return String(iso).slice(0, 16);
  const d = new Date(ms);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? d.toLocaleTimeString([], { hour:"2-digit", minute:"2-digit" })
    : d.toLocaleDateString([], { month:"short", day:"numeric" });
}

function renderMarkdown(raw) {
  const text = String(raw || "").replace(/\r\n?/g, "\n").trim();
  if (!text) return "";
  const blocks = [];
  const lines = text.split("\n");
  let i = 0;
  const inline = str => esc(str)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>");
  while (i < lines.length) {
    const line = lines[i];
    if (/^```/.test(line.trim())) {
      const code = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i].trim())) { code.push(lines[i]); i += 1; }
      if (i < lines.length) i += 1;
      blocks.push(`<pre><code>${esc(code.join("\n"))}</code></pre>`);
      continue;
    }
    const h = /^(#{1,3})\s+(.+)$/.exec(line);
    if (h) {
      const level = h[1].length;
      blocks.push(`<h${level}>${inline(h[2].trim())}</h${level}>`);
      i += 1;
      continue;
    }
    if (/^\s*[-*]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(`<li>${inline(lines[i].replace(/^\s*[-*]\s+/, ""))}</li>`);
        i += 1;
      }
      blocks.push(`<ul>${items.join("")}</ul>`);
      continue;
    }
    if (/^\s*\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(`<li>${inline(lines[i].replace(/^\s*\d+\.\s+/, ""))}</li>`);
        i += 1;
      }
      blocks.push(`<ol>${items.join("")}</ol>`);
      continue;
    }
    if (!line.trim()) { i += 1; continue; }
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,3}\s+|```|\s*[-*]\s+|\s*\d+\.\s+)/.test(lines[i])) {
      para.push(inline(lines[i]));
      i += 1;
    }
    blocks.push(`<p>${para.join("<br>")}</p>`);
  }
  return blocks.join("");
}

function summarizeAiDetail(detail) {
  const parts = [];
  if (detail?.message && String(detail.message).trim()) parts.push(String(detail.message).trim());
  const cmdTexts = (detail?.commands || [])
    .map(c => String(c?.text || "").trim())
    .filter(Boolean);
  for (const txt of cmdTexts) {
    if (!parts.some(p => p.includes(txt))) parts.push(txt);
  }
  if (parts.length) return parts.join("\n\n");
  if ((detail?.commands || []).length) return "Added response directly onto the Canvas.";
  return "Canvas AI checked the page.";
}

function wirePenSizePopover() {
  const trigger = document.querySelector("#penSizeTrigger");
  const pop = document.querySelector("#penSizePopover");
  if (!trigger || !pop) return;
  // Remove native popover attrs so iPadOS 16.6 and 17+ behave identically.
  trigger.removeAttribute("popovertarget");
  pop.removeAttribute("popover");
  trigger.setAttribute("aria-expanded", "false");
  const setOpen = open => {
    pop.classList.toggle("ipad-open", open);
    trigger.setAttribute("aria-expanded", String(open));
    if (open) placeBesideRail(pop, trigger);
  };
  trigger.addEventListener("click", event => {
    event.stopPropagation();
    setOpen(!pop.classList.contains("ipad-open"));
  });
  document.addEventListener("pointerdown", event => {
    if (!pop.classList.contains("ipad-open")) return;
    if (pop.contains(event.target) || trigger.contains(event.target)) return;
    setOpen(false);
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && pop.classList.contains("ipad-open")) setOpen(false);
  });
}

function currentCanvasTitle(target) {
  return window.PenEchoIPadCanvasBridge?.getTitle?.()
    || (target.path ? canvasTitle(target.path) : "Canvas");
}

function canvasUrlFor(target, nextPath, lineSlug = "") {
  const url = new URL(location.href);
  url.searchParams.delete("new");
  if (target.kind === "library") url.searchParams.set("cloud", nextPath);
  else url.searchParams.set("path", nextPath);
  if (lineSlug) url.searchParams.set("line", lineSlug);
  else url.searchParams.delete("line");
  return url.href;
}

export function mountIPadCanvasUI(target, local) {
  wirePenSizePopover();
  wireRailPopovers();
  const moreBtn = document.querySelector("#canvasMoreBtn");
  if (moreBtn) moreBtn.textContent = "More";

  const topRow = document.querySelector(".topbar > .top-row");
  if (!topRow) return;

  // ---------- Toast ----------
  const toastEl = document.createElement("div");
  toastEl.className = "ipad-toast";
  toastEl.setAttribute("role", "status");
  toastEl.hidden = true;
  document.body.append(toastEl);
  let toastTimer = 0;
  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, 2600);
  }

  // ---------- Top Bar Actions: AI Settings, Run AI, Notes & AI ----------
  const actions = document.createElement("div");
  actions.className = "ipad-topbar-actions";
  actions.innerHTML = `
    <button id="ipadAiTuneBtn" class="ipad-tb-btn ai-tune" type="button" aria-expanded="false" aria-controls="ipadAiPopover" aria-label="AI settings" title="AI settings">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/></svg>
      <span id="ipadQuotaMini" class="ipad-quota-pill" hidden></span>
    </button>
    <button id="ipadRunAiBtn" class="ipad-tb-btn primary" type="button" aria-label="Run AI" title="Run AI">
      <svg class="ipad-run-spark" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.9 5.3L19.2 10l-5.3 1.9L12 17.2l-1.9-5.3L4.8 10l5.3-1.9L12 3Z"/></svg>
      <span class="ipad-run-label">Run AI</span>
    </button>
    <button id="ipadSidePanelToggle" class="ipad-tb-btn side-toggle" type="button" aria-expanded="false" aria-controls="ipadSidePanel" aria-label="Notes and AI sidebar">
      <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4" width="17" height="16" rx="2"/><path d="M14.5 4v16"/></svg>
      <span class="ipad-side-label-long">Notes &amp; AI</span>
      <span class="ipad-side-label-short">Notes</span>
    </button>
  `;
  const actionIsland = document.createElement("div");
  actionIsland.className = "ipad-action-island";
  actionIsland.append(actions, topRow.querySelector("#canvasFileActions"), topRow.querySelector("#canvasMoreControl"));
  topRow.append(actionIsland);

  const aiTuneBtn = actions.querySelector("#ipadAiTuneBtn");
  const quotaMini = actions.querySelector("#ipadQuotaMini");
  const runAiBtn = actions.querySelector("#ipadRunAiBtn");
  const runAiLabel = actions.querySelector(".ipad-run-label");
  const sideToggleBtn = actions.querySelector("#ipadSidePanelToggle");

  // ---------- AI Settings Popover (re-parents native model / effort / auto controls) ----------
  const aiPopover = document.createElement("section");
  aiPopover.id = "ipadAiPopover";
  aiPopover.className = "ipad-ai-popover";
  aiPopover.setAttribute("role", "dialog");
  aiPopover.setAttribute("aria-label", "Canvas AI settings");
  aiPopover.hidden = true;
  aiPopover.innerHTML = `
    <header class="ipad-ai-pop-head">
      <h3>Canvas AI</h3>
      <button type="button" class="ipad-side-close" data-close-ai-pop aria-label="Close AI settings">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>
      </button>
    </header>
    <div class="ipad-ai-pop-controls"></div>
    <div id="ipadAiPopQuota" class="ipad-ai-pop-quota" hidden></div>
  `;
  document.body.append(aiPopover);

  const aiPopControls = aiPopover.querySelector(".ipad-ai-pop-controls");
  const aiPopQuota = aiPopover.querySelector("#ipadAiPopQuota");
  for (const sel of ["#aiModelControl", "#effortControl", "#autoControl"]) {
    const el = document.querySelector(sel);
    if (el) aiPopControls.append(el);
  }

  const setAiPopOpen = open => {
    aiPopover.hidden = !open;
    aiTuneBtn.setAttribute("aria-expanded", String(open));
  };
  aiTuneBtn.addEventListener("click", event => {
    event.stopPropagation();
    setAiPopOpen(aiPopover.hidden);
  });
  aiPopover.querySelector("[data-close-ai-pop]")?.addEventListener("click", () => setAiPopOpen(false));
  document.addEventListener("pointerdown", event => {
    if (aiPopover.hidden) return;
    if (aiPopover.contains(event.target) || aiTuneBtn.contains(event.target)) return;
    setAiPopOpen(false);
  });

  // Sync Run AI button with native #aiOrb / #aiEmbodiment busy state
  const aiOrb = document.querySelector("#aiOrb");
  const aiEmbodiment = document.querySelector("#aiEmbodiment");
  function syncRunAiBusy() {
    const busy = aiEmbodiment?.getAttribute("aria-busy") === "true" || Boolean(window.PenEchoIPadCanvasBridge?.isBusy?.());
    runAiBtn.classList.toggle("is-busy", busy);
    runAiLabel.textContent = busy ? "Stop" : "Run AI";
    runAiBtn.setAttribute("aria-label", busy ? "Stop AI" : "Run AI");
  }
  if (aiEmbodiment) {
    new MutationObserver(syncRunAiBusy).observe(aiEmbodiment, { attributes:true, attributeFilter:["aria-busy"] });
  }
  let guestInfo = guestNumbers(null);
  let guestStatusRaw = null;
  runAiBtn.addEventListener("click", () => {
    setAiPopOpen(false);
    if (navigator.onLine === false) {
      showToast("Connect to the internet to use Canvas AI.");
      return;
    }
    const busy = aiEmbodiment?.getAttribute("aria-busy") === "true" || Boolean(window.PenEchoIPadCanvasBridge?.isBusy?.());
    if (!busy && window.PENECHO_CONFIG?.guestCanvas === true && !window.PENECHO_CONFIG?.guestAiModelId) {
      if (guestInfo.now === 0) showQuotaSheet();
      else showToast(guestStatusRaw?.error || "Free guest AI is unavailable right now. Sign in to use Canvas AI.");
      return;
    }
    const nativeRun = aiOrb || document.querySelector("#aiToolbarRun");
    nativeRun?.click();
  });

  // ---------- Guest Quota Sheet ----------
  const quotaSheet = document.createElement("div");
  quotaSheet.id = "ipadQuotaSheet";
  quotaSheet.className = "ipad-sheet-backdrop";
  quotaSheet.hidden = true;
  quotaSheet.innerHTML = `
    <div class="ipad-sheet" role="dialog" aria-modal="true" aria-labelledby="ipadQuotaSheetTitle">
      <h3 id="ipadQuotaSheetTitle">Free AI requests used up</h3>
      <p id="ipadQuotaSheetText">This iPad has used all ${GUEST_FREE_LIMIT} free AI requests. Your Canvases, Notes and Pages stay here. Sign in to keep using Canvas AI.</p>
      <div class="ipad-sheet-actions">
        <button type="button" class="ipad-sub-btn" data-quota-dismiss>Not now</button>
        <button type="button" class="ipad-sub-btn primary" data-quota-signin>Sign in</button>
      </div>
    </div>
  `;
  document.body.append(quotaSheet);
  quotaSheet.querySelector("[data-quota-dismiss]")?.addEventListener("click", () => { quotaSheet.hidden = true; });
  quotaSheet.querySelector("[data-quota-signin]")?.addEventListener("click", () => {
    quotaSheet.hidden = true;
    void window.PenEchoIPadCanvas?.signIn?.();
  });

  const quotaSheetTitle = quotaSheet.querySelector("#ipadQuotaSheetTitle");
  const quotaSheetText = quotaSheet.querySelector("#ipadQuotaSheetText");
  function showQuotaSheet(code) {
    const daily = code === "app_guest_daily_limit" || (code !== "app_guest_trial_used" && guestInfo.today === 0 && guestInfo.remaining !== 0);
    quotaSheetTitle.textContent = daily ? "Today's free AI is used" : "Free AI requests used up";
    quotaSheetText.textContent = daily
      ? `This iPad gets ${guestInfo.todayLimit} free AI requests a day${guestInfo.remaining === null ? "" : `, and has ${guestInfo.remaining} of ${guestInfo.total} left in total`}. More tomorrow, or sign in to keep going now.`
      : `This iPad has used all ${guestInfo.total} free AI requests. Your Canvases, Notes and Pages stay here. Sign in to keep using Canvas AI.`;
    quotaSheet.hidden = false;
  }

  async function refreshAccountAndGuest() {
    if (await bearer()) {
      guestStatusRaw = null;
      quotaMini.hidden = true;
      aiTuneBtn.setAttribute("aria-label", "AI settings");
      aiTuneBtn.classList.remove("is-low", "is-empty");
      aiPopQuota.hidden = true;
      return;
    }
    const status = await guestStatus().catch(() => null);
    guestStatusRaw = status;
    guestInfo = guestNumbers(status);
    const { total, remaining, todayLimit, now } = guestInfo;
    const known = remaining !== null;
    const unavailable = !known && Boolean(status?.offline || status?.error);
    quotaMini.hidden = unavailable;
    quotaMini.textContent = now === null ? `${todayLimit} free` : `${now} free`;
    aiTuneBtn.setAttribute("aria-label", unavailable
      ? "AI settings, sign in to use Canvas AI"
      : `AI settings, ${now ?? todayLimit} free requests today`);
    aiTuneBtn.classList.toggle("is-low", now !== null && now > 0 && now <= 5);
    aiTuneBtn.classList.toggle("is-empty", now === 0);

    aiPopQuota.hidden = false;
    aiPopQuota.innerHTML = unavailable
      ? `<span>${esc(status?.offline ? "Connect to the internet for free AI." : "Free guest AI is unavailable right now.")}</span>
         <button type="button" class="ipad-link-btn" data-ipad-signin>Sign in</button>`
      : `<span><strong>${now === null ? todayLimit : now}</strong> free today · ${known ? `${remaining} of ${total} left` : `${total} in total`}</span>
         <button type="button" class="ipad-link-btn" data-ipad-signin>Sign in</button>`;
    aiPopQuota.querySelector("[data-ipad-signin]")?.addEventListener("click", () => {
      setAiPopOpen(false);
      void window.PenEchoIPadCanvas?.signIn?.();
    });
  }

  // ---------- Right Sidebar ("Notes & AI" + "Pages") ----------
  const scrim = document.createElement("div");
  scrim.className = "ipad-side-scrim";
  scrim.hidden = true;
  document.body.append(scrim);

  const panel = document.createElement("aside");
  panel.id = "ipadSidePanel";
  panel.className = "ipad-side-panel";
  panel.setAttribute("aria-label", "Notes, AI and Pages");
  panel.hidden = true;
  panel.innerHTML = `
    <header class="ipad-side-head">
      <div class="ipad-side-tabs" role="tablist" aria-label="Sidebar views">
        <button type="button" class="ipad-side-tab" role="tab" data-tab="line" aria-selected="true">Notes</button>
        <button type="button" class="ipad-side-tab" role="tab" data-tab="pages" aria-selected="false">Pages</button>
      </div>
      <button type="button" class="ipad-side-close" data-close-side aria-label="Close sidebar">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>
      </button>
    </header>
    <div id="ipadSideSubbar" class="ipad-side-subbar"></div>
    <div id="ipadSideBody" class="ipad-side-body"></div>
    <footer id="ipadSideComposer" class="ipad-side-composer"></footer>
  `;
  document.body.append(panel);

  const sideSubbar = panel.querySelector("#ipadSideSubbar");
  const sideBody = panel.querySelector("#ipadSideBody");
  const sideComposer = panel.querySelector("#ipadSideComposer");

  const ui = {
    open:false,
    tab:"line",          // "line" | "pages"
    mode:"note",         // "note" | "ask"
    busy:false,
    // Line state
    lines:[],
    activeSlug:target.line || "",
    activeLine:null,     // { slug, title, stations:[], questions:[], running:false }
    libraryNotes:[],
    pollTimer:0,
    // Pages state
    canvases:[],
    docs:[],             // { path, name, ext }
    creatingKind:"",     // "" | "canvas" | "doc"
    openDoc:null,        // { path, name, ext, text, editing:false }
  };

  function setPanelOpen(open) {
    ui.open = Boolean(open);
    panel.hidden = !ui.open;
    scrim.hidden = !ui.open;
    document.body.classList.toggle("ipad-side-open", ui.open);
    sideToggleBtn.setAttribute("aria-expanded", String(ui.open));
    if (ui.open) {
      setAiPopOpen(false);
      if (ui.tab === "line") void loadLineView();
      else void loadPagesView();
    } else {
      stopPolling();
    }
  }

  sideToggleBtn.addEventListener("click", () => setPanelOpen(!ui.open));
  panel.querySelector("[data-close-side]")?.addEventListener("click", () => setPanelOpen(false));
  scrim.addEventListener("click", () => setPanelOpen(false));
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      if (!aiPopover.hidden) setAiPopOpen(false);
      else if (!quotaSheet.hidden) quotaSheet.hidden = true;
    }
  });

  panel.querySelectorAll(".ipad-side-tab").forEach(btn => {
    btn.addEventListener("click", () => {
      const next = btn.dataset.tab;
      if (ui.tab === next) return;
      ui.tab = next;
      panel.querySelectorAll(".ipad-side-tab").forEach(t => t.setAttribute("aria-selected", String(t.dataset.tab === ui.tab)));
      if (ui.tab === "line") void loadLineView();
      else void loadPagesView();
    });
  });

  // =========================================================================
  // TAB 1: NOTES & AI (LINE)
  // =========================================================================
  const cloudProjectBase = target.kind === "project" ? `/api/v1/line-projects/${encodeURIComponent(target.key)}` : "";

  function stopPolling() {
    clearInterval(ui.pollTimer);
    ui.pollTimer = 0;
  }

  function startCloudPoll(slug) {
    stopPolling();
    if (target.kind !== "project" || !slug) return;
    ui.pollTimer = setInterval(async () => {
      if (!ui.open || ui.tab !== "line" || ui.activeSlug !== slug) { stopPolling(); return; }
      try {
        const act = await cloudJson(`${cloudProjectBase}/topics/${encodeURIComponent(slug)}/activity`);
        if (!act?.running) {
          stopPolling();
          await loadCloudLine(slug);
          await window.PenEchoIPadCanvasBridge?.pull?.().catch(() => {});
          renderLineTab();
        }
      } catch { /* retry next tick */ }
    }, 2800);
  }

  async function loadCloudLine(slug) {
    if (!slug) { ui.activeLine = null; return; }
    const detail = await cloudJson(`${cloudProjectBase}/topics/${encodeURIComponent(slug)}`);
    const rawStations = detail?.stations || detail?.steps || detail?.items || [];
    const stations = rawStations.map((st, idx) => {
      const kind = st.kind === "note" ? "note" : st.kind === "work" || st.role === "work" ? "work" : "ask";
      return {
        id:st.id || `${kind}-${idx}`,
        kind,
        at:st.at || st.createdAt || st.updatedAt || "",
        agent:st.agent || st.who || "",
        text:st.text || st.result || st.summary || st.body || "",
        toReview:Boolean(kind === "work" && st.done && !st.reviewed && st.toReview !== false),
        workId:st.work || st.id || "",
      };
    });
    const questions = Array.isArray(detail?.questions) ? detail.questions : (detail?.question ? [detail.question] : []);
    ui.activeLine = {
      slug,
      title:detail?.title || slug,
      stations,
      questions,
      running:Boolean(detail?.running),
    };
    if (ui.activeLine.running) startCloudPoll(slug);
  }

  async function loadLineView() {
    sideSubbar.hidden = false;
    sideComposer.hidden = false;
    try {
      if (target.kind === "local") {
        ui.lines = await listLocalLines(target.root, target.folder);
        if (!ui.activeSlug) {
          const linked = await findLocalLineForCanvas(target.root, target.folder, target.path);
          ui.activeSlug = linked?.slug || "";
        }
        ui.activeLine = ui.activeSlug ? await readLocalLine(target.root, target.folder, ui.activeSlug) : null;
      } else if (target.kind === "project") {
        const state = await cloudJson(`${cloudProjectBase}/state`);
        const topics = (state?.topics || state?.lines || []).filter(t => !t.archived);
        ui.lines = topics.map(t => ({ slug:t.slug, title:t.title || t.slug, canvas:t.canvas || "" }));
        if (!ui.activeSlug) {
          const linked = topics.find(t => t.canvas === target.path || (Array.isArray(t.canvases) && t.canvases.includes(target.path)));
          ui.activeSlug = linked?.slug || ui.lines[0]?.slug || "";
        }
        if (ui.activeSlug) await loadCloudLine(ui.activeSlug);
        else ui.activeLine = null;
      } else {
        const res = await fetch("/api/notes");
        const data = await res.json().catch(() => ({ notes:[] }));
        const all = Array.isArray(data?.notes) ? data.notes : [];
        ui.libraryNotes = all.filter(n => !n.canvasId || n.canvasId === target.id);
      }
    } catch (error) {
      showToast(error?.message || "Could not load notes.");
    }
    renderLineTab();
  }

  function formatLineAsMarkdown(line) {
    const title = line?.title || currentCanvasTitle(target);
    const lines = [`# ${title}`, "", `Canvas: \`${target.path}\``, ""];
    for (const st of line?.stations || []) {
      const label = st.kind === "note" ? "Note" : st.kind === "work" ? (st.agent || "Canvas AI") : "Question";
      lines.push(`## ${label}${st.at ? ` (${shortTime(st.at)})` : ""}`, "", st.text, "");
    }
    return lines.join("\n");
  }

  async function saveLineAsPage() {
    if (!ui.activeLine?.stations?.length) { showToast("Add a note first."); return; }
    const baseName = slugify(ui.activeLine.title || currentCanvasTitle(target), "class-notes");
    const docPath = `docs/${baseName}-notes.md`;
    const md = formatLineAsMarkdown(ui.activeLine);
    try {
      if (target.kind === "local") {
        await fs.write(target.root, `${target.folder}/${docPath}`, md);
      } else if (target.kind === "project") {
        await cloudJson(`${cloudProjectBase}/doc`, { method:"PUT", body:{ path:docPath, md } });
      } else {
        showToast("Open a project Canvas to save Note pages.");
        return;
      }
      showToast(`Saved to ${docPath}`);
      ui.tab = "pages";
      ui.openDoc = { path:docPath, name:docPath.split("/").pop(), ext:"md", text:md, editing:false };
      panel.querySelectorAll(".ipad-side-tab").forEach(t => t.setAttribute("aria-selected", String(t.dataset.tab === "pages")));
      await loadPagesView();
    } catch (error) {
      showToast(error?.message || "Could not save page.");
    }
  }

  function waitForCanvasAiDone(timeoutMs = 125000) {
    return new Promise(resolve => {
      let done = false;
      const finish = detail => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        window.removeEventListener("penecho:ipad-ai-done", onDone);
        resolve(detail);
      };
      const onDone = event => finish(event.detail || { ok:false, error:"Canvas AI finished without a message." });
      const timer = setTimeout(() => finish({ ok:false, code:"timeout", error:"Canvas AI timed out." }), timeoutMs);
      window.addEventListener("penecho:ipad-ai-done", onDone);
    });
  }

  async function submitComposer(rawText) {
    const text = String(rawText || "").trim();
    if (!text || ui.busy) return;
    ui.busy = true;
    renderComposer();
    try {
      if (target.kind === "local") {
        const title = ui.activeLine?.title || currentCanvasTitle(target) || titleFromText(text);
        if (ui.mode === "note") {
          const saved = await appendLocalStation(target.root, target.folder, {
            slug:ui.activeSlug, title, canvas:target.path, kind:"note", text,
          });
          ui.activeSlug = saved.slug;
          ui.activeLine = saved.line;
          ui.lines = await listLocalLines(target.root, target.folder);
          showToast("Note saved");
        } else {
          // Ask AI on a local project: save Canvas + record Ask + run live Canvas AI + record Work answer.
          await window.PenEchoIPadCanvasBridge?.save?.().catch(() => {});
          const asked = await appendLocalStation(target.root, target.folder, {
            slug:ui.activeSlug, title, canvas:target.path, kind:"ask", text,
          });
          ui.activeSlug = asked.slug;
          ui.activeLine = asked.line;
          ui.lines = await listLocalLines(target.root, target.folder);
          renderLineTab();

          if (!window.PenEchoIPadCanvasBridge?.askCanvas) {
            showToast("Canvas AI is still loading. Try again.");
          } else {
            const pending = waitForCanvasAiDone();
            void window.PenEchoIPadCanvasBridge.askCanvas(text);
            const result = await pending;
            if (result.ok) {
              const summary = summarizeAiDetail(result);
              const updated = await appendLocalStation(target.root, target.folder, {
                slug:ui.activeSlug, title, canvas:target.path, kind:"work", agent:"Canvas AI", text:summary,
              });
              ui.activeLine = updated.line;
              ui.lines = await listLocalLines(target.root, target.folder);
              showToast("AI answered on Canvas");
            } else if (LIMIT_CODES.has(result.code)) {
              showQuotaSheet(result.code);
            } else {
              showToast(result.error || "Canvas AI could not run.");
            }
            void refreshAccountAndGuest();
          }
        }
      } else if (target.kind === "project") {
        await window.PenEchoIPadCanvasBridge?.save?.().catch(() => {});
        if (ui.mode === "note") {
          const res = await cloudJson(`${cloudProjectBase}/yours`, {
            method:"POST",
            body:{ kind:"note", topic:ui.activeSlug || undefined, canvas:target.path, text },
          });
          if (res?.topic || res?.slug) ui.activeSlug = res.topic || res.slug;
          await loadLineView();
          showToast("Note saved");
        } else {
          if (ui.activeSlug) {
            await cloudJson(`${cloudProjectBase}/unsent`, {
              method:"POST",
              body:{ topic:ui.activeSlug, canvas:target.path, text },
            });
            await cloudJson(`${cloudProjectBase}/topics/${encodeURIComponent(ui.activeSlug)}/run-unsent`, {
              method:"POST",
              body:{},
            });
          } else {
            const made = await cloudJson(`${cloudProjectBase}/topics`, {
              method:"POST",
              body:{ text, canvas:target.path, title:currentCanvasTitle(target) },
            });
            ui.activeSlug = made?.slug || made?.topic || "";
          }
          await loadLineView();
          if (ui.activeSlug) startCloudPoll(ui.activeSlug);
          showToast("Sent to Cloud Line");
        }
      } else {
        // Standalone My Canvases ("library")
        if (ui.mode === "note") {
          await fetch("/api/notes", {
            method:"POST",
            headers:{ "content-type":"application/json" },
            body:JSON.stringify({ title:titleFromText(text), content:text, canvasId:target.id }),
          });
          await loadLineView();
          showToast("Note saved");
        } else {
          const pending = waitForCanvasAiDone();
          void window.PenEchoIPadCanvasBridge?.askCanvas?.(text);
          const result = await pending;
          if (result.ok) {
            const summary = summarizeAiDetail(result);
            await fetch("/api/notes", {
              method:"POST",
              headers:{ "content-type":"application/json" },
              body:JSON.stringify({ title:`AI: ${titleFromText(text, 40)}`, content:`Q: ${text}\n\n${summary}`, canvasId:target.id }),
            });
            await loadLineView();
            showToast("AI answered on Canvas");
          } else if (LIMIT_CODES.has(result.code)) {
            showQuotaSheet(result.code);
          } else {
            showToast(result.error || "Canvas AI could not run.");
          }
        }
      }
    } catch (error) {
      showToast(error?.message || "Could not send.");
    } finally {
      ui.busy = false;
      renderLineTab();
    }
  }

  function renderComposer() {
    const isAsk = ui.mode === "ask";
    const showCloud = isAsk && target.kind === "project";
    const placeholder = isAsk ? "Ask AI about this canvas…" : "Take a class note…";
    const btnLabel = ui.busy ? "Working…" : (isAsk ? "Ask AI" : "Save");
    const existingInput = sideComposer.querySelector(".ipad-comp-input");
    const preserved = existingInput ? existingInput.value : "";

    sideComposer.innerHTML = `
      <div class="ipad-comp-modes">
        <div class="ipad-mode-seg" role="group" aria-label="Message type">
          <button type="button" class="ipad-mode-opt" data-mode="note" aria-pressed="${String(!isAsk)}">Note</button>
          <button type="button" class="ipad-mode-opt" data-mode="ask" aria-pressed="${String(isAsk)}">Ask AI</button>
        </div>
        ${showCloud ? '<span class="ipad-comp-meta">PenEcho Cloud</span>' : ""}
      </div>
      <div class="ipad-comp-row">
        <textarea class="ipad-comp-input" rows="2" placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}" ${ui.busy ? "disabled" : ""}>${esc(preserved)}</textarea>
        <button type="button" class="ipad-comp-send" ${ui.busy ? "disabled" : ""}>${esc(btnLabel)}</button>
      </div>
    `;
    sideComposer.querySelectorAll(".ipad-mode-opt").forEach(btn => {
      btn.addEventListener("click", () => {
        ui.mode = btn.dataset.mode;
        renderComposer();
        sideComposer.querySelector(".ipad-comp-input")?.focus();
      });
    });
    const input = sideComposer.querySelector(".ipad-comp-input");
    const sendBtn = sideComposer.querySelector(".ipad-comp-send");
    const fire = () => {
      const value = input.value.trim();
      if (!value) return;
      input.value = "";
      void submitComposer(value);
    };
    sendBtn?.addEventListener("click", fire);
    input?.addEventListener("keydown", event => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        fire();
      }
    });
  }

  function renderLineTab() {
    sideSubbar.hidden = false;
    sideComposer.hidden = false;

    if (target.kind === "library") {
      sideSubbar.innerHTML = `<span class="ipad-doc-title">Canvas notes</span>`;
      if (!ui.libraryNotes.length) {
        sideBody.innerHTML = `
          <div class="ipad-side-empty"><strong>No notes yet</strong></div>
        `;
      } else {
        sideBody.innerHTML = ui.libraryNotes.map(n => `
          <article class="ipad-station kind-note">
            <div class="ipad-station-head">
              <span class="ipad-station-kind">${esc(n.title || "Note")}</span>
              <span>${esc(shortTime(n.updatedAt || n.createdAt))}</span>
            </div>
            <div class="ipad-station-body">${renderMarkdown(n.content || "")}</div>
          </article>
        `).join("");
      }
      renderComposer();
      return;
    }

    // Project (local or Cloud) Line selector + Save as Page
    const options = [
      `<option value="">+ New Line (${esc(currentCanvasTitle(target))})</option>`,
      ...ui.lines.map(l => `<option value="${esc(l.slug)}" ${l.slug === ui.activeSlug ? "selected" : ""}>${esc(l.title || l.slug)}</option>`),
    ].join("");
    sideSubbar.innerHTML = `
      <select class="ipad-line-select" aria-label="Choose a Line">${options}</select>
      <button type="button" class="ipad-sub-btn" data-save-page title="Save notes to a Markdown page">To Page</button>
    `;
    sideSubbar.querySelector(".ipad-line-select")?.addEventListener("change", async event => {
      ui.activeSlug = event.target.value;
      stopPolling();
      if (target.kind === "local") {
        ui.activeLine = ui.activeSlug ? await readLocalLine(target.root, target.folder, ui.activeSlug) : null;
      } else if (ui.activeSlug) {
        await loadCloudLine(ui.activeSlug);
      } else {
        ui.activeLine = null;
      }
      renderLineTab();
    });
    sideSubbar.querySelector("[data-save-page]")?.addEventListener("click", () => void saveLineAsPage());

    const stations = ui.activeLine?.stations || [];
    const questions = ui.activeLine?.questions || [];
    if (!stations.length && !questions.length) {
      sideBody.innerHTML = `
        <div class="ipad-side-empty"><strong>No notes yet</strong></div>
      `;
    } else {
      const html = [];
      for (const st of stations) {
        const kindLabel = st.kind === "note" ? "Note" : st.kind === "work" ? (st.agent || "Canvas AI") : "Ask";
        html.push(`
          <article class="ipad-station kind-${esc(st.kind)}">
            <div class="ipad-station-head">
              <span class="ipad-station-kind">${esc(kindLabel)}</span>
              <span class="ipad-station-review">
                ${st.toReview ? `<span class="ipad-review-pill">To review</span>` : ""}
                <span>${esc(shortTime(st.at))}</span>
              </span>
            </div>
            <div class="ipad-station-body">${renderMarkdown(st.text)}</div>
            ${st.toReview && target.kind === "project" ? `
              <div class="ipad-station-actions">
                <button type="button" class="ipad-chip-btn primary" data-mark-reviewed="${esc(st.workId)}">Mark reviewed</button>
              </div>
            ` : ""}
          </article>
        `);
      }
      for (const q of questions) {
        const opts = Array.isArray(q.options) ? q.options : [];
        html.push(`
          <div class="ipad-question-card">
            <strong>${esc(q.question || q.text || "Agent question")}</strong>
            <div class="ipad-question-opts">
              ${opts.map((opt, idx) => `
                <button type="button" class="ipad-question-opt" data-q-id="${esc(q.id || "")}" data-q-ans="${esc(typeof opt === "string" ? opt : opt.label || opt.value || String(idx + 1))}">
                  ${esc(typeof opt === "string" ? opt : opt.label || opt.value)}
                </button>
              `).join("")}
            </div>
          </div>
        `);
      }
      if (ui.activeLine?.running || ui.busy) {
        html.push(`<div class="ipad-station kind-work"><div class="ipad-station-head"><span class="ipad-station-kind">Working…</span></div><div class="ipad-station-body">Thinking with your Canvas…</div></div>`);
      }
      sideBody.innerHTML = html.join("");
      sideBody.scrollTop = sideBody.scrollHeight;

      sideBody.querySelectorAll("[data-mark-reviewed]").forEach(btn => {
        btn.addEventListener("click", async () => {
          btn.disabled = true;
          try {
            await cloudJson(`${cloudProjectBase}/topics/${encodeURIComponent(ui.activeSlug)}/review`, {
              method:"POST",
              body:{ work:btn.dataset.markReviewed || undefined, reviewed:true },
            });
            await loadCloudLine(ui.activeSlug);
            renderLineTab();
          } catch (error) {
            btn.disabled = false;
            showToast(error?.message || "Could not mark reviewed.");
          }
        });
      });

      sideBody.querySelectorAll("[data-q-ans]").forEach(btn => {
        btn.addEventListener("click", async () => {
          btn.disabled = true;
          try {
            await cloudJson(`${cloudProjectBase}/topics/${encodeURIComponent(ui.activeSlug)}/answer`, {
              method:"POST",
              body:{ id:btn.dataset.qId || undefined, answer:btn.dataset.qAns },
            });
            await loadCloudLine(ui.activeSlug);
            renderLineTab();
          } catch (error) {
            btn.disabled = false;
            showToast(error?.message || "Could not send answer.");
          }
        });
      });
    }
    renderComposer();
  }

  // =========================================================================
  // TAB 2: PAGES (CANVASES + MARKDOWN NOTE PAGES + HTML PAGES)
  // =========================================================================
  async function loadPagesView() {
    stopPolling();
    sideSubbar.hidden = true;
    sideComposer.hidden = true;
    try {
      if (target.kind === "local") {
        const all = await fs.walk(target.root, target.folder);
        const prefix = `${target.folder}/`;
        ui.canvases = all
          .filter(e => e.path.endsWith(".penecho.json"))
          .map(e => {
            const rel = e.path.slice(prefix.length);
            return { path:rel, name:canvasTitle(rel), mtime:e.mtime || 0 };
          })
          .sort((a, b) => b.mtime - a.mtime);
        ui.docs = all
          .filter(e => {
            const rel = e.path.slice(prefix.length);
            if (rel.startsWith("lines/") || rel.startsWith("works/") || rel.startsWith(".penecho/")) return false;
            return /\.(md|html)$/i.test(rel);
          })
          .map(e => {
            const rel = e.path.slice(prefix.length);
            const ext = rel.toLowerCase().endsWith(".html") ? "html" : "md";
            return { path:rel, name:rel.split("/").pop().replace(/\.(md|html)$/i, ""), ext, mtime:e.mtime || 0 };
          })
          .sort((a, b) => b.mtime - a.mtime);
      } else if (target.kind === "project") {
        const state = await cloudJson(`${cloudProjectBase}/state`);
        ui.canvases = (state?.canvases || []).map(c => ({
          path:c.path || c.source,
          name:c.title || canvasTitle(c.path || c.source || "Canvas"),
          mtime:Date.parse(c.updatedAt || "") || 0,
        }));
        const docEntries = (state?.docs || []).map(d => ({
          path:typeof d === "string" ? d : d.path,
          name:(typeof d === "string" ? d : d.title || d.path).split("/").pop().replace(/\.md$/i, ""),
          ext:"md",
        }));
        const htmlEntries = (state?.files || [])
          .filter(f => /\.html$/i.test(typeof f === "string" ? f : f.path || ""))
          .map(f => {
            const p = typeof f === "string" ? f : f.path;
            return { path:p, name:p.split("/").pop().replace(/\.html$/i, ""), ext:"html" };
          });
        ui.docs = [...docEntries, ...htmlEntries];
      } else {
        ui.canvases = [];
        ui.docs = [];
      }
    } catch (error) {
      showToast(error?.message || "Could not load pages.");
    }
    renderPagesTab();
  }

  async function openPageDoc(doc) {
    try {
      let text = "";
      if (target.kind === "local") {
        text = await fs.read(target.root, `${target.folder}/${doc.path}`);
      } else if (target.kind === "project") {
        if (doc.ext === "html") {
          const res = await fetch(`${cloudProjectBase}/page?path=${encodeURIComponent(doc.path)}`);
          text = await res.text();
        } else {
          const data = await cloudJson(`${cloudProjectBase}/doc?path=${encodeURIComponent(doc.path)}`);
          text = data?.md || data?.text || data?.content || "";
        }
      }
      ui.openDoc = { ...doc, text, editing:false };
      renderPagesTab();
    } catch (error) {
      showToast(error?.message || "Could not open page.");
    }
  }

  async function createNewCanvas(title) {
    const clean = String(title || "").trim() || "New Canvas";
    try {
      await window.PenEchoIPadCanvasBridge?.save?.().catch(() => {});
      let nextPath = "";
      if (target.kind === "local" && local) {
        const slug = slugify(clean, "canvas");
        let candidate = `files/canvases/${slug}.penecho.json`, n = 2;
        while (await fs.exists(target.root, `${target.folder}/${candidate}`)) {
          candidate = `files/canvases/${slug}-${n++}.penecho.json`;
        }
        await local.create(candidate);
        await local.rename(candidate, clean).catch(() => {});
        nextPath = candidate;
      } else if (target.kind === "project") {
        const made = await cloudJson(`${cloudProjectBase}/canvases`, { method:"POST", body:{ title:clean } });
        nextPath = made?.source || made?.path || "";
      }
      if (!nextPath) throw new Error("Could not create Canvas.");
      const nextUrl = canvasUrlFor(target, nextPath, ui.activeSlug);
      if (window.PenEchoIPadCanvasBridge?.leave) await window.PenEchoIPadCanvasBridge.leave(nextUrl);
      else location.assign(nextUrl);
    } catch (error) {
      showToast(error?.message || "Could not create Canvas.");
    }
  }

  async function createNewNotePage(title) {
    const clean = String(title || "").trim() || "Class Notes";
    const slug = slugify(clean, "class-notes");
    let docPath = `docs/${slug}.md`;
    const initial = `# ${clean}\n\n`;
    try {
      if (target.kind === "local") {
        let n = 2;
        while (await fs.exists(target.root, `${target.folder}/${docPath}`)) {
          docPath = `docs/${slug}-${n++}.md`;
        }
        await fs.write(target.root, `${target.folder}/${docPath}`, initial);
      } else if (target.kind === "project") {
        await cloudJson(`${cloudProjectBase}/doc`, { method:"PUT", body:{ path:docPath, md:initial } });
      } else {
        showToast("Open a project Canvas to add Note pages.");
        return;
      }
      ui.creatingKind = "";
      ui.openDoc = { path:docPath, name:clean, ext:"md", text:initial, editing:true };
      await loadPagesView();
      showToast("Note page created");
    } catch (error) {
      showToast(error?.message || "Could not create Note page.");
    }
  }

  function renderPagesTab() {
    sideSubbar.hidden = true;
    sideComposer.hidden = true;

    // Inline Note Page / HTML Page viewer
    if (ui.openDoc) {
      const doc = ui.openDoc;
      if (doc.ext === "html") {
        sideBody.innerHTML = `
          <div class="ipad-doc-viewer">
            <div class="ipad-doc-bar">
              <button type="button" class="ipad-sub-btn" data-doc-back>Back</button>
              <span class="ipad-doc-title">${esc(doc.name)}</span>
            </div>
            <iframe class="ipad-doc-iframe" sandbox="allow-scripts" title="${esc(doc.name)}"></iframe>
          </div>
        `;
        sideBody.querySelector("iframe").srcdoc = doc.text || "";
        sideBody.querySelector("[data-doc-back]")?.addEventListener("click", () => { ui.openDoc = null; renderPagesTab(); });
        return;
      }

      sideBody.innerHTML = `
        <div class="ipad-doc-viewer">
          <div class="ipad-doc-bar">
            <button type="button" class="ipad-sub-btn" data-doc-back>Back</button>
            <span class="ipad-doc-title">${esc(doc.name)}</span>
            <button type="button" class="ipad-sub-btn ${doc.editing ? "primary" : ""}" data-doc-toggle>${doc.editing ? "Save" : "Edit"}</button>
          </div>
          ${doc.editing
            ? `<textarea class="ipad-doc-editor" aria-label="Edit note page">${esc(doc.text)}</textarea>`
            : `<div class="ipad-doc-rendered">${renderMarkdown(doc.text) || "<p>Empty page. Tap Edit to write notes.</p>"}</div>`
          }
        </div>
      `;
      sideBody.querySelector("[data-doc-back]")?.addEventListener("click", () => { ui.openDoc = null; renderPagesTab(); });
      sideBody.querySelector("[data-doc-toggle]")?.addEventListener("click", async () => {
        if (!doc.editing) {
          doc.editing = true;
          renderPagesTab();
          sideBody.querySelector(".ipad-doc-editor")?.focus();
          return;
        }
        const editor = sideBody.querySelector(".ipad-doc-editor");
        const nextText = editor ? editor.value : doc.text;
        try {
          if (target.kind === "local") await fs.write(target.root, `${target.folder}/${doc.path}`, nextText);
          else if (target.kind === "project") await cloudJson(`${cloudProjectBase}/doc`, { method:"PUT", body:{ path:doc.path, md:nextText } });
          doc.text = nextText;
          doc.editing = false;
          showToast("Page saved");
          renderPagesTab();
        } catch (error) {
          showToast(error?.message || "Could not save page.");
        }
      });
      return;
    }

    if (target.kind === "library") {
      sideBody.innerHTML = `
        <div class="ipad-side-empty"><strong>Pages live in projects</strong></div>
      `;
      return;
    }

    const createCard = ui.creatingKind ? `
      <form class="ipad-inline-create" data-create-form>
        <input type="text" name="title" placeholder="${ui.creatingKind === "canvas" ? "Canvas name (e.g. Lecture 2)" : "Note page title (e.g. Formulas)"}" maxlength="64" required autocomplete="off">
        <div class="ipad-inline-create-btns">
          <button type="button" class="ipad-sub-btn" data-create-cancel>Cancel</button>
          <button type="submit" class="ipad-sub-btn primary">Create</button>
        </div>
      </form>
    ` : "";

    const canvasRows = ui.canvases.length
      ? ui.canvases.map(c => {
          const isCur = c.path === target.path;
          return `
            <button type="button" class="ipad-page-row ${isCur ? "is-current" : ""}" data-open-canvas="${esc(c.path)}">
              <span class="ipad-page-row-copy">
                <span class="ipad-page-row-title">${esc(c.name)}</span>
                <span class="ipad-page-row-sub">${esc(c.path)}</span>
              </span>
              <span class="ipad-page-badge">${isCur ? "Current" : "Canvas"}</span>
            </button>
          `;
        }).join("")
      : `<div class="ipad-side-empty">No other Canvases yet</div>`;

    const docRows = ui.docs.length
      ? ui.docs.map((d, idx) => `
          <button type="button" class="ipad-page-row" data-open-doc="${idx}">
            <span class="ipad-page-row-copy">
              <span class="ipad-page-row-title">${esc(d.name)}</span>
              <span class="ipad-page-row-sub">${esc(d.path)}</span>
            </span>
            <span class="ipad-page-badge">${d.ext === "html" ? "Page" : "Note"}</span>
          </button>
        `).join("")
      : `<div class="ipad-side-empty">No Note pages yet</div>`;

    sideBody.innerHTML = `
      <div class="ipad-pages-actions">
        <button type="button" class="ipad-sub-btn" data-new-canvas>+ Canvas</button>
        <button type="button" class="ipad-sub-btn primary" data-new-doc>+ Note page</button>
      </div>
      ${createCard}
      <div class="ipad-section-label">Canvases (${ui.canvases.length})</div>
      <div class="ipad-page-list">${canvasRows}</div>
      <div class="ipad-section-label">Notes &amp; Pages (${ui.docs.length})</div>
      <div class="ipad-page-list">${docRows}</div>
    `;

    sideBody.querySelector("[data-new-canvas]")?.addEventListener("click", () => {
      ui.creatingKind = "canvas";
      renderPagesTab();
      sideBody.querySelector("[data-create-form] input")?.focus();
    });
    sideBody.querySelector("[data-new-doc]")?.addEventListener("click", () => {
      ui.creatingKind = "doc";
      renderPagesTab();
      sideBody.querySelector("[data-create-form] input")?.focus();
    });
    sideBody.querySelector("[data-create-cancel]")?.addEventListener("click", () => {
      ui.creatingKind = "";
      renderPagesTab();
    });
    sideBody.querySelector("[data-create-form]")?.addEventListener("submit", event => {
      event.preventDefault();
      const val = event.currentTarget.elements.title.value;
      if (ui.creatingKind === "canvas") void createNewCanvas(val);
      else void createNewNotePage(val);
    });
    sideBody.querySelectorAll("[data-open-canvas]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const nextPath = btn.dataset.openCanvas;
        if (!nextPath || nextPath === target.path) return;
        const nextUrl = canvasUrlFor(target, nextPath, ui.activeSlug);
        if (window.PenEchoIPadCanvasBridge?.leave) await window.PenEchoIPadCanvasBridge.leave(nextUrl);
        else location.assign(nextUrl);
      });
    });
    sideBody.querySelectorAll("[data-open-doc]").forEach(btn => {
      btn.addEventListener("click", () => {
        const doc = ui.docs[Number(btn.dataset.openDoc)];
        if (doc) void openPageDoc(doc);
      });
    });
  }

  // Refresh guest quota after any direct Canvas AI request too
  window.addEventListener("penecho:ipad-ai-done", event => {
    syncRunAiBusy();
    if (!event.detail?.ok && LIMIT_CODES.has(event.detail?.code)) showQuotaSheet(event.detail.code);
    void refreshAccountAndGuest();
  });
  window.addEventListener("penecho:cloud-account-changed", () => void refreshAccountAndGuest());

  void refreshAccountAndGuest();
  syncRunAiBusy();

  // Auto-open sidebar when opened from a specific Line on wide iPad landscape, or when ?panel=1 is requested.
  if (target.panel === "1" || (target.line && window.innerWidth >= 1024)) {
    setPanelOpen(true);
  }
}
