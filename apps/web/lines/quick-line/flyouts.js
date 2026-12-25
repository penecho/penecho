// Branch, code folder and more settings.
// ---------- Additional settings: branch icon trigger, side-by-side Branch / Code folder flyouts ----------
function qsPageRect(el) {
  if (typeof pageRect === 'function') return pageRect(el);
  const r = el?.getBoundingClientRect?.();
  return r ? { left:r.left, top:r.top, right:r.right, bottom:r.bottom, width:r.width, height:r.height } : null;
}
function qsPageViewport() {
  if (typeof pageViewport === 'function') return pageViewport();
  return { width:typeof innerWidth === 'number' ? innerWidth : 1280, height:typeof innerHeight === 'number' ? innerHeight : 800 };
}
const qsClamp = (v, a, b) => Math.min(b, Math.max(a, v));
const qsTranslate = el => { if (el && typeof linesTranslateTree === 'function' && typeof linesIsZh === 'function' && linesIsZh()) linesTranslateTree(el); };

function qsCloseFlyout() {
  QSMore.fly?.remove();
  QSMore.fly = null;
  QSMore.kind = '';
}
function qsCloseMore() {
  qsCloseFlyout();
  QSMore.el?.remove();
  QSMore.el = null;
  QSMore.anchor?.setAttribute('aria-expanded', 'false');
  $('#qsRoot [data-act="qs-more"]')?.setAttribute('aria-expanded', 'false');
  $('#qsRoot [data-act="qs-pill"]')?.setAttribute('aria-expanded', 'false');
  QSMore.anchor = null;
  ++QSMore.generation;
}
function qsPlaceMorePop(pop, anchor) {
  const r = qsPageRect(anchor); if (!r) return;
  const vp = qsPageViewport(), pw = pop.offsetWidth || 264, ph = pop.offsetHeight || 170;
  const left = qsClamp(r.right - pw, 8, Math.max(8, vp.width - pw - 8));
  let top = r.bottom + 8;
  if (top + ph > vp.height - 8 && r.top - 8 > vp.height - r.bottom - 8) top = r.top - ph - 8;
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(Math.max(8, Math.min(top, vp.height - ph - 8)))}px`;
}
function qsPlaceFlyout(fly, pop) {
  const pr = qsPageRect(pop); if (!pr) return;
  const vp = qsPageViewport(), fw = fly.offsetWidth || 288, fh = fly.offsetHeight || 300;
  let left = pr.right + 8;
  if (left + fw > vp.width - 8) left = Math.max(8, pr.left - fw - 8);
  let top = pr.bottom - fh;
  if (top < 8) top = Math.min(pr.top, Math.max(8, vp.height - fh - 10));
  fly.style.left = `${Math.round(left)}px`;
  fly.style.top = `${Math.round(top)}px`;
}

function qsMoreRowsHTML(state) {
  const target = qsBranchTargetFor(state), fp = qsFolderProject(state, target), many = qsCodeFolders(state);
  const git = fp?.git === true;
  const here = git ? (typeof folderBranch === 'function' ? folderBranch(fp) : (fp?.here || fp?.trunk || '')) : '';
  const selectedBranch = target?.off || !git ? '' : (target?.new || target?.branch || '');
  const branchVal = target?.off || !git ? 'Off main' : (selectedBranch || here);
  const worktreeOn = Boolean(target?.new);
  return `<div class="qs-pop-head">Additional settings</div>
    ${many ? `<button type="button" class="qs-pop-row${QSMore.kind === 'folder' ? ' is-open' : ''}" data-pop="folder" aria-haspopup="menu">${ic('code', 15)}<span>Code folder</span><span class="qs-pop-val"><span>${esc(fp?.folderName || '')}</span>${ic('right', 13)}</span></button><hr class="qs-pop-sep">` : ''}
    ${git ? `<button type="button" class="qs-pop-row" data-pop="worktree">${ic('worktree', 15)}<span>New worktree</span><span class="qs-switch" role="switch" aria-checked="${worktreeOn}" aria-label="New worktree"></span></button>` : ''}
    <button type="button" class="qs-pop-row${QSMore.kind === 'branch' ? ' is-open' : ''}" data-pop="branch" aria-haspopup="menu">${ic(target?.off || !git ? 'note' : 'branch', 15)}<span>Branch</span><span class="qs-pop-val"><span>${esc(branchVal)}</span>${ic('right', 13)}</span></button>`;
}

function qsMorePaint() {
  if (!QSMore.el) return;
  const state = qsProjectState();
  if (!state || !qsProjectHasGit(state)) { qsCloseMore(); return; }
  // A refresh redraws the branch icon or pill; the popover follows the live one.
  if (!QSMore.anchor?.isConnected) QSMore.anchor = $('#qsRoot [data-act="qs-more"]');
  QSMore.el.innerHTML = qsMoreRowsHTML(state);
  qsTranslate(QSMore.el);
  if (QSMore.anchor) { QSMore.anchor.setAttribute('aria-expanded', 'true'); qsPlaceMorePop(QSMore.el, QSMore.anchor); }
}

function qsSetBranchTarget(target) {
  QS.branchTarget = target;
  refreshQuickStart();
  qsFocusInput();
}

function qsToggleWorktree() {
  const state = qsProjectState(); if (!state) return;
  const target = qsBranchTargetFor(state), fp = qsFolderProject(state, target);
  if (!fp || fp.git !== true) return;
  const folder = qsCodeFolders(state) && fp.folder ? { folder:fp.folder } : {};
  if (!target?.new) {
    const base = target?.branch || (typeof folderBranch === 'function' ? folderBranch(fp) : (fp.here || fp.trunk));
    QS.branchTarget = { new:base, ...folder };
  } else {
    const base = target.new;
    const here = typeof folderBranch === 'function' ? folderBranch(fp) : (fp.here || fp.trunk);
    QS.branchTarget = base === here ? { main:true, ...folder } : { branch:base, ...folder };
  }
  refreshQuickStart();
  qsMorePaint();
}

function qsPickBranch(name, { off = false } = {}) {
  const state = qsProjectState(); if (!state) return;
  const target = qsBranchTargetFor(state), fp = qsFolderProject(state, target);
  if (off) {
    QS.branchTarget = { off:true };
  } else {
    const folder = qsCodeFolders(state) && fp?.folder ? { folder:fp.folder } : {};
    const here = typeof folderBranch === 'function' ? folderBranch(fp) : (fp?.here || fp?.trunk || '');
    const base = name === '__here__' ? here : name;
    QS.branchTarget = target?.new ? { new:base, ...folder } : name === '__here__' ? { main:true, ...folder } : { branch:name, ...folder };
  }
  qsCloseMore();
  refreshQuickStart();
  qsFocusInput();
}

function qsPickFolder(path) {
  const state = qsProjectState(), prev = state ? qsBranchTargetFor(state) : null;
  const nextFp = state ? qsFolderProject(state, { folder:path }) : null;
  const nextHere = nextFp && nextFp.git === true ? (typeof folderBranch === 'function' ? folderBranch(nextFp) : (nextFp.here || nextFp.trunk || '')) : '';
  QS.branchTarget = prev?.new && nextHere ? { new:nextHere, folder:path } : { main:true, folder:path };
  qsCloseFlyout();
  refreshQuickStart();
  qsMorePaint();
  if (QSMore.anchor) QSMore.anchor.setAttribute('aria-expanded', 'true');
}

function qsBranchFlyoutOpen(pop) {
  qsCloseFlyout();
  const state = qsProjectState(); if (!state) return;
  const target = qsBranchTargetFor(state), fp = qsFolderProject(state, target);
  if (!fp) return;
  const git = fp.git === true;
  const many = qsCodeFolders(state);
  const here = git ? (typeof folderBranch === 'function' ? folderBranch(fp) : (fp.here || fp.trunk)) : '';
  const at = many && fp.folder ? `?folder=${encodeURIComponent(fp.folder)}` : '';
  QSMore.kind = 'branch';
  const fly = document.createElement('div');
  fly.className = 'qs-flyout';
  fly.setAttribute('role', 'menu');
  fly.setAttribute('aria-label', 'Branches');
  const search = many && fp.folderName ? `Search ${fp.folderName}…` : 'Find a branch';
  const offOn = Boolean(target?.off || !git);
  fly.innerHTML = `<div class="qs-fly-search">${ic('search', 14)}<input type="text" aria-label="${esc(search)}" placeholder="${esc(search)}" autocomplete="off"></div><div class="qs-fly-sec">Branches</div><div class="qs-fly-list"><p class="qs-fly-empty">${git ? 'Loading branches…' : 'No Git in this folder'}</p></div><hr class="qs-pop-sep"><button type="button" class="qs-fly-item${offOn ? ' on' : ''}" data-pick-off="1">${ic('note', 15)}<span class="qs-fly-text"><span class="qs-fly-name">Off main</span><span class="qs-fly-sub">No Git · notes, plans, drawings</span></span><span class="qs-fly-right">${offOn ? ic('check', 14) : ''}</span></button>`;
  document.body.append(fly);
  QSMore.fly = fly;
  qsTranslate(fly);
  qsPlaceFlyout(fly, pop);

  const listedPromise = git && typeof api === 'function'
    ? Promise.race([api(`${pathFor(fp.id)}/branches${at}`).then(r => r.branches || []).catch(() => []), new Promise(resolve => setTimeout(() => resolve([]), 1200))])
    : Promise.resolve([]);
  const generation = QSMore.generation;
  listedPromise.then(listed => {
    if (QSMore.fly !== fly || !fly.isConnected || generation !== QSMore.generation) return;
    const trunkRow = git && here !== fp.trunk ? [fp.trunk] : [];
    const onMap = git ? [...new Set([...trunkRow, ...(fp.lines || []).filter(l => l.branch && l.branch !== fp.trunk && l.branch !== here && !fp.branches?.[l.branch]?.merged).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).map(l => l.branch)])] : [];
    const others = listed.filter(b => !onMap.includes(b.name) && b.name !== here);
    const row = (name, meta, sub = '', on = false) => `<button type="button" class="qs-fly-item${on ? ' on' : ''}" data-pick-branch="${esc(name)}">${ic('branch', 15)}<span class="qs-fly-text"><span class="qs-fly-name">${esc(name)}</span>${sub ? `<span class="qs-fly-sub">${esc(sub)}</span>` : ''}</span><span class="qs-fly-right">${meta ? `<span>${esc(meta)}</span>` : ''}${on ? ic('check', 14) : ''}</span></button>`;
    const selectedBranch = target?.off || !git ? '' : (target?.new || target?.branch || '');
    const hereOn = !target?.off && (!selectedBranch || selectedBranch === here);
    const rows = q => {
      const hit = name => !q || name.toLowerCase().includes(q);
      let html = '';
      if (git && hit(here)) {
        html += `<button type="button" class="qs-fly-item${hereOn ? ' on' : ''}" data-pick-branch="__here__">${ic('branch', 15)}<span class="qs-fly-text"><span class="qs-fly-name">${esc(here)}</span><span class="qs-fly-sub">In your folder</span></span><span class="qs-fly-right">${hereOn ? ic('check', 14) : ''}</span></button>`;
      }
      html += onMap.filter(name => name !== here && hit(name)).map(name => row(name, name === fp.trunk ? 'trunk' : '', '', !target?.off && selectedBranch === name)).join('');
      html += others.filter(b => hit(b.name)).map(b => row(b.name, typeof ageWords === 'function' ? ageWords(b.at) : '', '', !target?.off && selectedBranch === b.name)).join('');
      return html || `<p class="qs-fly-empty">${git ? 'No branch by that name' : 'No Git in this folder'}</p>`;
    };
    const list = $('.qs-fly-list', fly), input = $('.qs-fly-search input', fly);
    if (list) list.innerHTML = rows('');
    if (input) {
      input.addEventListener('input', () => {
        if (list) list.innerHTML = rows(input.value.trim().toLowerCase());
        qsPlaceFlyout(fly, pop);
      });
      input.addEventListener('keydown', e => {
        if (e.key === 'Escape') { e.stopPropagation(); qsCloseMore(); $('#qsRoot [data-act="qs-more"]')?.focus(); }
        if (e.key === 'Enter') { e.preventDefault(); $('.qs-fly-list .qs-fly-item', fly)?.click(); }
      });
      if (!HOSTED) input.focus();
    }
    qsTranslate(fly);
    qsPlaceFlyout(fly, pop);
  });

  fly.addEventListener('click', e => {
    if (e.target.closest?.('[data-pick-off]')) { qsPickBranch('', { off:true }); return; }
    const b = e.target.closest?.('[data-pick-branch]');
    if (b) qsPickBranch(b.dataset.pickBranch);
  });
}

function qsFolderFlyoutOpen(pop) {
  qsCloseFlyout();
  const state = qsProjectState(); if (!state) return;
  const many = qsCodeFolders(state); if (!many) return;
  const target = qsBranchTargetFor(state), fp = qsFolderProject(state, target);
  QSMore.kind = 'folder';
  const fly = document.createElement('div');
  fly.className = 'qs-flyout';
  fly.style.width = '252px';
  fly.setAttribute('role', 'menu');
  fly.setAttribute('aria-label', 'Code folder');
  fly.innerHTML = `<div class="qs-fly-sec">Code folder</div>${many.map(f => `<button type="button" class="qs-fly-item${f.path === fp?.folder ? ' on' : ''}" data-pick-folder="${esc(f.path)}">${ic('code', 15)}<span class="qs-fly-text"><span class="qs-fly-name">${esc(f.name)}</span><span class="qs-fly-sub">${esc(f.path)}</span></span><span class="qs-fly-right">${f.path === fp?.folder ? ic('check', 14) : ''}</span></button>`).join('')}`;
  document.body.append(fly);
  QSMore.fly = fly;
  qsTranslate(fly);
  qsPlaceFlyout(fly, pop);
  fly.addEventListener('click', e => {
    const b = e.target.closest?.('[data-pick-folder]');
    if (b) qsPickFolder(b.dataset.pickFolder);
  });
}

function qsMoreOpen(anchor, initial = '') {
  if (QSMore.el && (!initial || QSMore.kind === initial)) { qsCloseMore(); return; }
  const proj = qsSelectedProject(), state = qsProjectState();
  if (!proj || !state || !qsProjectHasGit(state)) return;
  qsCloseMore();
  if (typeof closeMenu === 'function') closeMenu();
  if (typeof orchCloseSettings === 'function' && typeof ORCHSET !== 'undefined' && ORCHSET.open) orchCloseSettings();
  const pop = document.createElement('div');
  pop.className = 'qs-more-pop';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', 'Additional settings');
  pop.innerHTML = qsMoreRowsHTML(state);
  document.body.append(pop);
  QSMore.el = pop; QSMore.anchor = anchor;
  anchor.setAttribute('aria-expanded', 'true');
  qsTranslate(pop);
  qsPlaceMorePop(pop, anchor);
  pop.addEventListener('click', e => {
    const row = e.target.closest?.('[data-pop]');
    if (!row) return;
    const kind = row.dataset.pop;
    if (kind === 'worktree') { qsToggleWorktree(); if (QSMore.anchor) QSMore.anchor.setAttribute('aria-expanded', 'true'); return; }
    if (kind === 'branch') {
      if (QSMore.kind === 'branch') { qsCloseFlyout(); qsMorePaint(); }
      else { qsBranchFlyoutOpen(pop); qsMorePaint(); if (QSMore.anchor) QSMore.anchor.setAttribute('aria-expanded', 'true'); }
      return;
    }
    if (kind === 'folder') {
      if (QSMore.kind === 'folder') { qsCloseFlyout(); qsMorePaint(); }
      else { qsFolderFlyoutOpen(pop); qsMorePaint(); if (QSMore.anchor) QSMore.anchor.setAttribute('aria-expanded', 'true'); }
    }
  });
  if (initial === 'branch') { qsBranchFlyoutOpen(pop); qsMorePaint(); }
  if (initial === 'folder') { qsFolderFlyoutOpen(pop); qsMorePaint(); }
}

ACT['qs-more'] = el => qsMoreOpen(el, '');
ACT['qs-pill'] = el => {
  const more = $('#qsRoot [data-act="qs-more"]');
  qsMoreOpen(more || el, '');
};

function qsSetOrchMode(wantOn, el) {
  const proj = qsSelectedProject();
  if (wantOn && !proj) {
    ACT['qs-pick-project']($('#qsProjectSlot [data-act="qs-pick-project"]') || el, { enableOrchOnPick:true });
    toast('Pick a project to start as Orchestrator');
    return;
  }
  if (!proj) { qsFocusInput(); return; }
  const next = Boolean(wantOn);
  if (QS.orchOn === next) { qsWriteOrchSaved(next); qsFocusInput(); return; }
  QS.orchOn = next;
  qsWriteOrchSaved(QS.orchOn);
  if (!QS.orchOn) {
    qsCloseMore();
    if (typeof orchCloseSettings === 'function' && typeof ORCHSET !== 'undefined' && ORCHSET.open) orchCloseSettings();
  }
  refreshQuickStart();
  qsFocusInput();
}

ACT['qs-mode-orch'] = el => qsSetOrchMode(true, el);
ACT['qs-mode-direct'] = el => qsSetOrchMode(false, el);
ACT['qs-toggle-orch'] = el => qsSetOrchMode(!qsIsOrch(), el);

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('pointerdown', e => {
    if (QSMore.el) {
      if (!QSMore.el.contains(e.target) && !QSMore.fly?.contains(e.target) && !e.target.closest?.('[data-act="qs-more"], [data-act="qs-pill"]')) {
        qsCloseMore();
      }
    }
    if (QS.addOpen && $('#qsRoot') && ($('#lightbox')?.hidden !== false) && !$('#menu') && !document.querySelector('dialog[open]')) {
      if (!e.target.closest?.('.qs-composer, .qs-dock > .composer, .qs-add, .qs-hero, #lightbox, #menu, #toast')) {
        qsSetAddOpen(false, { focus:false });
      }
    }
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (QSMore.el || QSMore.fly) {
      e.preventDefault();
      qsCloseMore();
      $('#qsRoot [data-act="qs-more"]')?.focus();
      return;
    }
    if (QS.addOpen && $('#qsRoot') && ($('#lightbox')?.hidden !== false) && !$('#menu') && !document.querySelector('dialog[open]')) {
      e.preventDefault();
      qsSetAddOpen(false, { focus:true });
    }
  });
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('resize', qsCloseMore);
    window.addEventListener('penecho:page-scale-change', qsCloseMore);
    window.addEventListener('hashchange', qsCloseMore);
    window.addEventListener('storage', e => {
      if (e.key === QS_ORCH_KEY) {
        QS.orchOn = qsReadOrchSaved();
        if (S.quickStart || S.route?.view === 'newline') refreshQuickStart();
      }
    });
  }
}

ACT['qs-send-mode'] = el => {
  if ($('#menu.qs-mode-menu')) { closeMenu(); return; }
  const modKey = qsModEnterLabel();
  if (qsIsOrch()) {
    const choose = mode => {
      QS.orchMode = mode;
      refreshQuickStart();
      qsFocusInput();
    };
    const later = QS.orchMode === 'later';
    openMenu(el, [
      { label:'Start', icon:'play', note:'Start immediately & open the new Task', on:!later, key:later ? modKey : 'Enter', fn:() => choose('start') },
      { label:'Add for later', icon:'plus', note:'Save deferred task & open the new Task', on:later, key:later ? 'Enter' : modKey, fn:() => choose('later') },
    ], { align:'right', className:'qs-mode-menu' });
    return;
  }
  const c = comp(QS_KEY), asNote = qsIsNoteMode(c);
  const choose = note => {
    if (note) c.flags.prefer = 'note';
    else delete c.flags.prefer;
    refreshQuickStart();
    if (typeof scheduleComposerSuggestions === 'function') scheduleComposerSuggestions($('#qsRoot .composer'), { immediate:true });
    qsFocusInput();
  };
  openMenu(el, [
    { label:'Send to AI', icon:'play', note:'Start an agent on a new Task', on:!asNote, key:asNote ? modKey : 'Enter', fn:() => choose(false) },
    { label:'Save as note', icon:'note', note:'Keep on a new Task without AI', on:asNote, key:asNote ? 'Enter' : modKey, fn:() => choose(true) },
  ], { align:'right', className:'qs-mode-menu' });
};

async function qsPrepareFilesForTarget(targetId, files) {
  const out = [];
  for (const f of files) {
    if (f.path && f.projectId && f.projectId !== targetId && !f.blob && f.url && typeof fetch === 'function') {
      const res = await fetch(f.url);
      if (!res.ok) throw new Error(`Could not copy ${f.name || 'attachment'} to the selected project.`);
      const blob = await res.blob();
      out.push({ ...f, path:'', source:'', projectId:'', blob, name:f.source ? 'drawing.png' : (f.name || 'attachment') });
    } else {
      out.push(f);
    }
  }
  return out;
}

const qsRequestId = () => {
  if (typeof orchRequestId === 'function') return orchRequestId();
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
  }
  return Array.from({ length:16 }, () => Math.floor(Math.random() * 256).toString(16).padStart(2, '0')).join('');
};

function qsResetAfterSubmit() {
  QS.branchTarget = null;
  QS.orchMode = 'start';
  QS.addOpen = false;
  QS.addTab = 'ui';
  qsResetAutoState({ clearPa:true });
  qsCloseMore();
  if (typeof orchCloseSettings === 'function' && typeof ORCHSET !== 'undefined' && ORCHSET.open) orchCloseSettings();
}

function qsFallbackPlace(target, projectSummary = null) {
  const place = target?.off ? { offMain:true } : target?.branch ? { branch:target.branch } : target?.new ? { newFrom:target.new } : {};
  const folder = !target?.off
    ? (target?.folder || (projectSummary && typeof homeFolder === 'function' ? homeFolder(projectSummary) : ''))
    : '';
  return folder ? { ...place, folder } : place;
}

function qsEnsureProjectState(targetId, summary) {
  if (S.data[targetId]) return S.data[targetId];
  const base = summary || (typeof summaryOf === 'function' ? summaryOf(targetId) : null)
    || (S.projects || []).find(p => p.id === targetId)
    || { id:targetId, name:targetId === 'quick-lines' ? 'Quick Tasks' : targetId };
  const provisional = {
    ...base,
    id:targetId,
    lines:[], landed:[], backlog:[], branches:{},
    notes:[], pictures:[], files:[], artifacts:[],
    knowledge:[], areas:[], areaDetails:{},
    partial:'light', everyLine:false, openLines:[], parts:[], rev:'',
    provisional:true,
  };
  S.data[targetId] = provisional;
  return provisional;
}

function qsPreloadImages(targetId, attachments) {
  if (typeof Image !== 'function' || typeof assetUrl !== 'function') return;
  for (const f of attachments) {
    if (String(f.type || '').startsWith('image/') && f.path) {
      try { const pre = new Image(); pre.src = assetUrl({ id:targetId }, f.path); } catch {}
    }
  }
}

function qsGoalText(text, files, make) {
  if (text) return text;
  if (make && files.length && typeof makeWords === 'function') return `Create ${makeWords(make)} from the attached material.`;
  const allImages = files.length > 0 && files.every(f => String(f.type || '').startsWith('image/') || /\.(png|jpe?g|gif|webp|svg)$/i.test(f.name || ''));
  return allImages ? 'See the picture.' : 'See the attached material.';
}

const qsParseSlashWorkflow = rawText => {
  if (typeof parseSlashWorkflow === 'function') return parseSlashWorkflow(rawText);
  const trimmed = String(rawText ?? '').trim();
  const m = trimmed.match(/^\/goal(?:[\s\u00a0]+([\s\S]*))?$/i);
  return m ? { matched:true, workflow:'goal-loop', text:String(m[1] || '').trim() } : { matched:false, workflow:'', text:trimmed };
};
