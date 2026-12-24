"use strict";
// The six layers of the Code map board (plan §3.1): a fixed vocabulary, top
// (what a person touches) to bottom (data and outside services), plus preset
// sublayers for each layer. Sublayers activate automatically when a layer is
// concentrated (e.g., a sub-map inside logic, or a frontend-only / backend-only
// project) or crowded (5+ modules across 2+ sublayers).
const LAYERS = ["surface","entry","logic","workers","data","outside"];
const LABELS = {
  en:{surface:"Screens",entry:"Entry",logic:"Logic",workers:"Workers",data:"Data",outside:"Outside"},
  zh:{surface:"界面",entry:"入口",logic:"逻辑",workers:"执行",data:"数据",outside:"外部"}
};
const SUBLAYERS_BY_LAYER = {
  surface:["surface.pages","surface.components","surface.state","surface.client"],
  entry:["entry.server","entry.middleware","entry.routes"],
  logic:["logic.orchestration","logic.domain","logic.engines","logic.shared"],
  workers:["workers.scheduler","workers.runners","workers.pipelines"],
  data:["data.access","data.storage","data.cache"],
  outside:["outside.apis","outside.infra"]
};
const SUBLAYERS = LAYERS.flatMap(l=>SUBLAYERS_BY_LAYER[l]);
const SUBLAYER_SET = new Set(SUBLAYERS);
const DEFAULT_SUBLAYER = {
  surface:"surface.components",
  entry:"entry.routes",
  logic:"logic.domain",
  workers:"workers.runners",
  data:"data.storage",
  outside:"outside.apis"
};
const SUBLAYER_LABELS = {
  en:{
    "surface.pages":"Pages & Views",
    "surface.components":"Components & Widgets",
    "surface.state":"Client State & Hooks",
    "surface.client":"Client API & Transport",
    "entry.server":"Servers & Launchers",
    "entry.middleware":"Auth & Middleware",
    "entry.routes":"Routes & Handlers",
    "logic.orchestration":"Workflows & Coordinators",
    "logic.domain":"Domain Rules & Services",
    "logic.engines":"Engines & Compilers",
    "logic.shared":"Shared Utilities & Config",
    "workers.scheduler":"Schedulers & Queues",
    "workers.runners":"Job Runners & Agents",
    "workers.pipelines":"Batch & Sync Pipelines",
    "data.access":"Repositories & Queries",
    "data.storage":"Stores & Files",
    "data.cache":"Caches & Sessions",
    "outside.apis":"Third-Party APIs",
    "outside.infra":"OS & Infrastructure"
  },
  zh:{
    "surface.pages":"页面与视图",
    "surface.components":"组件与控件",
    "surface.state":"前端状态与钩子",
    "surface.client":"客户端通信",
    "entry.server":"服务启动与监听",
    "entry.middleware":"鉴权与中间件",
    "entry.routes":"路由与控制器",
    "logic.orchestration":"编排与流程",
    "logic.domain":"领域规则与服务",
    "logic.engines":"引擎与计算",
    "logic.shared":"公共工具与配置",
    "workers.scheduler":"调度与队列",
    "workers.runners":"任务执行器",
    "workers.pipelines":"批处理与同步",
    "data.access":"数据访问层",
    "data.storage":"存储与文件",
    "data.cache":"缓存与会话",
    "outside.apis":"第三方接口",
    "outside.infra":"系统与基础设施"
  }
};
const SUBLAYER_DESCRIPTIONS = {
  "surface.pages":"Top-level pages, routes, screens, layouts, and CLI commands.",
  "surface.components":"Reusable UI components, widgets, forms, and canvas/diagram renderers.",
  "surface.state":"Client-side stores, hooks, view-models, and UI controllers.",
  "surface.client":"Browser/client API wrappers, WebSocket/IPC bridges, and local client storage.",
  "entry.server":"HTTP/WS/RPC server bootstrap, launchers, and Electron/IPC hosts.",
  "entry.middleware":"Authentication, authorization, validation, rate limiting, and request middleware.",
  "entry.routes":"API route tables, controllers, RPC/IPC handlers, and request/response marshaling.",
  "logic.orchestration":"Use-cases, workflows, pipelines, and cross-service coordinators.",
  "logic.domain":"Core business rules, domain services, policies, and state machines.",
  "logic.engines":"Parsers, compilers, planners, layout/rendering engines, validators, and algorithms.",
  "logic.shared":"Pure utility helpers, shared types/contracts, formatting, and shared configuration.",
  "workers.scheduler":"Cron schedulers, job dispatchers, queues, and worker pools.",
  "workers.runners":"Background job runners, agent adapters, child processes, and watchers.",
  "workers.pipelines":"Batch processors, indexers, sync jobs, importers, and build pipelines.",
  "data.access":"Repositories, DAOs, query builders, and ORM models.",
  "data.storage":"Databases, SQLite/file stores, blobs, migrations, and schemas.",
  "data.cache":"In-memory or distributed caches, session stores, and derived indexes.",
  "outside.apis":"External third-party SaaS, cloud, and LLM APIs or webhooks.",
  "outside.infra":"OS binaries, git/CLI tools, cloud infrastructure, and identity providers."
};
// Contract kinds, plus the architecture node types older (v1) pages used as kinds.
const KIND_LAYER = {ui:"surface",cli:"surface",service:"logic",worker:"workers",store:"data",external:"outside",library:"logic",config:"logic",
  frontend:"surface",backend:"logic",database:"data"};
