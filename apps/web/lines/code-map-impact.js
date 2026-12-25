// Code map targets describe intent only. They never select a checkout or grant access.
window.CodeMapImpact = (() => {
  window.linesAddPhrases({
    'Modules':'模块','Search modules':'搜索模块','Remove module':'移除模块','No matching modules':'没有匹配的模块',
    'Impact map':'影响图','Target vs Actual files':'目标与实际文件','This Run':'本次运行','All Runs':'全部运行',
    'Target':'目标','Actual':'实际','File':'文件','Changed':'已更改','Out of scope':'范围外','Editing':'编辑中',
    'Reverted':'已还原','Planned':'计划中','Unattributed':'归属未知','Inferred':'推断','View current map':'查看当前地图',
    'No files yet':'暂无文件','Impact unavailable':'无法读取影响信息','No modules targeted':'未指定模块',
    'Loading impact…':'正在加载影响信息…','Close modules':'关闭模块','Historical map':'历史地图',
    'Write observed, diff unknown':'观察到写入，差异未知',
    'Live map':'实时地图','Task map':'任务地图',"Visual map of this Task's changes":'查看此任务改动的可视化地图','{n} editing':'{n} 个正在编辑','{n} changed':'{n} 个已改动',
    '{n} out of scope':'{n} 个在范围外','{n} targeted':'{n} 个目标','Layers of this Task':'此任务涉及的分层',
    'Being modified':'正在修改','Modified in this Run':'本次运行已修改','Modified across Runs':'历次运行已修改',
    'Click any module to view its details in Code map':'点击任意模块可在代码地图中查看详情',
    'Open Code map':'打开代码地图','No code modules modified in this Run yet':'本次运行暂未修改代码模块',
    'Edited files and their architecture layers will appear here automatically.':'修改的文件及其所在的架构分层会自动显示在这里。',
    'Back to Task':'返回任务','Run {n}':'运行 {n}','Runs':'运行','Modified':'已修改','Open in Code map':'在代码地图中打开',
    'Files outside the mapped modules':'不属于已映射模块的文件','Nothing on the Code map was changed here yet':'这里还没有改动代码地图上的内容',
    'Architecture':'架构','Zoom':'缩放','Fit':'全图','Zoom in':'放大','Zoom out':'缩小',
    '+{n} more':'+{n} 更多','Show less':'收起','Show all files ({n})':'显示全部文件 ({n})','Map page':'地图页面'
  });
  const reader = window.CodeMapUI;
  const home = SEND.home;
  SEND.home = SEND.newline = (payload,here) => sendMappedHome(home,payload,here);
  reader.registerToolbarHook('impact', el=>{ el.hidden = true; });
  const t = key => esc(linesT(key));
  const raw = text => `<span data-no-i18n>${esc(text)}</span>`;
  const root = id => pathFor(id)+'/code-map';
  const consumed = new WeakSet();
  const targets = c => c.flags.mapTargets || [];
  // "Server › Agent runtime": the page path tells same-named modules on deep pages apart.
  const trail = (path,name) => [...(path || []),name].join(' › ');
  function body(c,id) {
    return targets(c).length && c.flags.mapProject===id ? {mapTargets:[...targets(c)]} : {};
  }
  // A task launched from the map carries its explicit target independently of the picker.
  function syncTaskTargets(c,p) {
    const projectId = p?.id;
    const route = S.route;
    // Quick Start can overlay the previous project route.
    const targeted = !S.quickStart && route?.view==='newline' && route.mapTargets?.length;
    if (!targeted || c.flags.mapProject!==projectId) {
      delete c.flags.mapTargets;
      delete c.flags.mapProject;
    }
    if (!targeted || !projectId || !reader.isEligible(p)) return;
    if (!consumed.has(route) && S.cur===projectId) {
      consumed.add(route);
      c.flags.mapTargets = [...new Set(route.mapTargets)];
      c.flags.mapProject = projectId;
    }
  }
  function mountPicker(form,{projectId,view,composer:c,project:p}) {
    if (!form) return;
    const previous = form.querySelector('.cmi-picker');
    syncTaskTargets(c,p);
    if (!projectId || !reader.isEligible(p)) { previous?.remove(); return; }
    const state = reader.getState(projectId);
    if (previous?.dataset.project===projectId && (!state.tree || previous.dataset.version===state.tree.versionId)) {
      previous.refresh?.(); return;
    }
    previous?.remove();
    const host = document.createElement('div');
    host.className = 'cmi-picker';
    host.dataset.project = projectId;
    host.hidden = true;
    form.querySelector('.cmp-bar')?.before(host);
    const load = state.tree ? Promise.resolve(state.tree) : api(root(projectId)).then(info=>
      info.currentVersionId ? api(root(projectId)+'/tree') : null);
    load.then(tree=>{
      if (!host.isConnected || !tree?.nodes?.length) return;
      host.dataset.version = tree.versionId;
      const names = new Map(tree.nodes.flatMap(n=>n.entities.map(e=>[e.id,e.displayName])));
      const pages = new Map(tree.nodes.map(n=>[n.pageId,n]));
      const homes = new Map(tree.nodes.flatMap(n=>n.entities.map(e=>[e.id,n.pageId])));
      function pagePath(pageId) {
        const titles = [], seen = new Set();
        for (let n=pages.get(pageId); n?.parentPageId && n.pageId!==tree.rootPageId && !seen.has(n.pageId); n=pages.get(n.parentPageId)) {
          seen.add(n.pageId); titles.unshift(n.title);
        }
        return titles;
      }
      const label = id => names.has(id) ? trail(pagePath(homes.get(id)),names.get(id)) : id;
      host.hidden = false;
      host.innerHTML = `<button type="button" class="cmi-open" aria-expanded="false">${t('Modules')}</button><div class="cmi-chips"></div>
        <div class="cmi-menu" popover="auto"><div class="cmi-search"><input type="search" placeholder="${t('Search modules')}" aria-label="${t('Search modules')}"><button type="button" aria-label="${t('Close modules')}" data-close>×</button></div><div class="cmi-tree"></div></div>`;
      const button = host.querySelector('.cmi-open'), menu = host.querySelector('.cmi-menu');
      const input = menu.querySelector('input'), list = menu.querySelector('.cmi-tree');
      function branch(page,query) {
        return (page?.entities || []).map(e=>{
          const match = e.displayName.toLowerCase().includes(query);
          const children = branch(pages.get(e.childPageId),match?'':query);
          if (!match && !children) return '';
          return `<div><label><input type="checkbox" value="${esc(e.id)}"${targets(c).includes(e.id)?' checked':''}>${raw(query?label(e.id):e.displayName)}</label>${children?`<div class="cmi-branch">${children}</div>`:''}</div>`;
        }).join('');
      }
      function search() { list.innerHTML = branch(pages.get(tree.rootPageId),input.value.trim().toLowerCase()) || t('No matching modules'); }
      function toggle(id) {
        c.flags.mapTargets = targets(c).includes(id)?targets(c).filter(k=>k!==id):[...targets(c),id];
        c.flags.mapProject = projectId;
        host.refresh();
        rememberBoxes();
      }
      host.refresh = () => {
        const selected = reader.getState(projectId).selectedEntityId;
        const chips = targets(c).map(id=>`<button type="button" data-remove="${esc(id)}" aria-label="${t('Remove module')} ${esc(label(id))}">${raw(label(id))} ×</button>`);
        if (selected && names.has(selected) && !targets(c).includes(selected)) chips.push(`<button type="button" data-add="${esc(selected)}">+ ${raw(label(selected))}</button>`);
        const tray = host.querySelector('.cmi-chips'), html = chips.join('');
        if (tray.dataset.html!==html) { tray.innerHTML = html; tray.dataset.html = html; }
        for (const el of list.querySelectorAll('input')) el.checked = targets(c).includes(el.value);
      };
      host.refresh();
      input.oninput = search;
      input.onkeydown = e=>{ if (e.key==='Enter') { e.preventDefault(); e.stopPropagation(); list.querySelector('input')?.focus(); } };
      menu.onchange = e=>{ if (e.target.type==='checkbox') toggle(e.target.value); };
      menu.ontoggle = ()=>button.setAttribute('aria-expanded',String(menu.matches(':popover-open')));
      host.onclick = e=>{
        const b = e.target.closest('button');
        if (!b) return;
        if (b===button && !menu.matches(':popover-open')) {
          input.value = ''; search();
          const box = button.getBoundingClientRect();
          menu.style.left = Math.max(8,Math.min(box.left,innerWidth-352))+'px';
          const above = box.top>innerHeight-box.bottom;
          menu.style.top = above?'auto':box.bottom+5+'px';
          menu.style.bottom = above?innerHeight-box.top+5+'px':'auto';
          menu.style.maxHeight = Math.max(110,(above?box.top:innerHeight-box.bottom)-16)+'px';
          menu.showPopover({source:button}); input.focus();
        } else if (b===button || b.hasAttribute('data-close')) { menu.hidePopover(); button.focus(); }
        else { toggle(b.dataset.remove || b.dataset.add); button.focus(); }
      };
    }).catch(()=>{ host.hidden = true; });
  }
  function enabled(l) {
    if (!l || l.pageType==='study' || HOSTED || isSaving(l.id) || !reader.isEligible(project())) return false;
    return !!(l.currentMapVersionId || reader.getState(S.cur).tree?.currentVersionId);
  }
  function slot(l) { return enabled(l)?'<section class="cmi-impact" aria-label="Impact map"></section>':''; }
  function tabSlot(l,p) {
    if (!enabled(l)) return '';
    const pid = p?.id || S.cur || '';
    const href = pid ? `#${encodeURIComponent(pid)}/code-map` : '#';
    return `<div class="cmi-tab-wrap"><section class="cmi-impact" data-pane="tab" aria-label="Impact map"></section>`+
      `<div class="cmi-empty"><strong>${t('No code modules modified in this Run yet')}</strong>`+
      `<p>${t('Edited files and their architecture layers will appear here automatically.')}</p>`+
      `<a class="cmi-open-map" href="${esc(href)}">${t('Open Code map')}</a></div></div>`;
  }
  const states = {planned:'Planned',editing:'Editing',changed:'Changed',written:'Write observed, diff unknown',reverted:'Reverted',unattributed:'Unattributed'};
  // "Logic · 2 changed": which layers the Task's modules sit in, and what happened there.
  const counts = [['editingCount','{n} editing'],['changedCount','{n} changed'],['outOfScopeCount','{n} out of scope'],['targetCount','{n} targeted']];
  function layersHTML(layers) {
    if (!layers?.length) return '';
    const rows = layers.map(l=>{
      const said = counts.filter(([k])=>l[k]>0).map(([k,phrase])=>esc(linesT(phrase).replace('{n}',Number(l[k]))));
      return `<li data-layer="${esc(l.key)}"><span data-no-i18n>${esc(l.label)}</span> · ${said.join(' · ')}</li>`;
    }).join('');
    return `<ul class="cmi-layers" aria-label="${t('Layers of this Task')}">${rows}</ul>`;
  }
  const MARKS = [['target','targetEntities'],['changed','actualEntities'],['outside','outOfScopeEntities'],['live','liveEntities']];
  function statusOfEntity(d,entityId,cardEl) {
    if (entityId && d) {
      if (d.liveEntities?.some(e=>e.id===entityId)) return 'editing';
      if (d.actualEntities?.some(e=>e.id===entityId)) return 'changed';
      if (d.outOfScopeEntities?.some(e=>e.id===entityId)) return 'outside';
      if (d.targetEntities?.some(e=>e.id===entityId)) return 'target';
      if (d.revertedEntities?.some(e=>e.id===entityId)) return 'reverted';
    }
    const cl = cardEl?.classList;
    if (cl) {
      if (cl.contains('is-editing') || cl.contains('cm-live')) return 'editing';
      if (cl.contains('is-changed') || cl.contains('cm-changed')) return 'changed';
      if (cl.contains('cm-outside')) return 'outside';
      if (cl.contains('cm-target')) return 'target';
    }
    return '';
  }
  function findEntity(d,entityId) {
    if (!entityId || !d) return null;
    for (const key of ['liveEntities','actualEntities','outOfScopeEntities','targetEntities','revertedEntities']) {
      const hit = d[key]?.find(e=>e.id===entityId);
      if (hit) return hit;
    }
    return null;
  }
  // The impact answer carries the board drawn at the requested stop: no second request.
  function drawBoard(box,d,projectId,onOpen) {
    const r = d.activePageRender;
    box.classList.add('cm-mini');
    box.innerHTML = r.svg;
    const svg = box.querySelector('svg');
    if (!svg) return false;
    svg.setAttribute('data-no-i18n','');
    const w = Number(r.width) || Number(svg.getAttribute('width')) || 360;
    svg.style.width = '100%';
    svg.style.maxWidth = `${w}px`;
    svg.style.height = 'auto';
    const open = (entityId,card)=>{ if (entityId) onOpen(entityId,d.pageId,card); };
    window.CodeMapBoard?.decorate?.(svg,{boxes:r.boxes,onSelect:open,onEnter:open});
    for (const card of svg.querySelectorAll('.cmb-card[data-entity]')) {
      for (const [name,key] of MARKS) if (d[key]?.some(e=>e.id===card.dataset.entity)) card.classList.add('cm-'+name);
    }
    return true;
  }
  // The Task's part of the Architecture picture, drawn with the answer. Each module wears its state.
  function drawStructure(box,d,onOpen) {
    const r = d.activePageRender, lists = {targetIds:[],changedIds:[],outOfScopeIds:[],liveIds:[]};
    const listOf = {target:'targetIds',changed:'changedIds',outside:'outOfScopeIds',live:'liveIds'};
    for (const [id,state] of Object.entries(r.marks || {})) lists[listOf[state]]?.push(id);
    box.classList.add('cm-mini','cmi-structure');
    reader.drawDiagram(box,r,id=>onOpen(id,d.pageId),lists);
    const svg = box.querySelector('svg');
    if (!svg) return;
    svg.style.width = '100%';
    svg.style.maxWidth = `${Number(r.width) || 420}px`;
  }
  function impactHTML(d,step,scope,isRunView,{expandedGroups,allFiles}={}) {
    const modLabel = scope==='cumulative'?'Modified across Runs':'Modified in this Run';
    const badges = isRunView
      ? [['targetEntities','Target'],['outOfScopeEntities','Out of scope'],['liveEntities','Being modified'],['actualEntities',modLabel],['revertedEntities','Reverted']]
      : [['targetEntities','Target'],['outOfScopeEntities','Out of scope'],['liveEntities','Editing'],['actualEntities','Changed'],['revertedEntities','Reverted']];
    const chipLimit = isRunView ? 6 : 4;
    const chip = e => `<button type="button" class="cmi-entity-chip" data-entity="${esc(e.id)}" data-page="${esc(e.pageId || d.pageId || 'root')}">${raw(trail(e.pagePath?.slice(1),e.displayName))}</button>`;
    const groups = badges.map(([key,label])=>{
      if (!d[key]?.length) return '';
      const ordered = [...d[key]].sort((a,b)=>(a.pagePath?.length || 1)-(b.pagePath?.length || 1));
      const open = Boolean(expandedGroups?.has(key));
      const capped = ordered.length > chipLimit;
      const shown = capped && !open ? ordered.slice(0,chipLimit) : ordered;
      const more = capped
        ? ` <button type="button" class="cmi-more-chip" data-more="${esc(key)}" aria-expanded="${open}">${open ? t('Show less') : esc(linesT('+{n} more').replace('{n}',ordered.length-chipLimit))}</button>`
        : '';
      return `<div class="cmi-group ${key}"><b>${t(label)}</b> ${shown.map(chip).join(' ')}${more}</div>`;
    }).join('');
    const editN = d.liveEntities.length, modN = d.actualEntities.length;
    const legend = `<div class="cmi-legend">`+
      `<span class="cmi-leg is-editing${editN?'':' is-zero'}"><i></i>${t('Being modified')} (${editN})</span>`+
      `<span class="cmi-leg is-changed${modN?'':' is-zero'}"><i></i>${t(modLabel)} (${modN})</span>`+
      `${d.targetEntities.length?`<span class="cmi-leg is-target"><i></i>${t('Target')} (${d.targetEntities.length})</span>`:''}`+
      `<span class="cmi-leg-hint">${t('Click any module to view its details in Code map')}</span></div>`;
    const multi = new Set(d.files.map(f=>f.rootId)).size>1;
    const fileLabel = status => isRunView && status==='editing' ? 'Being modified' : isRunView && status==='changed' ? modLabel : states[status];
    const orderedFiles = [...d.files.filter(f=>f.status!=='unattributed'),...d.files.filter(f=>f.status==='unattributed')];
    const fileLimit = isRunView ? 12 : 6;
    const filesCapped = orderedFiles.length > fileLimit;
    const shownFiles = filesCapped && !allFiles ? orderedFiles.slice(0,fileLimit) : orderedFiles;
    const rows = shownFiles.map(f=>`<tr><td><code data-no-i18n>${esc(multi?f.rootId+'/'+f.path:f.path)}</code></td><td>${f.targeted?'✓':'—'}</td><td class="is-${esc(f.status)}">${t(fileLabel(f.status))}${f.inferred?' · '+t('Inferred'):''}${f.add!=null?` <small class="cm-diff"><b>+${Number(f.add)}</b> <u>−${Number(f.del)}</u></small>`:''}</td></tr>`).join('');
    const moreFilesBtn = filesCapped
      ? `<button type="button" class="cmi-more-files" data-more-files aria-expanded="${Boolean(allFiles)}">${allFiles ? t('Show less') : esc(linesT('Show all files ({n})').replace('{n}',orderedFiles.length))}</button>`
      : '';
    return `<div class="cmi-heading"><strong>${t('Impact map')}</strong>${step?['run','cumulative'].map(k=>`<button type="button" data-scope="${k}" aria-pressed="${scope===k}">${t(k==='run'?'This Run':'All Runs')}</button>`).join(''):''}<button type="button" class="cmi-goto-map" data-current>${t('Open Code map')}</button></div>
      ${d.isHistorical?`<span>${t('Historical map')}</span> <button type="button" data-current>${t('View current map')}</button>`:''}
      ${groups || `<div class="cmi-untargeted">${t('No modules targeted')}</div>`}
      ${layersHTML(d.layers)}
      ${d.levels.length>1?`<div class="cmi-levels"><span class="cmi-levels-label">${t('Map page')}</span>${d.levels.map(l=>`<button type="button" data-level="${esc(l.pageId)}" aria-pressed="${d.pageId===l.pageId}">${raw(l.title)}</button>`).join('')}</div>`:''}
      ${legend}
      <div class="cmi-diagram"></div><table><caption>${t('Target vs Actual files')}</caption><thead><tr><th>${t('File')}</th><th>${t('Target')}</th><th>${t('Actual')}</th></tr></thead><tbody>${rows || `<tr><td colspan="3">${t('No files yet')}</td></tr>`}</tbody></table>${moreFilesBtn}`;
  }
  function mountImpact(host,{projectId,line:l,step,view}) {
    if (!host || !enabled(l)) return;
    const isRunView = view === 'run' || host.dataset.pane === 'tab';
    const measureWidth = () => {
      let raw = host.clientWidth || host.parentElement?.clientWidth || 0;
      if (!raw) {
        const scroller = host.closest?.('.lpp-scroll,.lb-inner');
        if (scroller?.clientWidth) {
          const cs = typeof getComputedStyle === 'function' ? getComputedStyle(scroller) : null;
          const pad = cs ? (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0) : 40;
          raw = Math.max(0,scroller.clientWidth - pad);
        }
      }
      if (!raw) {
        const panel = host.closest?.('.lp-panel,.lp-brief');
        if (panel?.clientWidth) raw = Math.max(0,panel.clientWidth - 48);
      }
      return isRunView ? Math.max(320,Math.round(raw || 720)) : Math.max(300,Math.round(raw || 360));
    };
    const signature = [projectId,l.id,l.running,l.currentMapVersionId,step,l.running?'':l.updatedAt].join('/');
    if (host.cmiKey===signature && !host.cmiPaused) {
      if (host.cmiRefresh && Math.abs(measureWidth() - (host.cmiWidth || 0)) >= 24) void host.cmiRefresh();
      return;
    }
    host.cmiPaused = false;
    host.cmiKey = signature;
    host.cmiProjectId = projectId;
    clearTimeout(host.cmiTimer);
    host.cmiRo?.disconnect?.();
    let scope = host.dataset.scope || (step?'run':'cumulative'), pageId = '', activePageId = 'root', request = 0, picked = false, lastWidth = 0;
    let lastData = null, allFiles = false;
    const expandedGroups = new Set();
    const runMatch = /^work-(\d+)$/i.exec(step || '');
    const runLabel = step ? ((typeof stationById === 'function' && typeof stepLabel === 'function' && stationById(l,step) && stepLabel(stationById(l,step))) || (runMatch ? `Run ${runMatch[1]}` : step)) : '';
    const openOnMap = (entityId,targetPage,cardEl) => {
      const ent = entityId ? findEntity(lastData,entityId) : null;
      const cardName = cardEl?.getAttribute?.('aria-label') || cardEl?.querySelector?.('.cmb-name')?.textContent?.trim() || '';
      reader.setImpactOrigin?.(projectId,{
        lineId:l.id || l.slug || '',
        lineSlug:l.slug || l.id || '',
        lineTitle:l.title || l.name || l.slug || l.id || '',
        stepId:step || '',
        stepLabel:runLabel,
        source:isRunView?'run':'brief',
        scope,
        entityId:entityId || null,
        entityName:ent?.displayName || cardName || '',
        status:entityId ? statusOfEntity(lastData,entityId,cardEl) : ''
      });
      return reader.navigateTo(projectId,{entityId:entityId ?? null,pageId:targetPage || activePageId || 'root'});
    };
    // No map, or nothing on it for this Run: the whole section stays out of the way.
    const show = on => { host.style.display = on ? '' : 'none'; host.classList.toggle('is-ready',Boolean(on)); };
    if (!host.children.length) show(false);
    function paintData(d,width) {
      const marked = picked || ['targetEntities','outOfScopeEntities','liveEntities','actualEntities','revertedEntities'].some(k=>d[k].length) || d.files.length;
      if (!d.pageId || !marked) { show(false); host.cmiHtml = ''; host.innerHTML = ''; return; }
      const html = impactHTML(d,step,scope,isRunView,{expandedGroups,allFiles});
      if (html && (host.cmiHtml!==html || host.cmiVersion!==d.mapVersionId || host.cmiWidth!==width)) {
        host.cmiVersion = d.mapVersionId;
        host.cmiWidth = width;
        host.innerHTML = html;
        host.cmiHtml = html;
        const ids = key=>d[key].map(e=>e.id);
        const box = host.querySelector('.cmi-diagram');
        if (d.activePageRender?.mode==='board') { if (!drawBoard(box,d,projectId,openOnMap)) show(false); }
        else if (d.activePageRender?.svg && reader.drawDiagram) drawStructure(box,d,openOnMap);
        else void reader.renderMiniMap(box,{
          projectId,versionId:d.mapVersionId,pageId:d.pageId,width,
          highlights:{targetIds:ids('targetEntities'),changedIds:ids('actualEntities'),outOfScopeIds:ids('outOfScopeEntities'),liveIds:ids('liveEntities')},
          onEntityClick:entityId=>openOnMap(entityId,d.pageId)
        }).then(drawn=>{ if (!drawn && box.isConnected) show(false); });
      }
      if (html && host.querySelector('.cmi-diagram')?.textContent!==linesT('Diagram unavailable')) show(true);
    }
    async function refresh() {
      clearTimeout(host.cmiTimer);
      const ticket = ++request;
      const width = lastWidth = measureWidth();
      const q = new URLSearchParams({line:l.slug || l.id,scope,width});
      if (isRunView) q.set('level','modules');
      if (step) q.set('step',step);
      if (pageId) q.set('pageId',pageId);
      if (typeof linesIsZh==='function' && linesIsZh()) q.set('lang','zh');
      try {
        const d = await api(root(projectId)+'/impact?'+q);
        if (!host.isConnected || ticket!==request || host.cmiKey!==signature) return;
        if (!d.eligible) { host.remove(); return; }
        lastData = d;
        activePageId = d.pageId || 'root';
        if (isRunView) {
          const badge = document.getElementById('lppImpactN');
          const touched = new Set([...(d.liveEntities || []),...(d.actualEntities || [])].map(e=>e.id)).size;
          if (badge) badge.textContent = touched ? String(touched) : '';
        }
        paintData(d,width);
      } catch { if (host.cmiKey===signature && !host.children.length) show(false); }
      if (l.running && ticket===request && host.cmiKey===signature && host.isConnected)
        host.cmiTimer = setTimeout(()=>{ if (host.isConnected && !host.closest('[hidden]')) void refresh(); else host.cmiPaused = true; },4000);
    }
    host.cmiRefresh = refresh;
    host.onclick = e=>{
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.more) {
        if (expandedGroups.has(b.dataset.more)) expandedGroups.delete(b.dataset.more);
        else expandedGroups.add(b.dataset.more);
        if (lastData) paintData(lastData,lastWidth || measureWidth());
        return;
      }
      if (b.hasAttribute('data-more-files')) {
        allFiles = !allFiles;
        if (lastData) paintData(lastData,lastWidth || measureWidth());
        return;
      }
      if (b.dataset.entity) return openOnMap(b.dataset.entity,b.dataset.page || activePageId);
      if (b.hasAttribute('data-current')) return openOnMap(null,activePageId || 'root');
      if (b.dataset.scope) { host.dataset.scope = scope = b.dataset.scope; pageId = ''; }
      else if (b.dataset.level) pageId = b.dataset.level;
      else return;
      picked = true;
      void refresh();
    };
    if (typeof ResizeObserver === 'function' && host.parentElement) {
      const ro = host.cmiRo = new ResizeObserver(() => {
        if (!host.isConnected) return ro.disconnect();
        if (host.closest?.('[hidden]')) return;
        if (Math.abs(measureWidth() - lastWidth) >= 24) void refresh();
      });
      ro.observe(host.parentElement);
    }
    void refresh();
  }
  function onMapUpdated(data) {
    const pid = data?.projectId;
    if (!pid || typeof document==='undefined' || typeof document.querySelectorAll!=='function') return;
    for (const host of document.querySelectorAll('.cmi-impact')) {
      if (host.cmiProjectId!==pid) continue;
      if (!host.isConnected || host.closest?.('[hidden]')) { host.cmiPaused = true; continue; }
      void host.cmiRefresh?.();
    }
  }
  // The Task's own Task map, a sub page of the Task.
  function liveLink(p,l) {
    if (!p?.id || !enabled(l)) return '';
    return `<a class="lp-brief-btn lp-live-map" href="#${esc(taskMapHash(p.id,l.slug || l.id))}" title="${t("Visual map of this Task's changes")}" style="text-decoration:none">${t('Task map')}</a>`;
  }
  // ---------- The Task's Task map: what this Task changed, and is changing, on the Architecture picture ----------
  // Read from the Task's recorded file changes: no agent is asked, and nothing is polled unless this page
  // is open on a running Task.
  const taskMapHash = (pid,slug,step) => [pid,'line',slug,'map',step].filter(Boolean).map(encodeURIComponent).join('/');
  const TASK_MAPS = new Map(), TM_FRESH_MS = 3500, TM_POLL_MS = 4000;
  const runWord = id => { const m = /^work-(\d+)$/i.exec(id || ''); return m ? linesT('Run {n}').replace('{n}',m[1]) : id; };
  const TM_STATES = [['liveEntities','live','Being modified'],['actualEntities','changed','Modified'],['outOfScopeEntities','outside','Out of scope'],
    ['targetEntities','target','Target'],['revertedEntities','reverted','Reverted']];
  function taskMapHTML(p,r) {
    const l = typeof lineById === 'function' ? lineById(p,r.line) : null;
    return `<div class="page tm-page" id="taskMap"><header class="tm-head">
        <a class="tm-back" href="#${esc([p.id,'line',r.line].map(encodeURIComponent).join('/'))}">← ${t('Back to Task')}</a>
        <h1>${raw(l?.title || r.line)}<small>${t('Task map')}</small></h1>
        <div class="tm-scopes" role="group" aria-label="${t('Runs')}"></div>
      </header><div class="tm-body"><p class="tm-wait">${t('Loading impact…')}</p></div></div>`;
  }
  function taskMapModules(d) {
    const seen = new Map();
    for (const [key,state,label] of TM_STATES) for (const e of d[key] || []) if (!seen.has(e.id)) seen.set(e.id,{...e,state,label});
    const held = d.activePageRender?.held || {};
    const nodeOf = id => Object.keys(held).find(h=>held[h].includes(id)) || id;
    const rows = [...seen.values()].map(e=>({...e,node:nodeOf(e.id),files:d.files.filter(f=>f.entityIds?.includes(e.id))}));
    const placed = new Set(rows.flatMap(e=>e.files));
    return {rows,other:d.files.filter(f=>!placed.has(f))};
  }
  function taskMapBodyHTML(d,st) {
    const multi = new Set(d.files.map(f=>f.rootId)).size>1;
    const fileRow = f => `<li class="is-${esc(f.status)}"><code data-no-i18n>${esc(multi?f.rootId+'/'+f.path:f.path)}</code>`+
      `${f.add!=null?`<small class="cm-diff" data-no-i18n><b>+${Number(f.add)}</b> <u>−${Number(f.del)}</u></small>`:''}${st.scope==='all' && f.runId?`<small>${esc(runWord(f.runId))}</small>`:''}</li>`;
    const {rows,other} = taskMapModules(d);
    const count = state => rows.filter(e=>e.state===state).length;
    const legend = TM_STATES.filter(([,state],i)=>i<2 || count(state)).map(([,state,label])=>
      `<span class="tm-leg is-${state}${count(state)?'':' is-zero'}"><i></i>${t(label)} <b data-no-i18n>${count(state)}</b></span>`).join('');
    const levels = d.levels.length>1 ? `<div class="tm-levels" role="group" aria-label="${t('Map page')}">${d.levels.map(v=>
      `<button type="button" data-level="${esc(v.pageId)}" aria-pressed="${d.pageId===v.pageId}">${raw(v.title)}</button>`).join('')}</div>` : '';
    const cards = rows.map(e=>`<section class="tm-mod is-${e.state}" data-node="${esc(e.node)}">
        <header><button type="button" class="tm-mod-name" data-pick="${esc(e.node)}"><i></i>${raw(trail(e.pagePath?.slice(1),e.displayName))}</button>
          <span class="tm-mod-state">${t(e.label)}</span>
          <button type="button" class="tm-mod-open" data-entity="${esc(e.id)}" data-page="${esc(e.pageId || d.pageId || 'root')}">${t('Open in Code map')}</button></header>
        ${e.files.length?`<ul class="tm-files">${e.files.map(fileRow).join('')}</ul>`:''}</section>`).join('');
    const rest = other.length ? `<details class="tm-other"><summary>${t('Files outside the mapped modules')} <b data-no-i18n>${other.length}</b></summary><ul class="tm-files">${other.map(fileRow).join('')}</ul></details>` : '';
    const drawn = Boolean(d.activePageRender?.svg);
    return `<div class="tm-bar"><div class="tm-legend">${legend}</div>${levels}</div>
      <div class="tm-cols"><section class="tm-pic" aria-label="${t('Architecture')}">
          ${drawn?`<div class="tm-tools"><div class="cm-view" role="group" aria-label="${t('Zoom')}"><button type="button" data-zoom="fit">${t('Fit')}</button><button type="button" data-zoom="out" aria-label="${t('Zoom out')}">−</button><output class="cm-zoom" data-no-i18n></output><button type="button" data-zoom="in" aria-label="${t('Zoom in')}">+</button></div>${reader.saveHTML?.() || ''}</div>
          <div class="cm-viewport tm-view" tabindex="0"></div>`:`<p class="tm-none">${t('Nothing on the Code map was changed here yet')}</p>`}
        </section>
        <aside class="tm-list" aria-label="${t('Modules')}">${cards || (drawn?'':'')}${rest}${!cards && !rest?`<p class="tm-none">${t('No files yet')}</p>`:''}</aside></div>`;
  }
  function mountTaskMap(p,r) {
    const host = document.getElementById('taskMap');
    if (!host) return;
    const l = (typeof lineById === 'function' && lineById(p,r.line)) || {id:r.line,slug:r.line,title:r.line};
    const slug = l.slug || l.id, key = p.id+'/'+slug;
    if (!TASK_MAPS.has(key)) TASK_MAPS.set(key,{scope:r.step || 'all',pageId:'',runs:[],data:null,at:0,sel:null,views:new Map(),request:0});
    const st = TASK_MAPS.get(key);
    clearTimeout(st.timer);
    st.timer = 0;
    const body = host.querySelector('.tm-body'), scopes = host.querySelector('.tm-scopes');
    const alive = () => host.isConnected && document.getElementById('taskMap') === host;
    // The Task as it is now: this page can open before the Task is known here, and stays open while its agents start and end.
    const now = () => { const q = typeof project === 'function' ? project() : null; return (typeof lineById === 'function' && lineById(q?.id===p.id ? q : p,r.line)) || l; };
    // Only a running Task is read again, every 4 s, and only while this page is on screen.
    function again() {
      clearTimeout(st.timer);
      st.timer = alive() && now().running ? setTimeout(()=>{
        st.timer = 0;
        if (!alive()) return;
        if (document.hidden) document.addEventListener('visibilitychange',()=>host.tmNews(),{once:true});
        else void refresh();
      },TM_POLL_MS) : 0;
    }
    host.tmNews = () => {
      if (!alive()) return;
      const l = now(), title = host.querySelector('h1 [data-no-i18n]');
      if (title && l.title && title.textContent!==l.title) title.textContent = l.title;
      if (Boolean(l.running)!==st.running || (l.running && !st.timer && !st.asking)) void refresh();
    };
    const openOnMap = (entityId,pageId) => {
      const e = taskMapModules(st.data).rows.find(x=>x.id===entityId);
      reader.setImpactOrigin?.(p.id,{lineId:l.id || slug,lineSlug:slug,lineTitle:l.title || slug,stepId:st.scope==='all'?'':st.scope,
        stepLabel:st.scope==='all'?'':runWord(st.scope),source:'brief',scope:st.scope==='all'?'cumulative':'run',entityId,entityName:e?.displayName || '',
        status:e ? {live:'editing',changed:'changed',outside:'outside',target:'target'}[e.state] || '' : ''});
      return reader.navigateTo(p.id,{entityId,pageId:pageId || 'root'});
    };
    function pick(node) {
      st.sel = st.sel === node ? null : node;
      for (const card of body.querySelectorAll('.tm-mod')) card.classList.toggle('is-dim',Boolean(st.sel) && card.dataset.node !== st.sel);
      for (const el of body.querySelectorAll('.tm-view [data-node-id]')) el.classList.toggle('cm-hit',Boolean(st.sel) && el.dataset.entityId === st.sel);
      if (st.sel) body.querySelector(`.tm-mod:not(.is-dim)`)?.scrollIntoView?.({block:'nearest',behavior:'smooth'});
    }
    function paintScopes() {
      const pill = (id,label) => `<button type="button" data-scope="${esc(id)}" aria-pressed="${st.scope===id}">${label}</button>`;
      scopes.innerHTML = st.runs.length>1 || st.scope!=='all' ? pill('all',t('All Runs'))+st.runs.map(id=>pill(id,esc(runWord(id)))).join('') : '';
    }
    function paint() {
      const d = st.data;
      paintScopes();
      if (!d) return;
      if (!d.eligible || !d.pageId) { body.innerHTML = `<p class="tm-none">${t(d.eligible ? 'Nothing on the Code map was changed here yet' : 'Impact unavailable')}</p>`; return; }
      body.innerHTML = taskMapBodyHTML(d,st);
      const view = body.querySelector('.tm-view'), render = d.activePageRender;
      if (view && render?.svg) {
        if (render.mode==='board') {
          st.pan = null;
          body.querySelector('.tm-tools .cm-view')?.setAttribute('hidden','');
          view.classList.add('cm-mini');
          view.innerHTML = render.svg;
          window.CodeMapBoard?.decorate?.(view.querySelector('svg'),{boxes:render.boxes,onSelect:id=>id && pick(id),onEnter:id=>id && pick(id)});
        } else {
          const lists = {targetIds:[],changedIds:[],outOfScopeIds:[],liveIds:[]}, listOf = {target:'targetIds',changed:'changedIds',outside:'outOfScopeIds',live:'liveIds'};
          for (const [id,state] of Object.entries(render.marks || {})) lists[listOf[state]]?.push(id);
          view.classList.add('cm-mini','cmi-structure');
          reader.drawDiagram(view,render,id=>pick(id),lists);
          const svg = view.querySelector('svg');
          if (svg && reader.panFrame) {
            const natural = {w:Number(render.width) || 420,h:Number(render.height) || 300};
            const viewKey = [st.scope,d.pageId,natural.w,natural.h].join('|');
            // Top of the picture when the page is not scrolled, so a live repaint keeps the same full height.
            const scroller = view.closest?.('#view');
            const top = Math.max(0,(view.getBoundingClientRect?.().top || 220)+(scroller?.scrollTop || 0));
            const tools = body.querySelector('.tm-tools'), kept = st.views.get(viewKey);
            // A picture that stood whole is fitted to the room there is now; one the person zoomed stays where it was.
            const pan = st.pan = reader.panFrame(view,svg,natural,{room:Math.max(360,(window.innerHeight || 800)-top-28),fill:true,fit:true,kept:kept?.whole ? null : kept,onChange:v=>{
              st.views.set(viewKey,{...v,whole:Math.abs(v.scale-(st.pan?.fitScale?.() ?? v.scale))<0.005});
              const out = tools?.querySelector('.cm-zoom');
              if (out) out.textContent = Math.round(v.scale*100)+'%';
            }});
            pan.zoom(pan.view.scale,'keep');
          }
        }
        if (st.sel) { const keep = st.sel; st.sel = null; pick(keep); }
      }
      if (typeof linesTranslateTree === 'function') linesTranslateTree(host);
    }
    async function refresh() {
      clearTimeout(st.timer);
      const ticket = ++st.request;
      Object.assign(st,{timer:0,asking:true,running:Boolean(now().running)});
      const width = Math.max(420,Math.round((body.clientWidth || 1000)*0.62));
      const q = new URLSearchParams({line:slug,scope:st.scope==='all'?'cumulative':'run',width,level:'modules'});
      if (st.scope!=='all') q.set('step',st.scope);
      if (st.pageId) q.set('pageId',st.pageId);
      if (typeof linesIsZh==='function' && linesIsZh()) q.set('lang','zh');
      try {
        const d = await api(root(p.id)+'/impact?'+q);
        if (ticket!==st.request) return;
        const text = JSON.stringify(d), same = text===st.text;
        st.text = text;
        st.data = d;
        st.at = Date.now();
        if (st.scope==='all' && d.files) st.runs = [...new Set(d.files.map(f=>f.runId).filter(Boolean))].sort((a,b)=>(parseInt(a.slice(5)) || 0)-(parseInt(b.slice(5)) || 0));
        if (alive() && !same) paint();
      } catch {
        if (alive() && ticket===st.request && !st.data) body.innerHTML = `<p class="tm-none">${t('Impact unavailable')}</p>`;
      }
      if (ticket!==st.request) return;
      st.asking = false;
      again();
    }
    host.onclick = e => {
      const b = e.target.closest('button');
      if (!b || !host.contains(b)) return;
      if (b.dataset.scope) {
        if (b.dataset.scope===st.scope) return;
        Object.assign(st,{scope:b.dataset.scope,pageId:'',sel:null,text:''});
        paintScopes();
        return void refresh();
      }
      if (b.dataset.level) { st.pageId = b.dataset.level; st.sel = null; st.text = ''; return void refresh(); }
      if (b.dataset.pick) return pick(b.dataset.pick);
      if (b.dataset.entity) return openOnMap(b.dataset.entity,b.dataset.page);
      if (b.dataset.zoom && st.pan) return b.dataset.zoom==='fit' ? st.pan.fit() : st.pan.step(b.dataset.zoom==='in' ? 1.25 : 0.8);
      if (b.dataset.cm==='save') {
        const svg = body.querySelector('.tm-view svg');
        if (svg) reader.savePicture?.(svg,[l.title || slug,st.scope==='all'?'':runWord(st.scope)].filter(Boolean).join(' - '),b.dataset.value);
      }
    };
    // Hiding the sidebar or resizing the window changes the room: the picture follows once it has settled.
    host.tmRo?.disconnect();
    if (typeof ResizeObserver === 'function') {
      let width = body.clientWidth, settled = 0;
      host.tmRo = new ResizeObserver(() => {
        clearTimeout(settled);
        settled = setTimeout(() => {
          if (!alive() || !st.pan || Math.abs(body.clientWidth-width) < 20) return;
          width = body.clientWidth;
          paint();
        },150);
      });
      host.tmRo.observe(body);
    }
    if (st.data) { st.text = st.text || JSON.stringify(st.data); paint(); }
    if (!st.data || Date.now()-st.at > TM_FRESH_MS) void refresh();
    else { st.running = Boolean(l.running); again(); }
  }
  // The app has news about the project: the open Task map follows a start, and reads once more after the end.
  const taskMapNews = () => document.getElementById('taskMap')?.tmNews?.();
  return {syncTaskTargets,mountPicker,mountImpact,onMapUpdated,enabled,slot,tabSlot,body,liveLink,taskMapHTML,mountTaskMap,taskMapNews};
})();
