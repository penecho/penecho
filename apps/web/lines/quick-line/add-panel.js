// The panel behind +.
// ---------- Calm Unified + Panel & Canvas on #start ----------
const QS_ADD_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
let qsAddAnims = [];
let qsAddAnimGen = 0;

function qsClearClosing(el) {
  if (!el) return;
  el.classList.remove('is-closing');
  el.style.left = '';
  el.style.top = '';
  el.style.width = '';
  el.style.willChange = '';
}
function qsCancelAddAnims(root = $('#qsRoot')) {
  qsAddAnimGen++;
  const list = qsAddAnims;
  qsAddAnims = [];
  for (const a of list) { try { a.cancel(); } catch {} }
  if (!root) return;
  root.classList.remove('is-add-animating');
  qsClearClosing($('#qsAddShell', root));
  qsClearClosing($('#qsHowShell', root));
  const hero = $('.qs-hero', root), form = $('.composer', root);
  if (hero) hero.style.willChange = '';
  if (form) form.style.willChange = '';
}
function qsTrackAnim(anim, onDone, { release = false } = {}) {
  if (!anim) return;
  qsAddAnims.push(anim);
  const gen = qsAddAnimGen;
  anim.onfinish = () => {
    const idx = qsAddAnims.indexOf(anim);
    if (idx >= 0) qsAddAnims.splice(idx, 1);
    if (gen === qsAddAnimGen && onDone) onDone();
    if (release) { try { anim.cancel(); } catch {} }
  };
  anim.oncancel = () => {
    const idx = qsAddAnims.indexOf(anim);
    if (idx >= 0) qsAddAnims.splice(idx, 1);
  };
  return anim;
}
function qsSyncAddShells(root = $('#qsRoot')) {
  if (!root) return;
  const open = Boolean(QS.addOpen);
  const addShell = $('#qsAddShell', root), howShell = $('#qsHowShell', root);
  if (addShell) {
    addShell.dataset.open = String(open);
    addShell.setAttribute('aria-hidden', String(!open));
    addShell.inert = !open;
  }
  if (howShell) {
    howShell.dataset.open = String(!open);
    howShell.setAttribute('aria-hidden', String(open));
    howShell.inert = open;
  }
  const plusBtn = $('.qs-plus-btn, .cmp-plus', root);
  if (plusBtn) {
    const tr = typeof linesT === 'function' ? linesT : v => v;
    plusBtn.setAttribute('aria-expanded', String(open));
    const lbl = tr(open ? 'Close' : 'Add');
    plusBtn.setAttribute('aria-label', lbl);
    plusBtn.title = lbl;
  }
}
function qsRefreshAddPanel(form = $('#qsRoot .composer'), { force = false, allowClosed = false } = {}) {
  const root = $('#qsRoot'), panel = root && $('#qsAdd', root);
  if (!panel || !form || typeof qsAddPanelHTML !== 'function') return;
  if (!QS.addOpen && !force && !allowClosed) return;
  const c = comp(form.dataset.comp);
  const html = qsAddPanelHTML(form, c, QS.addTab);
  if (force || panel.dataset.sig !== html) {
    const prevScroll = $('.qs-grid-scroll', panel)?.scrollTop || 0;
    panel.dataset.sig = html;
    panel.innerHTML = html;
    if (prevScroll) { const sc = $('.qs-grid-scroll', panel); if (sc) sc.scrollTop = prevScroll; }
    if (typeof linesTranslateTree === 'function' && typeof linesIsZh === 'function' && linesIsZh()) linesTranslateTree(panel);
  }
}
function qsWarmAddPanel(root = $('#qsRoot')) {
  if (!root || !root.isConnected) return;
  const form = $('.composer', root), panel = $('#qsAdd', root);
  if (!form || !panel || panel.dataset.sig || typeof qsAddPanelHTML !== 'function') return;
  qsRefreshAddPanel(form, { allowClosed:true });
  const imgs = $$('.qs-card-thumb img', panel).slice(0, 9);
  for (const img of imgs) img.decode?.().catch(() => {});
}
function qsPinFixed(el, rect) {
  if (!el || !rect || !(rect.width > 0 && rect.height > 0)) return false;
  el.classList.add('is-closing');
  el.style.left = `${rect.left}px`;
  el.style.top = `${rect.top}px`;
  el.style.width = `${rect.width}px`;
  return true;
}
function qsSetAddOpen(on, { tab = '', focus = false } = {}) {
  const root = $('#qsRoot'), form = root && $('.composer', root);
  const next = Boolean(on);
  const wasOpen = Boolean(QS.addOpen);
  if (next) {
    if (typeof closeMenu === 'function') closeMenu();
    qsCloseMore();
    if (typeof orchCloseSettings === 'function' && typeof ORCHSET !== 'undefined' && ORCHSET.open) orchCloseSettings();
    if (typeof CUSTOM_UI_TPLS !== 'undefined' && CUSTOM_UI_TPLS.error && typeof loadCustomUiTemplates === 'function') void loadCustomUiTemplates({ force:true });
    if (typeof CUSTOM_SLIDE_TPLS !== 'undefined' && CUSTOM_SLIDE_TPLS.error && typeof loadCustomSlideTemplates === 'function') void loadCustomSlideTemplates({ force:true });
    const c = form ? comp(form.dataset.comp) : null;
    if (tab && ((typeof makeOffered === 'function' && makeOffered(tab)) || qsKitTabOk(form, tab))) {
      if (wasOpen && QS.addTab !== tab && c?.panel !== 'meetcue') {
        qsSwitchAddTab(tab);
        if (focus) qsFocusInput($('.cmp-input', root));
        return;
      }
      QS.addTab = tab;
      if (c) c.panel = null;
    } else if (!tab && c?.flags?.make?.kind && typeof makeOffered === 'function' && makeOffered(c.flags.make.kind)) {
      QS.addTab = c.flags.make.kind;
    } else if (!tab) {
      const def = (typeof QS_MAKE_ORDER !== 'undefined' && QS_MAKE_ORDER[0]) || 'ui';
      if (typeof makeOffered !== 'function' || makeOffered(def)) QS.addTab = def;
      else if (qsKitTabOk(form, 'workflows')) QS.addTab = 'workflows';
    }
  } else if (form) {
    const c = comp(form.dataset.comp);
    if (c?.panel === 'meetcue') c.panel = null;
  }
  if (wasOpen === next) {
    if (next && form) qsRefreshAddPanel(form);
    qsSyncAddShells(root);
    if (focus) qsFocusInput($('.cmp-input', root));
    return;
  }
  const hero = root && $('.qs-hero', root);
  const addShell = root && $('#qsAddShell', root);
  const howShell = root && $('#qsHowShell', root);
  const reduced = typeof reducedMotion === 'function' ? reducedMotion() : false;
  const canAnim = Boolean(!reduced && root && form && addShell && typeof form.animate === 'function');
  // FIRST: capture current visual geometry before cancelling in-flight animations so rapid clicks reverse seamlessly.
  const beforeComp = canAnim ? form.getBoundingClientRect() : null;
  const beforeHow = canAnim && howShell && howShell.dataset.open === 'true' ? howShell.getBoundingClientRect() : null;
  const beforeAdd = canAnim && addShell && addShell.dataset.open === 'true' ? addShell.getBoundingClientRect() : null;
  qsCancelAddAnims(root);

  QS.addOpen = next;
  if (next && form) qsRefreshAddPanel(form);
  // Keep outgoing shell pinned in fixed coordinates before toggling data-open so it never drops scroll or affects #view height.
  const pinnedHow = canAnim && next && qsPinFixed(howShell, beforeHow);
  const pinnedAdd = canAnim && !next && qsPinFixed(addShell, beforeAdd);
  qsSyncAddShells(root);

  if (canAnim && beforeComp && beforeComp.height > 0) {
    // LAST: single layout read of the settled destination.
    const afterComp = form.getBoundingClientRect();
    const deltaY = beforeComp.top - afterComp.top;
    const gen = qsAddAnimGen;
    root.classList.add('is-add-animating');
    const cleanup = () => {
      if (gen !== qsAddAnimGen) return;
      root.classList.remove('is-add-animating');
      if (hero) hero.style.willChange = '';
      form.style.willChange = '';
      if (addShell) addShell.style.willChange = '';
      if (howShell) howShell.style.willChange = '';
    };
    if (next) {
      const dur = 320;
      if (Math.abs(deltaY) > 0.5) {
        if (hero) {
          hero.style.willChange = 'transform';
          qsTrackAnim(hero.animate([{ transform:`translateY(${deltaY}px)` }, { transform:'translateY(0px)' }], { duration:dur, easing:QS_ADD_EASE }));
        }
        form.style.willChange = 'transform';
        qsTrackAnim(form.animate([{ transform:`translateY(${deltaY}px)` }, { transform:'translateY(0px)' }], { duration:dur, easing:QS_ADD_EASE }), cleanup);
      }
      addShell.style.willChange = 'transform, opacity, clip-path';
      qsTrackAnim(addShell.animate([
        { transform:`translateY(${deltaY - 12}px)`, clipPath:'inset(0px 0px 88% 0px)' },
        { transform:'translateY(0px)', clipPath:'inset(0px 0px 0% 0px)' },
      ], { duration:dur, easing:QS_ADD_EASE }), cleanup);
      qsTrackAnim(addShell.animate([{ opacity:0 }, { opacity:1 }], { duration:170, easing:'ease-out' }));
      if (pinnedHow) {
        howShell.style.willChange = 'transform, opacity';
        qsTrackAnim(howShell.animate([
          { transform:'translateY(0px)', opacity:1 },
          { transform:'translateY(-8px)', opacity:0 },
        ], { duration:140, easing:'ease-out', fill:'forwards' }), () => qsClearClosing(howShell), { release:true });
      }
    } else {
      const dur = 250;
      if (Math.abs(deltaY) > 0.5) {
        if (hero) {
          hero.style.willChange = 'transform';
          qsTrackAnim(hero.animate([{ transform:`translateY(${deltaY}px)` }, { transform:'translateY(0px)' }], { duration:dur, easing:QS_ADD_EASE }));
        }
        form.style.willChange = 'transform';
        qsTrackAnim(form.animate([{ transform:`translateY(${deltaY}px)` }, { transform:'translateY(0px)' }], { duration:dur, easing:QS_ADD_EASE }), cleanup);
      }
      if (howShell) {
        howShell.style.willChange = 'transform, opacity';
        qsTrackAnim(howShell.animate([
          { transform:`translateY(${deltaY - 6}px)`, opacity:0, offset:0 },
          { transform:`translateY(${(deltaY - 6) * 0.55}px)`, opacity:0, offset:0.22 },
          { transform:'translateY(0px)', opacity:1, offset:1 },
        ], { duration:dur, easing:QS_ADD_EASE }), cleanup);
      }
      if (pinnedAdd) {
        addShell.style.willChange = 'transform, opacity, clip-path';
        const fadeOut = qsTrackAnim(addShell.animate([{ opacity:1 }, { opacity:0 }], { duration:170, easing:'ease-out', fill:'forwards' }));
        qsTrackAnim(addShell.animate([
          { transform:'translateY(0px)', clipPath:'inset(0px 0px 0% 0px)' },
          { transform:`translateY(${-deltaY - 10}px)`, clipPath:'inset(0px 0px 96% 0px)' },
        ], { duration:dur, easing:QS_ADD_EASE, fill:'forwards' }), () => {
          qsClearClosing(addShell);
          try { fadeOut?.cancel(); } catch {}
        }, { release:true });
      }
    }
  } else {
    qsClearClosing(howShell);
    qsClearClosing(addShell);
  }
  if (focus) qsFocusInput($('.cmp-input', root));
}
// Challengers and Skills have a tab each after the templates (skills.js).
const qsKitTabOk = (form, id) => typeof kitTabs === 'function' && kitTabs(form).includes(id);
function qsSwitchAddTab(catId) {
  const root = $('#qsRoot'), form = root && $('.composer', root), panel = root && $('#qsAdd', root);
  if (!form || !panel || typeof qsAddCatBodyHTML !== 'function' || typeof makeOffered !== 'function' || !(makeOffered(catId) || qsKitTabOk(form, catId))) return;
  const c = comp(form.dataset.comp);
  if (c.panel === 'meetcue') {
    c.panel = null;
    QS.addTab = catId;
    qsRefreshAddPanel(form, { force:true });
    return;
  }
  if (QS.addTab === catId) return;
  const body = $('#qsCatBody', panel);
  const hero = $('.qs-hero', root), addShell = $('#qsAddShell', root);
  const reduced = typeof reducedMotion === 'function' ? reducedMotion() : false;
  const canAnim = Boolean(!reduced && body && addShell && typeof form.animate === 'function');
  const beforeComp = canAnim ? form.getBoundingClientRect() : null;
  const beforeH = canAnim ? panel.getBoundingClientRect().height : 0;
  QS.addTab = catId;
  $$('.qs-tab', panel).forEach(t => t.setAttribute('aria-selected', String(t.dataset.tab === catId)));
  if (body) {
    body.setAttribute('aria-label', MAKES[catId]?.label || (typeof KIT !== 'undefined' && KIT[catId]?.many) || '');
    body.innerHTML = qsAddCatBodyHTML(form, c, catId);
    const grid = $('.qs-grid', body);
    if (grid && !reduced) grid.classList.add('is-tab-swap');
    delete panel.dataset.sig;
    if (canAnim && beforeComp && beforeComp.height > 0) {
      qsCancelAddAnims(root);
      const afterComp = form.getBoundingClientRect();
      const afterH = panel.getBoundingClientRect().height;
      const deltaY = beforeComp.top - afterComp.top;
      const dur = 240;
      if (Math.abs(deltaY) > 1) {
        const gen = qsAddAnimGen;
        root.classList.add('is-add-animating');
        const done = () => { if (gen === qsAddAnimGen) root.classList.remove('is-add-animating'); };
        if (hero) qsTrackAnim(hero.animate([{ transform:`translateY(${deltaY}px)` }, { transform:'translateY(0px)' }], { duration:dur, easing:QS_ADD_EASE }));
        qsTrackAnim(form.animate([{ transform:`translateY(${deltaY}px)` }, { transform:'translateY(0px)' }], { duration:dur, easing:QS_ADD_EASE }), done);
        if (afterH > beforeH + 2) {
          const clipPct = Math.min(72, Math.max(8, Math.round((1 - beforeH / afterH) * 100)));
          qsTrackAnim(addShell.animate([
            { transform:`translateY(${deltaY}px)`, clipPath:`inset(0px 0px ${clipPct}% 0px)` },
            { transform:'translateY(0px)', clipPath:'inset(0px 0px 0% 0px)' },
          ], { duration:dur, easing:QS_ADD_EASE }));
        } else {
          qsTrackAnim(addShell.animate([{ transform:`translateY(${deltaY}px)` }, { transform:'translateY(0px)' }], { duration:dur, easing:QS_ADD_EASE }));
        }
      }
    }
    if (typeof linesTranslateTree === 'function' && typeof linesIsZh === 'function' && linesIsZh()) linesTranslateTree(body);
  } else {
    qsRefreshAddPanel(form, { force:true });
  }
}
ACT['qs-plus'] = el => {
  const form = el?.closest?.('.composer') || $('#qsRoot .composer');
  if (!form || !$('#qsAdd')) {
    openMenu(el, typeof composerPlusMenuItems === 'function'
      ? composerPlusMenuItems(form, el, {
          attachFn:() => ACT['cmp-attach'](el),
          canvasFn:typeof can !== 'function' || can('canvas') ? () => setTimeout(() => ACT['qs-draw'](el, { attach:true }), 0) : null,
        })
      : [
          { label:'Add images or files', icon:'clip', fn:() => ACT['cmp-attach'](el) },
          ...(typeof can !== 'function' || can('canvas') ? [{ label:'Add new canvas', icon:'canvas', fn:() => setTimeout(() => ACT['qs-draw'](el, { attach:true }), 0) }] : []),
        ]);
    return;
  }
  if (typeof kitLoad === 'function') kitLoad();
  const phone = typeof matchMedia === 'function' && matchMedia('(max-width: 600px)').matches;
  const phoneTab = phone ? (qsKitTabOk(form, QS.addTab) ? QS.addTab : (typeof kitTabs === 'function' ? (kitTabs(form)[0] || '') : '')) : '';
  qsSetAddOpen(!QS.addOpen, { tab:phoneTab, focus:false });
};
ACT['qs-add-tab'] = el => qsSwitchAddTab(el.dataset.tab);
ACT['qs-add-attach'] = el => {
  const form = el?.closest?.('.qs-dock')?.querySelector?.('.composer') || $('#qsRoot .composer');
  qsSetAddOpen(false, { focus:false });
  const plus = form?.querySelector?.('.cmp-plus') || form;
  if (plus && typeof ACT['cmp-attach'] === 'function') ACT['cmp-attach'](plus);
};
ACT['qs-add-canvas'] = el => {
  const form = el?.closest?.('.qs-dock')?.querySelector?.('.composer') || $('#qsRoot .composer');
  qsSetAddOpen(false, { focus:false });
  const plus = form?.querySelector?.('.cmp-plus') || form;
  if (!plus) return;
  if (form?.dataset.on === 'quick-start') setTimeout(() => ACT['qs-draw'](plus, { attach:true }), 0);
  else if (typeof ACT['cmp-draw'] === 'function') setTimeout(() => ACT['cmp-draw'](plus), 0);
};
ACT['qs-add-meetcue'] = el => {
  const form = el?.closest?.('.qs-dock')?.querySelector?.('.composer') || $('#qsRoot .composer');
  if (!form) return;
  const c = comp(form.dataset.comp);
  c.panel = c.panel === 'meetcue' ? null : 'meetcue';
  qsRefreshAddPanel(form, { force:true });
  if (c.panel === 'meetcue' && typeof mcState === 'function' && typeof loadMeetcue === 'function' && (mcState() !== 'on' || !MC.meetings)) {
    loadMeetcue().then(() => { if (typeof redrawMeetcueBoxes === 'function') redrawMeetcueBoxes(); });
  }
};