const ROW_MAX = 6, FOLD_OVER = 12, ROWS_MAX = 3, SUBLAYER_CROWD = 5;

const label = (key,language="en")=>(LABELS[language] || LABELS.en)[key] || key;
const sublayerParent = key=>typeof key==="string" && SUBLAYER_SET.has(key) ? key.split(".")[0] : null;
const sublayerLabel = (key,language="en")=>(SUBLAYER_LABELS[language] || SUBLAYER_LABELS.en)[key] || key;
function bandLabel(layer,sublayer,language="en",{compact=false}={}) {
  if (!sublayer) return label(layer,language);
  const sub = sublayerLabel(sublayer,language);
  return compact ? sub : label(layer,language)+" · "+sub;
}

// Links between the page's modules, from its Structure (architecture) diagram:
// [{from, to, kind, label}] in entity ids, one per ordered pair, no self links.
function linksOf(page) {
  const out = [], seen = new Set();
  const ids = new Set((page?.entities || []).map(e=>e.id));
  for (const d of page?.diagrams || []) {
    if (d.type!=="architecture") continue;
    const nodes = d.elementMap?.nodes || {};
    for (const edge of d.semantic?.edges || []) {
      const from = nodes[edge.from]?.entityId, to = nodes[edge.to]?.entityId;
      if (!from || !to || from===to || !ids.has(from) || !ids.has(to) || seen.has(from+">"+to)) continue;
      seen.add(from+">"+to);
      out.push({from,to,kind:edge.kind || null,label:edge.label || ""});
    }
    break;
  }
  return out;
}

function layerOf(page) {
  const entities = page?.entities || [];
  const byKind = new Map(entities.map(e=>[e.id,KIND_LAYER[e.kind] || "logic"]));
  const links = linksOf(page);
  const out = new Map();
  for (const e of entities) {
    if (LAYERS.includes(e.layer)) { out.set(e.id,e.layer); continue; }
    const fromSub = sublayerParent(e.sublayer);
    if (fromSub) { out.set(e.id,fromSub); continue; }
    let layer = byKind.get(e.id);
    // Rule 2: a service or cli nothing below the surface calls, that calls something, is an entry.
    if (e.kind==="service" || e.kind==="cli") {
      const inbound = links.some(l=>l.to===e.id && byKind.get(l.from)!=="surface");
      const outbound = links.some(l=>l.from===e.id);
      if (!inbound && outbound) layer = "entry";
    }
    out.set(e.id,layer);
  }
  return out;
}

function sublayerOf(page,layersMap=null) {
  const entities = page?.entities || [];
  const map = layersMap || layerOf(page);
  const out = new Map();
  for (const e of entities) {
    const parent = sublayerParent(e.sublayer);
    out.set(e.id,parent && parent===map.get(e.id) ? e.sublayer : null);
  }
  return out;
}

function shouldSplitLayer(layer,ids,subMap,totalEntities,activeLayerCount) {
  if (!ids.length) return false;
  const distinct = new Set();
  for (const id of ids) {
    const sub = subMap.get(id);
    if (sub) distinct.add(sub);
  }
  if (distinct.size<2) return false;
  const share = totalEntities>0 ? ids.length/totalEntities : 0;
  const concentrated = activeLayerCount===1 || (activeLayerCount<=2 && share>=0.5) || share>=0.6;
  const crowded = ids.length>=SUBLAYER_CROWD;
  return concentrated || crowded;
}

// Longest-path depth inside one layer, callers first. Cycles are broken by
// visiting order, so the result is deterministic.
function depths(ids,links) {
  const inside = new Set(ids), next = new Map(ids.map(id=>[id,[]])), indeg = new Map(ids.map(id=>[id,0]));
  for (const l of links) if (inside.has(l.from) && inside.has(l.to)) { next.get(l.from).push(l.to); indeg.set(l.to,indeg.get(l.to)+1); }
  // Drop back edges (DFS from sources first, then the rest in page order).
  const state = new Map(), keep = new Map(ids.map(id=>[id,[]]));
  const visit = id=>{
    state.set(id,1);
    for (const to of next.get(id)) {
      if (state.get(to)===1) continue;
      keep.get(id).push(to);
      if (!state.has(to)) visit(to);
    }
    state.set(id,2);
  };
  for (const id of [...ids.filter(id=>!indeg.get(id)),...ids]) if (!state.has(id)) visit(id);
  const depth = new Map(), memo = id=>{
    if (depth.has(id)) return depth.get(id);
    depth.set(id,0);
    let d = 0;
    for (const [from,tos] of keep) if (tos.includes(id)) d = Math.max(d,memo(from)+1);
    depth.set(id,d);
    return d;
  };
  for (const id of ids) memo(id);
  return depth;
}

