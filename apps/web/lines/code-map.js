// The reader owns no Canvas. It draws the project cursor and server SVG on the Code map page.
// The first frame of that page mirrors the loaded card, toolbar and layered board as a quiet skeleton.
function codeMapLoadingHTML() {
  const tree = [84, 68, 76, 62, 80, 58, 72];
  const bands = [['surface', 3], ['entry', 2], ['logic', 4], ['workers', 2], ['data', 3], ['outside', 2]];
  const widths = [136, 104, 158, 122, 150, 110, 140, 118];
  return `<div class="cm-loading">
    <aside class="cm-sk-tree" aria-hidden="true">
      <span class="cm-sk-line is-head"></span>
      ${tree.map((w,i)=>`<span class="cm-sk-tree-row" style="--cm-sk-w:${w}%;--cm-sk-i:${i}"></span>`).join('')}
    </aside>
    <div class="cm-work">
      <div class="cm-row cm-top">
        <div class="cm-heading">
          <span class="cm-sk-line is-crumb"></span>
          <span class="cm-sk-title" role="status" aria-live="polite"><i class="spin" aria-hidden="true"></i><span>Loading code map…</span></span>
        </div>
        <span class="cm-sk-chip" aria-hidden="true"></span>
        <span class="cm-sk-chip is-action" aria-hidden="true"></span>
      </div>
      <div class="cm-row cm-toolbar" aria-hidden="true">
        <div class="cm-sk-pills">
          <span class="cm-sk-pill is-label" style="--cm-sk-i:0"></span>
          <span class="cm-sk-pill is-on" style="--cm-sk-i:1"></span>
          ${Array.from({length:3},(_,i)=>`<span class="cm-sk-pill" style="--cm-sk-i:${i+2}"></span>`).join('')}
        </div>
        <span class="cm-grow"></span>
        <div class="cm-sk-zoom"><span></span><span></span><span></span><span></span></div>
      </div>
      <div class="cm-body"><div class="cm-center">
        <div class="cm-sk-stage">
          <div class="cm-sk-board" aria-hidden="true">
            ${bands.map(([layer,count],bi)=>`<div class="cm-sk-band" data-layer="${layer}">
              <span class="cm-sk-band-head" style="--cm-sk-i:${bi}"></span>
              <div class="cm-sk-cards">
                ${Array.from({length:count},(_,ci)=>`<span class="cm-sk-card" style="--cm-sk-w:${widths[(bi+ci)%widths.length]}px;--cm-sk-i:${bi+ci}"><span class="cm-sk-card-line"></span></span>`).join('')}
              </div>
            </div>`).join('')}
          </div>
        </div>
      </div></div>
    </div>
  </div>`;
}
function codeMapPageHTML(p) {
  return window.CodeMapUI.isEligible(p)
    ? `<div class="page cm-page"><section class="cm-card cm-full" id="codeMap" aria-label="Code map" aria-busy="true">${codeMapLoadingHTML()}</section></div>`
    : homeHTML(p);
}