async function qsResolveTargetState() {
  const chosenProj = qsSelectedProject();
  let targetId = '';
  if (chosenProj) {
    targetId = chosenProj.id;
  } else {
    const q = await ensureQuickLines();
    targetId = q?.id || 'quick-lines';
  }
  let targetState = S.data[targetId] || null;
  if (!targetState) {
    await loadState(targetId, { force:true }).catch(() => {});
    targetState = S.data[targetId] || null;
  }
  if (!targetState) {
    const summary = chosenProj || quickLines() || { id:targetId, name:'Quick Tasks' };
    targetState = { ...summary, id:targetId, files:summary.files || [], pictures:summary.pictures || [] };
  }
  return targetState;
}

async function qsOpenFileDrawing(form, file, from, beforeOpen = null) {
  if (!form || !file || typeof openDrawing !== 'function') return;
  const key = form.dataset.comp || QS_KEY, c = comp(key);
  let targetState = null;
  if (file.projectId && file.path) {
    targetState = S.data[file.projectId] || null;
    if (!targetState) {
      await loadState(file.projectId, { force:true }).catch(() => {});
      targetState = S.data[file.projectId] || null;
    }
  }
  if (!targetState) targetState = await qsResolveTargetState();
  c.project = targetState.id;
  return openDrawing(targetState, form, { file, from, beforeOpen });
}

