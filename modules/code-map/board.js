"use strict";
// The Code map board (plan §3): a stored page drawn as stacked layers, top
// (what a person touches) to bottom (data and outside services). Position
// carries the meaning, so wires stay few: they run straight-angled in the gaps
// between rows; links that skip a row drop through open alleys between cards,
// and only when no alley is free do they run down the side margins.
//
// A second chart, the swimlane, draws one path (a view, the page's Main flow or
// a short tour) as numbered stage columns across horizontal layer lanes.
//
// Deterministic and synchronous: the same page and options give the same bytes.
// Every colour comes from a CSS variable (Lines tokens, with light fallbacks),
// so the browser switches light/dark and the selection/live classes itself.
const {LAYERS,label:layerLabel,sublayerLabel,bandLabel,linksOf,rowsOf,layerOf} = require("./layers.js");
const {rankPageFiles} = require("./rank.js");

const LEVELS = ["layers","modules","files"];
const CHARTS = ["board","swimlane"];
const TOP = 12, BOTTOM = 12, MARGIN_MIN = 10, PADX = 12, PADV_TOP = 20, PADV = 10, GAP = 14, CARD_MAX = 236, CARD_MIN = 152, FOCUS_FOLD_W = 64;
const LANE = 7, LPAD = 8, ROW_GAP = 16, BAND_GAP = 22, BAND_MIN = 54, PILL_H = 28, PILL_GAP = 8;
// The band's header pill sits on its top edge; lanes above it keep this clear.
const HEAD_CLEAR = 12, HEAD_H = 22, HEAD_UP = 10, KIND_H = 19, SUB_GAP = 18;
const ALL_WIRES_MAX = 32, FILES_SHOWN = 4, ALLEY_CLEAR = 10, ALLEY_STEP = 6;
const AREA = {blue:"blue",teal:"teal",orange:"orange",purple:"purple",green:"green",slate:"slate"};
// Card tone (border, badge) and wire tone per layer.
const LAYER_TONE = {surface:"blue",entry:"teal",logic:"teal",workers:"purple",data:"green",outside:"orange"};
const LAYER_WIRE = {surface:"ask",entry:"run",logic:"run",workers:"indigo",data:"done",outside:"gate"};
const WORDS = {
  en:{editing:n=>n+" editing",changed:n=>n+" changed",inside:n=>n+" inside",isNew:"New here",more:n=>"+"+n},
  zh:{editing:n=>n+" 个正在编辑",changed:n=>n+" 个已改动",inside:n=>"内含 "+n+" 个",isNew:"新文件",more:n=>"+"+n}
};

// [border, soft fill, ink] per card tone.
const TONES = {
  blue:["var(--accent,#2563eb)","var(--accent-soft,#eff6ff)","var(--accent-label,#1d4ed8)"],
  teal:["var(--c-work,#0d9488)","var(--c-run-soft,#f0fdfa)","var(--c-run-label,#0f766e)"],
  orange:["var(--amber-mark,#d98a1f)","var(--amber-soft,#fffbeb)","var(--amber,#b45309)"],
  purple:["var(--hint-new-mark,#7c3aed)","var(--hint-new-soft,#f5f3ff)","var(--hint-new,#6d28d9)"],
  green:["var(--c-end,#16a34a)","var(--green-soft,#f0fdf4)","var(--green,#15803d)"],
  slate:["var(--ink3,#64748b)","var(--soft,#f1f5f9)","var(--ink2,#475569)"]
};
const WIRE_COLORS = {ask:"var(--c-ask,#2563eb)",run:"var(--c-run,#0d9488)",indigo:"var(--hint-new-mark,#4f46e5)",
  done:"var(--c-end,#16a34a)",gate:"var(--amber-mark,#d97706)"};
// [fill, line] per layer band.
const BANDS = {
  surface:["var(--c-ask-fill,#eff6ff)","var(--c-ask-line,#93c5fd)"],
  entry:["var(--cm-band-entry,#f0f9ff)","var(--cm-line-entry,#7dd3fc)"],
  logic:["var(--c-run-soft,#f0fdfa)","var(--cm-line-logic,#5eead4)"],
  workers:["var(--hint-new-soft,#eef2ff)","var(--cm-line-workers,#a5b4fc)"],
  data:["var(--green-soft,#f0fdf4)","var(--cm-line-data,#86efac)"],
  outside:["var(--amber-soft,#fffbeb)","var(--cm-line-outside,#fcd34d)"]
};
const S = ".cmb-board ";
const STYLE = `.cmb-board{font-family:var(--font,-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",sans-serif)}
${S}.cmb-band{fill:var(--raised,#f8f9fb);stroke:var(--line,rgba(31,36,45,.14));stroke-width:1}
${S}.cmb-layer-pill{fill:var(--paper,#fff);stroke:var(--line2,rgba(31,36,45,.24))}
${Object.entries(BANDS).map(([k,[fill,line]])=>`${S}.cmb-layer[data-layer="${k}"] .cmb-band{fill:${fill};stroke:${line}}
${S}.cmb-layer[data-layer="${k}"] .cmb-layer-pill{stroke:${line}}
${S}.cmb-layer[data-layer="${k}"] .cmb-layer-name,${S}.cmb-layer[data-layer="${k}"] .cmb-lane-name{fill:${TONES[LAYER_TONE[k]][2]}}`).join("\n")}
${S}.cmb-subzone{fill:none;stroke:var(--ink3,#94a3b8);stroke-width:1;stroke-dasharray:5 3;opacity:.75}
${S}.cmb-layer-name{fill:var(--ink,#0f172a);font-size:12.5px;font-weight:700;letter-spacing:.03em}
${S}.cmb-layer-count{fill:var(--ink3,#64748b);font-size:12.5px}
${S}.cmb-layer-live{fill:var(--cm-editing-ink,#b45309);font-size:12.5px;font-weight:700}
${S}.cmb-layer-changed{fill:var(--cm-modified-ink,var(--green,#15803d));font-size:12.5px;font-weight:650}
${S}.cmb-lane-name{fill:var(--ink2,#475569);font-size:12px;font-weight:800;letter-spacing:.05em}
${S}.cmb-box{fill:var(--paper,#fff);stroke:var(--line2,rgba(31,36,45,.24));stroke-width:1.5}
${S}.cmb-pill .cmb-box{fill:var(--paper,#fff)}
${S}.cmb-fold .cmb-box{fill:var(--soft,#f2f3f6);stroke-dasharray:4 3}
${Object.entries(TONES).map(([k,[line,soft,ink]])=>`${S}.cmb-box.cmb-tone-${k}{stroke:${line}}
${S}.cmb-kind rect.cmb-tone-${k}{fill:${soft}}
${S}.cmb-kind text.cmb-tone-${k}{fill:${ink}}
${S}.cmb-dot.cmb-tone-${k}{fill:${line}}`).join("\n")}
${S}.cmb-kind rect{stroke:none}
${S}.cmb-kind text{font-size:11px;font-weight:700;letter-spacing:.04em}
${S}.cmb-name{fill:var(--ink,#0f172a);font-size:14px;font-weight:650}
${S}.cmb-pill .cmb-name{font-size:13px;font-weight:550}
${S}.cmb-swim-node .cmb-name{font-size:13px;font-weight:700}
${S}.cmb-role{fill:var(--ink2,#475569);font-size:12.5px}
${S}.cmb-sub{fill:var(--ink3,#64748b);font-size:11.5px}
${S}.cmb-file{fill:var(--ink3,#64748b);font-size:12px;font-family:var(--mono,ui-monospace,Menlo,monospace)}
${S}.cmb-drill rect{fill:var(--accent-soft,rgba(37,99,235,.1))}
${S}.cmb-drill text{fill:var(--accent-label,#1d4ed8);font-size:11.5px;font-weight:600}
${S}.cmb-drill.is-stub rect{fill:none;stroke:var(--accent,#2563eb);stroke-dasharray:3 2}
${S}.cmb-wire{fill:none;stroke:var(--ink3,#64748b);stroke-width:1.4;stroke-linejoin:round;stroke-linecap:round;stroke-dasharray:8 6;animation:cmb-dash 1.2s linear infinite}
${Object.entries(WIRE_COLORS).map(([k,c])=>`${S}.cmb-wire.cmb-w-${k}{stroke:${c}}
${S}.cmb-ah-${k}{fill:${c}}`).join("\n")}
${S}.cmb-ah{stroke:none}
${S}.cmb-wire.cmb-focus-wire,${S}.cmb-wire[data-bundle="1"]{stroke-width:2.2;stroke-dasharray:none;animation:none}
${S}.cmb-wire.is-view{stroke:var(--accent,#2563eb);stroke-width:2}
${S}.cmb-wire.cmb-swim-wire{stroke-width:1.8;opacity:.24;stroke-dasharray:none;animation:none}
${S}.cmb-wire.cmb-swim-wire.is-active{stroke-width:2.3;opacity:1;stroke-dasharray:8 6;animation:cmb-dash .95s linear infinite}
${S}.cmb-detail{display:none}
${S}.cmb-detail.is-lit{display:inline}
${S}.cmb-divider{stroke:var(--line2,rgba(31,36,45,.24));stroke-dasharray:3 3}
${S}.cmb-stage-head circle{fill:var(--ink3,#64748b)}
${S}.cmb-stage-head .cmb-stage-num{fill:var(--paper,#fff);font-size:11px;font-weight:700}
${S}.cmb-stage-head .cmb-stage-label{fill:var(--ink2,#475569);font-size:12px;font-weight:650}
${S}.cmb-stage-head.is-active circle{fill:var(--accent,#2563eb)}
${S}.cmb-stage-head.is-active .cmb-stage-label{fill:var(--accent-label,#1d4ed8)}
${S}.cmb-count rect{fill:var(--paper,#fff);stroke:var(--line2,rgba(31,36,45,.24))}
${S}.cmb-count text{fill:var(--ink2,#475569);font-size:11.5px;font-weight:600}
${S}.cmb-step circle{fill:var(--accent,#2563eb)}
${S}.cmb-step text{fill:var(--paper,#fff);font-size:11.5px;font-weight:700}
${S}.cmb-tag rect{fill:var(--paper,#fff);stroke:var(--line2,rgba(31,36,45,.24))}
${S}.cmb-tag text{fill:var(--ink2,#475569);font-size:11.5px;font-weight:650}
${S}.cmb-tag.is-run rect{fill:var(--cm-editing-soft,rgba(217,119,6,.15));stroke:var(--cm-editing,#d97706);stroke-width:1.4}
${S}.cmb-tag.is-run text{fill:var(--cm-editing-ink,#b45309);font-weight:700}
${S}.cmb-tag.is-done rect{fill:var(--cm-modified-soft,rgba(22,163,74,.13));stroke:var(--cm-modified,#16a34a);stroke-width:1.4}
${S}.cmb-tag.is-done text{fill:var(--cm-modified-ink,#15803d);font-weight:700}
${S}.cmb-card.is-step .cmb-box{stroke:var(--accent,#2563eb);stroke-width:2}
${S}.cmb-card.cmb-swim-node.is-lit .cmb-box{stroke-width:2.2}
${S}.cmb-card.is-dim,${S}.cmb-wire.is-dim{opacity:.3}
${S}.cmb-card.cmb-swim-node.is-dim{opacity:.45}
${S}.cmb-card.is-editing .cmb-box{stroke:var(--cm-editing,#d97706);stroke-width:2.6;fill:var(--cm-editing-fill,var(--paper,#fff))}
${S}.cmb-card.is-changed .cmb-box{stroke:var(--cm-modified,#16a34a);stroke-width:2.4;fill:var(--cm-modified-fill,var(--paper,#fff))}
${S}.cmb-card.is-new .cmb-box{stroke-dasharray:5 3}
${S}.cmb-halo{fill:none;stroke:var(--cm-editing,#d97706);stroke-width:5;opacity:0}
${S}.cmb-card.is-editing .cmb-halo{animation:cmb-pulse 1.6s ease-in-out infinite}
${S}.cmb-tag rect.cmb-tag-under,${S}.cmb-tag.is-run rect.cmb-tag-under,${S}.cmb-tag.is-done rect.cmb-tag-under{fill:var(--paper,#fff);stroke:none}
@keyframes cmb-pulse{0%,100%{opacity:0}50%{opacity:.35}}
@keyframes cmb-dash{to{stroke-dashoffset:-28}}
@media (prefers-reduced-motion:reduce){${S}.cmb-card.is-editing .cmb-halo{animation:none;opacity:.25}${S}.cmb-wire,${S}.cmb-wire.cmb-swim-wire.is-active{animation:none}}`;

