"use strict";
// The Task page as the browser builds it: the page's own scripts in a small document, with stand-ins for what the rest of the app gives them.
const vm = require("node:vm");
const { parseHTML } = require("./dom.js");
const { source } = require("./source.js");

function loadLineUi({ line, files = [], pictures = [], lifecycle = null, thisComputer = true } = {}) {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="view"></div></body></html>');
  if (window.Element?.prototype) {
    window.Element.prototype.scrollTo ||= () => {};
    window.Element.prototype.scrollIntoView ||= () => {};
  }
  const calls = [], toasts = [], feedbacks = [];
  const ACT = {};
  const LINE_STATUS = require("../../packages/shared/line-status.js");
  const proj = {
    id:"p1",
    name:"PenEcho",
    rev:"r1",
    lines:[line],
    files,
    pictures,
  };
  const S = {
    route:{ view:"line", line:line.id },
    lineFolded:true,
    lineRawThread:false,
    lineSel:null,
    thisComputer,
    docs:{},
  };
  const api = async (url, opts = {}) => {
    calls.push({ url, method:opts.method || "GET", body:opts.body });
    if (url.endsWith("/lifecycle")) return { lifecycle };
    return { ok:true };
  };
  const context = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp,
    setTimeout, clearTimeout, requestAnimationFrame:fn => fn(),
    addEventListener:() => {}, removeEventListener:() => {},
    innerWidth:1440, innerHeight:900,
    CSS:{ escape:s => String(s) },
    S, ACT, LINE_STATUS, HOSTED:false, EMBED:false,
    KL_MONTHS:["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"],
    STATE_COLOR:{ working:"#0284C7", waiting:"#D97706", done:"#047857", error:"#BE123C" },
    KIND:{ ask:"Ask", work:"Run", note:"Note", canvas:"Canvas" },
    SEND:{},
    $:(sel, root = document) => root.querySelector(sel),
    $$:(sel, root = document) => [...root.querySelectorAll(sel)],
    esc:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    texInline:s => String(s ?? ""),
    wordsMd:s => String(s ?? ""),
    nodeTools:() => "",
    deleteTool:() => "",
    stepMeta:() => "",
    ic:(name = "", size = 18) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    av:(id, sz = 20) => `<span class="av" data-agent="${id}" style="--s:${sz}px">${String(id || "pe").slice(0, 2).toUpperCase()}</span>`,
    agentInfo:id => ({ id, name:{ antigravity:"Antigravity", claude:"Claude Code", codex:"Codex" }[id] || id || "Agent" }),
    project:() => proj,
    lineById:(p, id) => (p?.lines || []).find(x => x.id === id) || null,
    stationById:(l, id) => (l?.stations || []).find(s => s.id === id) || null,
    fileEntry:(p, rel) => (p?.files || []).find(f => f.path === rel) || null,
    fileUrl:(p, rel) => `/api/lines/${p.id}/file?path=${encodeURIComponent(rel)}`,
    assetUrl:(p, rel) => `/api/lines/${p.id}/file?path=${encodeURIComponent(rel)}`,
    pathFor:id => `/projects/${id}`,
    apiUrl:rel => `/api/lines${rel}`,
    shortPath:p => String(p || ""),
    copyText:() => {},
    api,
    act:async (l, verb, body) => { calls.push({ url:`/topics/${l.slug}/${verb}`, method:"POST", body }); return { ok:true }; },
    toast:m => toasts.push(m),
    renderRail:() => {},
    loadState:async () => {},
    loadDoc:async () => ({ md:"" }),
    docById:() => null,
    openQuestions:() => [],
    isPinned:() => false,
    lineState:() => line.status || "done",
    currentStation:l => l.stations[l.stations.length - 1] || {},
    stateChip:() => "",
    projectsToggleHTML:() => "",
    chatButtons:() => "",
    availableAgents:() => [{ id:"antigravity" }, { id:"claude" }],
    can:() => true,
    canRate:s => Boolean(s && s.kind === "work" && s.state === "done"),
    branchChip:() => "",
    canvasByPath:(p, rel) => (p?.pictures || []).find(c => c.path === rel || c.source === rel) || null,
    pptDownloadButton:() => "",
    picturePreview:(p, rel, title) => `<img src="${rel}" alt="${title || ""}">`,
    FILE_ICON:() => "doc",
    nodeIcon:() => "",
    stepLabel:s => String(s?.label || s?.id || "Work 1").replace(/^Work(?=$|\s+\d+$)/, "Run"),
    reducedMotion:() => true,
    flPreviewMount:() => {},
    paLineChipHTML:() => '<span class="pa-hd"><span class="pa-hd-sep"></span><span class="pa-hd-pill is-on"><button type="button" class="pa-hd-btn is-toggle" data-act="pa-line-toggle" aria-pressed="true"><span>Personal agent</span></button></span></span>',
    paLineHTML:() => "",
    subLinesOf:() => [],
    composerHTML:() => '<form class="composer"><textarea class="cmp-input"></textarea></form>',
    syncComposer:() => {},
    wireComposers:() => {},
    mountLineBrowser:() => {},
    unmountLineBrowser:() => {},
    attachPanelOutsideClose:() => {},
    detachPanelOutsideClose:() => {},
    pollActivity:() => {},
    syncHash:() => {},
    render:() => {},
    nextToReview:l => (l.stations || []).find(s => s.kind === "work" && s.state === "done" && !s.reviewed) || null,
    toReview:l => (l.stations || []).some(s => s.kind === "work" && s.state === "done" && !s.reviewed),
    canMarkReviewed:() => false,
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(source("apps/web/lines/line.js"), context);
  // Override sendFeedback after loading so lt-next-go captures the submitted prompt cleanly.
  vm.runInContext(`sendFeedback = async (l, payload) => { __feedbacks.push({ line:l.id, ...payload }); };`, Object.assign(context, { __feedbacks:feedbacks }));
  return { document, S, ACT, calls, toasts, feedbacks, proj, context };
}

module.exports = { loadLineUi };