function rowsOf(page) {
  const entities = page?.entities || [];
  const map = layerOf(page), subMap = sublayerOf(page,map), links = linksOf(page);
  const regionOrder = new Map((page?.regions || []).map((r,i)=>[r.id,i]));
  const pageOrder = new Map(entities.map((e,i)=>[e.id,i]));
  const degree = new Map(entities.map(e=>[e.id,0]));
  for (const l of links) { degree.set(l.from,degree.get(l.from)+1); degree.set(l.to,degree.get(l.to)+1); }
  const region = new Map(entities.map(e=>[e.id,regionOrder.get(e.regionId) ?? 99]));
  // Rule 4: by area, then by link count, then as the page lists them.
  const order = (a,b)=>region.get(a)-region.get(b) || degree.get(b)-degree.get(a) || pageOrder.get(a)-pageOrder.get(b);
  const byLayer = new Map(LAYERS.map(l=>[l,[]]));
  for (const e of entities) {
    const l = map.get(e.id) || "logic";
    if (!byLayer.has(l)) byLayer.set(l,[]);
    byLayer.get(l).push(e.id);
  }
  const activeLayerCount = LAYERS.filter(l=>(byLayer.get(l) || []).length>0).length;
  const packBand = (key,layer,sublayer,rawIds)=>{
    let ids = [...rawIds];
    let folded = [];
    if (ids.length>FOLD_OVER) {
      // Keep the most linked; the "+N" card takes the twelfth place.
      const ranked = [...ids].sort((a,b)=>degree.get(b)-degree.get(a) || pageOrder.get(a)-pageOrder.get(b));
      const kept = new Set(ranked.slice(0,FOLD_OVER-1));
      folded = ids.filter(id=>!kept.has(id));
      ids = ids.filter(id=>kept.has(id));
    }
    const slots = ids.length+(folded.length?1:0);
    let rows;
    if (slots<=ROW_MAX) rows = [[...ids].sort(order)];
    else {
      const depth = depths([...ids].sort((a,b)=>pageOrder.get(a)-pageOrder.get(b)),links);
      const count = Math.min(ROWS_MAX,Math.ceil(slots/ROW_MAX));
      const sorted = [...ids].sort((a,b)=>depth.get(a)-depth.get(b) || order(a,b));
      rows = [];
      // Even rows; the fold card counts toward the last one.
      let at = 0;
      for (let r=0;r<count;r++) {
        const size = Math.floor(slots/count)+(r<slots%count?1:0)-(r===count-1 && folded.length?1:0);
        rows.push(sorted.slice(at,at+size).sort(order));
        at += size;
      }
    }
    return {key,layer,sublayer,rows,folded};
  };
  const out = [];
  for (const layer of LAYERS) {
    const ids = byLayer.get(layer) || [];
    if (!ids.length) continue;
    if (shouldSplitLayer(layer,ids,subMap,entities.length,activeLayerCount)) {
      const bySub = new Map((SUBLAYERS_BY_LAYER[layer] || []).map(s=>[s,[]]));
      const unclassified = [];
      for (const id of ids) {
        const sub = subMap.get(id);
        if (!sub) { unclassified.push(id); continue; }
        if (!bySub.has(sub)) bySub.set(sub,[]);
        bySub.get(sub).push(id);
      }
      for (const sub of SUBLAYERS_BY_LAYER[layer] || []) {
        const subIds = bySub.get(sub) || [];
        if (subIds.length) out.push(packBand(sub,layer,sub,subIds));
      }
      if (unclassified.length) out.push(packBand(layer,layer,null,unclassified));
    } else {
      out.push(packBand(layer,layer,null,ids));
    }
  }
  // Rule 5: below the first row, a module sits under the modules it links to in
  // the rows above (their mean place across), so wires drop rather than cross.
  // A module with no link above keeps its place from rule 4.
  const near = new Map(entities.map(e=>[e.id,new Set()]));
  for (const l of links) { near.get(l.from).add(l.to); near.get(l.to).add(l.from); }
  const placed = new Map();
  for (const band of out) band.rows = band.rows.map(row=>{
    const n = row.length;
    const key = new Map(row.map((id,i)=>{
      const above = [...near.get(id)].filter(o=>placed.has(o)).map(o=>placed.get(o));
      return [id,above.length ? above.reduce((s,x)=>s+x,0)/above.length : (i+0.5)/n];
    }));
    const sorted = row.map((id,i)=>({id,i})).sort((p,q)=>key.get(p.id)-key.get(q.id) || p.i-q.i).map(p=>p.id);
    sorted.forEach((id,i)=>placed.set(id,(i+0.5)/n));
    return sorted;
  });
  return out;
}

module.exports = {
  LAYERS,LABELS,SUBLAYERS,SUBLAYERS_BY_LAYER,SUBLAYER_LABELS,SUBLAYER_DESCRIPTIONS,DEFAULT_SUBLAYER,
  KIND_LAYER,label,sublayerParent,sublayerLabel,bandLabel,linksOf,layerOf,sublayerOf,shouldSplitLayer,rowsOf
};