const esc = value=>String(value ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"})[c]);
const num = n=>String(Math.round(n*10)/10);

// ---------- text ----------
const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/;
function charWidth(c,mono) {
  if (WIDE.test(c)) return 1;
  if (mono) return 0.64;
  if (c===" ") return 0.3;
  if (/[ilj.,:;'|!()[\]]/.test(c)) return 0.3;
  if (/[mwMW@%]/.test(c)) return 0.85;
  if (/[A-Z]/.test(c)) return 0.66;
  if (/[0-9]/.test(c)) return 0.58;
  return 0.54;
}
const measure = (text,size,{mono=false,bold=false}={})=>[...String(text)].reduce((w,c)=>w+charWidth(c,mono),0)*size*(bold?1.06:1);
// Words wrap; wide (CJK) characters break anywhere. Over maxLines the last line
// ends at a word: no "…", the full text is in the card's <title>. A word wider
// than the line is broken by characters only with `split` (else the text stops).
const TOKEN = /(\s+|[⺀-鿿豈-﫿])/g;
function tokens(text) {
  const out = [];
  String(text ?? "").trim().replace(TOKEN,"\u0000$1\u0000").split("\u0000").filter(Boolean)
    .forEach(t=>{ if (/^\s+$/.test(t)) { if (out.length) out[out.length-1].space = true; } else out.push({t,space:false}); });
  return out;
}
const widestWord = (text,size,style)=>Math.max(0,...tokens(text).map(t=>measure(t.t,size,style)));
function wrap(text,width,size,maxLines=Infinity,style={},split=true) {
  const spaced = tokens(text);
  if (!spaced.length) return [];
  const lines = [];
  let line = "", last = null;
  for (const tok of spaced) {
    if (lines.length>=maxLines) break;
    const glue = line && last?.space ? " " : "";
    let piece = tok.t;
    if (line && measure(line+glue+piece,size,style)>width) { lines.push(line); line = ""; if (lines.length>=maxLines) break; }
    if (!line && measure(piece,size,style)>width && !split) break;
    // A single word wider than the line is broken by characters.
    while (!line && measure(piece,size,style)>width && piece.length>1) {
      const chars = [...piece];
      let cut = 0, used = 0;
      for (const c of chars) {
        const w = measure(c,size,style);
        if (cut && used+w>width) break;
        used += w;
        cut++;
      }
      lines.push(chars.slice(0,cut).join(""));
      piece = chars.slice(cut).join("");
      if (lines.length>=maxLines) return lines;
    }
    line = line ? line+glue+piece : piece;
    last = tok;
  }
  if (line && lines.length<maxLines) lines.push(line);
  return lines.slice(0,maxLines);
}
// Strip trailing dangling connectors when a short badge or stage pill had to stop early.
function tidyShort(text,full) {
  if (!text || text===full) return text;
  const cleaned = text.replace(/[,:;·/-]+$/,"").replace(/\s+(?:on|and|or|the|of|for|in|to|with|by|from|at|as|a|an|your|its|into|over)$/i,"").trim();
  return cleaned || text;
}
function shortStageLabel(text) {
  const full = String(text || "").trim();
  if (full.length<=26) return full;
  return tidyShort(fit(full,165,12,{bold:true}),full);
}
// One line that fits, ending at a whole word where it can.
function fit(text,width,size,style) {
  return wrap(text,width,size,1,style)[0] || "";
}
// A path shown whole: lines break after a "/", a part too long for the line
// after a "-", "_" or ".", and only then by characters.
function wrapPath(file,width,size) {
  const lines = [], fits = t=>measure(t,size,{mono:true})<=width;
  let line = "";
  const add = (piece,next)=>{
    if (line && !fits(line+piece)) { lines.push(line); line = ""; }
    if (!line && !fits(piece)) {
      if (next) return next(piece);
      const more = wrap(piece,width,size,Infinity,{mono:true});
      lines.push(...more.slice(0,-1));
      line = more.at(-1) || "";
    } else line += piece;
  };
  const inner = part=>part.split(/(?<=[-_.])(?=.)/).forEach(p=>add(p));
  for (const part of String(file).split(/(?<=\/)/)) add(part,inner);
  if (line) lines.push(line);
  return lines;
}


function architectureNodes(page) {
  const d = (page.diagrams || []).find(x=>x.type==="architecture");
  const byEntity = new Map();
  for (const ref of Object.values(d?.elementMap?.nodes || {})) if (ref?.entityId && !byEntity.has(ref.entityId)) byEntity.set(ref.entityId,ref);
  return byEntity;
}
function regionColor(page) {
  return new Map((page.regions || []).map((r,i)=>[r.id,AREA[r.color] || Object.keys(AREA)[i%6]]));
}
// Arrowheads for bundles, view paths and swimlane wires; module bus wires carry none.
const DEFS = `<defs>${Object.keys(WIRE_COLORS).map(k=>`<marker id="cmb-arr-${k}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path class="cmb-ah cmb-ah-${k}" d="M1 1L9 5L1 9Z"/></marker>`).join("")}</defs>`;
const widthOf = opts=>Math.round(Math.min(4096,Math.max(320,Number(opts.width) || 1080)));

// ---------- routing ----------
// An endpoint is a card or a band: rows [top..bottom] in the board's global row
// list, a fraction across the board (for picking a margin side), and later a rect.
// Channel c lies above row c (0 = above the first row, R = below the last).
function classify(wire) {
  const {a,b} = wire;
  if (a.card && b.card && a.row===b.row) {
    const lo = Math.min(a.col,b.col), hi = Math.max(a.col,b.col);
    wire.route = hi-lo===1 ? "side" : "under";
    wire.c1 = a.row+1;
  } else if (b.top===a.bottom+1) {
    wire.route = "z";
    wire.c1 = b.top;
  } else {
    // A skip: an alley between the cards of the rows it passes, else a side margin.
    wire.route = "margin";
    wire.c1 = a.bottom+1;
    wire.c2 = b.top;
  }
}
// Greedy first-fit lanes. Two items conflict when their intervals overlap and,
// for the detail pool, when they also share an endpoint (only one card's wires
// are shown at a time there).
function assignLanes(items,shared) {
  const lanes = [];
  for (const item of items) {
    let k = 0;
    for (;;k++) {
      const lane = lanes[k] || (lanes[k] = []);
      const clash = lane.some(o=>o.lo<=item.hi && item.lo<=o.hi && (!shared || o.ends.some(e=>item.ends.includes(e))));
      if (!clash) { lane.push(item); item.lane = k; break; }
    }
  }
  return lanes.length;
}
function pathOf(points) {
  const pts = [];
  for (const p of points) {
    const last = pts[pts.length-1];
    if (last && Math.abs(last.x-p.x)<0.05 && Math.abs(last.y-p.y)<0.05) continue;
    const prev = pts[pts.length-2];
    // Merge collinear runs.
    if (prev && last && ((Math.abs(prev.x-last.x)<0.05 && Math.abs(last.x-p.x)<0.05) || (Math.abs(prev.y-last.y)<0.05 && Math.abs(last.y-p.y)<0.05))) pts.pop();
    pts.push(p);
  }
  return {d:pts.map((p,i)=>(i?"L":"M")+num(p.x)+" "+num(p.y)).join(" "),points:pts};
}
// Open x intervals inside [lo, hi] once the blocked ones are taken out.
function freeIntervals(lo,hi,blocked) {
  const out = [];
  let at = lo;
  for (const [a,b] of [...blocked].sort((p,q)=>p[0]-q[0])) {
    if (a>at) out.push([at,Math.min(a,hi)]);
    at = Math.max(at,b);
    if (at>=hi) break;
  }
  if (at<hi) out.push([at,hi]);
  return out.filter(([a,b])=>b>=a);
}
const markerOf = w=>w.bundle || w.view || w.arrow ? ` marker-end="url(#cmb-arr-${w.tone})"`+(w.both ? ` marker-start="url(#cmb-arr-${w.tone})"` : "") : "";

// ---------- render ----------
function renderBoard(page,opts={}) {
  if (opts.chart==="swimlane") return renderSwimlane(page,opts);
  const width = widthOf(opts);
  const level = LEVELS.includes(opts.level) ? opts.level : "modules";
  const language = opts.language==="zh" ? "zh" : "en";
  const words = WORDS[language];
  const view = opts.view && Array.isArray(opts.view.steps) ? opts.view : null;
  const liveEntities = opts.live?.entities || null;
  const entities = new Map((page?.entities || []).map(e=>[e.id,e]));
  const archNodes = architectureNodes(page || {});
  const colors = regionColor(page || {});
  const regions = new Map((page?.regions || []).map(r=>[r.id,r]));
  const manyRegions = regions.size>1;

  // Bands and their rows of card keys.
  // A folded layer keeps its edited, changed and view-step modules out of the
  // fold, so their marks, wires and live highlight still show.
  const pinned = new Set([...(view ? view.steps.map(s=>s.entityId) : []),
    ...Object.entries(liveEntities || {}).filter(([,v])=>v?.state==="editing" || v?.state==="changed").map(([id])=>id)]);
  // Focus (a Task's own picture): only the layers that hold its modules, those modules
  // as cards, every other module of the layer in one "+N", and only the links between them.
  const focusIds = new Set([...(opts.focus || [])].filter(id=>entities.has(id)));
  const focus = !view && focusIds.size>0;
  const bandsIn = rowsOf(page || {}).map(b=>{
    if (focus) {
      const all = [...b.rows.flat(),...b.folded], kept = all.filter(id=>focusIds.has(id));
      return kept.length ? {...b,rows:[kept],folded:all.filter(id=>!focusIds.has(id))} : null;
    }
    const out = b.folded.filter(id=>pinned.has(id));
    if (!out.length) return b;
    const rows = b.rows.map(r=>[...r]);
    rows[rows.length-1].push(...out);
    return {...b,rows,folded:b.folded.filter(id=>!pinned.has(id))};
  }).filter(Boolean);
  const areaMax = width-2*MARGIN_MIN-2*PADX;
  // A drill badge's text, shared by the layout and the card.
  const badgeOf = key=>{
    const e = entities.get(key), ref = archNodes.get(key) || {};
    const drill = ref.drillPageId || e?.childPageId || null;
    if (!drill) return null;
    const ready = !!ref.drillReady || !!e?.childPageId && ref.drillReady!==false && ref.entityCount!=null;
    const text = ready && ref.entityCount ? ref.entityCount+" ›" : ready ? "›" : "+";
    return {drill,ready,text,w:Math.ceil(measure(text,11.5,{bold:true}))+13};
  };
  const layerMap = layerOf(page || {});
  // Tone: the module's area when the page has several, else its layer.
  const toneOf = key=>{
    const e = entities.get(key), layer = layerMap.get(key);
    return (manyRegions && colors.get(e?.regionId)) || LAYER_TONE[layer] || "slate";
  };
  const kindOf = key=>{
    const e = entities.get(key);
    if (!e) return "";
    if (manyRegions) { const r = regions.get(e.regionId); return String(r?.short || r?.shortLabel || r?.label || ""); }
    return String(e.kind || "").toUpperCase();
  };
  // The Files stop: each module's first files, entry points first.
  const filesFor = new Map();
  if (level==="files") {
    const rowsAll = Array.isArray(opts.files) ? opts.files : rankPageFiles(page || {});
    const roleRank = r=>r.isEntry || r.role==="entry" ? 0 : r.role==="core" || r.tier==="direct_def" ? 1 : 2;
    for (const e of page?.entities || []) {
      const mine = rowsAll.filter(r=>(r.entityIds || []).includes(e.id));
      filesFor.set(e.id,mine.map((r,i)=>({r,i})).sort((p,q)=>roleRank(p.r)-roleRank(q.r) || p.i-q.i).slice(0,FILES_SHOWN).map(p=>p.r.path));
    }
  }
  // Cards are wide enough for their longest name word (and, at the Files stop,
  // their longest path part), so names and file names never split mid-word.
  const cardMinOf = ids=>Math.max(CARD_MIN,...ids.map(id=>{
    const part = Math.max(0,...(filesFor.get(id) || []).flatMap(f=>f.split(/(?<=\/)/)).map(t=>measure(t,12,{mono:true})));
    return Math.ceil(Math.max(widestWord(entities.get(id)?.displayName || id,14,{bold:true}),part))+24;
  }));
  const singleParentLayer = new Set(bandsIn.map(b=>b.layer)).size<=1;
  const bands = [], rows = [], cards = new Map(), foldOf = new Map();
  for (const [bi,b] of bandsIn.entries()) {
    const bandKey = b.key || b.layer;
    const keys = b.rows.map(r=>[...r]);
    const foldKey = b.folded.length ? "fold-"+bandKey : null;
    if (foldKey) { keys[keys.length-1].push(foldKey); for (const id of b.folded) foldOf.set(id,foldKey); }
    const band = {index:bi,key:bandKey,layer:b.layer,sublayer:b.sublayer || null,
      label:bandLabel(b.layer,b.sublayer,language,{compact:singleParentLayer}),
      entityIds:[...b.rows.flat(),...b.folded],folded:b.folded,foldKey,rows:[]};
    // Screens with both a command line and pages: the shell keeps to the left, in its own frame.
    const isCli = id=>entities.get(id)?.kind==="cli";
    band.split = level!=="layers" && b.layer==="surface" && band.entityIds.some(isCli) && band.entityIds.some(id=>entities.get(id)?.kind==="ui");
    if (band.split) for (const r of keys) r.sort((p,q)=>Number(isCli(q))-Number(isCli(p)));
    const perRowMax = Math.max(1,Math.floor((areaMax+GAP)/(Math.min(areaMax,cardMinOf(b.rows.flat()))+GAP)));
    const bandRows = level==="layers" ? [keys.flat()] : keys.flatMap(r=>{
      // Split evenly (5 over two rows is 3+2, never 4+1), keeping the order.
      const out = [], n = Math.ceil(r.length/perRowMax);
      for (let i=0,at=0;i<n;i++) { const k = Math.ceil((r.length-at)/(n-i)); out.push(r.slice(at,at+k)); at += k; }
      return out;
    });
    for (const r of bandRows) {
      const row = {index:rows.length,band,keys:r,cli:band.split ? r.filter(isCli).length : 0};
      if (row.cli===r.length) row.cli = 0;
      rows.push(row);
      band.rows.push(row);
      r.forEach((key,col)=>cards.set(key,{key,entityId:key===foldKey?null:key,layer:b.layer,sublayer:b.sublayer || null,band,row:row.index,col,count:r.length,
        top:row.index,bottom:row.index,card:true,frac:(col+0.5)/r.length,fold:key===foldKey ? b.folded : null}));
    }
    band.top = band.rows[0].index;
    band.bottom = band.rows.at(-1).index;
    band.frac = 0.5;
    bands.push(band);
  }
  const bandOf = new Map(bands.map(b=>[b.key,b]));
  const cardKey = id=>cards.has(id) ? id : foldOf.get(id) || null;

  // Wires: the view's own steps, else every link (≤32 pairs), else layer bundles plus hidden details.
  const links = linksOf(page || {});
  const pairs = new Map();
  const addPair = (from,to,count=1)=>{
    const f = cardKey(from), t = cardKey(to);
    if (!f || !t || f===t) return;
    const id = [f,t].sort().join("|");
    const old = pairs.get(id);
    if (old) { old.count += count; if (old.from!==f) old.both = true; return; }
    pairs.set(id,{from:f,to:t,count,both:false});
  };
  const wires = [];
  const viewSteps = new Map();
  const toneFrom = key=>LAYER_WIRE[cards.get(key)?.layer] || "run";
  if (view) {
    for (const s of view.steps) { const k = cardKey(s.entityId); if (k && !viewSteps.has(k)) viewSteps.set(k,s); }
    for (const [from,to] of view.links || []) addPair(from,to);
    for (const p of pairs.values()) wires.push({...p,pool:"main",bundle:false,view:true,tone:"ask",cls:"cmb-wire is-view"});
  } else {
    for (const l of links) if (!focus || focusIds.has(l.from) && focusIds.has(l.to)) addPair(l.from,l.to);
    const bundled = !focus && (level==="layers" || pairs.size>ALL_WIRES_MAX);
    if (focus) for (const p of pairs.values()) wires.push({...p,pool:"main",bundle:false,arrow:true,tone:toneFrom(p.from),cls:"cmb-wire cmb-focus-wire"});
    else if (!bundled) for (const p of pairs.values()) wires.push({...p,pool:"main",bundle:false,tone:toneFrom(p.from),cls:"cmb-wire"});
    else {
      const byLayers = new Map();
      for (const p of pairs.values()) {
        const la = cards.get(p.from).band, lb = cards.get(p.to).band;
        if (la===lb) continue;
        const [hi,lo] = la.index<lb.index ? [la,lb] : [lb,la];
        const id = hi.key+"|"+lo.key;
        const old = byLayers.get(id) || {from:hi.key,to:lo.key,count:0,down:0};
        old.count += p.count;
        old.down += la.index<lb.index ? 1 : 0;
        byLayers.set(id,old);
      }
      for (const w of byLayers.values()) {
        // Arrow toward where most of its links go.
        const up = w.down*2<w.count;
        const from = up?w.to:w.from;
        wires.push({from,to:up?w.from:w.to,count:w.count,pool:"main",bundle:true,layerWire:true,tone:LAYER_WIRE[bandOf.get(from)?.layer || from] || "run",cls:"cmb-wire"});
      }
      if (level!=="layers") for (const p of pairs.values()) wires.push({...p,pool:"detail",bundle:false,tone:toneFrom(p.from),cls:"cmb-wire cmb-detail"});
    }
  }
  // View paths keep the accent (their class stays "cmb-wire is-view"); the rest take their source layer's tone.
  for (const w of wires) if (!w.view) w.cls += " cmb-w-"+w.tone;
  // Endpoints: upper (a) and lower (b) in row order; `reversed` when the link points up.
  for (const w of wires) {
    const ea = w.layerWire ? bandOf.get(w.from) : cards.get(w.from), eb = w.layerWire ? bandOf.get(w.to) : cards.get(w.to);
    const upper = ea.top<eb.top || (ea.top===eb.top && (ea.col ?? 0)<=(eb.col ?? 0));
    w.a = upper ? ea : eb;
    w.b = upper ? eb : ea;
    w.reversed = !upper;
    w.ends = [w.from,w.to];
    classify(w);
  }

  // Card names and text: the name whole (wrapped at spaces), the role over what
  // is left of three lines (at least one), then file paths whole. A small badge
  // with the module's area (or kind) and the drill badge share the top line.
  const nameOf = key=>{
    const c = cards.get(key);
    return c.fold ? words.more(c.fold.length) : entities.get(key)?.displayName || key;
  };
  const cardText = c=>{
    const e = entities.get(c.key), badge = badgeOf(c.key);
    const tw = c.w-22;
    c.badge = badge;
    const kind = kindOf(c.key);
    c.kind = kind ? tidyShort(fit(kind,tw-(badge ? badge.w+6 : 0)-12,11,{bold:true}),kind) : "";
    c.head = c.kind || badge ? KIND_H : 0;
    const word = widestWord(nameOf(c.key),14,{bold:true});
    // Wide side margins can leave a card a little under its planned width: the name shrinks rather than split.
    c.nameSize = word>tw ? Math.max(11,Math.floor(14*tw/word*2)/2) : 14;
    c.nameLines = wrap(nameOf(c.key),tw,c.nameSize,Infinity,{bold:true});
    c.roleLines = wrap(e?.responsibility || e?.subtitle || "",tw,12.5,Math.max(2,4-c.nameLines.length),{},false);
    let bottom = c.head+23+(c.nameLines.length-1)*18+(c.roleLines.length ? 17+(c.roleLines.length-1)*16 : 0);
    c.fileLines = [];
    if (level==="files") for (const file of filesFor.get(c.key) || []) {
      const lines = wrapPath(file,tw,12);
      c.fileLines.push({file,lines,y:bottom+(c.fileLines.length ? 19 : 22)});
      bottom = c.fileLines.at(-1).y+(lines.length-1)*15;
    }
    return Math.ceil(bottom+13);
  };
  const liveCount = new Map();
  if (liveEntities) for (const [id,v] of Object.entries(liveEntities)) {
    const layer = layerMap.get(id);
    if (!layer) continue;
    const n = liveCount.get(layer) || {editing:0,changed:0};
    if (v?.state==="editing") n.editing++; else if (v?.state==="changed") n.changed++;
    liveCount.set(layer,n);
  }
  // Each band's header pill: name, module count and its live count.
  for (const band of bands) {
    const n = liveCount.get(band.key);
    const live = n?.editing ? {cls:"cmb-layer-live",text:words.editing(n.editing)} : n?.changed ? {cls:"cmb-layer-changed",text:words.changed(n.changed)} : null;
    const nameW = measure(band.label,12.5,{bold:true})*1.04, countW = measure(String(band.entityIds.length),12.5);
    band.head = {live,nameW,countW,w:Math.ceil(11+nameW+7+countW+(live ? 8+measure(live.text,12.5,{bold:true}) : 0)+11)};
  }

  // Horizontal layout for a given side margin.
  let x0 = 0, x1 = width, areaX = 0, areaW = width;
  const layoutX = margin=>{
    x0 = margin; x1 = width-margin;
    areaX = x0+PADX; areaW = x1-PADX-areaX;
    if (level==="layers") {
      for (const band of bands) {
        let x = areaX, line = 0;
        for (const key of band.rows[0].keys) {
          const c = cards.get(key);
          const w = Math.min(areaW,Math.ceil(measure(nameOf(key),13,{bold:true}))+24);
          if (x>areaX && x+w>areaX+areaW) { x = areaX; line++; }
          c.x = x; c.w = w; c.line = line; c.h = PILL_H;
          x += w+PILL_GAP;
        }
        band.lines = line+1;
      }
    } else {
      for (const band of bands) {
        const most = Math.max(...band.rows.map(r=>r.keys.length));
        const extra = band.rows.some(r=>r.cli) ? SUB_GAP : 0;
        const cw = Math.min(Math.max(CARD_MAX,cardMinOf(band.entityIds.filter(id=>cards.has(id)))),(areaW-(most-1)*GAP-extra)/most);
        for (const row of band.rows) {
          // Spare room is shared evenly before, between and after the cards,
          // so the gaps open into alleys that skip-row wires can drop through.
          // In a focused picture the "+N" card is a small one beside the Task's modules.
          const wOf = key=>focus && cards.get(key).fold ? FOCUS_FOLD_W : cw;
          const n = row.keys.length, rowW = row.keys.reduce((sum,key)=>sum+wOf(key),0)+(n-1)*GAP+(row.cli ? SUB_GAP : 0);
          const spare = Math.max(0,areaW-rowW)/(n+1);
          let x = areaX+spare;
          let h = 72;
          row.keys.forEach((key,i)=>{
            const c = cards.get(key);
            c.x = x; c.w = wOf(key);
            x += c.w+GAP+spare+(i===row.cli-1 ? SUB_GAP : 0);
            if (!c.fold) h = Math.max(h,cardText(c));
          });
          row.h = h;
          for (const key of row.keys) cards.get(key).h = h;
        }
      }
    }
    for (const band of bands) { band.x = areaX; band.w = areaW; band.pill = {x:x0+12,w:band.head.w}; }
  };
  const centre = ep=>ep.card ? ep.x+ep.w/2 : areaX+areaW/2;

  // Skip-row wires drop through an open alley: an x at least ALLEY_CLEAR from
  // every card in the rows they pass and from those bands' header pills, ALLEY_STEP
  // from another alley over the same rows. The rest go to the side margins.
  const assignAlleys = ()=>{
    const taken = {main:[],detail:[]};
    const skips = wires.filter(w=>w.route==="margin" || w.route==="alley");
    for (const w of skips) { w.route = "margin"; delete w.ax; }
    const order = skips.map((w,i)=>({w,i})).sort((p,q)=>(p.w.c2-p.w.c1)-(q.w.c2-q.w.c1) || p.i-q.i).map(p=>p.w);
    for (const w of order) {
      const blocked = [];
      for (let r=w.a.bottom+1;r<w.b.top;r++) for (const key of rows[r].keys) {
        const c = cards.get(key);
        blocked.push([c.x-ALLEY_CLEAR,c.x+c.w+ALLEY_CLEAR]);
      }
      for (const band of bands) if (band.top>w.a.bottom && band.top<w.b.top) blocked.push([band.pill.x-ALLEY_CLEAR,band.pill.x+band.pill.w+ALLEY_CLEAR]);
      const target = (centre(w.a)+centre(w.b))/2;
      const clash = x=>taken[w.pool].some(t=>t.c1<=w.c2 && w.c1<=t.c2 && Math.abs(t.x-x)<ALLEY_STEP-0.01);
      let best = null;
      for (const [lo,hi] of freeIntervals(x0+12,x1-12,blocked)) {
        const start = Math.min(hi,Math.max(lo,target));
        for (let k=0;k<80;k++) {
          const d = Math.ceil(k/2)*ALLEY_STEP, x = start+(k%2 ? d : -d);
          if (start-d<lo && start+d>hi) break;
          if (x<lo || x>hi || clash(x)) continue;
          if (!best || Math.abs(x-target)<best.d-0.01) best = {x,d:Math.abs(x-target)};
          break;
        }
      }
      if (!best) continue;
      w.route = "alley";
      w.ax = best.x;
      taken[w.pool].push({c1:w.c1,c2:w.c2,x:best.x});
    }
  };
  // Margin lanes (in channel-index space), per pool and side.
  const planMargins = ()=>{
    const sideCount = {left:0,right:0};
    for (const w of wires.filter(w=>w.route==="margin")) {
      const f = (w.a.frac+w.b.frac)/2;
      w.side = Math.abs(f-0.5)<0.01 ? (sideCount.left<=sideCount.right ? "left" : "right") : f<0.5 ? "left" : "right";
      sideCount[w.side]++;
    }
    let lanes = 0;
    for (const pool of ["main","detail"]) for (const side of ["left","right"]) {
      const items = wires.filter(w=>w.route==="margin" && w.pool===pool && w.side===side).map(w=>({w,lo:w.c1,hi:w.c2,ends:w.ends}));
      lanes = Math.max(lanes,assignLanes(items,pool==="detail"));
      for (const it of items) it.w.mlane = it.lane;
    }
    return lanes;
  };
  // Alleys depend on where cards sit, which depends on the margins: settle both.
  let margin = MARGIN_MIN;
  for (let pass=0;;pass++) {
    layoutX(margin);
    assignAlleys();
    const need = Math.max(MARGIN_MIN,14+planMargins()*6);
    if (need<=margin || pass>=4) break;
    margin = need;
  }
  const marginX = w=>w.route==="alley" ? w.ax : w.side==="left" ? Math.max(2,x0-8-w.mlane*6) : Math.min(width-2,x1+8+w.mlane*6);
  const bandArea = {x:areaX,w:areaW};

  // Ports along each side, ordered by where the other end goes. A top port in a
  // band's first row keeps right of the band's header pill.
  const ports = new Map();
  const portList = (ep,side)=>{
    const id = (ep.card ? "c:"+ep.key : "b:"+ep.key)+":"+side;
    if (!ports.has(id)) ports.set(id,{ep,side,list:[]});
    return ports.get(id).list;
  };
  for (const w of wires) {
    if (w.route==="side") continue;
    const toward = e=>w.route==="margin" ? (w.side==="left" ? -1e6-w.mlane : 1e6+w.mlane) : w.route==="alley" ? w.ax : centre(e);
    portList(w.a,"bottom").push({w,end:"a",key:toward(w.b)});
    portList(w.b,w.route==="under" ? "bottom" : "top").push({w,end:"b",key:toward(w.a)});
  }
  for (const {ep,side,list} of ports.values()) {
    list.sort((p,q)=>p.key-q.key || (p.w.from+p.w.to<q.w.from+q.w.to ? -1 : 1));
    const x = ep.card ? ep.x : bandArea.x, span = ep.card ? ep.w : bandArea.w;
    // Bands keep their bundle ports near the middle, cards spread over the edge.
    const inset = ep.card ? Math.min(14,span/6) : span*0.2;
    let lo = x+inset, hi = x+span-inset;
    const band = ep.card ? ep.band : ep;
    if (side==="top" && (!ep.card || ep.row===band.top)) {
      const clear = band.pill.x+band.pill.w+8;
      if (clear>lo && hi-clear>=12) lo = clear;
    }
    const mid = x+span/2;
    list.forEach((p,i)=>{
      p.w[p.end==="a" ? "pa" : "pb"] = list.length===1 && ep.card && mid>=lo ? mid :
        list.length===1 ? (lo+hi)/2 : lo+(hi-lo)*(i+1)/(list.length+1);
    });
  }

  // Channel lanes (in x), per pool.
  const channels = new Map();
  const chan = c=>{ if (!channels.has(c)) channels.set(c,{main:[],detail:[]}); return channels.get(c); };
  for (const w of wires) {
    if (w.route==="side") continue;
    const seg = (c,from,to,slot)=>{
      if (Math.abs(from-to)<1.5 && w.route==="z") { w[slot] = null; return; }
      chan(c)[w.pool].push({w,slot,lo:Math.min(from,to)-5,hi:Math.max(from,to)+5,ends:w.ends});
    };
    if (w.route==="z" || w.route==="under") seg(w.c1,w.pa,w.pb,"lane1");
    else { seg(w.c1,w.pa,marginX(w),"lane1"); seg(w.c2,marginX(w),w.pb,"lane2"); }
  }
  const laneCount = new Map();
  for (const [c,pools] of channels) {
    let n = 0;
    for (const pool of ["main","detail"]) {
      n = Math.max(n,assignLanes(pools[pool],pool==="detail"));
      for (const it of pools[pool]) it.w[it.slot] = it.lane;
    }
    laneCount.set(c,n);
  }

  // Vertical layout. A channel above a band's first row keeps HEAD_CLEAR free at
  // its bottom for the band's header pill.
  const R = rows.length;
  const chanTop = new Map(), chanH = new Map();
  const needH = c=>{ const n = laneCount.get(c) || 0; return n ? 2*LPAD+(n-1)*LANE : 0; };
  let y = TOP;
  const open = c=>{
    const bandTop = c>0 && c<R && rows[c].band!==rows[c-1].band;
    const base = c===0 || c===R ? 0 : bandTop ? BAND_GAP : ROW_GAP;
    const head = bandTop ? HEAD_CLEAR : 0;
    const lanes = Math.max(base-head,needH(c));
    chanTop.set(c,y); chanH.set(c,lanes);
    y += lanes+head;
  };
  for (const band of bands) {
    open(band.top);
    band.y = y;
    y += PADV_TOP;
    for (const row of band.rows) {
      if (row!==band.rows[0]) open(row.index);
      row.y = y;
      if (level==="layers") {
        const pillsH = band.lines*PILL_H+(band.lines-1)*PILL_GAP;
        row.h = Math.max(pillsH,BAND_MIN-PADV_TOP-PADV);
        for (const key of row.keys) { const c = cards.get(key); c.y = y+(row.h-pillsH)/2+c.line*(PILL_H+PILL_GAP); }
      } else for (const key of row.keys) cards.get(key).y = y;
      y += row.h;
    }
    y += PADV;
    band.h = y-band.y;
  }
  open(R);
  const height = Math.ceil(y+BOTTOM);
  const laneY = (c,k)=>{
    const n = laneCount.get(c) || 1, h = chanH.get(c);
    return chanTop.get(c)+(h-(n-1)*LANE)/2+k*LANE;
  };
  const midY = c=>chanTop.get(c)+chanH.get(c)/2;

  // Wire geometry.
  const bottomOf = ep=>ep.y+ep.h;
  const topOf = ep=>ep.y;
  for (const w of wires) {
    const {a,b} = w;
    let pts;
    if (w.route==="side") {
      const left = a.x<b.x ? a : b, right = left===a ? b : a, my = a.y+Math.min(a.h,b.h)/2;
      pts = [{x:left.x+left.w,y:my},{x:right.x,y:my}];
      if (left!==a) pts.reverse();
    } else if (w.route==="z") {
      const ly = w.lane1==null ? midY(w.c1) : laneY(w.c1,w.lane1);
      pts = [{x:w.pa,y:bottomOf(a)},{x:w.pa,y:ly},{x:w.pb,y:ly},{x:w.pb,y:topOf(b)}];
    } else if (w.route==="under") {
      const ly = laneY(w.c1,w.lane1);
      pts = [{x:w.pa,y:bottomOf(a)},{x:w.pa,y:ly},{x:w.pb,y:ly},{x:w.pb,y:bottomOf(b)}];
    } else {
      const mx = marginX(w), y1 = laneY(w.c1,w.lane1), y2 = laneY(w.c2,w.lane2);
      pts = [{x:w.pa,y:bottomOf(a)},{x:w.pa,y:y1},{x:mx,y:y1},{x:mx,y:y2},{x:w.pb,y:y2},{x:w.pb,y:topOf(b)}];
    }
    if (w.reversed && w.route!=="side") pts.reverse();
    const out = pathOf(pts);
    w.d = out.d;
    w.points = out.points;
  }

  // ---------- SVG ----------
  const parts = [DEFS], heads = [];
  for (const band of bands) {
    const px = band.pill.x, py = band.y-HEAD_UP, ty = py+HEAD_H/2+4;
    const head = [`<rect class="cmb-layer-pill" x="${num(px)}" y="${num(py)}" width="${band.pill.w}" height="${HEAD_H}" rx="6"/>`,
      `<text class="cmb-layer-name" x="${num(px+10)}" y="${num(ty)}">${esc(band.label)}</text>`,
      `<text class="cmb-layer-count" x="${num(px+10+band.head.nameW+7)}" y="${num(ty)}">${band.entityIds.length}</text>`];
    if (band.head.live) head.push(`<text class="${band.head.live.cls}" x="${num(px+10+band.head.nameW+7+band.head.countW+8)}" y="${num(ty)}">${esc(band.head.live.text)}</text>`);
    // The command-line shell's own frame on a Screens row that also has pages.
    const subs = band.rows.filter(r=>r.cli).map(r=>{
      const first = cards.get(r.keys[0]), last = cards.get(r.keys[r.cli-1]);
      return `<rect class="cmb-subzone" x="${num(first.x-6)}" y="${num(r.y-6)}" width="${num(last.x+last.w-first.x+12)}" height="${num(r.h+12)}" rx="12"/>`;
    });
    // A focused picture is narrow: its layer names are drawn over the wires, never crossed by them.
    if (focus) heads.push(`<g class="cmb-layer cmb-layer-head" data-layer="${band.layer}"${band.sublayer ? ` data-sublayer="${band.sublayer}"` : ""}>${head.join("")}</g>`);
    parts.push(`<g class="cmb-layer" data-layer="${band.layer}"${band.sublayer ? ` data-sublayer="${band.sublayer}"` : ""}><rect class="cmb-band" x="${num(x0)}" y="${num(band.y)}" width="${num(x1-x0)}" height="${num(band.h)}" rx="12"/>${subs.join("")}${focus ? "" : head.join("")}</g>`);
  }
  const wireSvg = w=>`<path class="${w.cls}" data-from="${esc(w.from)}" data-to="${esc(w.to)}" data-bundle="${w.bundle?1:0}"${w.count>1?` data-count="${w.count}"`:""}${w.both?" data-both=\"1\"":""}${markerOf(w)} d="${w.d}"/>`;
  const mainWires = wires.filter(w=>w.pool==="main"), details = wires.filter(w=>w.pool==="detail");
  parts.push(`<g class="cmb-wires">${mainWires.map(wireSvg).join("")}</g>`);
  if (details.length) parts.push(`<g class="cmb-details">${details.map(wireSvg).join("")}</g>`);
  parts.push(...heads);
  // Bundle counts sit on the longest horizontal run (or the middle of a straight one).
  for (const w of mainWires.filter(w=>w.bundle)) {
    let best = null;
    for (let i=1;i<w.points.length;i++) {
      const p = w.points[i-1], q = w.points[i], len = Math.abs(q.x-p.x)+Math.abs(q.y-p.y);
      const horizontal = Math.abs(p.y-q.y)<0.05;
      const score = len+(horizontal?1000:0);
      if (!best || score>best.score) best = {score,x:(p.x+q.x)/2,y:(p.y+q.y)/2};
    }
    const text = String(w.count), tw = Math.ceil(measure(text,11,{bold:true}))+12;
    parts.push(`<g class="cmb-count" data-from="${esc(w.from)}" data-to="${esc(w.to)}"><rect x="${num(best.x-tw/2)}" y="${num(best.y-8)}" width="${tw}" height="16" rx="8"/><text x="${num(best.x)}" y="${num(best.y+4)}" text-anchor="middle">${esc(text)}</text></g>`);
  }

  const boxes = {}, nodes = {};
  for (const [key,c] of cards) {
    const e = entities.get(key), ref = archNodes.get(key) || {};
    const live = c.fold ? null : liveEntities?.[key];
    const step = viewSteps.get(key);
    const cls = ["cmb-card",level==="layers" ? "cmb-pill" : "",c.fold ? "cmb-fold" : "",
      view ? (step ? "is-step" : "is-dim") : "",
      live?.state==="editing" ? "is-editing" : live?.state==="changed" ? "is-changed" : "",live?.isNew ? "is-new" : ""].filter(Boolean).join(" ");
    const drill = c.fold ? null : ref.drillPageId || e?.childPageId || null;
    const attrs = `class="${cls}" data-entity="${esc(c.fold ? "" : key)}" data-layer="${c.layer}"${c.sublayer ? ` data-sublayer="${c.sublayer}"` : ""}${drill ? ` data-drill="${esc(drill)}"` : ""}`+
      (c.fold ? ` data-key="${esc(key)}" data-entities="${esc(c.fold.join(" "))}"` : "")+` tabindex="0" role="button"`;
    const name = nameOf(key);
    const tone = c.fold ? "" : " cmb-tone-"+toneOf(key);
    const inner = [];
    inner.push(`<title>${esc(c.fold ? c.fold.map(id=>entities.get(id)?.displayName || id).join(", ") : [name,e?.responsibility].filter(Boolean).join("\n"))}</title>`);
    const rx = level==="layers" ? 12 : 10;
    inner.push(`<rect class="cmb-halo" x="${num(c.x-3)}" y="${num(c.y-3)}" width="${num(c.w+6)}" height="${num(c.h+6)}" rx="${rx+3}"/>`);
    inner.push(`<rect class="cmb-box${tone}" x="${num(c.x)}" y="${num(c.y)}" width="${num(c.w)}" height="${num(c.h)}" rx="${rx}"/>`);
    if (level==="layers") {
      inner.push(`<text class="cmb-name" x="${num(c.x+c.w/2)}" y="${num(c.y+18.5)}" text-anchor="middle">${esc(fit(name,c.w-14,13,{bold:true}))}</text>`);
    } else if (c.fold) {
      inner.push(`<text class="cmb-name" x="${num(c.x+c.w/2)}" y="${num(c.y+c.h/2+5)}" text-anchor="middle">${esc(name)}</text>`);
    } else {
      if (c.kind) {
        const kw = Math.ceil(measure(c.kind,11,{bold:true})*1.05)+12;
        inner.push(`<g class="cmb-kind"><rect class="${tone.trim()}" x="${num(c.x+10)}" y="${num(c.y+8)}" width="${kw}" height="18" rx="9"/><text class="${tone.trim()}" x="${num(c.x+16)}" y="${num(c.y+21)}">${esc(c.kind)}</text></g>`);
      }
      const badge = c.badge, badgeW = badge ? badge.w : 0;
      if (badge) inner.push(`<g class="cmb-drill${badge.ready ? "" : " is-stub"}"><rect x="${num(c.x+c.w-badgeW-8)}" y="${num(c.y+7.5)}" width="${badgeW}" height="19" rx="9.5"/><text x="${num(c.x+c.w-8-badgeW/2)}" y="${num(c.y+21)}" text-anchor="middle">${esc(badge.text)}</text></g>`);
      const tx = c.x+12, ty = c.y+c.head+23;
      c.nameLines.forEach((l,i)=>inner.push(`<text class="cmb-name"${c.nameSize<14 ? ` style="font-size:${c.nameSize}px"` : ""} x="${num(tx)}" y="${num(ty+i*18)}">${esc(l)}</text>`));
      c.roleLines.forEach((l,i)=>inner.push(`<text class="cmb-role" x="${num(tx)}" y="${num(ty+c.nameLines.length*18+i*16)}">${esc(l)}</text>`));
      for (const f of c.fileLines) {
        inner.push(`<text class="cmb-file" data-path="${esc(f.file)}">${f.lines.map((l,i)=>`<tspan x="${num(tx)}" y="${num(c.y+f.y+i*15)}">${esc(l)}</tspan>`).join("")}</text>`);
      }
    }
    // Overlays: the step number on the top-left corner, live tags on the top edge.
    if (step) {
      inner.push(`<g class="cmb-step"><circle cx="${num(c.x+2)}" cy="${num(c.y+2)}" r="10"/><text x="${num(c.x+2)}" y="${num(c.y+6)}" text-anchor="middle">${esc(step.n ?? "")}</text></g>`);
    }
    // Short tags are shown whole or not at all; the Task's title, last, takes the room left.
    const tags = [];
    if (step?.inside) tags.push({text:words.inside(step.inside),cls:""});
    if (live && !(focus && level==="layers")) {
      if (live.inside) tags.push({text:words.inside(live.inside),cls:""});
      if (live.isNew) tags.push({text:words.isNew,cls:""});
      const task = (live.tasks || [])[0];
      if (task) tags.push({text:task+((live.tasks.length>1) ? " +"+(live.tasks.length-1) : ""),cls:live.state==="editing" ? " is-run" : " is-done",cut:true});
    }
    let tx = c.x+c.w-6;
    for (const tag of tags) {
      const room = Math.min(tx-(c.x+(step ? 18 : 6)),204)-14;
      const text = tag.cut ? fit(tag.text,room,11.5,{bold:true}) : measure(tag.text,11.5,{bold:true})<=room ? tag.text : "";
      if (!text) continue;
      const tw = Math.ceil(measure(text,11.5,{bold:true}))+14;
      tx -= tw;
      const r = `x="${num(tx)}" y="${num(c.y-10)}" width="${tw}" height="20" rx="10"`;
      inner.push(`<g class="cmb-tag${tag.cls}"><rect class="cmb-tag-under" ${r}/><rect ${r}/><text x="${num(tx+tw/2)}" y="${num(c.y+4)}" text-anchor="middle">${esc(text)}</text></g>`);
      tx -= 4;
    }
    parts.push(`<g ${attrs}>${inner.join("")}</g>`);
    boxes[key] = {x:c.x,y:c.y,width:c.w,height:c.h,entityId:c.entityId,...(c.fold && {foldedIds:[...c.fold]})};
    if (!c.fold) nodes[key] = nodeRef(key,e,ref);
  }
  const title = page?.title || "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" class="cmb-board" data-level="${level}" role="img" aria-label="${esc(title)}" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><style>${STYLE}</style>${parts.join("")}</svg>`;
  return {id:"board",mode:"board",chart:"board",level,width,height,svg,boxes,elementMap:{nodes},
    layers:bands.map(b=>({key:b.key,layer:b.layer,...(b.sublayer ? {sublayer:b.sublayer} : {}),label:b.label,y:b.y,height:b.h,entityIds:[...b.entityIds]})),
    wires:wires.filter(w=>w.pool==="main").map(w=>({from:w.from,to:w.to,bundle:w.bundle,count:w.count}))};
}
function nodeRef(key,e,ref) {
  return {entityId:key,drillPageId:ref.drillPageId || e?.childPageId || null,regionId:e?.regionId || ref.regionId || null,
    evidenceIds:[...(ref.evidenceIds || e?.evidenceIds || [])],...(ref.drillReady!=null && {drillReady:ref.drillReady}),
    ...(ref.entityCount!=null && {entityCount:ref.entityCount})};
}

// ---------- swimlane ----------
const STAGES_MAX = 6, TOUR_MAX = 12;
const baseName = file=>String(file || "").split(/[\\/]/).filter(Boolean).pop() || "";
const pathOfFile = f=>typeof f==="string" ? f : f?.path || "";
// The path a swimlane draws: the view's trace (or steps); else the page's Main
// flow; else a short top-to-bottom tour through the most linked module of each layer.
function tourOf(page,view,fileRows,entities,laneOrder,laneOfEntity) {
  const filesOf = id=>fileRows.filter(r=>(r.entityIds || []).includes(id)).slice(0,2).map(r=>r.path);
  const step = (s,i)=>({n:s.n ?? i+1,entityId:s.entityId,inside:s.inside || 0,label:String(s.label || ""),
    files:(Array.isArray(s.files) && s.files.length ? s.files.map(pathOfFile).filter(Boolean) : filesOf(s.entityId)).slice(0,4)});
  if (view) {
    const src = Array.isArray(view.trace) && view.trace.length ? view.trace : view.steps || [];
    return src.filter(s=>entities.has(s?.entityId)).slice(0,TOUR_MAX*2).map(step);
  }
  const flow = (page.diagrams || []).find(d=>d.type==="workflow");
  if (flow) {
    const bindings = flow.elementMap?.nodes || {};
    const labels = new Map((flow.semantic?.nodes || []).map(n=>[n.id,n.label]));
    const order = (flow.semantic?.nodes || []).map(n=>n.id).filter(id=>Object.hasOwn(bindings,id));
    for (const id of Object.keys(bindings)) if (!order.includes(id)) order.push(id);
    const out = [];
    for (const id of order) {
      const entityId = bindings[id]?.entityId;
      if (!entities.has(entityId) || out.at(-1)?.entityId===entityId) continue;
      out.push({entityId,label:labels.get(id) || ""});
    }
    if (out.length>=2) return out.slice(0,TOUR_MAX).map(step);
  }
  const links = linksOf(page);
  const degree = new Map([...entities.keys()].map(id=>[id,0])), near = new Map([...entities.keys()].map(id=>[id,new Set()]));
  for (const l of links) {
    degree.set(l.from,degree.get(l.from)+1); degree.set(l.to,degree.get(l.to)+1);
    near.get(l.from).add(l.to); near.get(l.to).add(l.from);
  }
  const pageOrder = new Map([...entities.keys()].map((id,i)=>[id,i]));
  const rank = (prev,ids)=>[...ids].sort((a,b)=>Number(prev ? !near.get(prev).has(a) : 0)-Number(prev ? !near.get(prev).has(b) : 0) ||
    degree.get(b)-degree.get(a) || pageOrder.get(a)-pageOrder.get(b));
  const chain = [];
  for (const laneKey of laneOrder) {
    const ids = [...entities.keys()].filter(id=>laneOfEntity.get(id)===laneKey);
    if (ids.length) chain.push(rank(chain.at(-1),ids)[0]);
  }
  // A page with one or two lanes still gets a short tour.
  while (chain.length<3 && chain.length<entities.size) {
    const rest = [...entities.keys()].filter(id=>!chain.includes(id));
    const next = rank(chain.at(-1),rest)[0];
    const at = chain.findIndex(id=>laneOrder.indexOf(laneOfEntity.get(id))>laneOrder.indexOf(laneOfEntity.get(next)));
    if (at<0) chain.push(next); else chain.splice(at,0,next);
  }
  return chain.slice(0,STAGES_MAX).map(entityId=>({entityId,label:""})).map(step);
}
// Consecutive steps share a stage column only when they sit in different lanes,
// at most three to a column; the column count lands in 2..6 where it can.
function stagesOf(trace) {
  const pack = cap=>{
    const cols = [];
    let cur = null;
    for (const s of trace) {
      if (cur && cur.length<cap && !cur.some(x=>x.laneKey===s.laneKey)) cur.push(s);
      else { cur = [s]; cols.push(cur); }
    }
    return cols;
  };
  const n = trace.length, want = Math.min(n,n<=4 ? 2 : 3);
  for (const cap of [3,2,1]) {
    const cols = pack(cap);
    if (cols.length>=want && cols.length<=STAGES_MAX) return cols;
  }
  // Too long even three to a column: six even columns, same-layer steps stacked.
  const cols = [];
  for (let i=0,at=0;i<STAGES_MAX;i++) { const k = Math.ceil((n-at)/(STAGES_MAX-i)); cols.push(trace.slice(at,at+k)); at += k; }
  return cols.filter(c=>c.length);
}

function renderSwimlane(page,opts={}) {
  page = page || {};
  const width = widthOf(opts);
  const level = LEVELS.includes(opts.level) ? opts.level : "modules";
  const language = opts.language==="zh" ? "zh" : "en";
  const view = opts.view && (Array.isArray(opts.view.trace) || Array.isArray(opts.view.steps)) ? opts.view : null;
  const liveEntities = opts.live?.entities || null;
  const entities = new Map((page.entities || []).map(e=>[e.id,e]));
  const archNodes = architectureNodes(page);
  const layerMap = layerOf(page);
  const pageBands = rowsOf(page);
  const singleParentLayer = new Set(pageBands.map(b=>b.layer)).size<=1;
  const bandMeta = new Map();
  const laneOfEntity = new Map();
  for (const b of pageBands) {
    const key = b.key || b.layer;
    bandMeta.set(key,{key,layer:b.layer,sublayer:b.sublayer || null});
    for (const id of [...b.rows.flat(),...b.folded]) laneOfEntity.set(id,key);
  }
  const pageLaneKeys = pageBands.map(b=>b.key || b.layer);
  const fileRows = Array.isArray(opts.files) ? opts.files : rankPageFiles(page);
  const nameOf = id=>entities.get(id)?.displayName || id;

  const trace = tourOf(page,view,fileRows,entities,pageLaneKeys,laneOfEntity).map(s=>{
    const layer = layerMap.get(s.entityId) || "logic";
    const laneKey = laneOfEntity.get(s.entityId) || layer;
    const sublayer = bandMeta.get(laneKey)?.sublayer || null;
    return {...s,layer,sublayer,laneKey};
  });
  const columns = stagesOf(trace);
  const K = Math.max(1,columns.length);
  const activeStage = Math.min(K-1,Math.max(0,Number.isInteger(opts.activeStage) ? opts.activeStage : 0));
  const stages = columns.map((nodes,index)=>{
    const labels = nodes.map(s=>s.label || nameOf(s.entityId));
    return {index,num:index+1,label:shortStageLabel(labels[0]),summary:labels.join(" → "),modules:[...new Set(nodes.map(s=>s.entityId))],
      files:[...new Set(nodes.flatMap(s=>s.files))],layers:[...new Set(nodes.map(s=>s.layer))]};
  });

  // Lanes: the bands (layers or sublayers) the path visits, at least two when the page has two.
  const keys = pageLaneKeys.filter(k=>trace.some(s=>s.laneKey===k));
  if (keys.length===1 && pageLaneKeys.length>=2) {
    const at = pageLaneKeys.indexOf(keys[0]);
    keys.push(pageLaneKeys[at+1] || pageLaneKeys[at-1]);
    keys.sort((a,b)=>pageLaneKeys.indexOf(a)-pageLaneKeys.indexOf(b));
  }
  const narrow = width<640;
  const hasSublayers = keys.some(k=>Boolean(bandMeta.get(k)?.sublayer));
  const NODE_MAX = 248, M = 12, HEAD_W = narrow ? 0 : hasSublayers ? 168 : 126, STAGE_H = 34, LANE_GAP = 10, PAD_T = narrow ? 28 : 12, PAD_B = 12, CELL_GAP = 8, COL_PAD = 8, COL_MIN = 136;
  const colW = Math.max(COL_MIN,Math.floor((width-2*M-HEAD_W)/K));
  const W = Math.max(width,2*M+HEAD_W+K*colW);
  const nodeW = Math.min(NODE_MAX,colW-2*COL_PAD), inset = (colW-nodeW)/2;
  const colX = s=>M+HEAD_W+s*colW;

  // Nodes, their text and one shared height.
  const nodes = [];
  columns.forEach((col,s)=>{
    const stack = new Map();
    for (const step of col) {
      const lane = keys.indexOf(step.laneKey);
      const k = stack.get(lane) || 0;
      stack.set(lane,k+1);
      const name = nameOf(step.entityId), title = step.label || name;
      const sub = [baseName(step.files[0]),title!==name ? name : ""].filter(Boolean).join(" · ");
      const rawTitle = wrap(title,nodeW-32,13,3,{bold:true});
      if (rawTitle.length===3) rawTitle[2] = tidyShort(rawTitle[2],title);
      const rawSub = sub ? wrap(sub,nodeW-22,11.5,1) : [];
      if (rawSub.length) rawSub[0] = tidyShort(rawSub[0],sub);
      nodes.push({...step,stage:s,lane,k,name,title,titleLines:rawTitle,subLines:rawSub});
    }
  });
  const nodeH = Math.max(60,...nodes.map(n=>24+(n.titleLines.length-1)*16+(n.subLines.length ? 18+(n.subLines.length-1)*14 : 0)+13));
  const cellCount = new Map();
  for (const n of nodes) cellCount.set(n.stage+":"+n.lane,(cellCount.get(n.stage+":"+n.lane) || 0)+1);
  const lanes = keys.map((key,i)=>{
    const meta = bandMeta.get(key) || {key,layer:key,sublayer:null};
    const most = Math.max(1,...nodes.filter(n=>n.lane===i).map(n=>cellCount.get(n.stage+":"+i)));
    const label = bandLabel(meta.layer,meta.sublayer,language,{compact:singleParentLayer});
    const headMaxW = narrow ? W-2*M-20 : HEAD_W-20;
    let headLines;
    if (narrow) {
      const full = (i+1)+" · "+(language==="zh" ? label : label.toUpperCase());
      headLines = [fit(full,headMaxW,11.5,{bold:true})];
    } else if (meta.sublayer && !singleParentLayer) {
      const parentText = (i+1)+" · "+(language==="zh" ? layerLabel(meta.layer,language) : layerLabel(meta.layer,language).toUpperCase());
      const subText = language==="zh" ? sublayerLabel(meta.sublayer,language) : sublayerLabel(meta.sublayer,language).toUpperCase();
      headLines = [fit(parentText,headMaxW,11.5,{bold:true}),...wrap(subText,headMaxW,11,2,{bold:true})];
    } else {
      const full = (i+1)+" · "+(language==="zh" ? label : label.toUpperCase());
      headLines = wrap(full,headMaxW,11.5,2,{bold:true});
    }
    const minHeadH = narrow ? 0 : headLines.length*15+16;
    return {key,layer:meta.layer,sublayer:meta.sublayer,index:i,label,headLines,
      most,h:Math.max(PAD_T+most*nodeH+(most-1)*CELL_GAP+PAD_B,minHeadH),
      entityIds:[...new Set(nodes.filter(n=>n.lane===i).map(n=>n.entityId))]};
  });
  let y = M+STAGE_H;
  for (const lane of lanes) { lane.y = y; y += lane.h+LANE_GAP; }
  const height = Math.ceil((lanes.length ? y-LANE_GAP : y)+M);
  for (const n of nodes) {
    const lane = lanes[n.lane], count = cellCount.get(n.stage+":"+n.lane);
    const free = (lane.most-count)*(nodeH+CELL_GAP);
    n.x = colX(n.stage)+inset; n.w = nodeW; n.h = nodeH;
    n.y = lane.y+PAD_T+free/2+n.k*(nodeH+CELL_GAP);
    n.cx = n.x+n.w/2; n.cy = n.y+n.h/2;
  }

  // Wires: down (or up) a stage column between its steps, and from the last
  // step of a stage across the divider into the first of the next.
  const byStage = columns.map((_,s)=>nodes.filter(n=>n.stage===s));
  const wires = [];
  const gutter = new Map();
  const add = (a,b,stage,pts)=>{
    const out = pathOf(pts);
    wires.push({from:a.entityId,to:b.entityId,stage,tone:LAYER_WIRE[a.layer] || "run",d:out.d});
  };
  byStage.forEach((list,s)=>{
    if (s>0 && list.length && byStage[s-1].length) {
      const p = byStage[s-1].at(-1), f = list[0], dx = colX(s);
      add(p,f,s,Math.abs(p.cy-f.cy)<0.5 ? [{x:p.x+p.w,y:p.cy},{x:f.x,y:f.cy}] :
        [{x:p.x+p.w,y:p.cy},{x:dx,y:p.cy},{x:dx,y:f.cy},{x:f.x,y:f.cy}]);
    }
    for (let i=1;i<list.length;i++) {
      const a = list[i-1], b = list[i];
      const [hi,lo] = a.y<b.y ? [a,b] : [b,a];
      const blocked = list.some(o=>o!==a && o!==b && o.y>hi.y && o.y<lo.y);
      if (!blocked) add(a,b,s,a.y<b.y ? [{x:a.cx,y:a.y+a.h},{x:b.cx,y:b.y}] : [{x:a.cx,y:a.y},{x:b.cx,y:b.y+b.h}]);
      else {
        // Round the step in between through the column's right gutter.
        const k = gutter.get(s) || 0;
        gutter.set(s,k+1);
        const gx = a.x+a.w+Math.min(12,inset-2)-k*3;
        add(a,b,s,[{x:a.x+a.w,y:a.cy},{x:gx,y:a.cy},{x:gx,y:b.cy},{x:b.x+b.w,y:b.cy}]);
      }
    }
  });

  // ---------- SVG ----------
  const parts = [DEFS];
  for (const lane of lanes) {
    const tx = M+(narrow ? 10 : 14);
    const lineH = 15;
    const totalH = (lane.headLines.length-1)*lineH;
    const baseY = narrow ? lane.y+18 : lane.y+lane.h/2-totalH/2+4;
    const tspans = lane.headLines.length===1
      ? esc(lane.headLines[0])
      : lane.headLines.map((line,idx)=>`<tspan x="${num(tx)}" y="${num(baseY+idx*lineH)}">${esc(line)}</tspan>`).join("");
    parts.push(`<g class="cmb-layer cmb-lane" data-layer="${lane.layer}"${lane.sublayer ? ` data-sublayer="${lane.sublayer}"` : ""}><title>${esc(lane.label)}</title><rect class="cmb-band" x="${num(M)}" y="${num(lane.y)}" width="${num(W-2*M)}" height="${num(lane.h)}" rx="12"/>`+
      `<text class="cmb-lane-name" x="${num(tx)}" y="${num(baseY)}">${tspans}</text></g>`);
  }
  if (lanes.length) {
    const top = lanes[0].y, bottom = lanes.at(-1).y+lanes.at(-1).h;
    const lines = [];
    for (let s=HEAD_W ? 0 : 1;s<K;s++) lines.push(`<line class="cmb-divider" x1="${num(colX(s))}" y1="${num(top)}" x2="${num(colX(s))}" y2="${num(bottom)}"/>`);
    parts.push(`<g class="cmb-dividers" aria-hidden="true">${lines.join("")}</g>`);
  }
  for (const st of stages) {
    const x = colX(st.index)+inset, cy = M+14;
    const label = fit(st.label,nodeW-28,11.5,{bold:true});
    parts.push(`<g class="cmb-stage-head${st.index===activeStage ? " is-active" : ""}" data-stage="${st.index}"><title>${esc(st.summary)}</title>`+
      `<circle cx="${num(x+10)}" cy="${num(cy)}" r="10"/><text class="cmb-stage-num" x="${num(x+10)}" y="${num(cy+4)}" text-anchor="middle">${st.num}</text>`+
      (label ? `<text class="cmb-stage-label" x="${num(x+26)}" y="${num(cy+4)}">${esc(label)}</text>` : "")+`</g>`);
  }
  parts.push(`<g class="cmb-wires">${wires.map(w=>`<path class="cmb-wire cmb-swim-wire cmb-w-${w.tone}${w.stage===activeStage ? " is-active" : ""}" data-wire-stage="${w.stage}" data-from="${esc(w.from)}" data-to="${esc(w.to)}" data-bundle="0" marker-end="url(#cmb-arr-${w.tone})" d="${w.d}"/>`).join("")}</g>`);

  const boxes = {}, elementNodes = {};
  for (const n of nodes) {
    const e = entities.get(n.entityId), ref = archNodes.get(n.entityId) || {};
    const live = liveEntities?.[n.entityId];
    const tone = LAYER_TONE[n.layer] || "slate";
    const drill = ref.drillPageId || e?.childPageId || null;
    const cls = ["cmb-card","cmb-swim-node",n.stage===activeStage ? "is-lit" : "is-dim",
      live?.state==="editing" ? "is-editing" : live?.state==="changed" ? "is-changed" : ""].filter(Boolean).join(" ");
    const inner = [`<title>${esc([n.title,n.title!==n.name ? n.name : "",...n.files].filter(Boolean).join("\n"))}</title>`,
      `<rect class="cmb-halo" x="${num(n.x-3)}" y="${num(n.y-3)}" width="${num(n.w+6)}" height="${num(n.h+6)}" rx="13"/>`,
      `<rect class="cmb-box cmb-tone-${tone}" x="${num(n.x)}" y="${num(n.y)}" width="${num(n.w)}" height="${num(n.h)}" rx="10"/>`,
      `<circle class="cmb-dot cmb-tone-${tone}" cx="${num(n.x+16)}" cy="${num(n.y+20)}" r="4.5"/>`];
    n.titleLines.forEach((l,i)=>inner.push(`<text class="cmb-name" x="${num(n.x+27)}" y="${num(n.y+24+i*16)}">${esc(l)}</text>`));
    const sy = n.y+24+(n.titleLines.length-1)*16+18;
    n.subLines.forEach((l,i)=>inner.push(`<text class="cmb-sub" x="${num(n.x+13)}" y="${num(sy+i*14)}">${esc(l)}</text>`));
    parts.push(`<g class="${cls}" data-entity="${esc(n.entityId)}" data-layer="${n.layer}"${n.sublayer ? ` data-sublayer="${n.sublayer}"` : ""} data-node-stage="${n.stage}" data-step="${esc(n.n)}"${drill ? ` data-drill="${esc(drill)}"` : ""} tabindex="0" role="button">${inner.join("")}</g>`);
    if (!boxes[n.entityId]) {
      boxes[n.entityId] = {x:n.x,y:n.y,width:n.w,height:n.h,entityId:n.entityId};
      elementNodes[n.entityId] = nodeRef(n.entityId,e,ref);
    }
  }
  const title = view?.name || page.title || "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" class="cmb-board cmb-swimlane" data-level="${level}" data-chart="swimlane" role="img" aria-label="${esc(title)}" width="${W}" height="${height}" viewBox="0 0 ${W} ${height}"><style>${STYLE}</style>${parts.join("")}</svg>`;
  return {id:"board",mode:"board",chart:"swimlane",level,width:W,height,svg,boxes,elementMap:{nodes:elementNodes},
    layers:lanes.map(l=>({key:l.key,layer:l.layer,...(l.sublayer ? {sublayer:l.sublayer} : {}),label:l.label,y:l.y,height:l.h,entityIds:l.entityIds})),
    wires:wires.map(w=>({from:w.from,to:w.to,stage:w.stage,bundle:false,count:1})),stages};
}

module.exports = {renderBoard,renderSwimlane,LEVELS,CHARTS,LAYERS,STYLE};