ACT['qs-draw'] = async (el, { attach = false } = {}) => {
  const form = el?.closest?.('.composer') || $('#qsRoot .qs-composer');
  if (!form || typeof openDrawing !== 'function') return;
  const key = form.dataset.comp || QS_KEY, c = comp(key);
  try {
    const targetState = await qsResolveTargetState();
    // The inline Canvas button starts a new Line with the Canvas as its first node; + -> Add new canvas attaches to the box.
    const asLine = !attach;
    const place = asLine && qsSelectedProject() && typeof targetBody === 'function'
      ? targetBody(targetState, qsBranchTargetFor(targetState))
      : null;
    c.project = targetState.id;
    await openDrawing(targetState, form, { from:el, asLine, place });
  } catch (error) {
    toast(error.message);
  }
};

ACT['qs-clear-project'] = () => {
  QS.projectId = '';
  QS.explicitNone = true;
  QS.branchTarget = null;
  QS.pendingBranch = null;
  QS.pendingNone = false;
  QS.orchMode = 'start';
  QS.triedProject = '';
  qsClearProjectAuto();
  qsCloseMore();
  if (typeof orchCloseSettings === 'function' && typeof ORCHSET !== 'undefined' && ORCHSET.open) orchCloseSettings();
  comp(QS_KEY).project = quickLines()?.id || '';
  if (S.quickStart) {
    S.hashWrite = '#start';
    history.replaceState({ qsNoProject:true }, '', '#start');
  }
  refreshQuickStart();
  qsFocusInput();
};

