// The layered board in the browser. The server draws the SVG (cards, wires, bands, marks);
// this file only switches classes on it: selection, focus, keyboard moves and live counts.
// window.CodeMapBoard.mount(host,{projectId,pageId,level,viewId,live,compact,onOpen,onDrill}) -> {update,destroy}
window.CodeMapBoard = (() => {
  window.linesAddPhrases?.({
    'Layers':'分层','Modules':'模块','Files':'文件','Live':'实时','All':'全部','+ View':'+ 视图','Flowchart':'流程图',
    'Fewer details':'更少细节','More details':'更多细节','Views':'视图','Zoom stop':'缩放层级',
    'Working now':'正在进行','Nothing is being edited':'目前没有任务在改代码',
    'Ask about the code':'问一个关于代码的问题','Make view':'生成视图','New view':'新建视图',
    'For example, how does an Ask reach an agent?':'例如，一个提问是怎样交给 Agent 的？',
    'An agent reads the code (read-only) and answers with numbered steps on this map.':'Agent 只读地阅读代码，在这张地图上用编号步骤回答。',
    'Making view':'正在生成视图','View failed':'视图生成失败','Update view':'更新视图','Not placed':'未能放上地图',
    'Some steps of this view point to parts that are gone.':'这个视图的部分步骤指向的模块已不存在。',
    'Diagram unavailable':'图表不可用','Show Live':'显示实时','Hide Live':'关闭实时','Fold':'收起',
    'Architecture':'架构图','Swimlane':'泳道图','By layer':'按层','Chart type':'图表类型','Auto-tour':'自动导览','Play tour':'播放导览',
    'Stages':'阶段','What happens':'发生了什么','Active modules':'参与的模块','Selected module':'选中的模块',
    'Role':'职责','Actions':'操作','Workflow':'流程图','Sequence':'时序图','Diagrams':'图表','All subsystems':'全部子系统','Subsystems':'子系统',
    'From Impact map':'来自影响图','Selected':'当前选中','Back to Task':'返回任务','Dismiss':'关闭',
    'Being modified':'正在修改','Modified':'已修改','Modified across Runs':'历次运行已修改','All Runs':'全部运行',
    'Target':'目标','Out of scope':'范围外',
    'Code changed':'代码已变更','Sub-map changed':'子地图有变更','Changed since mapped':'自生成模块后代码已变更',
    'Update module map':'更新子地图','Update this map':'更新当前地图','Update all modules':'更新全部模块',
    'Update all modules?':'更新全部模块？','Updating all modules':'正在更新全部模块',
    'Finds changed files first (by timestamp and SHA-256 hash), then updates affected modules and their relations while keeping existing sub-maps intact.':
      '先通过文件时间戳与 SHA-256 哈希找出变更文件，再更新受影响的模块及其关联关系，并完整保留已有子地图。'
  });
  // How a group of dashes slides (see flow). Defined here, not in code-map.css, so the reader's stylesheet stays free of keyframes.
  try {
    if (typeof CSSStyleSheet === 'function' && Array.isArray(document.adoptedStyleSheets)) {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync('@keyframes cmb-flow{to{transform:translate(var(--cmb-x),var(--cmb-y))}}');
      document.adoptedStyleSheets = [...document.adoptedStyleSheets,sheet];
    }
  } catch { /* Without constructable sheets the wires stay still. */ }
  const LAYERS = ['surface','entry','logic','workers','data','outside'];
  const LEVELS = ['layers','modules','files'];
  const encode = encodeURIComponent;
  const cardsOf = svg => [...svg.querySelectorAll('.cmb-card[data-entity]')];
  // A folded "+N" card has no entity; it is known by its key (fold-<layer>) and lists its cards in data-entities.
  const cardId = card => card.dataset.entity || card.dataset.key || '';
  const foldsOf = svg => [...svg.querySelectorAll('.cmb-card[data-key][data-entities]')];
  // The card that shows an entity: its own, else the fold it is folded into.
  function keyOf(svg, id) {
    if (!id) return id;
    const fold = foldsOf(svg).find(card => card.dataset.entities.split(' ').includes(id));
    return fold && !cardsOf(svg).some(card => card.dataset.entity === id) ? fold.dataset.key : id;
  }
  function markFoldItems(svg, ids) {
    for (const item of svg.querySelectorAll('.cmb-fold-item')) item.setAttribute('aria-pressed',String(ids.includes(item.dataset.entity)));
  }
  const wiresOf = svg => [...svg.querySelectorAll('.cmb-wire')];

  // ---------- Flowing dashes ----------
  // Moving a wire's dash offset redraws the whole page on every frame. So the dashes of the wires that flow are drawn
  // apart, as straight runs, and all runs that go the same way slide together by one dash under a clip that stays still.
  // The browser moves such a group without the page, and a board that fits its window has at most four for each speed.
  // The stylesheet says which wires flow and how fast: --cmb-flow is the time 28 units take, 0s keeps a wire still.
  const RUN_MARKS = ['is-view','is-linked','is-active'];
  let clips = 0;
  // The browser slides a group as a picture. Two things keep that picture as sharp as the board under it.
  // It draws one larger than the window at a lower size: a board zoomed past its window is cut into bands.
  function sizeOf(svg) {
    const box = svg.getBoundingClientRect?.(), view = (svg.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
    if (!box?.width || !view[2] || typeof innerWidth !== 'number') return {bands:1,scale:1,w:Infinity,h:Infinity};
    return {bands:Math.ceil(box.width*box.height/Math.max(innerWidth,innerHeight)**2) || 1,scale:box.width*devicePixelRatio/view[2],w:view[2],h:view[3]};
  }
  // And it has to begin on a whole pixel, at a whole unit of the board: the nearest one before the group, 0 at the latest.
  function cornerOf(from, scale) {
    let at = Math.max(0,Math.floor(from));
    while (at > 0 && Math.abs(at*scale-Math.round(at*scale)) > .05) at--;
    return at;
  }
  function runsOf(svg) {
    const {bands,scale,w,h} = sizeOf(svg);
    const groups = new Map(), flowing = [];
    for (const wire of wiresOf(svg)) {
      const css = getComputedStyle(wire), time = parseFloat(css.getPropertyValue('--cmb-flow')) || 0;
      const dash = String(css.strokeDasharray).split(/[\s,]+/).map(parseFloat), step = dash.reduce((sum,n) => sum+n,0);
      const points = [...(wire.getAttribute('d') || '').matchAll(/[ML]\s*(-?[\d.]+)[\s,]+(-?[\d.]+)/g)].map(m => [Number(m[1]),Number(m[2])]);
      const straight = points.every(([x,y],i) => !i || x === points[i-1][0] || y === points[i-1][1]);
      if (!(time > 0) || !(step > 0) || css.display === 'none' || points.length < 2 || !straight) continue;
      flowing.push(wire);
      const width = parseFloat(css.strokeWidth) || 1, tone = [...wire.classList].filter(c => c.startsWith('cmb-w-')).join(' ');
      const mark = RUN_MARKS.filter(c => wire.classList.contains(c)).join(' ');
      let gone = 0;
      for (let i = 1; i < points.length; i++) {
        const [x1,y1] = points[i-1], [x2,y2] = points[i], dx = Math.sign(x2-x1), dy = Math.sign(y2-y1);
        if (!dx && !dy) continue;
        const key = [dx,dy,step,time,Math.floor((dx ? y1/h : x1/w)*bands)].join(' ');
        if (!groups.has(key)) groups.set(key,{dx,dy,step,ms:time*1000*step/28,left:Infinity,top:Infinity,clip:'',runs:''});
        const group = groups.get(key);
        group.left = Math.min(group.left,x1-dx*step-width,x2-width);
        group.top = Math.min(group.top,y1-dy*step-width,y2-width);
        // Along the run the clip ends where the stroke does; across it, it leaves room for the stroke's soft edge.
        const ex = width/2+(dx ? 0 : 1.5), ey = width/2+(dy ? 0 : 1.5);
        group.clip += `M${Math.min(x1,x2)-ex} ${Math.min(y1,y2)-ey}H${Math.max(x1,x2)+ex}V${Math.max(y1,y2)+ey}H${Math.min(x1,x2)-ex}Z`;
        // A run starts one dash early, so the next dash is there to slide in.
        group.runs += `<path class="cmb-run ${tone}" data-mark="${mark}" stroke-width="${width}" stroke-dasharray="${dash.join(' ')}" stroke-dashoffset="${gone%step}" d="M${x1-dx*step} ${y1-dy*step}L${x2} ${y2}"/>`;
        gone += Math.abs(x2-x1)+Math.abs(y2-y1);
      }
    }
    return {groups:[...groups.values()].map(g => ({...g,left:cornerOf(g.left,scale),top:cornerOf(g.top,scale)})),flowing,scale};
  }
  function flow(svg) {
    // The browser keeps a sliding group at the size it was first drawn, so a zoomed board gets its dashes drawn afresh.
    const {groups,flowing,scale} = runsOf(svg), key = JSON.stringify([scale,groups]);
    if (svg._cmbFlow === key) return;
    svg._cmbFlow = key;
    svg.querySelector('.cmb-flow')?.remove();
    for (const wire of wiresOf(svg)) wire.classList.toggle('is-flowing',flowing.includes(wire));
    if (!groups.length) return;
    const layer = document.createElementNS('http://www.w3.org/2000/svg','g'), now = performance.now();
    const size = (svg.getAttribute('viewBox') || '').split(/[\s,]+/).slice(2);
    layer.setAttribute('class','cmb-flow');
    layer.setAttribute('aria-hidden','true');
    // Started at the same moment whenever it is drawn, so a selection does not make the dashes jump.
    layer.innerHTML = groups.map(g => { const id = 'cmb-clip-'+(++clips); return `<clipPath id="${id}"><path d="${g.clip}"/></clipPath><g clip-path="url(#${id})">${
      movingPart('cmb-flow-group',size,`<rect x="${g.left}" y="${g.top}" width="1" height="1" fill-opacity=".01"/>${g.runs}`,{style:`--cmb-x:${g.dx*g.step}px;--cmb-y:${g.dy*g.step}px;animation-duration:${g.ms}ms;animation-delay:${-(now%g.ms)}ms`})}</g>`; }).join('');
    (svg.querySelector('.cmb-details') || svg.querySelector('.cmb-wires') || flowing.at(-1)).after(layer);
  }
  // Marks change in bursts (cleared, then set again): the dashes are drawn once, before the next frame.
  function flowSoon(svg) {
    if (svg._cmbFlowing) return;
    svg._cmbFlowing = true;
    requestAnimationFrame(() => { svg._cmbFlowing = false; if (svg.isConnected) flow(svg); });
  }
  function flowOnZoom(svg) {
    if (typeof ResizeObserver !== 'function') return;
    let timer;
    new ResizeObserver(() => { clearTimeout(timer); timer = setTimeout(() => flowSoon(svg),150); }).observe(svg);
  }
  const stepLevel = (level, dir) => LEVELS[Math.max(0,Math.min(LEVELS.length-1,LEVELS.indexOf(LEVELS.includes(level) ? level : 'modules')+dir))];

  // Page request for the board. version is optional: the server reads the latest.
  // chart: 'swimlane' asks for the process swimlane; the board (architecture) is the default and is not sent.
  function query({versionId, level, viewId, chart, live, width, height, entity, sort, lang}) {
    const q = new URLSearchParams();
    if (versionId) q.set('version',versionId);
    q.set('diagram','board');
    q.set('level',LEVELS.includes(level) ? level : 'modules');
    if (viewId) q.set('view',viewId);
    if (chart === 'swimlane') q.set('chart','swimlane');
    if (live) q.set('live','1');
    if (width) q.set('width',String(width));
    if (height) q.set('height',String(height));
    if (sort) q.set('sort',sort);
    if (entity) q.set('entity',entity);
    if (lang) q.set('lang',lang);
    return q;
  }

  // ---------- Dimming ----------
  // The server dims cards outside a chosen view itself. Only marks added here are taken off again.
  const MARKS = ['is-selected','is-linked','is-focus','is-lit','is-active'];
  function dim(el, on) {
    if (on && !el.classList.contains('is-dim')) { el.classList.add('is-dim'); el.setAttribute('data-ui-dim',''); }
    else if (!on && el.hasAttribute('data-ui-dim')) { el.classList.remove('is-dim'); el.removeAttribute('data-ui-dim'); }
  }
  function clear(svg) {
    svg.classList.remove('cmb-focused','cmb-staged');
    flowSoon(svg);
    for (const el of svg.querySelectorAll('[data-ui-dim]')) dim(el,false);
    for (const el of svg.querySelectorAll(MARKS.map(c => '.'+c).join(','))) el.classList.remove(...MARKS);
    for (const el of svg.querySelectorAll('.cmb-sel-badge')) el.remove();
    markFoldItems(svg,[]);
  }
  function cardRectOf(svg, card, id) {
    const r = card?.querySelector?.('rect.cmb-box,rect');
    const rw = Number(r?.getAttribute?.('width'));
    if (rw > 0) return {x:Number(r.getAttribute('x')) || 0,y:Number(r.getAttribute('y')) || 0,width:rw,height:Number(r.getAttribute('height')) || 60};
    const box = svg?._cmbBoxes?.[id];
    if (box && Number(box.width) > 0) return {x:Number(box.x) || 0,y:Number(box.y) || 0,width:Number(box.width),height:Number(box.height) || 60};
    return null;
  }
  function drawSelectionBadge(svg, card, id, badge) {
    if (!badge || !card || !document.createElementNS) return;
    const text = typeof badge === 'string' ? badge : badge.label;
    if (!text) return;
    const tone = (typeof badge === 'object' && badge.tone) || 'selected';
    const box = cardRectOf(svg,card,id) || {x:12,y:14,width:160,height:56};
    const textW = [...String(text)].reduce((sum,ch) => sum + (ch.charCodeAt(0) > 255 ? 12.2 : 6.6),0);
    const pw = Math.max(58,Math.ceil(textW + 18)), ph = 20;
    const view = (svg.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
    const vw = view[2] || Number(svg.getAttribute('width')) || 800;
    const hasTopTag = Boolean(card.querySelector?.('.cmb-tag'));
    const rawX = box.x + box.width - pw - 6;
    const px = Math.max(4,Math.min(Math.round(rawX),Math.max(4,vw - pw - 4)));
    const py = Math.max(2,Math.round(hasTopTag ? box.y + box.height - 10 : box.y - 10));
    const g = document.createElementNS(SVG_NS,'g');
    g.setAttribute('class',`cmb-sel-badge is-${tone}`);
    g.setAttribute('data-for',id);
    g.setAttribute('pointer-events','none');
    const bg = document.createElementNS(SVG_NS,'rect');
    for (const [k,v] of Object.entries({x:px,y:py,width:pw,height:ph,rx:10})) bg.setAttribute(k,String(v));
    const label = document.createElementNS(SVG_NS,'text');
    for (const [k,v] of Object.entries({x:Math.round(px + pw/2),y:py + 14,'text-anchor':'middle'})) label.setAttribute(k,String(v));
    label.textContent = text;
    g.append(bg,label);
    svg.append(g);
  }
  function markStaleModules(svg, moduleChanges) {
    if (!svg) return;
    for (const el of svg.querySelectorAll('.cmb-stale-badge')) el.remove();
    for (const el of svg.querySelectorAll('.cmb-card.is-stale-code')) el.classList.remove('is-stale-code');
    if (!moduleChanges || typeof moduleChanges !== 'object') return;
    for (const card of cardsOf(svg)) {
      const id = card.dataset.entity;
      const mc = id && moduleChanges[id];
      if (!mc || (!mc.codeChanged && !mc.subMapChanged)) continue;
      card.classList.add('is-stale-code');
      if (!document.createElementNS) continue;
      const count = Array.isArray(mc.changedFiles) ? mc.changedFiles.length : 0;
      const word = linesT(mc.codeChanged ? 'Code changed' : 'Sub-map changed');
      const text = `● ${word}${mc.codeChanged && count > 1 ? ` (${count})` : ''}`;
      const box = cardRectOf(svg,card,id);
      if (!box) continue;
      const textW = [...String(text)].reduce((sum,ch) => sum + (ch.charCodeAt(0) > 255 ? 11.8 : 6.3),0);
      const pw = Math.max(54,Math.ceil(textW + 16)), ph = 18;
      const px = Math.max(4,Math.round(box.x + 8));
      const py = Math.max(2,Math.round(box.y + box.height - 9));
      const g = document.createElementNS(SVG_NS,'g');
      g.setAttribute('class',`cmb-stale-badge${mc.codeChanged ? ' is-direct' : ' is-sub'}`);
      g.setAttribute('data-for',id);
      g.setAttribute('pointer-events','none');
      const bg = document.createElementNS(SVG_NS,'rect');
      for (const [k,v] of Object.entries({x:px,y:py,width:pw,height:ph,rx:9})) bg.setAttribute(k,String(v));
      const label = document.createElementNS(SVG_NS,'text');
      for (const [k,v] of Object.entries({x:Math.round(px + pw/2),y:py + 12.5,'text-anchor':'middle'})) label.setAttribute(k,String(v));
      label.textContent = text;
      g.append(bg,label);
      svg.append(g);
    }
    for (const fold of foldsOf(svg)) {
      const ids = fold.dataset.entities.split(' ').filter(Boolean);
      if (ids.some(id => moduleChanges[id]?.codeChanged || moduleChanges[id]?.subMapChanged)) fold.classList.add('is-stale-code');
    }
  }
  // A module with saved diagrams carries a chip on its card's bottom edge: one diagram opens it,
  // several select the card so its actions bar lists them. The selected card's bar already shows them.
  function markDiagrams(svg, diagrams, selectedId) {
    if (!svg) return;
    // mark() runs on every mouseout: redraw only when something changed, so a click on a chip lands.
    const key = JSON.stringify([(diagrams || []).map(d => [d?.id,d?.entityId,d?.type]),selectedId || null,
      typeof linesLang === 'function' ? linesLang() : '']);
    if (svg._cmbDiagramKey === key) return;
    svg._cmbDiagramKey = key;
    for (const el of svg.querySelectorAll('.cmb-diagram-chip')) el.remove();
    if (!Array.isArray(diagrams) || !diagrams.length || !document.createElementNS) return;
    const byEntity = new Map();
    for (const d of diagrams) if (d?.entityId && d.id) byEntity.set(d.entityId,[...(byEntity.get(d.entityId) || []),d]);
    for (const card of cardsOf(svg)) {
      const id = card.dataset.entity, list = byEntity.get(id);
      if (!list || id === selectedId) continue;
      const box = cardRectOf(svg,card,id);
      if (!box) continue;
      const one = list.length === 1;
      const word = one ? linesT(list[0].type === 'sequence' ? 'Sequence' : 'Workflow') : linesT('Diagrams') + ' ' + list.length;
      const text = word + ' ›';
      const textW = [...String(text)].reduce((sum,ch) => sum + (ch.charCodeAt(0) > 255 ? 11.8 : 6.6),0);
      const pw = Math.max(60,Math.ceil(textW + 30)), ph = 20;
      const px = Math.round(box.x + box.width - pw - 10), py = Math.round(box.y + box.height - 10);
      const g = document.createElementNS(SVG_NS,'g');
      g.setAttribute('class','cmb-diagram-chip');
      g.setAttribute('data-for',id);
      g.setAttribute('role','button');
      g.setAttribute('tabindex','0');
      if (one) { g.setAttribute('data-cm','diagram'); g.setAttribute('data-value',list[0].id); }
      else { g.setAttribute('data-chip-select',id); }
      g.setAttribute('aria-label',one ? linesT(list[0].type === 'sequence' ? 'Open sequence' : 'Open workflow') : word);
      const bg = document.createElementNS(SVG_NS,'rect');
      for (const [k,v] of Object.entries({x:px,y:py,width:pw,height:ph,rx:10})) bg.setAttribute(k,String(v));
      // A small diagram glyph: two boxes and a link.
      const icon = document.createElementNS(SVG_NS,'path');
      const ix = px + 9, iy = py + 6;
      icon.setAttribute('d',`M${ix} ${iy}h4v4h-4z M${ix+6} ${iy+4}h4v4h-4z M${ix+2} ${iy+4}v2h4`);
      icon.setAttribute('class','cmb-diagram-icon');
      const label = document.createElementNS(SVG_NS,'text');
      for (const [k,v] of Object.entries({x:px + 23,y:py + 14})) label.setAttribute(k,String(v));
      label.textContent = text;
      g.append(bg,icon,label);
      svg.append(g);
    }
  }
  const entityWire = wire => wire.dataset.bundle !== '1' && wire.dataset.bundle !== 'true';
  // One card: it, its wires and the cards at their other ends stay; the rest dims.
  // Wires hidden behind layer bundles light up for the selected card.
  function select(svg, entity, badge) {
    clear(svg);
    if (!entity) return;
    const id = keyOf(svg,entity), keep = new Set([id]);
    for (const wire of wiresOf(svg)) {
      const {from,to} = wire.dataset, linked = entityWire(wire) && (from === id || to === id);
      wire.classList.toggle('is-linked',linked);
      wire.classList.toggle('is-active',linked);
      wire.classList.toggle('is-lit',linked && wire.classList.contains('cmb-detail'));
      dim(wire,!linked);
      if (linked) keep.add(from).add(to);
    }
    let chosen = null;
    for (const card of cardsOf(svg)) {
      const hit = cardId(card) === id;
      card.classList.toggle('is-selected',hit);
      if (hit) chosen = card;
      dim(card,!keep.has(cardId(card)));
    }
    if (chosen && badge !== false) drawSelectionBadge(svg,chosen,id,badge || {label:typeof linesT === 'function' ? linesT('Selected') : 'Selected',tone:'selected'});
    markFoldItems(svg,[entity]);
    svg.classList.add('cmb-focused');
  }
  // Several cards (a Task's, an area's): they stay, wires between two of them stay, the rest dims.
  function focus(svg, ids) {
    clear(svg);
    if (!ids?.length) return;
    const keep = new Set(ids.map(id => keyOf(svg,id)));
    for (const card of cardsOf(svg)) {
      card.classList.toggle('is-focus',keep.has(cardId(card)));
      dim(card,!keep.has(cardId(card)));
    }
    markFoldItems(svg,ids);
    for (const wire of wiresOf(svg)) {
      const both = entityWire(wire) && keep.has(wire.dataset.from) && keep.has(wire.dataset.to);
      wire.classList.toggle('is-active',both);
      wire.classList.toggle('is-lit',both && wire.classList.contains('cmb-detail'));
      dim(wire,!both);
    }
    svg.classList.add('cmb-focused');
  }
  // Swimlane: one stage lit. Its cards ([data-node-stage]) and wires ([data-wire-stage]) stay, the rest dims.
  // A stage attribute may list several stages ("0 2"); a stage is known by its index or its id.
  const stagesOf = (el, name) => String(el.getAttribute(name) || '').split(/[\s,]+/).filter(Boolean);
  function setStage(svg, index, id) {
    clear(svg);
    if (!Number.isInteger(index) || index < 0) return;
    const keys = [String(index),...(id == null || id === '' ? [] : [String(id)])];
    const hit = (el, name) => stagesOf(el,name).some(k => keys.includes(k));
    for (const el of svg.querySelectorAll('[data-node-stage]')) {
      const on = hit(el,'data-node-stage');
      el.classList.toggle('is-lit',on);
      el.classList.toggle('is-dim',!on);
      if (!on) el.setAttribute('data-ui-dim',''); else el.removeAttribute('data-ui-dim');
    }
    for (const el of svg.querySelectorAll('[data-wire-stage]')) {
      const on = hit(el,'data-wire-stage');
      el.classList.toggle('is-active',on);
      el.classList.toggle('is-dim',!on);
      if (!on) el.setAttribute('data-ui-dim',''); else el.removeAttribute('data-ui-dim');
    }
    for (const el of svg.querySelectorAll('.cmb-stage-head[data-stage]')) {
      el.classList.toggle('is-active',keys.includes(el.getAttribute('data-stage')));
    }
    svg.classList.add('cmb-focused','cmb-staged');
  }

  // ---------- Keyboard: arrows move inside a layer and across layers ----------
  function centers(svg, boxes) {
    const byLayer = new Map();
    return new Map(cardsOf(svg).map(card => {
      const box = boxes?.[cardId(card)];
      if (box && Number.isFinite(box.x)) return [card,{x:box.x+(box.width || 0)/2,y:box.y+(box.height || 0)/2,h:box.height || 40}];
      // Without boxes: one row per layer/sublayer band, cards in document order.
      const bandKey = card.dataset.sublayer || card.dataset.layer || '';
      if (!byLayer.has(bandKey)) byLayer.set(bandKey,{row:byLayer.size,count:0});
      const slot = byLayer.get(bandKey);
      const i = slot.count++;
      return [card,{x:i*100,y:slot.row*100,h:40}];
    }));
  }
  function neighbourCard(svg, from, key, boxes) {
    const at = centers(svg,boxes), here = at.get(from);
    if (!here) return null;
    const tol = Math.max(12,here.h/2);
    let best = null, score = Infinity;
    for (const [card,p] of at) {
      if (card === from) continue;
      const dx = p.x-here.x, dy = p.y-here.y, sameRow = Math.abs(dy) < tol;
      let s;
      if (key === 'ArrowRight' && sameRow && dx > 0) s = dx;
      else if (key === 'ArrowLeft' && sameRow && dx < 0) s = -dx;
      else if (key === 'ArrowDown' && !sameRow && dy > 0) s = dy*1000+Math.abs(dx);
      else if (key === 'ArrowUp' && !sameRow && dy < 0) s = -dy*1000+Math.abs(dx);
      else continue;
      if (s < score) { score = s; best = card; }
    }
    return best;
  }

  // ---------- The "+N" card opens its folded cards in place ----------
  // Drawn inside the SVG (foreignObject) over the fold card, so it zooms and scrolls with the board.
  // Which folds are open is kept here, so it survives the page drawing the board again.
  const openFolds = new Set();
  const foldId = card => card.dataset.key+'|'+card.dataset.entities;
  const SVG_NS = 'http://www.w3.org/2000/svg', HTML_NS = 'http://www.w3.org/1999/xhtml';
  function foldNames(card, entities) {
    const byId = new Map((entities || []).map(e => [e.id,e]));
    const ids = card.dataset.entities.split(' ').filter(Boolean);
    // Without the page's entities, the card's own tooltip lists the names in the same order.
    const tip = (card.querySelector('title')?.textContent || '').split(', ');
    return ids.map((id,i) => ({id,name:byId.get(id)?.displayName || (tip.length === ids.length ? tip[i] : id),
      drill:byId.get(id)?.childPageId || null}));
  }
  function openFold(svg, card, {boxes, entities} = {}) {
    const key = card.dataset.key, items = foldNames(card,entities);
    const box = boxes?.[key] || {};
    const view = (svg.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
    const vw = view[2] || Number(svg.getAttribute('width')) || 800, vh = view[3] || Number(svg.getAttribute('height')) || 400;
    const cols = items.length > 6 ? 2 : 1, w = Math.max(box.width || 0,200)*cols+(cols-1)*8;
    const h = 44+Math.ceil(items.length/cols)*38;
    const x = Math.max(4,Math.min(Number(box.x) || 0,vw-w-4)), y = Math.max(4,Number(box.y) || 0);
    // A long list makes the board taller instead of being clipped.
    if (y+h+8 > vh && view.length === 4) {
      svg.setAttribute('viewBox',[view[0],view[1],view[2],y+h+8].join(' '));
      if (svg.getAttribute('height')) svg.setAttribute('height',String(y+h+8));
    }
    const fo = document.createElementNS(SVG_NS,'foreignObject');
    for (const [k,v] of Object.entries({class:'cmb-fold-open','data-fold':key,x,y,width:w,height:h})) fo.setAttribute(k,String(v));
    const div = document.createElementNS(HTML_NS,'div');
    div.setAttribute('class','cmb-fold-list');
    div.setAttribute('role','group');
    div.setAttribute('data-no-i18n','');
    div.style.setProperty?.('--cmb-fold-cols',String(cols));
    div.innerHTML = `<div class="cmb-fold-head"><button type="button" class="cmb-fold-close">${esc(linesT('Fold'))}</button></div>
      <div class="cmb-fold-items">${items.map(it => `<button type="button" class="cmb-fold-item" data-entity="${esc(it.id)}" data-layer="${esc(card.dataset.layer || '')}"${it.drill ? ` data-drill="${esc(it.drill)}"` : ''} aria-pressed="false">${esc(it.name)}</button>`).join('')}</div>`;
    fo.append(div);
    svg.append(fo);
    card.setAttribute('aria-expanded','true');
    card.classList.add('is-open');
    return fo;
  }
  function closeFold(svg, card) {
    openFolds.delete(foldId(card));
    svg.querySelector(`.cmb-fold-open[data-fold="${card.dataset.key}"]`)?.remove();
    card.setAttribute('aria-expanded','false');
    card.classList.remove('is-open');
  }
  function toggleFold(svg, card, options) {
    if (openFolds.has(foldId(card))) return closeFold(svg,card);
    openFolds.add(foldId(card));
    openFold(svg,card,options).querySelector('.cmb-fold-item')?.focus?.({preventScroll:true});
  }

  // Cards become buttons. Handlers: select(id) on click, open(card) on Enter, clear() on empty space.
  // entities (the page's) name the cards inside a "+N" fold.
  // onStage(node) runs first when a swimlane node ([data-node-stage]) is clicked.
  function decorate(svg, {boxes, entities, onSelect, onEnter, onClear, onStage} = {}) {
    svg._cmbBoxes = boxes || null;
    flowSoon(svg);
    flowOnZoom(svg);
    svg.setAttribute('data-no-i18n','');
    svg.setAttribute('role','group');
    for (const card of cardsOf(svg)) {
      card.setAttribute('tabindex','0');
      card.setAttribute('role','button');
      const name = (card.querySelector('.cmb-name') || card.querySelector('text'))?.textContent?.trim();
      if (name && !card.hasAttribute('aria-label')) card.setAttribute('aria-label',name);
    }
    const foldOptions = {boxes,entities};
    for (const card of foldsOf(svg)) {
      card.setAttribute('aria-expanded','false');
      if (openFolds.has(foldId(card))) openFold(svg,card,foldOptions);
    }
    const foldCard = el => svg.querySelector(`.cmb-card[data-key="${el.closest('.cmb-fold-open').dataset.fold}"]`);
    svg.addEventListener('click',event => {
      // A diagram chip: one diagram is a [data-cm] button the reader handles; several select the card.
      if (event.target.closest?.('.cmb-diagram-chip[data-cm]')) return;
      const chip = event.target.closest?.('.cmb-diagram-chip[data-chip-select]');
      if (chip) return onSelect?.(chip.dataset.chipSelect,chip,event);
      // Inside an opened fold: its cards act like cards; Fold closes it.
      if (event.target.closest?.('.cmb-fold-open')) {
        event.stopPropagation?.();
        if (event.target.closest('.cmb-fold-close')) return closeFold(svg,foldCard(event.target));
        const item = event.target.closest('.cmb-fold-item');
        return item && onSelect?.(item.dataset.entity,item,event);
      }
      const stageHead = event.target.closest?.('.cmb-stage-head[data-stage]');
      if (stageHead) return onStage?.(stageHead,event);
      const staged = event.target.closest?.('[data-node-stage]');
      if (staged) onStage?.(staged,event);
      const card = event.target.closest?.('.cmb-card[data-entity]');
      if (!card) return staged ? undefined : onClear?.(event);
      if (!card.dataset.entity) return card.dataset.key ? toggleFold(svg,card,foldOptions) : undefined;
      // The card's "+" or "Map" badge opens its map at once.
      if (card.dataset.drill && event.target.closest?.('.cmb-drill')) return (onEnter || onSelect)?.(card.dataset.entity,card,event);
      onSelect?.(card.dataset.entity,card,event);
    });
    svg.addEventListener('keydown',event => {
      const chip = event.target.closest?.('.cmb-diagram-chip');
      if (chip) {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        return chip.dispatchEvent(new (window.MouseEvent || Event)('click',{bubbles:true}));
      }
      const item = event.target.closest?.('.cmb-fold-item,.cmb-fold-close');
      if (item) {
        if (event.key === 'Escape') {
          event.preventDefault();
          const card = foldCard(item);
          closeFold(svg,card);
          return card?.focus?.({preventScroll:true});
        }
        if (item.classList.contains('cmb-fold-item') && event.key === 'Enter') {
          event.preventDefault();
          return (onEnter || onSelect)?.(item.dataset.entity,item,event);
        }
        return;
      }
      const card = event.target.closest?.('.cmb-card[data-entity]');
      if (!card) return;
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        if (!card.dataset.entity) return card.dataset.key ? toggleFold(svg,card,foldOptions) : undefined;
        return (onEnter || onSelect)?.(card.dataset.entity,card,event);
      }
      if (!/^Arrow(Up|Down|Left|Right)$/.test(event.key)) return;
      const next = neighbourCard(svg,card,event.key,boxes);
      event.preventDefault();
      next?.focus?.({preventScroll:false});
    });
  }

  // "2 editing" after each band's title. counts: {[layer]:{editing,changed}}; without it, marked cards are counted.
  function liveCounts(svg, counts) {
    for (const old of svg.querySelectorAll('.cmb-live-count')) old.remove();
    for (const band of svg.querySelectorAll('.cmb-layer[data-layer]')) {
      // The server already wrote this band's count.
      if (band.querySelector('.cmb-layer-live,.cmb-layer-changed')) continue;
      const sub = band.dataset.sublayer;
      const key = band.dataset.layer;
      const n = sub
        ? (counts && counts[sub] ? counts[sub].editing || 0 : svg.querySelectorAll(`.cmb-card.is-editing[data-sublayer="${sub}"]`).length)
        : (counts ? counts[key]?.editing || 0 : svg.querySelectorAll(`.cmb-card.is-editing[data-layer="${key}"]`).length);
      band.classList.toggle('has-editing',n > 0);
      const pill = band.querySelector('.cmb-layer-pill');
      if (pill && pill.dataset.baseW == null) pill.dataset.baseW = pill.getAttribute('width') || '';
      if (pill && pill.dataset.baseW) pill.setAttribute('width',pill.dataset.baseW);
      const title = (pill && band.querySelector('.cmb-layer-count')) || band.querySelector('.cmb-layer-name,.cmb-layer-title') || band.querySelector('text');
      if (!n || !title) continue;
      const span = document.createElementNS ? document.createElementNS('http://www.w3.org/2000/svg','tspan') : document.createElement('tspan');
      span.setAttribute('class','cmb-live-count');
      const label = ' · ' + (typeof linesIsZh === 'function' && linesIsZh() ? `${n} 个正在编辑` : `${n} editing`);
      span.textContent = label;
      title.append(span);
      if (pill && pill.dataset.baseW) pill.setAttribute('width',String(Math.ceil(Number(pill.dataset.baseW)+label.length*7)));
    }
  }

  // ---------- Stand-alone board (Task page, small maps) ----------
  const mounted = new Set();
  function mount(host, options = {}) {
    let o = {level:'modules',...options}, seq = 0, alive = true, timer = null, lastLive = 0;
    host.classList.add('cmb-host');
    host.classList.toggle('cmb-compact',Boolean(o.compact));
    const controls = () => o.compact ? '' : `<div class="cmb-controls" role="group" aria-label="Zoom stop">${LEVELS.map(l =>
      `<button type="button" data-cmb="level" data-value="${l}" aria-pressed="${o.level === l}">${l[0].toUpperCase()+l.slice(1)}</button>`).join('')}
      <button type="button" data-cmb="live" aria-pressed="${Boolean(o.live)}">Live</button></div>`;
    host.onclick = event => {
      const el = event.target.closest?.('[data-cmb]');
      if (!el) return;
      if (el.dataset.cmb === 'level') entry.update({level:el.dataset.value});
      if (el.dataset.cmb === 'live') entry.update({live:!o.live});
    };
    async function load() {
      const n = ++seq;
      const width = Math.max(320,Math.round(host.clientWidth || o.width || 720));
      let data;
      try {
        data = await api(pathFor(o.projectId)+'/code-map/pages/'+encode(o.pageId || 'root')+'?'+
          query({...o,width,lang:typeof linesLang === 'function' ? linesLang() : 'en'}));
      } catch {
        if (alive && n === seq) host.textContent = linesT('Diagram unavailable');
        return;
      }
      if (!alive || n !== seq) return;
      const diagram = data.activeDiagram || data;
      host.innerHTML = controls()+`<div class="cmb-frame">${diagram?.svg || ''}</div>`;
      const svg = host.querySelector('.cmb-frame svg');
      if (!svg) { host.querySelector('.cmb-frame').textContent = linesT('Diagram unavailable'); return; }
      decorate(svg,{boxes:diagram.boxes,entities:data.page?.entities,
        onSelect:id => o.onOpen?.(id),
        onEnter:(id,card) => card.dataset.drill && o.onDrill ? o.onDrill(card.dataset.drill) : o.onOpen?.(id)});
      if (o.live) liveCounts(svg);
      if (o.focusIds) focus(svg,o.focusIds);
      linesTranslateTree?.(host);
      o.onData?.(data);
    }
    const entry = {
      projectId:() => o.projectId,
      live:() => Boolean(o.live),
      // At most one re-fetch a second; a burst ends with one trailing re-fetch.
      onLive() {
        const wait = 1000-(Date.now()-lastLive);
        if (wait <= 0) { lastLive = Date.now(); return void load(); }
        if (!timer) timer = setTimeout(() => { timer = null; lastLive = Date.now(); if (alive) load(); },wait);
      },
      update(next = {}) { o = {...o,...next}; host.classList.toggle('cmb-compact',Boolean(o.compact)); return load(); },
      destroy() {
        alive = false;
        clearTimeout(timer);
        mounted.delete(entry);
        host.onclick = null;
        host.innerHTML = '';
        host.classList.remove('cmb-host','cmb-compact');
      }
    };
    mounted.add(entry);
    load();
    return {update:entry.update,destroy:entry.destroy};
  }
  function onEvent(type, raw) {
    if (type !== 'code-map-live') return;
    let data = raw;
    if (typeof raw === 'string') { try { data = JSON.parse(raw); } catch { return; } }
    for (const entry of [...mounted]) if (entry.live() && entry.projectId() === data?.projectId) entry.onLive();
  }

  return {LAYERS, LEVELS, stepLevel, query, flow, decorate, select, focus, clear, setStage, liveCounts, markStaleModules, markDiagrams, neighbourCard, mount, onEvent};
})();