window.CodeMapUI = (() => {
  window.linesAddPhrases?.({
    'Generate sequence': '生成时序图',
    'Generate workflow': '生成流程图',
    'Open sequence': '打开时序图',
    'Open workflow': '打开流程图',
    'Regenerate sequence': '重新生成时序图',
    'Regenerate workflow': '重新生成流程图',
    'Generate sequence?': '生成时序图？',
    'Generate workflow?': '生成流程图？',
    'An agent reads this module’s files and saves the diagram here. A new diagram replaces only the same type for this module.': '智能体会只读分析此模块的源文件并保存图表。重新生成只会替换此模块的同类图表。',
    'Instructions for the agent (optional)':'给 Agent 的补充说明（可选）',
    'For example, show how failed jobs are retried.':'例如，展示任务失败后的重试流程。',
    'Choose an agent':'选择一个 Agent','Select one agent to start. Code access is read-only.':'选择一个 Agent 即可开始。代码访问权限为只读。',
    'No agents available. Enable an Ask AI agent in Settings.':'没有可用的 Agent。请在设置中启用支持 Ask AI 的 Agent。',
    'Main flow':'主流程','is exploring':'正在探索',
    'Cited files verified':'已核对引用文件','Not yet verified':'尚未核实',
    'Generate module map':'生成模块地图','Show all files':'显示全部文件',
    'Update map':'更新地图','Open Code map':'打开代码地图','Fit':'全图','Zoom in':'放大','Zoom out':'缩小','Zoom':'缩放',
    'Map path':'地图路径',
    'Key files':'关键文件','Files':'文件','Notes from the agent':'Agent 的备注',
    'Open its map':'打开它的地图','Map this part':'生成这部分的地图','Not mapped yet':'尚未生成地图',
    'Not mapped yet. Click to map it.':'尚未生成地图，点击生成。',
    'Map this part?':'为这部分生成地图？','Generate code map?':'生成代码地图？','Update this map?':'更新这张地图？',
    'An agent reads your code (read-only) and draws its main parts and flows. Larger parts can be mapped later, one at a time.':
      'Agent 会只读地阅读你的代码，画出主要部分和流程。较大的部分之后可以逐个展开。',
    'An agent reads only this part\'s code (read-only) and draws its own map. It usually takes a few minutes; you can keep browsing.':
      'Agent 只读地阅读这部分代码，画出它自己的地图。通常需要几分钟，期间可以继续浏览。',
    'An agent checks this part\'s code again (read-only) and redraws its map.':'Agent 会再次只读地检查这部分代码，并重画地图。',
    'Start':'开始','Mapping':'正在生成地图','Areas':'区域','All files':'全部文件',
    'Clear selection':'清除选择','Picture':'图片','Download':'下载','Download picture':'下载图片','Download PDF':'下载 PDF','Could not make the picture':'无法生成图片','New task with this module':'用这个模块新建任务',
    'Back to Architecture':'返回架构图','More':'更多','More actions':'更多操作','Hide files':'收起文件',
    'Subsystems · Select multiple':'子系统 · 可多选','Subsystems · {n} selected':'子系统 · 已选 {n} 项',
    'Click to toggle; select multiple subsystems':'点击可多选子系统'
  });
  const CACHE_SIZE = 24, INSPECTOR_FILES = 8, KEY_FILES = 6;
  // Below this scale a diagram's 12px labels drop under ~11px: the first view scrolls instead.
  const READABLE = 0.9, MAX_ZOOM = 2, PAN_MIN = 0.3, PAN_MAX = 3, PAN_MIN_HEIGHT = 300, AGENT_KEY = 'penecho-code-map-agent';
  // The diagram renderers' domain colours (packages/diagrams/architecture/render.mjs PALETTE).
  const PALETTE = {blue:'#315eea',teal:'#087f88',orange:'#c65316',purple:'#7540d5',green:'#17814a',slate:'#5d6b80'};
  const TONES = Object.keys(PALETTE);
  function regionColor(page, id) {
    const regions = page?.regions || [], i = regions.findIndex(r => r.id === id);
    return i < 0 ? PALETTE.slate : PALETTE[regions[i].color] || PALETTE[TONES[i % TONES.length]];
  }
  const states = new Map(), toolbar = new Map(), sheets = new Map(), miniRequests = new WeakMap();
  let current;
  // Project summaries expose codePaths. Light and full views project the same roots into vault.code.
  // A fresh project snapshot can retry after access or a missing folder is restored.
  const unavailable = new WeakSet();
  const codePaths = p => (p.codePaths ?? p.vault?.code?.map(root => root?.path) ?? [])
    .filter(path => typeof path === 'string' && path.trim());
  const isEligible = p => Boolean(S.thisComputer && !EMBED && !HOSTED && p && !unavailable.has(p) && !p.readOnly && !p.quickLines && !p.myCanvases && codePaths(p).length);
  const base = id => pathFor(id) + '/code-map';
  const encode = encodeURIComponent;
  const post = (id, path, body) => api(base(id) + path, { method:'POST', body });
  const language = () => typeof linesLang === 'function' ? linesLang() : 'en';
  const literal = text => `<span data-no-i18n>${esc(text)}</span>`;
  const button = (key, label, value = '', active, extra = '') =>
    `<button type="button" data-cm="${key}" data-value="${esc(value)}" ${active == null ? '' : `aria-pressed="${active}"`} ${extra}>${label}</button>`;
  // Heading, wrapping raw detail, then Retry. A detail that only repeats the heading is dropped.
  const notice = (title, detail, key, value = '') => {
    const text = typeof detail === 'string' ? detail.trim() : '';
    const extra = text && text !== title && text !== linesT(title) ? `<p class="cm-notice-detail" data-no-i18n>${esc(text)}</p>` : '';
    return `<div class="cm-notice"><strong class="cm-notice-title">${title}</strong>${extra}</div>${button(key,'Retry',value)}`;
  };
  const fileKey = file => file.rootId + ':' + file.path;
  const Board = () => window.CodeMapBoard;
  // The board is the page's picture where the server has no grouped Architecture diagram (or no board at all).
  const onBoard = s => !s.noBoard && (!s.diagramId || s.diagramId === 'board');
  // The grouped picture: the page's stored Structure diagram, subsystems as frames and every link an arrow
  // with its own words. A server that draws it says so, and a page opens on it.
  const groupedId = s => (!s.noBoard && s.page?.structureId) || null;
  const groupedFirst = s => Boolean(s.info?.structure) && !s.noBoard && !s.diagramId;
  const isGrouped = (s, diagramId = s.diagramId) => !s.noBoard && Boolean(diagramId) && (diagramId === 'structure' || diagramId === groupedId(s));
  // Chosen subsystems as one canonical value: the same set always asks and caches the same way.
  const areaKey = s => [...new Set(s.areas)].sort().join(',');
  const areaOnly = (s, diagramId = s.diagramId) => (s.areas.length && !onBoard(s) && isGrouped(s,diagramId) && areaKey(s)) || null;
  const isBoardData = d => d?.mode === 'board' || (d?.chart === 'swimlane' && Array.isArray(d.stages));
  // The Architecture picture (grouped or the board). A module's Sequence or Workflow, or another stored
  // diagram, is a side trip with one way back.
  function onArchitecture(s) {
    if (s.data?.activeDiagram?.entityId) return false;
    if (s.noBoard) return true;
    return onBoard(s) || isGrouped(s);
  }
  function state(id) {
    if (!states.has(id)) states.set(id, {
      projectId:id, diagrams:new Map(), folded:new Set(),
      pageId:null, diagramId:null, selectedEntityId:null, sort:'rank', versionId:null, tree:null, page:null,
      // The board is drawn at the Modules stop. areas: the chosen subsystems, none for all of them.
      level:'modules', areas:[], showFiles:false, showNotes:false, noBoard:false, impactOrigin:null, moduleChanges:{},
      // Several pages can generate at once. Finished jobs never come back from a late listing.
      runs:new Map(), failures:new Map(), finished:new Set(),
      // Page responses, most recent last. Returns to a seen page draw without a request.
      cache:new Map(), checked:new Set()
    });
    return states.get(id);
  }
  function getState(id) {
    const s = state(id);
    const { versionId, pageId, diagramId, selectedEntityId, tree, page, level } = s;
    return { versionId, pageId, diagramId, direction:'auto', selectedEntityId, tree, page, level, chart:'board', viewId:null, live:false, areas:[...s.areas] };
  }
  function move(s, route) {
    if (route.pageId && route.pageId !== s.pageId) {
      s.pageId = route.pageId;
      s.diagramId = s.diagrams.get(s.pageId) || null;
      s.selectedEntityId = s.file = s.page = s.data = s.allFilesFor = null;
      s.areas = [];
      s.showFiles = s.showNotes = false;
    }
    if (route.diagramId) s.diagramId = route.diagramId;
    // An old Live link (…/live) opens the Architecture picture.
    else if (route.view === 'code-map' && route.live) s.diagramId = null;
    if (route.entityId !== undefined) {
      s.selectedEntityId = route.entityId;
      s.file = null;
      if (route.entityId) {
        // A module opens on the page's Architecture picture with every subsystem shown.
        s.diagramId = null;
        s.areas = [];
      } else s.showFiles = false;
    }
  }
  function setImpactOrigin(id, origin) {
    const s = state(id);
    s.impactOrigin = origin && (origin.lineId || origin.lineSlug || origin.entityId) ? {...origin,fresh:true} : null;
  }
  function navigateTo(id, options = {}) {
    const s = state(id);
    if (options.entityId && !options.pageId) {
      const owner = s.tree?.nodes.find(n=>n.entities?.some(e=>e.id===options.entityId));
      if (owner) options = {...options,pageId:owner.pageId};
    }
    move(s, options);
    const route = options.view === 'home' ? { view:'home' } : routeOf(s);
    if (id !== S.cur) return switchProject(id, { route });
    go(route);
  }
  function routeOf(s) {
    return { view:'code-map', pageId:s.pageId, diagramId:s.diagramId };
  }
  function ancestors(s, pageId = s.pageId) {
    const chain = [], nodes = s.tree?.nodes || [];
    let node = nodes.find(n => n.pageId === pageId);
    while (node && !chain.includes(node)) {
      chain.unshift(node);
      node = nodes.find(n => n.pageId === node.parentPageId);
    }
    return chain;
  }

  // ---------- Page cache ----------
  // The width a page was drawn at moves a little when a window scrollbar comes or goes.
  // A drawing within WIDTH_SLACK of the current width is reused instead of fetched again.
  const WIDTH_SLACK = 16;
  // at: what a request asked for, captured when it started.
  const cacheKey = (at, diagramId, bucket) =>
    JSON.stringify([at.versionId, at.pageId, diagramId || null, at.level || null, at.view || null, bucket, at.sort, at.entity || null, at.chart || null, at.area || null]);
  function cacheGet(s, at, diagramId) {
    const width = at.width, bucket = Math.round(width / (WIDTH_SLACK * 2));
    for (const b of [bucket, bucket - 1, bucket + 1]) {
      const key = cacheKey(at, diagramId, b), hit = s.cache.get(key);
      if (!hit || Math.abs(hit.width - width) > WIDTH_SLACK) continue;
      s.cache.delete(key);
      s.cache.set(key, hit);
      return hit.data;
    }
  }
  function cachePut(s, at, diagramId, data) {
    if (s.versionId !== at.versionId) return;
    const key = cacheKey(at, diagramId, Math.round(at.width / (WIDTH_SLACK * 2)));
    s.cache.delete(key);
    s.cache.set(key, {width:at.width, data});
    while (s.cache.size > CACHE_SIZE) s.cache.delete(s.cache.keys().next().value);
  }

  // ---------- Freshness: verified cited files / not yet verified / source changed ----------
  const isStale = (s, pageId) => Boolean(s.info?.stalePages?.[pageId] ||
    (pageId === s.pageId && s.data?.stale) || s.tree?.nodes.find(n => n.pageId === pageId)?.stale);
  // Servers without freshnessByPage keep the older wording.
  function freshness(s, pageId = s.pageId) {
    const known = s.info?.freshnessByPage?.[pageId];
    if (isStale(s, pageId)) return {cls:'cm-stale', label:'Source changed', at:known?.checkedAt, reason:known?.reason};
    if (!s.info?.freshnessByPage) return {cls:'', label:'Up to date'};
    if (known?.state === 'verified') return {cls:'', label:'Cited files verified', at:known.checkedAt};
    if (known?.state === 'changed') return {cls:'cm-stale', label:'Source changed', at:known.checkedAt, reason:known.reason};
    return {cls:'cm-unknown', label:'Not yet verified', at:known?.checkedAt, reason:known?.reason};
  }
  function clock(iso) {
    const date = new Date(iso);
    if (!iso || Number.isNaN(date.getTime())) return '';
    return date.toDateString() === new Date().toDateString()
      ? date.toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})
      : date.toLocaleDateString([], {month:'short',day:'numeric'});
  }
  function statusInner(f) {
    const at = clock(f.at);
    return `<span>${f.label}</span>${at ? ` <time datetime="${esc(f.at)}" data-no-i18n>${esc(at)}</time>` : ''}`;
  }
  // Only a change is worth a mark: a map that may be out of date. Checked or unchecked stays quiet.
  function statusHTML(s) {
    const f = freshness(s);
    return `<span class="cm-status ${f.cls}" role="status" ${f.cls === 'cm-stale' ? '' : 'hidden'} ${f.reason ? `title="${esc(f.reason)}"` : ''}>${statusInner(f)}</span>`;
  }
  function setStatus(el, s) {
    const f = freshness(s);
    el.className = ('cm-status ' + f.cls).trim();
    el.hidden = f.cls !== 'cm-stale';
    if (f.reason) el.title = f.reason; else el.removeAttribute('title');
    el.innerHTML = statusInner(f);
    linesTranslateTree(el);
  }

  function hero(s, p, full) {
    const generate = button('generate', 'Generate code map', '', null, 'class="cm-primary"');
    if (s.later && !full) return `<div class="cm-row"><strong>Code map</strong><span class="cm-grow">Not generated yet</span>${generate}</div>`;
    const roots = (s.info.sourceRoots?.map(r => r.label) || codePaths(p)).filter(Boolean);
    return `<div class="cm-hero"><div><h2>Code map</h2>
      <div class="cm-facts">${roots.map(literal).join('')}</div>
      <div class="cm-actions">${generate}${full ? '' : button('later','Later')}</div></div>
      <svg aria-hidden="true" viewBox="0 0 360 156" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M92 78H130V30H154 M130 78H154 M130 78V126H154 M230 30H264V78H284 M230 126H264V78"/>
        ${[[16,60],[154,12],[154,60],[154,108],[284,60]].map(([x,y])=>`<g transform="translate(${x} ${y})"><rect width="72" height="36" rx="6"/><path d="M12 14h46 M12 22h30"/></g>`).join('')}
      </svg></div>`;
  }

  function moduleChangeOf(s, entityId) {
    if (!entityId) return null;
    const hit = s.moduleChanges?.[entityId] || s.data?.moduleChanges?.[entityId] || s.tree?.moduleChanges?.[entityId];
    if (hit && (hit.codeChanged || hit.subMapChanged)) return hit;
    const ent = (s.page?.entities || []).find(e => e.id === entityId);
    if (ent && (ent.codeChanged || ent.subMapChanged)) {
      return {codeChanged:Boolean(ent.codeChanged),subMapChanged:Boolean(ent.subMapChanged),changedFiles:ent.changedFiles || []};
    }
    return null;
  }
  function allModuleChanges(s) {
    const out = {...(s.tree?.moduleChanges || {}),...(s.data?.moduleChanges || {}),...(s.moduleChanges || {})};
    for (const e of s.page?.entities || []) {
      if ((e.codeChanged || e.subMapChanged) && !out[e.id]) {
        out[e.id] = {codeChanged:Boolean(e.codeChanged),subMapChanged:Boolean(e.subMapChanged),changedFiles:e.changedFiles || []};
      }
    }
    return out;
  }
  function changedModuleCount(s) {
    return Object.values(allModuleChanges(s)).filter(v => v?.codeChanged).length;
  }
  function dotClass(s, n) {
    if (s.runs.has(n.pageId)) return 'cm-running';
    if (n.state === 'stub') return 'cm-stub';
    if (isStale(s, n.pageId)) return 'cm-stale';
    const mc = n.parentEntityId && moduleChangeOf(s, n.parentEntityId);
    return mc?.codeChanged || mc?.subMapChanged ? 'cm-stale' : '';
  }
  // Pages only. The open page also lists its own parts, so the tree stays one line per page elsewhere.
  function treeDiagramsHTML(s, entityId) {
    const saved = (s.page?.moduleDiagrams || []).filter(d => d.entityId === entityId);
    if (!saved.length) return '';
    return `<div class="cm-tree-diags">${saved.map(d => {
      const seq = d.type === 'sequence';
      const icon = seq ? '⇄' : '◇';
      const label = seq ? 'Sequence' : 'Workflow';
      return button('diagram', `<span class="cm-diag-mark" aria-hidden="true" data-no-i18n>${icon}</span><span>${label}</span>`,
        d.id, d.id === s.diagramId, `class="cm-tree-diag" data-entity="${esc(entityId)}" title="${esc(d.name || label)}"`);
    }).join('')}</div>`;
  }
  function treeHTML(s, collapsed) {
    const nodes = s.tree.nodes;
    const selected = selectedOf(s);
    const row = (n, seen) => {
      if (seen.has(n.pageId)) return '';
      seen.add(n.pageId);
      const children = nodes.filter(c => c.parentPageId === n.pageId);
      const here = n.pageId === s.pageId;
      const parentHere = n.parentPageId === s.pageId;
      const leaves = here ? (s.page?.entities || n.entities || []).filter(e => !children.some(c => c.parentEntityId === e.id)) : [];
      const expanded = !s.folded.has(n.pageId), stub = n.state === 'stub';
      const toggle = children.length || leaves.length
        ? button('fold', expanded ? '▾' : '▸', n.pageId, null, `aria-label="${esc(n.title)}" aria-expanded="${expanded}"`)
        : '<span class="cm-fold-gap"></span>';
      const selChild = parentHere && n.parentEntityId && selected?.id === n.parentEntityId ? selected : null;
      const childDiags = parentHere && n.parentEntityId ? treeDiagramsHTML(s, n.parentEntityId) : '';
      const hasKids = expanded && (leaves.length || children.length);
      const leavesHTML = hasKids ? leaves.map(e => {
        const mc = moduleChangeOf(s, e.id);
        const mark = mc?.codeChanged ? '<i class="cm-dot cm-stale"></i>' : '';
        const isSel = s.selectedEntityId === e.id;
        return `<div class="cm-leaf${isSel ? ' is-selected' : ''}">${button('entity', `${mark}${literal(e.displayName)}`, e.id, isSel,
          `data-owner="${esc(n.pageId)}" style="--cm-tone:${regionColor(s.page,e.regionId)}"`)}${treeDiagramsHTML(s, e.id)}</div>`;
      }).join('') : '';
      const kidsHTML = hasKids ? `<div class="cm-children">${leavesHTML}${children.map(c => row(c,seen)).join('')}</div>` : '';
      return `<div class="cm-branch"><div class="cm-pair${selChild ? ' is-selected' : ''}">${toggle}
        ${button('page', `<i class="cm-dot ${dotClass(s,n)}"></i>${literal(n.title)}`, n.pageId, here,
          stub ? 'class="cm-unmapped" title="Not mapped yet. Click to map it."' : '')}</div>${childDiags}${kidsHTML}</div>`;
    };
    return `<aside class="cm-tree"><details ${collapsed ? '' : 'open'}><summary>Map pages</summary>
      ${nodes.filter(n => !n.parentPageId).map(n => row(n,new Set())).join('')}</details></aside>`;
  }

  // The selected part: a bar of four cells under the picture (module, role, key files, actions).
  function originStatusWord(status, scope) {
    return status === 'editing' ? linesT('Being modified')
      : status === 'changed' ? linesT(scope === 'cumulative' ? 'Modified across Runs' : 'Modified')
      : status === 'target' ? linesT('Target')
      : status === 'outside' ? linesT('Out of scope') : '';
  }
  function selectionBadgeFor(s, entityId) {
    if (!entityId) return null;
    const o = s.impactOrigin;
    if (o && o.entityId === entityId) {
      const word = originStatusWord(o.status, o.scope);
      const prefix = o.status === 'editing' ? '● ' : o.status === 'changed' ? '✓ ' : '';
      return {
        label: word ? `${prefix}${word} · ${linesT('From Impact map')}` : linesT('From Impact map'),
        tone: ['editing','changed','target','outside'].includes(o.status) ? o.status : 'selected'
      };
    }
    return {label:linesT('Selected'),tone:'selected'};
  }
  function originBarHTML(s) {
    const o = s.impactOrigin;
    if (!o) return '';
    const entities = s.page?.entities || ancestors(s).at(-1)?.entities || [];
    const matched = o.entityId && entities.find(e => e.id === o.entityId);
    const modName = matched?.displayName || o.entityName || o.entityId || '';
    const cumulative = o.scope === 'cumulative';
    const where = [o.lineTitle ? literal(o.lineTitle) : '', cumulative ? '<span>All Runs</span>' : (o.stepLabel ? literal(o.stepLabel) : '')].filter(Boolean).join(' · ');
    const statusWord = originStatusWord(o.status, o.scope);
    const tone = ['editing','changed','target','outside'].includes(o.status) ? o.status : 'selected';
    const backText = o.stepLabel ? `← ${literal(o.stepLabel)}` : `← <span>Back to Task</span>`;
    const canBack = Boolean(o.lineId || o.lineSlug);
    return `<div class="cm-origin-bar" role="status">
      ${canBack ? button('back-origin',backText,'',null,'class="cm-origin-back"') : ''}
      <span class="cm-origin-tag">From Impact map</span>
      ${where ? `<span class="cm-origin-where">${where}</span>` : ''}
      ${modName ? `<span class="cm-origin-sep" aria-hidden="true">→</span>${button('focus-origin',`<strong>${literal(modName)}</strong>${statusWord ? `<span class="cm-origin-status is-${tone}">${esc(o.status === 'editing' ? '● ' : o.status === 'changed' ? '✓ ' : '')}${esc(statusWord)}</span>` : ''}`,o.entityId || '',s.selectedEntityId === o.entityId,'class="cm-origin-target"')}` : ''}
      ${button('clear-origin','×','',null,'class="cm-origin-close" aria-label="Dismiss" title="Dismiss"')}</div>`;
  }
  const selectedOf = s => (s.page?.entities || ancestors(s).at(-1)?.entities || []).find(e => e.id === s.selectedEntityId);
  function clearSelection(s) {
    s.selectedEntityId = s.file = s.allFilesFor = null;
    s.showFiles = false;
  }
  function actionParts(s, selected) {
    const child = selected.childPageId && s.tree?.nodes.find(n => n.pageId === selected.childPageId);
    const mc = moduleChangeOf(s, selected.id);
    const childNeedsUpdate = Boolean(child && child.state !== 'stub' && (mc?.codeChanged || mc?.subMapChanged || isStale(s, child.pageId)));
    let open = '', updateActions = '';
    if (child?.state === 'stub') {
      open = button('page','Map this part',child.pageId,null,`class="cm-primary" ${s.runs.has(child.pageId) ? 'disabled' : ''}`);
      if (mc?.codeChanged) updateActions = button('refresh','Update this map','',null,`${s.runs.has(s.pageId) ? 'disabled' : ''}`);
    } else if (child) {
      open = button('page','Open its map',child.pageId,null,'class="cm-primary"');
      if (childNeedsUpdate) {
        updateActions = button('refresh-page','Update module map',child.pageId,null,`class="cm-stale-action" ${s.runs.has(child.pageId) ? 'disabled' : ''}`) +
          (mc?.codeChanged ? button('refresh','Update this map','',null,`${s.runs.has(s.pageId) ? 'disabled' : ''}`) : '');
      }
    } else if (mc?.codeChanged) {
      updateActions = button('refresh','Update this map','',null,`class="cm-stale-action" ${s.runs.has(s.pageId) ? 'disabled' : ''}`);
    }
    const files = (s.data?.files || []).filter(f => f.entityIds?.includes(selected.id));
    // A saved diagram opens from a filled button; a missing one is offered as Generate.
    const diagrams = files.length ? ['sequence','workflow'].map(type => {
      const saved = s.page?.moduleDiagrams?.find(d=>d.entityId===selected.id && d.type===type);
      const seq = type==='sequence';
      if (saved && saved.id!==s.diagramId) {
        return button('diagram',seq?'Open sequence':'Open workflow',saved.id,null,`class="${open ? 'cm-open' : 'cm-primary'}"`);
      }
      const label = saved ? (seq?'Regenerate sequence':'Regenerate workflow') : (seq?'Generate sequence':'Generate workflow');
      return button('generate-diagram',label,type);
    }).join('') : '';
    const task = button('task','New task with this module','',null,open || diagrams ? '' : 'class="cm-primary"');
    return { open, diagrams, updateActions, task };
  }
  // The selected module's actions: a row of the bar right under the picture, on Home and the Code map page.
  function actionsHTML(s) {
    const selected = selectedOf(s);
    if (!selected) return '';
    const { open, diagrams, updateActions, task } = actionParts(s, selected);
    return `<div class="cm-insp-actions" role="toolbar" aria-label="${esc(selected.displayName)}">${open}${diagrams}${updateActions}${task}</div>`;
  }
  function inspectorHTML(s, withActions) {
    const selected = selectedOf(s);
    if (!selected) return '';
    const child = selected.childPageId && s.tree?.nodes.find(n => n.pageId === selected.childPageId);
    const mc = moduleChangeOf(s, selected.id);
    const note = child?.state === 'stub' ? '<p class="cm-unmapped-note">Not mapped yet</p>' : '';
    const region = s.page?.regions?.find(r => r.id === selected.regionId);
    const layer = s.data?.activeDiagram?.layers?.find(l => l.key === selected.layer || l.entityIds?.includes(selected.id));
    const tag = region?.label || layer?.title || layer?.name || selected.layer || '';
    const isOrigin = s.impactOrigin?.entityId === selected.id;
    const originTone = isOrigin && ['editing','changed','target','outside'].includes(s.impactOrigin.status) ? s.impactOrigin.status : 'selected';
    const originWord = isOrigin ? originStatusWord(s.impactOrigin.status, s.impactOrigin.scope) : '';
    const originScope = isOrigin
      ? (s.impactOrigin.scope === 'cumulative'
        ? (s.impactOrigin.status === 'changed' ? '' : '<span>All Runs</span>')
        : (s.impactOrigin.stepLabel ? literal(s.impactOrigin.stepLabel) : ''))
      : '';
    const originPill = isOrigin
      ? `<span class="cm-origin-pill is-${originTone}"><span>From Impact map</span>${originScope ? ` · ${originScope}` : ''}${originWord ? ` · ${esc(originWord)}` : ''}</span>`
      : '';
    const stalePill = mc
      ? `<span class="cm-stale-pill">${mc.codeChanged ? '<span>Code changed</span>' : '<span>Sub-map changed</span>'}${mc.changedFiles?.length ? ` <span data-no-i18n>(${mc.changedFiles.length})</span>` : ''}</span>`
      : '';
    const staleNote = mc
      ? `<p class="cm-stale-note"><span>Changed since mapped</span>${mc.changedFiles?.length ? `: <code data-no-i18n>${esc(mc.changedFiles.slice(0,3).join(', '))}${mc.changedFiles.length > 3 ? '…' : ''}</code>` : ''}</p>`
      : '';
    const files = (s.data?.files || []).filter(f => f.entityIds?.includes(selected.id));
    const roots = s.info.sourceRoots || [];
    const path = f => (roots.length > 1 ? (roots.find(r => r.rootId === f.rootId)?.label || '') + '/' : '') + f.path;
    const role = selected.responsibility || selected.subtitle;
    const cell = (label, body, cls = '') => `<div class="cm-insp-cell${cls}"><span class="cm-insp-label">${label}</span>${body}</div>`;
    return `<div class="cm-inspector" role="region" aria-label="${esc(selected.displayName)}" style="--cm-tone:${regionColor(s.page,selected.regionId)}">
      ${cell('Selected module',`<div class="cm-insp-tags">${tag ? `<span class="cm-region">${literal(tag)}</span>` : ''}${stalePill}${originPill}</div><strong>${literal(selected.displayName)}</strong>`)}
      ${cell('Role',`${role ? `<p>${literal(role)}</p>` : '<p class="cm-insp-empty">—</p>'}${staleNote}${note}`)}
      ${cell('Key files',files.length ? `<ul class="cm-card-files">${files.slice(0,2).map(f => `<li><code data-no-i18n>${esc(path(f))}</code></li>`).join('')}</ul>
        ${button('to-files',`<span>All files</span> <span data-no-i18n>(${files.length})</span>`,'',null,'class="cm-link"')}` : '<p class="cm-insp-empty">—</p>')}${withActions ? actionsHTML(s) : ''}</div>`;
  }

  // Under the picture: the page's key files, or the selected part's files.
  function filesHTML(s) {
    const entities = s.page?.entities || ancestors(s).at(-1)?.entities || [], selected = entities.find(e => e.id === s.selectedEntityId);
    const listed = s.data?.files || [];
    const all = listed.filter(f => !selected || f.liveEditing || f.outOfScope || f.entityIds?.includes(selected.id));
    const expanded = s.allFilesFor === (selected ? selected.id : '*');
    const limit = selected ? INSPECTOR_FILES : KEY_FILES;
    const capped = !expanded && all.length > limit;
    const files = capped ? all.slice(0, limit) : all;
    const roots = s.info.sourceRoots || [];
    const rows = files.map(f => {
      const root = roots.length > 1 && roots.find(r => r.rootId === f.rootId);
      const metric = s.sort === 'links' ? f.linkedEntityCount : s.sort === 'inbound' ? f.inboundRefCount : null;
      const why = f.why || f.reason;
      return button('file', `<code data-no-i18n>${esc(root ? root.label + '/' : '')}${esc(f.path)}</code>
        ${why ? `<span class="cm-why">${literal(why)}</span>` : ''}
        ${metric == null ? '' : `<span class="cm-meta"><span><span>${s.sort === 'links' ? 'Linked modules' : 'Inbound references'}</span> ${esc(metric)}</span></span>`}`,
        fileKey(f), s.file === fileKey(f));
    }).join('');
    // Inbound counts come from optional analysis. Without any, the option would sort nothing.
    const sorts = [['rank','Relevance'],['inbound','Inbound references'],['links','Linked modules']]
      .filter(([k]) => k !== 'inbound' || s.sort === 'inbound' || listed.some(f => f.inboundRefCount != null));
    const sort = !capped || expanded || s.sort !== 'rank' ? `<select aria-label="Sort files" data-cm-sort>
      ${sorts.map(([k,v])=>`<option value="${k}" ${s.sort===k?'selected':''}>${v}</option>`).join('')}</select>` : '';
    const head = selected ? `<span>Files</span> · ${literal(selected.displayName)}` : 'Key files';
    const hide = s.showFiles ? button('hide-files','Hide files','',null,'class="cm-hide-files"') : '';
    return `<aside class="cm-files"><div class="cm-row cm-files-head"><strong>${head}</strong><span class="cm-grow"></span>${sort}${hide}</div>
      <div class="cm-file-list">${rows || '<p>No related files</p>'}</div>
      ${capped ? button('all-files',`<span>Show all files</span> <span data-no-i18n>(${all.length})</span>`,selected ? selected.id : '*',null,'class="cm-more"') : ''}</aside>`;
  }

  // Left of the one toolbar, on the Architecture picture: the subsystems, any number of them at once.
  const CHECK_IC = '<svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><path d="M2 5.2l2 2L8 3" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  function areasHTML(s) {
    const regions = s.page?.regions || [];
    if (regions.length < 2) return '';
    const n = s.areas.length;
    const label = n ? linesT('Subsystems · {n} selected').replace('{n}',String(n)) : linesT('Subsystems · Select multiple');
    return `<div class="cm-area-pills" role="group" aria-label="Subsystems"><span class="cm-area-label" data-no-i18n>${esc(label)}</span>${
      button('area','All subsystems','',n === 0,'class="cm-area-all"')}${regions.map(r =>
      button('area',`<span class="cm-area-check" aria-hidden="true">${CHECK_IC}</span>${literal(r.label)}`,r.id,s.areas.includes(r.id),
        `title="Click to toggle; select multiple subsystems" style="--cm-tone:${regionColor(s.page,r.id)}"`)).join('')}</div>`;
  }
  // Off the Architecture picture: one clear way back, and which picture this is.
  function diagramLabel(s) {
    const active = s.data?.activeDiagram, saved = s.page?.moduleDiagrams?.find(d => d.id === s.diagramId);
    const entityId = active?.entityId || saved?.entityId, type = active?.type || saved?.type;
    const owner = entityId && (s.page?.entities || ancestors(s).at(-1)?.entities || []).find(e => e.id === entityId);
    if (owner && (type === 'sequence' || type === 'workflow')) return `${literal(owner.displayName)} · <span>${type === 'sequence' ? 'Sequence' : 'Workflow'}</span>`;
    const name = active?.name || saved?.name || s.page?.diagrams?.find(d => d.id === s.diagramId)?.name || active?.question || '';
    return name ? literal(name) : '';
  }
  function backHTML(s) {
    const label = diagramLabel(s), stale = s.data?.activeDiagram?.stale;
    return `${button('back-architecture','<span aria-hidden="true" data-no-i18n>←</span> <span>Back to Architecture</span>','',null,'class="cm-back"')}${
      label ? `<span class="cm-diagram-label">${label}</span>` : ''}${stale ? '<span class="cm-diagram-stale">Source changed</span>' : ''}`;
  }
  // A server without the board: its own diagrams, as before.
  function ownDiagramsHTML(s) {
    const diagrams = s.page?.diagrams || [];
    return diagrams.length > 1 ? `<div class="cm-own-diagrams" role="group" aria-label="Diagrams">${diagrams.map(d => button('diagram',literal(d.name),d.id,d.id === s.diagramId)).join('')}</div>` : '';
  }
  function toolbarLeftHTML(s) {
    if (!onArchitecture(s)) return backHTML(s);
    return s.noBoard ? ownDiagramsHTML(s) : areasHTML(s);
  }
  const zoomHTML = () => `<div class="cm-view" role="group" aria-label="Zoom">${button('zoom','Fit','fit')}${button('zoom','−','out',null,'aria-label="Zoom out" title="Zoom out"')}<output class="cm-zoom" data-no-i18n></output>${button('zoom','+','in',null,'aria-label="Zoom in" title="Zoom in"')}</div>`;
  const notesOf = s => (s.page?.uncertainties || []).filter(u => u?.message);
  // The Code map page's quieter actions wait in one menu.
  function moreHTML(s) {
    const notes = notesOf(s);
    return `<details class="cm-more-menu"><summary aria-label="More actions"><span>More</span></summary><div class="cm-more-list">
      ${button('refresh','Update map','',null,s.runs.has(s.pageId) ? 'disabled' : '')}
      ${button('save',`${SAVE_IC}<span>Download picture</span>`,'png')}${button('save',`${SAVE_IC}<span>Download PDF</span>`,'pdf')}
      ${notes.length ? button('toggle-notes',`<span>Notes from the agent</span> <span data-no-i18n>(${notes.length})</span>`,'',s.showNotes) : ''}
      <div class="cm-toolbar-hooks"></div></div></details>`;
  }
  // The picture on screen as a file: a PNG or a one-page PDF.
  const SAVE_IC = '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M8 2v8m0 0L4.8 6.8M8 10l3.2-3.2M3 13h10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  function saveHTML() {
    return `<div class="cm-save" role="group" aria-label="Download">${button('save',`${SAVE_IC}<span>Picture</span>`,'png',null,'title="Download picture"')}${
      button('save',`${SAVE_IC}<span>PDF</span>`,'pdf',null,'title="Download PDF"')}</div>`;
  }
  // The styles a picture gets from the page's stylesheet travel with it.
  const SAVE_STYLES = ['fill','fill-opacity','stroke','stroke-width','stroke-dasharray','stroke-opacity','stroke-linecap','stroke-linejoin','opacity',
    'font-family','font-size','font-weight','font-style','letter-spacing','text-anchor','dominant-baseline','display','visibility','paint-order'];
  async function pictureCanvas(svg) {
    const box = svg.viewBox?.baseVal;
    const w = Number(svg.getAttribute('width')) || box?.width || svg.clientWidth, h = Number(svg.getAttribute('height')) || box?.height || svg.clientHeight;
    if (!(w > 0 && h > 0)) throw new Error('empty');
    const copy = svg.cloneNode(true), from = svg.querySelectorAll('*'), to = copy.querySelectorAll('*');
    for (let i = 0; i < from.length; i++) {
      if (['style','title','defs','marker'].includes(from[i].tagName)) continue;
      // The moving dashes stay on the page: in a file each wire is drawn by its own still ones.
      if (from[i].closest('.cmb-flow')) { to[i].remove(); continue; }
      const cs = getComputedStyle(from[i]);
      to[i].setAttribute('style',SAVE_STYLES.map(k => `${k}:${cs.getPropertyValue(k)}`).join(';')+(from[i].classList.contains('is-flowing') ? ';stroke-opacity:1' : ''));
      to[i].removeAttribute('class');
    }
    for (const [k,v] of Object.entries({xmlns:'http://www.w3.org/2000/svg',width:w,height:h})) copy.setAttribute(k,v);
    if (!copy.getAttribute('viewBox')) copy.setAttribute('viewBox',`0 0 ${w} ${h}`);
    copy.removeAttribute('style');
    const image = new Image();
    await new Promise((done,fail) => {
      image.onload = done;
      image.onerror = () => fail(new Error('picture'));
      image.src = 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(copy));
    });
    // Twice the size for sharp text, within what a canvas can hold.
    const scale = Math.min(2,8000/Math.max(w,h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w*scale);
    canvas.height = Math.round(h*scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(image,0,0,canvas.width,canvas.height);
    return {canvas,w,h};
  }
  async function savePicture(svg, name, kind) {
    const file = String(name || 'code-map').replace(/[\\/:*?"<>|]+/g,' ').trim().slice(0,120) || 'code-map';
    try {
      const {canvas,w,h} = await pictureCanvas(svg);
      if (kind === 'pdf') {
        const bytes = Uint8Array.from(atob(canvas.toDataURL('image/jpeg',0.92).split(',')[1]),c => c.charCodeAt(0));
        const pad = 24;
        return saveBlob(file+'.pdf',assemblePdf([[`q ${w} 0 0 ${h} ${pad} ${pad} cm /Im1 Do Q`]],[{w:canvas.width,h:canvas.height,bytes}],file,{w:w+pad*2,h:h+pad*2}));
      }
      const blob = await new Promise(done => canvas.toBlob(done,'image/png'));
      if (!blob) throw new Error('picture');
      saveBlob(file+'.png',blob);
    } catch { toast(linesT('Could not make the picture')); }
  }
  // What the agent could not settle: opened from More, under the picture.
  function notesHTML(s) {
    const notes = notesOf(s);
    if (!notes.length) return '';
    return `<section class="cm-notes"><strong><span>Notes from the agent</span> <span data-no-i18n>(${notes.length})</span></strong>
      ${notes.map(u=>`<p>${literal(u.message)}</p>`).join('')}</section>`;
  }
  // Update map stands beside the state only when the map may be out of date (and Update all modules does not cover it).
  const refreshShown = (s, full) => isStale(s,s.pageId) && (!full || changedModuleCount(s) === 0);
  const syncShown = (s, full) => full && (changedModuleCount(s) > 0 || s.runs.has('sync'));
  function syncHTML(s) {
    const n = changedModuleCount(s);
    return button('sync-all',`<span>Update all modules</span>${n ? ` <span class="cm-sync-count" data-no-i18n>${n}</span>` : ''}`,'',null,
      `class="cm-sync-all${n ? ' has-changes' : ''}" ${s.runs.has('sync') ? 'disabled' : ''}`);
  }
  function mapHTML(s, full, collapsed) {
    const chain = ancestors(s);
    const crumbs = chain.slice(0,-1).map(n => button('page', literal(n.title), n.pageId)).join('<span aria-hidden="true">›</span>');
    const title = s.page?.title || chain.at(-1)?.title || '';
    const active = s.data?.activeDiagram;
    const entities = s.page?.entities || chain.at(-1)?.entities || [];
    const fallback = `<div class="cm-fallback"><strong>Diagram unavailable</strong> ${button('reload','Retry')}${
      full ? ' ' + button('refresh','Update map','',null,s.runs.has(s.pageId) ? 'disabled' : '') : ''}
      ${entities.map(e => button('entity', literal(e.displayName), e.id, s.selectedEntityId===e.id)).join('')}</div>`;
    // Files wait until the person asks for them, unless the picture could not be drawn.
    const files = full && (s.showFiles || !active?.svg);
    return `${full ? treeHTML(s,collapsed) : ''}<div class="cm-work">
      <div class="cm-row cm-top"><div class="cm-heading">${crumbs ? `<nav aria-label="Map path">${crumbs}</nav>` : ''}
        <h2>${literal(title)}</h2></div>
        ${statusHTML(s)}${button('refresh','Update map','',null,refreshShown(s,full) ? '' : 'hidden')}${syncShown(s,full) ? syncHTML(s) : ''}${full ? '' : button('open','Open Code map')}</div>
      <div class="cm-progress" aria-live="polite"></div>
      <div class="cm-row cm-toolbar">${toolbarLeftHTML(s)}<span class="cm-grow"></span>${zoomHTML()}${full ? moreHTML(s) : ''}</div>
      <div class="cm-sheet"></div>
      <div class="cm-body"><div class="cm-center">
        ${full ? originBarHTML(s) : ''}
        <div class="cm-stage"><div class="cm-viewport" tabindex="0">${active?.svg ? '' : fallback}</div>${inspectorHTML(s,true)}</div>
        ${full && s.showNotes ? notesHTML(s) : ''}
      </div>${files ? filesHTML(s) : ''}</div></div>`;
  }

  function highlight(host, ids, hover = false, badge = null) {
    const svg = host.querySelector('svg');
    if (svg?.querySelector('.cmb-card')) {
      // One card: it and its neighbours. Several (a file's modules, an area): just those.
      const list = ids.filter(Boolean);
      if (list.length === 1 && !(hover && ids.length > 1)) Board().select(svg,list[0],hover ? false : badge);
      else Board().focus(svg,list);
      return;
    }
    const nodes = new Set(), steps = [...host.querySelectorAll('[data-node-id]')];
    // A module's own flow: every step is that module, so marking them all says nothing.
    const whole = steps.length > 1 && steps.every(el => ids.includes(el.dataset.entityId));
    for (const el of steps) {
      const hit = !whole && ids.includes(el.dataset.entityId);
      el.classList.toggle('cm-hit',hit);
      if (hit) nodes.add(el.dataset.nodeId);
    }
    for (const message of host.querySelectorAll('[data-message-id][data-entity-id]')) {
      message.classList.toggle('cm-linked',ids.includes(message.dataset.entityId));
    }
    for (const edge of host.querySelectorAll('[data-edge-id]')) {
      const linked = nodes.has(edge.dataset.from) || nodes.has(edge.dataset.to);
      edge.classList.toggle('cm-linked',linked);
      edge.classList.toggle('cm-dim',hover && !linked && !whole);
    }
  }

  const MARKS = [['target','targetIds'],['changed','changedIds'],['outside','outOfScopeIds'],['live','liveIds']];
  // The board: a card click selects, Enter opens its map, empty space clears.
  function boardPicture(host, data, {select, enter, clear, stage, entities} = {}, highlights = {}) {
    host.innerHTML = data.svg;
    const svg = host.querySelector('svg');
    if (!svg) { host.textContent = linesT('Diagram unavailable'); return; }
    svg.style.width = `${Number(data.width) || Number(svg.getAttribute('width')) || 420}px`;
    svg.style.height = 'auto';
    Board().decorate(svg,{boxes:data.boxes,entities,onSelect:select,onEnter:enter || select,onClear:clear,onStage:stage});
    for (const card of svg.querySelectorAll('.cmb-card[data-entity]')) {
      for (const [name,key] of MARKS) if (highlights[key]?.includes(card.dataset.entity)) card.classList.add('cm-'+name);
    }
    return svg;
  }
  // Only mount SVG from the loopback render engine. Keep code labels out of Lines translation.
  // A step or module selects; only its expand badge opens or generates the next page.
  function diagram(host, data, callback, highlights = {}) {
    if (isBoardData(data)) return boardPicture(host,data,{select:id => callback?.(id,null)},highlights);
    host.innerHTML = data.svg;
    const svg = host.querySelector('svg');
    if (!svg) { host.textContent = linesT('Diagram unavailable'); return; }
    svg.setAttribute('data-no-i18n','');
    svg.setAttribute('role','group');
    svg.style.width = `${Number(data.width) || Number(svg.getAttribute('width')) || 420}px`;
    svg.style.height = 'auto';
    for (const el of svg.querySelectorAll('[data-entity-id]')) {
      el.setAttribute('tabindex','0');
      el.setAttribute('role','button');
      if (el.hasAttribute('data-drill-badge')) {
        const ready = el.dataset.drillReady !== 'false';
        el.setAttribute('aria-label',linesT(ready ? 'Open its map' : 'Map this part'));
        if (!el.querySelector('title') && document.createElementNS) {
          const tip = document.createElementNS('http://www.w3.org/2000/svg','title');
          tip.textContent = linesT(ready ? 'Open its map' : 'Not mapped yet. Click to map it.');
          el.prepend(tip);
        }
      }
      for (const [name,key] of MARKS) {
        if (highlights[key]?.includes(el.dataset.entityId)) el.classList.add('cm-'+name);
      }
    }
    for (const el of svg.querySelectorAll('[data-message-id]:not([data-entity-id])')) {
      el.removeAttribute('tabindex');
      el.removeAttribute('role');
    }
    const activate = event => {
      const node = event.target.closest('[data-entity-id]');
      if (node) callback?.(node.dataset.entityId, node.hasAttribute('data-drill-badge') ? node.dataset.drillPage : null, event);
    };
    svg.addEventListener('click',activate);
    svg.addEventListener('keydown',event => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activate(event); }
    });
  }
  // Small maps (Task page, impact) show the board at the Layers stop. diagramId is kept for callers; the board is drawn.
  async function renderMiniMap(host, {projectId,versionId,pageId,diagramId,width,highlights,onEntityClick}) {
    void diagramId;
    const ticket = {};
    miniRequests.set(host,ticket);
    const query = new URLSearchParams({version:versionId,pageId,diagramId:'board',level:'layers',width:width || host.clientWidth || 420,height:360});
    try {
      const answer = await api(base(projectId)+'/render?'+query), data = answer?.activeDiagram || answer;
      if (miniRequests.get(host) !== ticket) return;
      if (!data?.svg) throw new Error();
      host.classList.add('cm-mini');
      diagram(host,data,id => onEntityClick?.(id),highlights);
      return data;
    } catch {
      if (miniRequests.get(host) === ticket) host.textContent = linesT('Diagram unavailable');
    }
  }

  const runKeyOf = (mode, pageId, detail) => mode === 'diagram'
    ? [pageId,detail.entityId,detail.diagramType].join(':') : mode === 'sync' ? 'sync' : pageId;
  // A job listed by the server or a page response, started elsewhere or before a reload.
  function adopt(s, job) {
    const rk = runKeyOf(job?.mode, job?.pageId,job);
    if (!rk || !job.jobId || s.runs.has(rk) || s.finished.has(job.jobId)) return false;
    s.runs.set(rk,{runKey:rk,pageId:job.pageId,mode:job.mode,job,early:null,startedAt:Date.parse(job.startedAt) || Date.now()});
    s.failures.delete(rk);
    return true;
  }

  // ---------- A picture in a frame: zoom at the pointer, drag to move ----------
  // Used by the Code map's own pictures and the Task's Live map. `room` is the tallest the frame may be;
  // `fill` takes all of it, `fit` opens showing the whole picture, and `kept` restores an earlier view.
  // Returns the view and its zoom controls.
  function panFrame(viewport, svg, natural, {room = 560, fill = false, fit = false, kept = null, onChange} = {}) {
    const view = {scale:1,x:0,y:0};
    const frame = () => ({w:viewport.clientWidth || 600,h:viewport.clientHeight || parseFloat(viewport.style.height) || 400});
    const widthScale = () => Math.min(1,Math.max(120,frame().w-24)/natural.w);
    const fitScale = () => Math.min(widthScale(),Math.max(120,frame().h-24)/natural.h);
    const min = () => Math.min(fitScale(),PAN_MIN), max = () => PAN_MAX;
    viewport.classList.add('cm-pan');
    // As tall as the picture at its opening size, within the room the window leaves; `fill` takes all the
    // room, so a picture zoomed in past its opening size still has the window to show in.
    viewport.style.height = Math.max(PAN_MIN_HEIGHT,fill ? room : Math.min(room,Math.round(natural.h*widthScale())+24))+'px';
    // Keep the picture in the frame: centred while it is smaller, else never dragged past its edges.
    function place() {
      const f = frame(), w = natural.w*view.scale, h = natural.h*view.scale, pad = 12;
      const hold = (at,size,space) => size+pad*2 <= space ? (space-size)/2 : Math.max(space-size-pad,Math.min(pad,at));
      view.x = hold(view.x,w,f.w);
      view.y = hold(view.y,h,f.h);
      svg.style.transform = `translate(${Math.round(view.x)}px,${Math.round(view.y)}px)`;
    }
    // The point under the pointer stays put; buttons and keys zoom about the middle.
    function zoom(next, origin) {
      const scale = Math.max(min(),Math.min(max(),next)), f = frame();
      svg.style.width = Math.round(natural.w*scale)+'px';
      svg.style.height = Math.round(natural.h*scale)+'px';
      if (origin === 'top') { view.x = (f.w-natural.w*scale)/2; view.y = 12; }
      else if (origin === 'fit') { view.x = (f.w-natural.w*scale)/2; view.y = (f.h-natural.h*scale)/2; }
      else if (origin !== 'keep') {
        const at = origin && typeof origin === 'object' ? origin : {x:f.w/2,y:f.h/2};
        view.x = at.x-(at.x-view.x)*scale/view.scale;
        view.y = at.y-(at.y-view.y)*scale/view.scale;
      }
      view.scale = scale;
      place();
      onChange?.(view);
    }
    if (kept) { Object.assign(view,{x:kept.x,y:kept.y}); zoom(kept.scale,'keep'); }
    // A fitted frame shows the whole picture on open. Otherwise a filled frame opens with the picture as tall
    // as the frame (never past full size), so a wide picture starts readable and is dragged sideways; Fit still shows it whole.
    else if (fit) zoom(fitScale(),'fit');
    else zoom(fill ? Math.min(1,Math.max(widthScale(),Math.max(120,frame().h-24)/natural.h)) : widthScale(),'top');
    const point = event => {
      const box = viewport.getBoundingClientRect?.() || {left:0,top:0};
      return {x:event.clientX-box.left,y:event.clientY-box.top};
    };
    viewport.onwheel = event => {
      event.preventDefault();
      // A pinch arrives as small ctrl+wheel steps; a mouse wheel as large ones.
      const step = Math.max(-0.5,Math.min(0.5,-event.deltaY*(event.ctrlKey ? 0.012 : 0.0022)));
      zoom(view.scale*Math.exp(step),point(event));
    };
    let drag = null;
    viewport.onpointerdown = event => {
      if (event.button || event.target.closest?.('button,a,input,select')) return;
      drag = {id:event.pointerId,x:event.clientX,y:event.clientY,vx:view.x,vy:view.y,moved:false};
    };
    viewport.onpointermove = event => {
      if (!drag || event.pointerId !== drag.id) return;
      const dx = event.clientX-drag.x, dy = event.clientY-drag.y;
      if (!drag.moved) {
        if (Math.abs(dx)+Math.abs(dy) < 5) return;
        drag.moved = true;
        viewport.setPointerCapture?.(drag.id);
        viewport.classList.add('is-dragging');
      }
      view.x = drag.vx+dx;
      view.y = drag.vy+dy;
      place();
    };
    viewport.onpointerup = viewport.onpointercancel = event => {
      if (!drag || event.pointerId !== drag.id) return;
      const moved = drag.moved;
      drag = null;
      viewport.classList.remove('is-dragging');
      if (!moved) return;
      // The click that ends a drag must not select the module under the pointer.
      const swallow = e => { e.stopPropagation(); e.preventDefault(); };
      viewport.addEventListener('click',swallow,{capture:true,once:true});
      window.setTimeout?.(() => viewport.removeEventListener('click',swallow,{capture:true}),0);
    };
    return {view,zoom,fitScale,min,max,fit:() => zoom(fitScale(),'fit'),step:factor => zoom(view.scale*factor)};
  }

  class Reader {
    constructor(p,route,host) {
      this.p = p;
      this.s = state(p.id);
      this.host = host;
      this.full = route.view === 'code-map';
      this.seq = 0;
      this.cleanups = [];
      move(this.s,route);
      host.onclick = event => {
        const el = event.target.closest('[data-cm]');
        // A choice in More closes it.
        const more = el?.closest('.cm-more-menu');
        if (more) more.removeAttribute('open');
        if (el) return this.action(el);
      };
      // A click anywhere else closes More too.
      this.outside = event => {
        for (const menu of host.querySelectorAll('.cm-more-menu[open]')) if (!menu.contains(event.target)) menu.removeAttribute('open');
      };
      document.addEventListener('click',this.outside,true);
      host.onchange = event => {
        if (!event.target.hasAttribute('data-cm-sort')) return;
        this.s.sort = event.target.value;
        this.loadPage();
      };
      host.onkeydown = event => {
        if (event.target.classList?.contains('cm-viewport') && !event.metaKey && !event.ctrlKey) {
          const step = {'+':1.25,'=':1.25,'-':0.8}[event.key];
          if (step && this.view) { event.preventDefault(); return this.zoom(this.view.scale*step); }
          if (event.key === '0') { event.preventDefault(); return this.zoom(this.fitScale(),'fit'); }
        }
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        const more = host.querySelector('.cm-more-menu[open]');
        if (more) { event.preventDefault(); more.removeAttribute('open'); return; }
        if (this.s.selectedEntityId || this.s.file) { event.preventDefault(); this.select(null); }
        else if (this.s.tree && !onArchitecture(this.s)) { event.preventDefault(); this.backToArchitecture(); }
        else if (this.s.page?.parentPageId) { event.preventDefault(); this.open(this.s.page.parentPageId); }
      };
      if (typeof ResizeObserver === 'function') {
        this.observer = new ResizeObserver(() => {
          clearTimeout(this.resize);
          this.resize = setTimeout(() => {
            if (this !== current || !this.s.page) return;
            if (this.narrow !== this.isNarrow()) this.paint();
            if (!this.error && this.s.data?.activeDiagram?.svg && this.dimensions().width !== this.width) this.loadPage();
          },150);
        });
        this.observer.observe(host);
      }
    }
    find(selector) { return this.host.querySelector(selector); }
    isNarrow() { return window.innerWidth < 860 || this.host.clientWidth > 0 && this.host.clientWidth < 760; }
    dimensions() {
      // offsetWidth does not change with the last picture's scrollbar, so a page keeps one cache key.
      // The 16px allowance keeps the picture inside a viewport that does show a scrollbar.
      const viewport = this.find('.cm-viewport');
      const width = (viewport?.offsetWidth ? viewport.offsetWidth - 16 : 0) || (this.host.clientWidth || 1080) -
        (this.isNarrow() ? 0 : this.full ? 250 : 40);
      return {width:Math.max(240,Math.round(width)-24),height:this.stageHeight()};
    }
    // The picture takes the rest of the window on the Code map page, and a fixed share of it on Home.
    stageHeight() {
      const vh = window.innerHeight || 800;
      if (!this.full) return Math.max(320,Math.min(520,Math.round(vh*0.62)));
      const top = this.find('.cm-viewport')?.getBoundingClientRect?.().top;
      const reserve = this.s.selectedEntityId ? (this.find('.cm-inspector')?.offsetHeight || 152) : 0;
      const free = (top > 0 && top < vh - 160 ? vh-top-16 : vh-(this.isNarrow() ? 240 : 300)) - reserve;
      return Math.max(this.isNarrow() ? 280 : 320,Math.round(free/20)*20);
    }
    // ---------- Viewer ----------
    // The board fits its width and steps between stops. Every other picture sits in a frame (panFrame):
    // the wheel or a pinch zooms at the pointer, a drag moves it, Fit shows it whole.
    maxScale() {
      const viewport = this.find('.cm-viewport'), n = this.natural;
      if (!viewport || !n) return MAX_ZOOM;
      const w = Math.max(120,(viewport.clientWidth || 600)-24);
      return Math.min(MAX_ZOOM,w/n.w);
    }
    fitScale() {
      return this.pan ? this.pan.fitScale() : Math.min(1,this.maxScale());
    }
    applyView(viewport,keep) {
      const svg = viewport.querySelector('svg');
      if (!svg) return;
      const data = this.s.data?.activeDiagram || {};
      this.natural = {w:Number(svg.getAttribute('width')) || Number(data.width) || 420,h:Number(svg.getAttribute('height')) || Number(data.height) || 300};
      viewport.style.height = '';
      this.find('.cm-body')?.style.removeProperty('--cm-stage');
      const key = [this.s.pageId,this.s.diagramId,this.s.level,areaKey(this.s),this.natural.w,this.natural.h].join('|');
      const kept = keep && this.view?.key === key ? this.view : null;
      if (!this.boardShown()) {
        // On the Code map page the frame takes the room left in the window, and at least half the window
        // (or 42% while the module details bar is open below it) when the controls above leave less.
        const minShare = this.s.selectedEntityId ? 0.42 : 0.5;
        const room = this.full ? Math.max(this.stageHeight(),Math.round((window.innerHeight || 800)*minShare)) : this.stageHeight();
        this.pan = panFrame(viewport,svg,this.natural,{room,fill:this.full,kept:kept?.pan ? kept : null,onChange:() => this.zoomShown()});
        this.view = Object.assign(this.pan.view,{key,pan:true});
        return this.zoomShown();
      }
      this.pan = null;
      viewport.classList.remove('cm-pan');
      svg.style.transform = '';
      const fit = this.fitScale(), max = this.maxScale();
      this.view = {key,scale:kept && !kept.pan ? Math.min(kept.scale,max) : fit};
      this.zoom(this.view.scale);
      viewport.onwheel = event => {
        if (!event.ctrlKey && !event.metaKey) return;
        // Board: ⌘/Ctrl + wheel and pinch zoom between its fit and full size.
        event.preventDefault();
        return this.zoom(this.view.scale*(event.deltaY < 0 ? 1.1 : 0.9));
      };
      viewport.onpointerdown = viewport.onpointermove = viewport.onpointerup = viewport.onpointercancel = null;
    }
    zoom(next,origin) {
      if (this.pan) return this.pan.zoom(next,origin);
      const viewport = this.find('.cm-viewport'), svg = viewport?.querySelector('svg'), n = this.natural;
      if (!svg || !n || !this.view) return;
      const fit = this.fitScale(), min = Math.min(fit,READABLE), max = Math.max(min,this.maxScale());
      const scale = Math.max(min,Math.min(max,next));
      svg.style.width = Math.round(n.w*scale)+'px';
      svg.style.height = Math.round(n.h*scale)+'px';
      this.view.scale = scale;
      this.zoomShown(min,max);
    }
    // The toolbar's zoom group follows the picture.
    zoomShown(min = this.pan?.min(),max = this.pan?.max()) {
      const view = this.find('.cm-view'), scale = this.view?.scale;
      if (!view || !scale) return;
      const fit = this.fitScale();
      // A board shown whole at full size needs no zoom controls.
      view.hidden = !this.pan && fit >= 1 && Math.abs(scale-1) < 0.01;
      const output = view.querySelector('.cm-zoom'), out = view.querySelector('[data-value="out"]'), zoomIn = view.querySelector('[data-value="in"]');
      if (output) output.textContent = Math.round(scale*100)+'%';
      if (out) out.disabled = scale <= min+0.001;
      if (zoomIn) zoomIn.disabled = scale >= max-0.001;
      view.querySelector('[data-value="fit"]').setAttribute('aria-pressed',String(Math.abs(scale-fit) < 0.01));
    }
    cleanup() {
      for (const dispose of this.cleanups.splice(0)) dispose();
    }
    stop() {
      this.picker?.close();
      ++this.seq;
      for (const run of this.s.runs.values()) if (run.origin === this) delete run.origin;
      this.observer?.disconnect();
      clearTimeout(this.resize);
      clearInterval(this.clock);
      this.clock = null;
      document.removeEventListener('click',this.outside,true);
      this.cleanup();
      this.host.onclick = this.host.onchange = this.host.onkeydown = null;
    }
    async refresh(force) {
      const seq = ++this.seq, s = this.s;
      let readingRoots = true;
      try {
        if (force && s.versionId) await post(s.projectId,'/check-stale',{pageIds:[s.pageId]});
        const info = await api(base(s.projectId));
        if (seq !== this.seq) return;
        this.error = null;
        readingRoots = false;
        if (info.eligible === false || info.sourceRoots?.length === 0) {
          if (!this.full) return this.hideHome();
          this.host.hidden = true;
          return;
        }
        const tree = info.currentVersionId ? await api(base(s.projectId)+'/tree?version='+encode(info.currentVersionId)) : null;
        if (seq !== this.seq) return;
        if (force || info.currentVersionId !== s.versionId) s.cache.clear();
        s.info = info;
        s.versionId = info.currentVersionId;
        s.tree = tree;
        if (tree?.moduleChanges) s.moduleChanges = {...tree.moduleChanges};
        const root = info.rootPageId || 'root';
        const target = s.selectedEntityId;
        if (!tree?.nodes.some(n=>n.pageId===s.pageId)) {
          const owner = target && tree?.nodes.find(n=>n.entities?.some(e=>e.id===target));
          move(s,{pageId:owner?.pageId || root,entityId:target});
        }
        for (const job of info.activeJobs || []) adopt(s,job);
        if (!tree) {
          s.data = s.page = s.diagramId = s.selectedEntityId = null;
          if (info.state === 'error' && !s.failures.size && !s.runs.size) s.failures.set(root,{mode:'init',pageId:root,error:info.error});
          this.paint();
          return;
        }
        const node = tree.nodes.find(n=>n.pageId===s.pageId);
        // A link to a page not mapped yet lands on its part, whose card offers to map it.
        if (node?.state === 'stub') move(s,{pageId:node.parentPageId || root,entityId:node.parentEntityId || null});
        await this.loadPage(force);
      } catch (err) {
        if (seq !== this.seq) return;
        if (!this.full && readingRoots && ['ENOENT','ENOTDIR'].includes(err.code)) return this.hideHome();
        this.problem(err);
      }
    }
    hideHome() {
      unavailable.add(this.p);
      // The Home composer may already have mounted Modules from the cached tree.
      for (const picker of document.querySelectorAll('.cmi-picker')) {
        if (picker.dataset.project === this.p.id) picker.remove();
      }
      const s = this.s;
      s.info = s.versionId = s.tree = s.page = s.data = null;
      s.cache.clear();
      unmount();
      this.host.remove();
    }
    problem(err) {
      if (!this.full && ['LOCAL_ONLY','NO_CODE'].includes(err.code)) return this.hideHome();
      this.error = err.message || linesT('Could not load code map');
      this.paint();
    }
    async loadPage(fresh, recovered = false) {
      const s = this.s, seq = ++this.seq;
      const size = this.dimensions();
      this.width = size.width;
      if (!recovered && groupedFirst(s)) s.diagramId = 'structure';
      const board = onBoard(s);
      const requested = board ? 'board' : s.diagramId;
      // Subsystems chosen on the Architecture picture: only their modules are drawn.
      const area = areaOnly(s,requested);
      const at = {versionId:s.versionId,pageId:s.pageId,width:size.width,sort:s.sort,entity:s.selectedEntityId,
        ...(board ? {level:s.level} : {}),...(area && {area})};
      const hit = !fresh && !requested?.startsWith('detail-') && cacheGet(s,at,requested);
      if (hit) return this.show(hit);
      const endpoint = base(s.projectId)+'/pages/'+encode(s.pageId)+'?';
      const query = board ? Board().query({versionId:s.versionId,level:s.level,...size,sort:s.sort,entity:s.selectedEntityId})
        : new URLSearchParams({version:s.versionId,...size,sort:s.sort});
      if (!board && s.diagramId) query.set('diagram',s.diagramId);
      if (!board && s.selectedEntityId) query.set('entity',s.selectedEntityId);
      if (area) query.set('area',area);
      try {
        const data = await api(endpoint+query);
        cachePut(s,at,requested,data);
        // A late answer still fills the cache: the person may come back to that page.
        // The answer is also filed under the diagram it resolved to.
        if (data.activeDiagram?.id && data.activeDiagram.id !== requested) cachePut(s,at,data.activeDiagram.id,data);
        if (seq !== this.seq) return;
        if (data.activeJob && adopt(s,data.activeJob)) this.progress();
        this.show(data);
      } catch (err) {
        if (seq !== this.seq) return;
        if (!recovered && err.status === 404) {
          if (board) {
            // A server without the board draws its own diagrams.
            s.noBoard = true;
            s.diagramId = null;
            return this.loadPage(fresh,'noBoard');
          }
          if (s.diagramId) {
            // One fallback only: a missing grouped Architecture picture tries the board; another diagram tries Architecture.
            s.diagramId = isGrouped(s,requested) ? 'board' : (s.info?.structure && !s.noBoard ? 'structure' : null);
            return this.loadPage(fresh,'diagram');
          }
        }
        if (recovered === 'noBoard') s.noBoard = false;
        if (recovered) s.diagramId = null;
        // A render failure can still carry evidence. Never show another diagram as the requested one.
        let fallback = err.data?.page ? err.data : s.data;
        if (!fallback && err.status >= 500) {
          // Publication validates the default Auto diagram at 420px. Recover its page metadata
          // and file list if the requested diagram or manual direction cannot be laid out.
          query.delete('diagram');
          query.delete('level');
          query.delete('area');
          query.set('width','420');
          try { fallback = await api(endpoint+query); } catch { /* The tree still supplies module names. */ }
          if (seq !== this.seq) return;
        }
        if (fallback) {
          s.page = fallback.page;
          s.data = {...fallback,activeDiagram:null};
        }
        this.problem(err);
      }
    }
    show(data) {
      const s = this.s;
      // A deep link may arrive with only a diagram id. Restore its module once,
      // but still allow clearing the inspector while viewing the same picture.
      if (data.activeDiagram?.entityId && data.activeDiagram.id!==s.data?.activeDiagram?.id) {
        s.selectedEntityId = data.activeDiagram.entityId;
      }
      s.page = data.page;
      s.data = data;
      if (data.moduleChanges) s.moduleChanges = {...(s.tree?.moduleChanges || {}),...data.moduleChanges};
      this.error = null;
      s.diagramId = data.activeDiagram?.id || s.page.diagrams?.find(d=>d.id===s.diagramId)?.id || s.page.diagrams?.[0]?.id;
      s.diagrams.set(s.pageId,s.diagramId);
      // Subsystems this page does not have are dropped; all of them is the same as none.
      const regions = new Set((s.page.regions || []).map(r => r.id));
      s.areas = [...new Set(s.areas)].filter(id => regions.has(id));
      if (s.areas.length >= regions.size) s.areas = [];
      const selected = s.selectedEntityId && s.page.entities.find(e => e.id === s.selectedEntityId);
      if (s.selectedEntityId && (!selected || (onArchitecture(s) && s.areas.length && !s.areas.includes(selected.regionId)))) {
        clearSelection(s);
        return this.loadPage();
      }
      if (this.full && S.route.view === 'code-map') {
        for (const k of ['diagramId','live','task']) delete S.route[k];
        Object.assign(S.route,routeOf(s));
        syncHash(true);
      }
      this.paint();
      this.check();
    }
    // Once per page and version: re-read only the files this page recorded.
    check() {
      const s = this.s, pageId = s.pageId, key = s.versionId+'\n'+pageId;
      if (this !== current || !s.info?.freshnessByPage || !s.versionId || s.checked.has(key)) return;
      s.checked.add(key);
      post(s.projectId,'/check-stale',{pageIds:[pageId]}).then(result => {
        if (!result || !s.info?.freshnessByPage || s.versionId+'\n'+pageId !== key) return;
        const all = s.info.freshnessByPage, before = all[pageId] || {state:'unknown'};
        const stale = result.stalePages?.[pageId];
        s.info.stalePages = {...s.info.stalePages};
        if (stale) s.info.stalePages[pageId] = stale; else delete s.info.stalePages[pageId];
        if (result.moduleChanges) s.moduleChanges = {...s.moduleChanges,...result.moduleChanges};
        all[pageId] = result.freshnessByPage?.[pageId] || (stale ? {...before,state:'changed',checkedAt:result.checkedAt}
          : {...before,state:before.state === 'changed' ? 'unknown' : before.state,checkedAt:result.checkedAt || before.checkedAt});
        if (current?.s === s) current.updateFreshness();
      }).catch(() => { /* The state shown stays as last known. */ });
    }
    updateFreshness() {
      const s = this.s, status = this.find('.cm-status');
      if (status) setStatus(status,s);
      // Update all modules comes and goes with the changed modules: a new or a gone button repaints the page.
      const sync = this.find('[data-cm="sync-all"]');
      if (Boolean(sync) !== syncShown(s,this.full)) return this.paint();
      if (sync) {
        const n = changedModuleCount(s);
        sync.classList.toggle('has-changes',n > 0);
        sync.innerHTML = `<span>Update all modules</span>${n ? ` <span class="cm-sync-count" data-no-i18n>${n}</span>` : ''}`;
        linesTranslateTree(sync);
      }
      const refresh = this.find('.cm-top > [data-cm="refresh"]');
      if (refresh) refresh.hidden = !refreshShown(s,this.full);
      for (const dot of this.host.querySelectorAll('.cm-tree .cm-dot:not(.cm-stub):not(.cm-running)')) {
        const pageId = dot.parentElement?.dataset?.value;
        if (pageId) {
          const node = s.tree?.nodes.find(n => n.pageId === pageId);
          dot.classList.toggle('cm-stale',Boolean(node ? dotClass(s,node) === 'cm-stale' : isStale(s,pageId)));
        }
      }
      this.mark();
    }
    // Extensions own their host until the next paint. A returned disposer runs before replacement.
    slots(registry, selector) {
      const parent = this.find(selector);
      if (!parent) return;
      for (const [id,fn] of registry) {
        const el = document.createElement('div');
        el.dataset.cmSlot = id;
        parent.append(el);
        const dispose = fn(el,{...getState(this.p.id), projectId:this.p.id, view:this.full?'code-map':'home'});
        if (typeof dispose === 'function') this.cleanups.push(dispose);
      }
    }
    paint() {
      if (this !== current) return;
      const s = this.s, host = this.host, prev = document.activeElement;
      const focus = prev && host.contains(prev) && prev;
      const tree = this.find('.cm-tree details');
      const samePage = this.lastPage === s.pageId;
      const sameDiagram = samePage && this.lastDiagram === s.diagramId && this.lastLevel === s.level;
      this.lastPage = s.pageId;
      this.lastDiagram = s.diagramId;
      this.lastLevel = s.level;
      const scroll = ['.cm-tree','.cm-files','.cm-viewport'].map(sel=>{
        const el = this.find(sel);
        return [sel,el?.scrollLeft || 0,el?.scrollTop || 0];
      });
      this.cleanup();
      const narrow = this.isNarrow();
      const collapsed = tree && narrow === this.narrow && (samePage || !narrow) ? !tree.open : narrow;
      this.narrow = narrow;
      host.classList.toggle('cm-narrow',this.narrow);
      host.removeAttribute('aria-busy');
      host.innerHTML = s.tree ? mapHTML(s,this.full,collapsed)
        : (s.info ? hero(s,this.p,this.full) : '') + '<div class="cm-progress" aria-live="polite"></div>';
      const viewport = this.find('.cm-viewport');
      if (viewport && isBoardData(s.data?.activeDiagram) && s.data.activeDiagram.svg) {
        boardPicture(viewport,s.data.activeDiagram,{
          entities:s.page?.entities,
          select:id => this.select(id),
          enter:(id,card) => card.dataset.drill ? this.open(card.dataset.drill) : this.select(id),
          clear:() => { if (s.selectedEntityId || s.file) this.select(null); }
        });
        viewport.onmouseover = event => {
          const card = event.target.closest('.cmb-card[data-entity]');
          if (card && !s.selectedEntityId && !s.file) highlight(viewport,[card.dataset.entity],true);
        };
        viewport.onmouseout = () => this.mark();
        this.mark();
        this.applyView(viewport,sameDiagram);
      } else if (viewport && s.data?.activeDiagram?.svg) {
        diagram(viewport,s.data.activeDiagram,(id,child) => child ? this.open(child) : this.select(id));
        viewport.onmouseover = event => {
          const node = event.target.closest('[data-entity-id]');
          if (node && !s.selectedEntityId && !s.file) highlight(viewport,[node.dataset.entityId],true);
        };
        viewport.onmouseout = () => this.mark();
        this.mark();
        this.applyView(viewport,sameDiagram);
      }
      if (s.page && s.diagramId && s.data?.activeDiagram?.svg) {
        if (this.full) this.slots(toolbar,'.cm-toolbar-hooks');
        this.slots(sheets,'.cm-sheet');
      }
      this.progress();
      linesTranslateTree(host);
      for (const [sel,x,y] of scroll) {
        const el = this.find(sel);
        if (el && (sel === '.cm-tree' || (sel === '.cm-files' ? samePage : sameDiagram))) {
          el.scrollLeft = x;
          el.scrollTop = y;
        }
      }
      if (focus) {
        const target = Array.from(host.querySelectorAll('button,select,[data-node-id],[data-drill-badge],.cmb-card')).find(el =>
          el.tagName === focus.tagName && ['cm','value','nodeId','drillBadge','owner','entity'].every(k=>el.dataset[k]===focus.dataset[k]));
        (target || viewport)?.focus({preventScroll:true});
      }
    }
    mark() {
      const s = this.s, file = s.data?.files?.find(f=>fileKey(f)===s.file);
      const viewport = this.find('.cm-viewport');
      // Chosen subsystems on a picture that draws them all (the board): their modules are lit together.
      const area = !file && !s.selectedEntityId && s.areas.length > 0 && onArchitecture(s) && !areaOnly(s) &&
        (s.page?.entities || []).filter(e=>s.areas.includes(e.regionId)).map(e=>e.id);
      const svg = viewport?.querySelector('svg');
      if (svg) {
        for (const c of svg.querySelectorAll('.cm-origin-card')) c.classList.remove('cm-origin-card','cm-origin-editing','cm-origin-changed','cm-origin-target','cm-origin-outside');
        if (s.impactOrigin?.entityId) {
          const safeId = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s.impactOrigin.entityId) : s.impactOrigin.entityId.replace(/["\\]/g,'\\$&');
          const oc = svg.querySelector(`.cmb-card[data-entity="${safeId}"]`);
          if (oc) {
            oc.classList.add('cm-origin-card');
            if (s.impactOrigin.status) oc.classList.add('cm-origin-'+s.impactOrigin.status);
          }
        }
      }
      const badge = !file && !area && s.selectedEntityId ? selectionBadgeFor(s,s.selectedEntityId) : null;
      if (viewport) highlight(viewport,file?.entityIds || area || [s.selectedEntityId],Boolean(area),badge);
      if (svg && !svg.querySelector('.cmb-card') && s.diagramId === groupedId(s)) {
        // The grouped picture: a module whose code or inner map changed since it was mapped.
        const changes = allModuleChanges(s);
        for (const node of svg.querySelectorAll('[data-node-id][data-entity-id]')) {
          const mc = changes[node.dataset.entityId];
          node.classList.toggle('cm-stale',Boolean(mc?.codeChanged || mc?.subMapChanged));
        }
      }
      if (svg?.querySelector('.cmb-card')) {
        Board().markStaleModules?.(svg,allModuleChanges(s));
        Board().markDiagrams?.(svg,(s.page?.moduleDiagrams || []).filter(d => d.id !== s.diagramId),s.selectedEntityId);
      }
    }
    select(id) {
      if (id && this.s.data?.activeDiagram?.entityId && id!==this.s.data.activeDiagram.entityId) this.s.diagramId = null;
      this.s.selectedEntityId = id === this.s.selectedEntityId ? null : id;
      this.s.file = null;
      if (!this.s.selectedEntityId) { this.s.showFiles = false; this.s.allFilesFor = null; }
      this.mark();
      this.loadPage();
    }
    open(pageId,entityId = null) {
      const s = this.s, node = s.tree.nodes.find(n=>n.pageId===pageId);
      if (node?.state === 'stub') return this.generate('drill',pageId);
      if (pageId === s.pageId && !entityId && s.data?.activeDiagram?.entityId) s.diagramId = null;
      move(s,{pageId,entityId});
      for (const n of ancestors(s)) s.folded.delete(n.pageId);
      s.file = null;
      this.loadPage();
    }
    // The Architecture picture again, with the module and the chosen subsystems kept.
    backToArchitecture() {
      const s = this.s;
      s.diagramId = null;
      s.file = null;
      const selected = selectedOf(s);
      if (s.areas.length && (!selected || !s.areas.includes(selected.regionId))) clearSelection(s);
      return this.loadPage();
    }
    action(el) {
      const {cm,value,owner} = el.dataset, s = this.s;
      switch (cm) {
        case 'open': return navigateTo(s.projectId);
        case 'later': s.later = true; return this.paint();
        case 'generate-diagram': return this.generate('diagram',s.pageId,{entityId:s.selectedEntityId,diagramType:value});
        case 'generate': return this.generate('init',s.info.rootPageId || 'root');
        case 'refresh': return this.generate('refresh',s.pageId);
        case 'refresh-page': return value && this.generate('refresh',value);
        case 'sync-all': return this.generate('sync',s.info?.rootPageId || 'root');
        case 'retry': {
          const failure = s.failures.get(value) || s.failures.values().next().value;
          return failure && this.generate(failure.mode || 'refresh',failure.pageId || 'root',failure.mode==='diagram' ? {entityId:failure.entityId,diagramType:failure.diagramType} : undefined);
        }
        case 'reload': this.error = null; return this.refresh();
        case 'cancel': return this.cancel(value);
        case 'fold':
          if (!s.folded.delete(value)) s.folded.add(value);
          return this.paint();
        case 'page': return this.open(value);
        case 'entity': {
          // A module outside the chosen subsystems clears the choice so it can be seen.
          const entity = (s.page?.entities || []).find(e => e.id === value);
          if (s.areas.length && entity && !s.areas.includes(entity.regionId)) s.areas = [];
          return owner && owner !== s.pageId ? this.open(owner,value) : this.select(value);
        }
        case 'back-architecture': return this.backToArchitecture();
        case 'clear': return this.select(null);
        case 'back-origin': {
          const o = s.impactOrigin;
          if (!o?.lineId && !o?.lineSlug) return;
          return go({view:'line',line:o.lineId || o.lineSlug,...(o.stepId ? {step:o.stepId} : {})});
        }
        case 'focus-origin': {
          const id = value || s.impactOrigin?.entityId;
          if (!id) return;
          const owner = s.tree?.nodes.find(n => n.entities?.some(e => e.id === id));
          if (owner && owner.pageId !== s.pageId) return this.open(owner.pageId,id);
          const entity = (s.page?.entities || []).find(e => e.id === id);
          if (s.areas.length && entity && !s.areas.includes(entity.regionId)) s.areas = [];
          s.selectedEntityId = id;
          s.file = null;
          this.lastDiagram = null;
          return this.loadPage();
        }
        case 'clear-origin':
          s.impactOrigin = null;
          return this.paint();
        case 'task': return go({view:'newline',mapTargets:[s.selectedEntityId]});
        case 'all-files': s.allFilesFor = value; return this.paint();
        case 'to-files': {
          s.allFilesFor = s.selectedEntityId;
          s.showFiles = true;
          this.paint();
          return this.find('.cm-files')?.scrollIntoView?.({block:'start',behavior:'smooth'});
        }
        case 'hide-files': s.showFiles = false; return this.paint();
        case 'toggle-notes': s.showNotes = !s.showNotes; return this.paint();
        case 'file':
          s.file = s.file === value ? null : value;
          for (const b of this.host.querySelectorAll('[data-cm="file"]')) b.setAttribute('aria-pressed',String(b.dataset.value===s.file));
          return this.mark();
        case 'diagram': s.diagramId = value; s.file = null; return this.loadPage();
        case 'area': {
          // Any number of subsystems: a pill toggles its own; All, or every one of them, shows the whole picture.
          const regions = (s.page?.regions || []).map(r => r.id);
          s.areas = !value ? [] : s.areas.includes(value) ? s.areas.filter(id => id !== value) : [...s.areas,value];
          if (s.areas.length >= regions.length) s.areas = [];
          const selected = selectedOf(s);
          const cleared = Boolean((s.selectedEntityId || s.file || s.showFiles) && s.areas.length && (!selected || !s.areas.includes(selected.regionId)));
          if (cleared) clearSelection(s);
          // The Architecture picture redraws with only those subsystems; the board lights their cards.
          if (cleared || areaOnly(s) || isGrouped(s)) return this.loadPage();
          return this.paint();
        }
        case 'save': {
          const svg = this.find('.cm-viewport svg');
          const area = areaOnly(s) && (s.page?.regions || []).filter(r => s.areas.includes(r.id)).map(r => r.label).join(', ');
          return svg ? savePicture(svg,[s.page?.title,area].filter(Boolean).join(' - '),value) : null;
        }
        case 'zoom': return value === 'fit' ? this.zoom(this.fitScale(),'fit') : this.zoom(this.view.scale*(value === 'in' ? 1.25 : 0.8));
      }
    }
    boardShown() { return isBoardData(this.s.data?.activeDiagram); }
    runTitle(run) {
      if (run.mode === 'diagram') {
        const d = run.job || run;
        return `<span>${d.diagramType==='sequence'?'Generate sequence':'Generate workflow'}</span> ${literal(d.entityName || run.entityName || '')}`;
      }
      if (run.mode === 'sync') return '<span>Updating all modules</span>';
      const s = this.s, node = s.tree?.nodes.find(n => n.pageId === run.pageId);
      const name = node?.title || (run.pageId === (s.info?.rootPageId || 'root') ? this.p.name : run.pageId);
      return `<span>Mapping</span> ${literal(name)}`;
    }
    // One block per running page, then notices. Run blocks and their Cancel stay mounted through updates.
    progress() {
      const el = this.find('.cm-progress');
      if (!el) return;
      const s = this.s, runs = [...s.runs.values()];
      const busy = runs.length > 0;
      el.classList.toggle('cm-running',busy);
      if (!busy && this.clock) { clearInterval(this.clock); this.clock = null; }
      if (busy && !this.clock) {
        let seconds = 0;
        this.clock = setInterval(() => {
          this.elapsed();
          if (++seconds % 5 === 0) this.poll();
        },1000);
      }
      const boxes = new Map([...el.children].filter(c => c.classList.contains('cm-run')).map(c => [c.dataset.run,c]));
      for (const child of [...el.children]) if (!child.classList.contains('cm-run') || !s.runs.has(child.dataset.run)) child.remove();
      for (const [pageId,failure] of s.failures) {
        const alert = document.createElement('div');
        alert.className = 'cm-alert';
        alert.innerHTML = notice(failure.cancelled ? 'Generation cancelled' : 'Generation failed',failure.error?.message || failure.error,'retry',pageId);
        el.append(alert);
      }
      if (this.error) {
        const alert = document.createElement('div');
        alert.className = 'cm-alert';
        alert.innerHTML = notice('Could not load code map',this.error,'reload');
        el.append(alert);
      }
      // One quiet line per running page: what is being mapped, the current step and the time.
      // The agent's own commands stay out of the page.
      for (const run of runs) {
        const rk = run.runKey || run.pageId;
        let box = boxes.get(rk);
        if (!box) {
          box = document.createElement('div');
          box.className = 'cm-run';
          box.dataset.run = rk;
          box.innerHTML = `<i class="cm-dot cm-running" aria-hidden="true"></i><strong></strong><span class="cm-step"></span><time></time>${button('cancel','Cancel',rk)}<span class="cm-run-error" data-no-i18n></span>`;
        }
        el.append(box);
        box.querySelector('strong').innerHTML = this.runTitle(run);
        const job = run.job || {}, steps = Array.isArray(job.steps) ? job.steps : [];
        if (job.agentName) box.title = job.agentName; else box.removeAttribute('title');
        const cancel = box.querySelector('[data-cm=cancel]');
        cancel.disabled = Boolean(run.cancelling);
        cancel.textContent = run.cancelling ? 'Cancelling…' : 'Cancel';
        const step = steps.find(x => x.status === 'active') || steps.filter(x => x.status === 'done').at(-1);
        box.querySelector('.cm-step').textContent = step?.label || '';
        box.querySelector('.cm-run-error').textContent = run.cancelError || '';
      }
      for (const button of this.host.querySelectorAll('.cm-tree [data-cm=page]')) {
        const node = s.tree?.nodes.find(n => n.pageId === button.dataset.value), dot = button.querySelector('.cm-dot');
        if (node && dot) dot.className = ('cm-dot ' + dotClass(s,node)).trim();
      }
      for (const button of this.host.querySelectorAll('.cm-inspector [data-cm=page]')) {
        const node = s.tree?.nodes.find(n => n.pageId === button.dataset.value);
        if (node?.state === 'stub') button.disabled = s.runs.has(node.pageId);
      }
      for (const button of this.host.querySelectorAll('[data-cm=generate-diagram]')) {
        button.disabled = s.runs.has(runKeyOf('diagram',s.pageId,{entityId:s.selectedEntityId,diagramType:button.dataset.value}));
      }
      this.elapsed();
      linesTranslateTree(el);
    }
    elapsed() {
      for (const box of this.host.querySelectorAll('.cm-progress .cm-run')) {
        const run = this.s.runs.get(box.dataset.run), time = box.querySelector('time');
        if (!run || !time) continue;
        const sec = Math.max(0,Math.floor((Date.now()-run.startedAt)/1000));
        time.textContent = Math.floor(sec/60)+':'+String(sec%60).padStart(2,'0');
      }
    }
    // Nothing generates without this question: what will happen, which agent, then Start.
    generate(mode,pageId,detail) {
      const s = this.s, rk = runKeyOf(mode,pageId,detail);
      if (this.picker || s.runs.has(rk)) return;
      const agents = askPresets().sort(findAskOrder);
      const owner = detail && s.tree?.nodes.find(n=>n.pageId===pageId)?.entities?.find(e=>e.id===detail.entityId);
      const target = owner ? owner.displayName : mode === 'sync' ? this.p.name : (s.tree?.nodes.find(n=>n.pageId===pageId)?.title || this.p.name);
      let saved = null;
      try { saved = localStorage.getItem(AGENT_KEY); } catch { /* No saved choice. */ }
      const chosen = (agents.find(a=>a.id===saved) || agents[0])?.id;
      const [title,explain] = {
        diagram:[detail?.diagramType==='sequence'?'Generate sequence?':'Generate workflow?',
          'An agent reads this module’s files and saves the diagram here. A new diagram replaces only the same type for this module.'],
        init:['Generate code map?','An agent reads your code (read-only) and draws its main parts and flows. Larger parts can be mapped later, one at a time.'],
        drill:['Map this part?','An agent reads only this part\'s code (read-only) and draws its own map. It usually takes a few minutes; you can keep browsing.'],
        sync:['Update all modules?','Finds changed files first (by timestamp and SHA-256 hash), then updates affected modules and their relations while keeping existing sub-maps intact.']
      }[mode] || ['Update this map?','An agent checks this part\'s code again (read-only) and redraws its map.'];
      const dialog = this.picker = document.createElement('dialog');
      dialog.className = 'line-command-dialog cm-agent-dialog';
      dialog.setAttribute('aria-labelledby','cmChooseAgent');
      dialog.innerHTML = `<form method="dialog"><h2 id="cmChooseAgent">${title}</h2>
        <strong class="cm-agent-target">${literal(target)}</strong>
        <p>${agents.length ? explain : 'No agents available. Enable an Ask AI agent in Settings.'}</p>
        ${agents.length ? `<label class="cm-instructions">Instructions for the agent (optional)
          <textarea name="instructions" rows="2" maxlength="2000" placeholder="For example, show how failed jobs are retried."></textarea>
        </label>
        <fieldset class="cm-agent-list"><legend>Agent</legend>${agents.map(a=>`<label>
          <input type="radio" name="agent" value="${esc(a.id)}" data-cm-preset="${esc(a.id)}" ${a.id===chosen ? 'checked' : ''}>
          ${av(a.agent,20)}${literal(findAskLabel(a))}</label>`).join('')}</fieldset>` : ''}
        <footer><button type="button" class="btn" data-cancel>Cancel</button>
          ${agents.length ? '<button type="submit" class="btn primary" data-start>Start</button>' : ''}</footer></form>`;
      dialog.addEventListener('close',()=>{ dialog.remove(); this.picker = null; },{once:true});
      linesTranslateTree(dialog);
      dialog.querySelector('[data-cancel]').onclick = ()=>dialog.close();
      dialog.querySelector('form').onsubmit = event => {
        event.preventDefault();
        const preset = dialog.querySelector('input[name="agent"]:checked')?.value;
        if (!preset) return;
        try { localStorage.setItem(AGENT_KEY,preset); } catch { /* The choice is only remembered when storage allows it. */ }
        dialog.close();
        if (current === this) this.startGeneration(mode,pageId,preset,dialog.querySelector('textarea').value.trim(),detail);
      };
      document.body.append(dialog);
      dialog.showModal();
      dialog.querySelector('[data-start]')?.focus?.();
    }
    async startGeneration(mode,pageId,preset,instructions,detail) {
      const s = this.s, rk = runKeyOf(mode,pageId,detail);
      if (s.runs.has(rk)) return;
      // fromPageId: a finished drill opens its page only if the person is still here.
      const run = {runKey:rk,pageId,mode,...detail,fromDiagramId:s.diagramId,fromPageId:s.pageId,startedAt:Date.now(),early:new Map(),origin:this};
      s.runs.set(rk,run);
      s.failures.delete(rk);
      this.error = null;
      this.progress();
      try {
        const {job} = await post(s.projectId,'/generate',{pageId,mode,preset,...detail,...(instructions ? {instructions} : {}),...(s.versionId ? {baseVersionId:s.versionId} : {}),language:language()});
        // Only the POST identifies our job. Other tabs can generate the same page.
        const update = run.early.get(job.jobId);
        run.early = null;
        applyJob(s,run,{...job,...update});
        if (run.cancelling && s.runs.get(rk) === run) forwardCancel(s,run);
      } catch (err) {
        if (s.runs.get(rk) !== run) return;
        s.runs.delete(rk);
        s.failures.set(rk,{mode,pageId,...detail,error:err.message});
        if (current?.s === s) current.progress();
      }
    }
    cancel(pageId) {
      const run = this.s.runs.get(pageId) || this.s.runs.values().next().value;
      if (!run || run.cancelling) return;
      run.cancelling = true;
      run.cancelError = null;
      this.progress();
      if (run.job) forwardCancel(this.s,run);
    }
    poll() {
      for (const run of this.s.runs.values()) this.pollRun(run);
    }
    async pollRun(run) {
      const s = this.s, job = run.job;
      if (!job || run.polling) return;
      run.polling = true;
      try {
        const update = await api(base(s.projectId)+'/jobs/'+encode(job.jobId));
        if (run.job === job) applyJob(s,run,update);
      } catch (err) {
        if (err.status === 404 && run.job === job) applyJob(s,run,{phase:'failed',error:err.message});
      } finally { run.polling = false; }
    }
  }

  // The request outlives its originating Home or tab. Only paint the current reader.
  async function forwardCancel(s,run) {
    const rk = run.runKey || run.pageId;
    try {
      await post(s.projectId,'/jobs/'+encode(run.job.jobId)+'/cancel',{});
      applyJob(s,run,{phase:'cancelled'});
    } catch (err) {
      if (s.runs.get(rk) !== run) return;
      run.cancelling = false;
      run.cancelError = err.message;
      if (current?.s === s) {
        current.progress();
        current.pollRun(run);
      }
    }
  }
  // Failure, cancellation and conflicts leave the page on screen; only a notice with Retry is added.
  function applyJob(s,run,update) {
    const rk = run.runKey || run.pageId;
    if (s.runs.get(rk) !== run) return;
    const job = run.job = {...run.job,...update};
    const reader = current?.s === s ? current : null;
    const done = job.resultVersionId || ['done','completed','succeeded'].includes(job.phase);
    if (done || job.error || ['error','failed','cancelled','stale_conflict'].includes(job.phase)) {
      s.finished.add(job.jobId);
      s.runs.delete(rk);
      if (done) {
        s.failures.delete(rk);
        if (job.diagramId) {
          s.cache.clear();
          if (reader && reader===run.origin && s.pageId===run.fromPageId && s.selectedEntityId===run.entityId && s.diagramId===run.fromDiagramId) {
            s.diagramId = job.diagramId;
            s.file = null;
          }
        }
        if ((job.mode || run.mode) === 'drill' && reader && reader === run.origin && s.pageId === run.fromPageId) {
          move(s,{pageId:job.pageId || run.pageId});
        }
        reader?.refresh();
      } else s.failures.set(rk,{...job,mode:job.mode || run.mode,pageId:run.pageId,cancelled:job.phase==='cancelled'});
    }
    reader?.progress();
  }

  function unmount() { current?.stop(); current = null; }
  function mount(p,route) {
    unmount();
    if (route.view !== 'code-map' || !isEligible(p)) return;
    const host = document.getElementById('codeMap');
    if (!host) return;
    const s = state(p.id);
    if (s.impactOrigin) {
      if (s.impactOrigin.fresh) s.impactOrigin.fresh = false;
      else if (route.view === 'code-map' && !route.entityId && !s.selectedEntityId) s.impactOrigin = null;
    }
    current = new Reader(p,route,host);
    if (current.s.runs.size) {
      host.removeAttribute('aria-busy');
      host.innerHTML = '<div class="cm-progress" aria-live="polite"></div>';
      current.progress();
    }
    return current.refresh();
  }
  function onEvent(type,raw) {
    let data;
    try { data = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return; }
    if (type === 'code-map-live') window.CodeMapBoard?.onEvent(type,data);
    const s = states.get(data?.projectId);
    if (!s) {
      if (type === 'code-map-updated' && data?.staleOnly !== true && !(data?.views === true && !data?.versionId))
        window.CodeMapImpact?.onMapUpdated?.(data);
      return;
    }
    // Live and saved views belong to the board on other pages; the Code map page shows neither.
    if (type === 'code-map-live' || (type === 'code-map-updated' && data.views === true && !data.versionId)) return;
    if (type === 'code-map-updated') {
      if (data.moduleChanges) s.moduleChanges = {...data.moduleChanges};
      // Freshness-only news for the version on screen keeps the cache and repaints nothing else.
      if (data.staleOnly === true && s.versionId && data.versionId === s.versionId && data.stalePages) {
        const stale = id => Boolean(data.stalePages[id]);
        s.info.stalePages = data.stalePages;
        const known = s.info.freshnessByPage;
        if (known && data.freshnessByPage) Object.assign(known,data.freshnessByPage);
        else if (known) {
          for (const [id,f] of Object.entries(known)) if (f?.state === 'changed' && !stale(id)) known[id] = {...f,state:'unknown'};
        }
        for (const node of s.tree?.nodes || []) node.stale = stale(node.pageId);
        if (s.data) s.data.stale = stale(s.pageId);
        for (const {data:entry} of s.cache.values()) if (entry?.page) entry.stale = stale(entry.page.pageId);
        if (current?.s === s) {
          current.updateFreshness();
          if (s.selectedEntityId) current.paint();
        }
        return;
      }
      // A new version, or label edits that need fresh names from the server.
      s.cache.clear();
      if (current?.s === s) current.refresh();
      window.CodeMapImpact?.onMapUpdated?.(data);
      return;
    }
    if (type !== 'code-map-job' || !data.jobId) return;
    if (data.diagramId && data.phase==='done') s.cache.clear();
    let matched = false, waiting = false;
    for (const run of [...s.runs.values()]) {
      if (run.early) { run.early.set(data.jobId,data); waiting = true; }
      else if (run.job?.jobId === data.jobId) { applyJob(s,run,data); matched = true; }
    }
    // A job started in another tab: the listing adopts it.
    if (!matched && !waiting && !s.finished.has(data.jobId) && current?.s === s) current.refresh();
  }
  function register(registry,id,fn) {
    registry.set(id,fn);
    current?.paint();
    return () => { if (registry.get(id) === fn) { registry.delete(id); current?.paint(); } };
  }
  return {
    isEligible, getState, setImpactOrigin, navigateTo, renderMiniMap, drawDiagram:diagram, panFrame, savePicture, saveHTML, mount, unmount, onEvent,
    refresh:(id,{force} = {}) => current?.p.id === id ? current.refresh(force) : undefined,
    registerToolbarHook:(id,fn) => register(toolbar,id,fn),
    registerSheetSlot:(id,fn) => register(sheets,id,fn)
  };
})();