ACT['qs-pick-project'] = (el, { enableOrchOnPick = false } = {}) => {
  if ($('#menu.qs-project-menu')) { closeMenu(); return; }
  const list = qsEligibleProjects(), currentId = QS.projectId;
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const pick = id => {
    const nextId = id || '';
    if (QS.projectId !== nextId) qsClearProjectAuto();
    QS.projectId = nextId;
    QS.explicitNone = !QS.projectId;
    QS.branchTarget = null;
    QS.pendingBranch = null;
    QS.pendingNone = false;
    QS.orchMode = 'start';
    QS.triedProject = '';
    // A normal pick restores the remembered toggle. A pick made from the muted toggle turns it on for good.
    if (QS.projectId) QS.orchOn = enableOrchOnPick ? true : qsReadOrchSaved();
    if (enableOrchOnPick && QS.projectId) qsWriteOrchSaved(true);
    if (typeof orchCloseSettings === 'function') orchCloseSettings();
    delete comp(QS_KEY).flags?.orchProject;
    comp(QS_KEY).project = QS.projectId || quickLines()?.id || '';
    if (S.quickStart) {
      const nextHash = quickStartHashFor();
      S.hashWrite = nextHash;
      history.replaceState(QS.explicitNone ? { qsNoProject:true } : null, '', nextHash);
    }
    closeMenu();
    qsCloseMore();
    refreshQuickStart();
    qsFocusInput();
    if (!qsHasDraft(comp(QS_KEY)) && typeof orchHandOver === 'function') void orchHandOver();
  };
  const renderRows = () => {
    if (!list.length) return `<p class="qs-menu-empty">${esc(tr('No projects yet'))}</p>`;
    return list.map(p => {
      const on = p.id === currentId;
      const sub = p.code || p.docsPath ? (typeof shortPath === 'function' ? shortPath(p.code || p.docsPath) : (p.code || p.docsPath)) : '';
      return `<button type="button" role="menuitemradio" aria-checked="${on}" class="${on ? 'on' : ''}${sub ? ' has-note' : ''}" data-pick-proj="${esc(p.id)}">${glyph(p, 18)}<span>${esc(p.name)}${sub ? `<small>${esc(sub)}</small>` : ''}</span>${on ? ic('check', 15) : ''}</button>`;
    }).join('');
  };
  closeMenu();
  const m = document.createElement('div');
  m.className = 'menu qs-project-menu'; m.id = 'menu'; m.setAttribute('role', 'menu');
  const noneOn = !currentId;
  m.innerHTML = `<div class="menu-head">${esc(tr('Where to start'))}</div>
    <button type="button" role="menuitemradio" aria-checked="${noneOn}" class="${noneOn ? 'on' : ''} has-note" data-pick-proj="">${ic('spark', 15)}<span>${esc(tr('No project'))}<small>${esc(tr('Quick Tasks · Stored locally without a project'))}</small></span>${noneOn ? ic('check', 15) : ''}</button>
    <hr>
    <div class="qs-proj-list">${renderRows()}</div>
    <hr>
    <button type="button" role="menuitem" data-new-proj="1">${ic('plus', 15)}<span>${esc(tr('New project…'))}</span></button>`;
  document.body.append(m);
  placeMenu(m, el, 'right');
  menuAnchor = el; menuAlign = 'right'; menuResolveAnchor = null;
  m.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.newProj) { closeMenu(); ACT['new-project'](); return; }
    if ('pickProj' in b.dataset) pick(b.dataset.pickProj);
  });
  m.addEventListener('keydown', e => {
    const buttons = $$('button', m), i = buttons.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); buttons[(i + 1) % buttons.length]?.focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); buttons[(i - 1 + buttons.length) % buttons.length]?.focus(); }
    if (e.key === 'Escape') { e.stopPropagation(); closeMenu(); el.focus(); }
  });
  ($('button.on', m) || $('button', m))?.focus();
  setTimeout(() => document.addEventListener('pointerdown', menuOutside), 0);
};
