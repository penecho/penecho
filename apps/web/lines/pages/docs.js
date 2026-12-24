// The Docs tab.
// ---------- Docs (PE-1619) ----------
// The person's knowledge for a project: MEMORY.md, the agent rule files, docs/ and runbooks/, and what each agent Read.
// The counts come from /docs when the page opens and are reused for a few seconds; nothing here polls.
// The docs the server lists (project-docs.js isDocPath): docs/ two folders deep, runbooks/ one.
const DOCS_TTL = 15000, DOC_AT = /^(?:docs\/(?:[^/.][^/]*\/)?|runbooks\/)[^/]+\.md$/i;
const docsInfoOf = p => (p ? S.docsInfo?.[p.id] : null);
const docsRaw = p => Boolean(p && S.docsRaw?.[p.id]);
const docsWindow = () => S.docsWin === 7 ? 7 : 30;
const docsCount = (row, win = docsWindow()) => Math.max(0, Number(win === 7 ? row?.d7 : row?.d30) || 0);
const docsNum = n => Number(n || 0).toLocaleString();
const docsReadBy = who => typeof linesIsZh === 'function' && linesIsZh() ? `由 ${who} 读取` : `Read by ${who}`;
const docsSelected = (p, r = S.route) => r?.view === 'memory' ? 'MEMORY.md' : String(r?.doc || 'MEMORY.md');
// A bare "6×" means nothing at first sight, so the count says what it counts as soon as it is pointed at (desk.js node tip).
const docsCountWords = (n, line) => n ? `Agents ${line ? 'used this line' : 'read this'} in ${docsNum(n)} Run${n === 1 ? '' : 's'}` : `No agent ${line ? 'used this line' : 'read this'}`;
const docsCountPill = (n, { line = false, big = false } = {}) => {
  const words = docsCountWords(n, line), when = `Last ${docsWindow()} days`;
  return `<span class="docs-count${n ? '' : ' is-zero'}${big ? ' docs-count-big' : ''}" role="img" aria-label="${esc(`${words}. ${when}`)}" data-tip="${esc(words)}" data-tip-meta="${esc(when)}">${docsNum(n)}×</span>`;
};
function loadDocs(p, { force = false } = {}) {
  if (!p) return Promise.resolve(null);
  const had = docsInfoOf(p);
  if (!force && (S.docsLoading === p.id || (had && Date.now() - had.at < DOCS_TTL))) return Promise.resolve(had);
  S.docsLoading = p.id;
  return api(`${pathFor(p.id)}/docs`).then(info => {
    (S.docsInfo ||= {})[p.id] = { ...info, at:Date.now(), failed:false };
    if (project()?.id === p.id && S.route.view === 'docs') refreshDocsPage(p, { initial: $('#readerHost')?.dataset.fallback === '1' });
    return S.docsInfo[p.id];
  }).catch(error => {
    // A server without the route keeps its old Memory page; a short network hiccup keeps what the page already shows.
    (S.docsInfo ||= {})[p.id] = had?.docs ? { ...had, at:Date.now(), stale:true } : { ...(had || {}), at:Date.now(), failed:true, error };
    if (project()?.id === p.id && S.route.view === 'docs' && !had?.docs) render();
    return S.docsInfo[p.id];
  }).finally(() => { if (S.docsLoading === p.id) S.docsLoading = ''; });
}
// A rule file lives in the code folder, not the docs folder. It is read once when picked and shown read-only.
function loadRuleDoc(p, name) {
  const key = docKey(p.id, name);
  if (S.docs[key]?.rule || S.ruleLoading?.[key] || S.ruleFailed?.[key]) return;
  (S.ruleLoading ||= {})[key] = true;
  api(`${pathFor(p.id)}/memory/read?file=${encodeURIComponent(name)}`).then(({ name:shown, md }) => {
    const file = shown || name;
    S.docs[key] = { id:file, path:file, kind:'rule', md:String(md ?? ''), hash:'', mtime:0, title:file, rule:true, generated:false, memory:false };
    if (project()?.id === p.id && S.route.view === 'docs' && docsSelected(p) === file) refreshDocsStage(p);
  }).catch(() => {
    (S.ruleFailed ||= {})[key] = true;
    if (project()?.id === p.id && S.route.view === 'docs' && docsSelected(p) === name) refreshDocsStage(p);
  }).finally(() => { delete S.ruleLoading[key]; });
}
function bindDocsReaders(p) {
  for (const el of $$('#readerHost .reader')) {
    const doc = docById(el.dataset.doc, p);
    if (!doc) continue;
    Reader.bind(el, doc, p, () => {});
    el._md = doc.md;
  }
}
function deferMemoryLists(p) {
  if (!p) return;
  const pid = p.id;
  const run = () => {
    if (project()?.id === pid && S.route?.view === 'docs') loadMemoryLists(project() || p);
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => setTimeout(run, 0));
  else setTimeout(run, 0);
}
function docsHTML(p, r) {
  loadDocs(p);
  deferMemoryLists(p);
  const info = docsInfoOf(p);
  // A server not restarted yet has no /docs route: its Memory page still opens, with no counts.
  if (info?.failed && !info.docs) return memoryHTML(p);
  const path = docsSelected(p, r), loading = !info;
  return `<div class="page docs-page">
    <div id="docsStrip">${docsStripHTML(p, info)}</div>
    <div class="docs-body">
      <aside class="docs-side" id="docsSide" aria-label="Project documents">${loading ? '<p class="docs-side-loading">Opening…</p>' : docsSideHTML(p, info)}</aside>
      <section class="docs-stage">
        <div class="reader-host" id="readerHost" data-path="${esc(path)}" data-fallback="${loading ? 1 : 0}">${docsReaderHTML(p, info, path)}</div>
        ${docsDockHTML(p, path)}
      </section>
    </div>
  </div>`;
}
function docsStripHTML(p, info) {
  if (!info) return '<div class="docs-strip is-loading"><span class="docs-side-loading">Opening Docs…</span></div>';
  const prompt = info.prompt || {}, most = Number(prompt.most) || 3000;
  const ruleChip = rule => {
    const who = (rule.agents || []).map(a => agentInfo(a).name).join(', ');
    return `<button type="button" class="docs-chip" data-act="open-docs-doc" data-doc="${esc(rule.name)}" title="${esc(who ? docsReadBy(who) : 'Agent rule file')}">${ic('doc', 13)}<span>${esc(rule.name)}</span>${who ? `<small>${esc(who)}</small>` : ''}</button>`;
  };
  const pinnedChip = doc => `<button type="button" class="docs-chip" data-act="open-docs-doc" data-doc="${esc(doc.path)}" title="${esc(doc.path)}">${ic('pin', 13)}<span>${esc(doc.path)}</span><small>${docsNum(doc.tokens)} tokens</small></button>`;
  const chips = [
    ...(info.rules || []).map(ruleChip),
    ...(prompt.instructions ? [`<button type="button" class="docs-chip" data-act="edit-prompt" title="Edit the project's own instructions">${ic('note', 13)}<span>Project instructions</span><small>${docsNum(prompt.instructions)} tokens</small></button>`] : []),
    ...(prompt.docs || []).map(pinnedChip),
  ];
  const named = prompt.named || [];
  return `<div class="docs-strip">
    <div class="docs-strip-row">
      <span class="docs-strip-k">In every prompt</span>
      <div class="docs-chips">${chips.join('') || '<span class="docs-empty">Nothing yet.</span>'}</div>
      <span class="docs-meter${named.length ? ' is-over' : ''}" title="Pinned docs, estimated tokens">${docsNum(prompt.tokens)} / ${docsNum(most)} tokens</span>
    </div>
    ${named.length ? `<p class="docs-warn">Over ${docsNum(most)} tokens: agents are told to read ${named.map(d => `<button type="button" data-act="open-docs-doc" data-doc="${esc(d.path)}">${esc(d.path)}</button>`).join(', ')} before they start.</p>` : ''}
    <p class="docs-note">${ic('search', 13)}Agents search docs/ and runbooks/ and open a doc when a task needs it.</p>
  </div>`;
}
function docsSideHTML(p, info) {
  if (!info) return '<p class="docs-side-loading">Opening…</p>';
  const win = docsWindow(), selected = docsSelected(p), openAgents = Boolean(S.docsAgentsOpen?.[p.id]);
  const row = ({ path, icon, title, sub = '', badge = '', count = null, act = 'open-docs-doc', extra = '' }) => `<button type="button" class="docs-row${selected === path && S.route.view === 'docs' ? ' on' : ''}" data-act="${act}" data-doc="${esc(path)}"${extra} title="${esc(path)}">
    ${ic(icon, 15)}<span class="docs-row-main"><span class="docs-row-title"><span>${esc(title)}</span></span>${sub ? `<span class="docs-row-sub">${esc(sub)}</span>` : ''}</span>
    <span class="docs-row-end">${badge}${count == null ? '' : count}</span>
  </button>`;
  const mem = info.memory;
  const memRow = `<button type="button" class="docs-row${selected === 'MEMORY.md' && S.route.view === 'docs' ? ' on' : ''}" data-act="open-docs-doc" data-doc="MEMORY.md" title="MEMORY.md">
    ${ic('memory', 15)}<span class="docs-row-main"><span class="docs-row-title"><span>MEMORY.md</span></span><span class="docs-row-sub">${mem ? `${docsNum(mem.lines.length)} / ${docsNum(mem.max)} lines` : 'Read-only'}</span></span>
    <span class="docs-row-end">${docsCountPill(docsCount(mem))}</span>
  </button>`;
  const ruleRows = (info.rules || []).map(rule => {
    const who = (rule.agents || []).map(a => agentInfo(a).name).join(', ');
    return row({ path:rule.name, icon:'doc', title:rule.name, sub:who ? docsReadBy(who) : 'Rule file' });
  });
  const docs = info.docs || [];
  const docRows = docs.map(doc => row({ path:doc.path, icon:'doc', title:doc.title || doc.name, sub:doc.path, badge:doc.inPrompt ? `<span class="docs-pin" role="img" aria-label="In every prompt" title="In every prompt">${ic('pin', 13)}</span>` : '', count:docsCountPill(docsCount(doc)) }));
  const lists = S.memLists?.[p.id], agents = (lists?.agents || []).filter(a => a.rows?.length), notes = agents.reduce((n, a) => n + a.rows.length, 0);
  // The agents write these for themselves, in their own folders: the heading says so, since PenEcho only shows them.
  const agentRows = openAgents ? '<p class="docs-agents-note">Each agent writes and manages these itself. PenEcho only shows them.</p>' + agents.map(a => `<div class="docs-agent"><div class="docs-agent-h">${av(a.agent, 20)}<span>${esc(agentInfo(a.agent).name)}</span></div>${a.rows.map(r => `<button type="button" class="docs-row is-sub" data-act="open-agent-note" data-agent="${esc(a.agent)}" data-id="${esc(r.id)}" title="${esc(r.name)}"><span class="docs-row-main"><span class="docs-row-title"><span>${esc(r.name)}</span></span>${r.about ? `<span class="docs-row-sub">${esc(r.about)}</span>` : ''}</span></button>`).join('')}</div>`).join('') : '';
  return `<div class="docs-side-head"><button type="button" class="btn sm primary" data-act="docs-new">${ic('plus', 14)}New doc</button><div class="seg docs-window" role="tablist" aria-label="Count agent uses over">${[7, 30].map(n => `<button type="button" role="tab" data-act="docs-window" data-win="${n}" aria-selected="${win === n}">${n} days</button>`).join('')}</div></div>
  <div class="docs-list">
    <section class="docs-group"><div class="docs-group-h"><span>Memory & rules</span></div><div class="docs-rows">${memRow}${ruleRows.join('')}</div></section>
    <section class="docs-group"><div class="docs-group-h"><span>Project docs</span>${docs.length ? `<small>${docsNum(docs.length)}</small>` : ''}</div><div class="docs-rows">${docRows.join('') || '<p class="docs-empty">No project docs yet.</p>'}</div></section>
    ${notes ? `<section class="docs-group docs-agents-group"><button type="button" class="docs-agents-head" data-act="docs-agents-toggle" aria-expanded="${openAgents}">${ic(openAgents ? 'down' : 'right', 14)}<span>Agents’ own memories</span><small>${docsNum(notes)}</small></button>${agentRows}</section>` : ''}
  </div>`;
}
function docsReaderHTML(p, info, path) {
  if (path === 'MEMORY.md') {
    if (!info?.memory) return `<div class="reader">${readerLoadingBar('memory', 'MEMORY.md')}<div class="reader-panes"><div class="rd-pane"><p class="reader-loading">No MEMORY.md yet.</p></div></div></div>`;
    if (docsRaw(p)) {
      const doc = docById('MEMORY.md', p);
      if (doc) return Reader.html(doc, p, { back:{ label:'Lines', act:'docs-memory-lines' } });
      loadDoc(p, 'MEMORY.md').then(() => { if (project()?.id === p.id && S.route.view === 'docs') refreshDocsStage(p); }).catch(error => toast(error.message));
      return `<div class="reader">${readerLoadingBar('memory', 'MEMORY.md')}<div class="reader-panes"><div class="rd-pane"><p class="reader-loading">Opening…</p></div></div></div>`;
    }
    return docsMemoryHTML(p, info);
  }
  const rule = (info?.rules || []).some(r => r.name === path) || /^(?:AGENTS|CLAUDE|GEMINI)\.md$/.test(path);
  if (rule) {
    const doc = docById(path, p);
    if (doc?.rule) return Reader.html(doc, p);
    if (S.ruleFailed?.[docKey(p.id, path)]) return `<div class="reader">${readerLoadingBar('doc', path)}<div class="reader-panes"><div class="rd-pane"><p class="reader-loading">This rule file cannot be read here.</p></div></div></div>`;
    loadRuleDoc(p, path);
    return `<div class="reader">${readerLoadingBar('doc', path)}<div class="reader-panes"><div class="rd-pane"><p class="reader-loading">Opening…</p></div></div></div>`;
  }
  return readerHost(p, path);
}
const readerLoadingBar = (icon, path) => `<div class="reader-bar"><div class="reader-path">${ic(icon, 17)}<span>${esc(path)}</span></div></div>`;
function docsMemoryHTML(p, info) {
  const mem = info.memory, win = docsWindow(), lines = mem.lines || [], reads = docsCount(mem);
  const unused = lines.filter(l => l.unused).length;
  const sections = ['Decisions', 'Facts'].filter(s => lines.some(l => l.section === s));
  const line = l => `<div class="docs-line${l.unused ? ' is-unused' : ''}">
    <span class="docs-tag">${esc(l.tag)}</span>
    <span class="docs-line-main">${inlineMd(l.text, p)}</span>
    ${docsCountPill(docsCount(l), { line:true })}
    ${l.unused ? `<span class="docs-unused" title="${esc(l.since ? `No Run used this line since ${l.since}` : 'No Run used this line lately')}">Unused</span>` : ''}
    <button type="button" class="docs-keep${l.kept ? ' on' : ''}" data-act="docs-keep" data-key="${esc(l.key)}" aria-pressed="${l.kept}">${ic(l.kept ? 'check' : 'box', 14)}<span>Keep</span></button>
    <button type="button" class="icon-btn docs-del" data-act="docs-forget" data-tag="${esc(l.tag)}" data-text="${esc(l.text)}" aria-label="Delete ${esc(l.tag)}" title="Delete">${ic('trash', 15)}</button>
  </div>`;
  return `<div class="reader docs-mem-reader">
    <div class="reader-bar">
      <div class="reader-path">${ic('memory', 17)}<span>MEMORY.md</span><span class="docs-cap">${docsNum(lines.length)} / ${docsNum(mem.max)}</span></div>
      <div class="reader-tools">
        ${docsCountPill(reads, { big:true })}
        <button type="button" class="ghost" data-act="memory-recover" title="Recover an earlier version" aria-label="Recover an earlier version">${ic('undo', 15)}<span>Recover</span></button>
        <button type="button" class="ghost" data-act="docs-memory-raw">${ic('code', 15)}<span>Raw Markdown</span></button>
      </div>
    </div>
    <div class="reader-panes"><div class="rd-pane docs-mem-scroll">
      ${unused ? '<p class="docs-mem-note">Unused lines are the first to replace when the file is full.</p>' : ''}
      ${sections.map(s => `<section class="docs-mem-sec"><h2>${esc(s)}</h2>${lines.filter(l => l.section === s).map(line).join('')}</section>`).join('') || '<p class="docs-empty">No lines yet.</p>'}
    </div></div>
  </div>`;
}
function docsDockHTML(p, path) {
  if (path === 'MEMORY.md') return `<div class="dock-wrap doc-dock docs-dock">${composerHTML('mem-' + p.id, { placeholder:'Add what every agent here should know', on:'doc' })}</div>`;
  // Enter adds your words to the doc as they are; Ask an agent has one change it.
  if (DOC_AT.test(path)) {
    const name = path.split('/').pop();
    const send = `<span class="docs-send"><button type="button" class="btn docs-ask" data-act="docs-ask-agent" title="Ask an agent to change ${esc(name)} (${MOD_ENTER})">${ic('spark', 14)}<span>Ask an agent</span></button><button type="submit" class="send-btn has-word" title="Add to ${esc(name)} as it is (Enter)"><span>Add note</span><kbd class="cmp-key"><b>↵</b></kbd></button></span>`;
    return `<div class="dock-wrap doc-dock docs-dock">${composerHTML('docs-' + path, { placeholder:`Add a note to ${name}, or ask an agent to change it`, on:'docs', send })}</div>`;
  }
  return '';
}
function refreshDocsSide(p) {
  const info = docsInfoOf(p), side = $('#docsSide');
  if (!info || !side || project()?.id !== p.id || S.route.view !== 'docs') return;
  const previous = document.activeElement?.closest?.('[data-act]');
  const focus = previous ? { act:previous.dataset.act, win:previous.dataset.win || '', path:previous.dataset.doc || '' } : null;
  const list = $('.docs-list', side), top = list?.scrollTop || 0;
  side.innerHTML = docsSideHTML(p, info);
  if (list) $('.docs-list', side).scrollTop = top;
  if (focus) {
    const next = focus.act === 'docs-window' ? $(`[data-act="docs-window"][data-win="${CSS.escape(focus.win)}"]`, side)
      : focus.act === 'docs-agents-toggle' ? $('[data-act="docs-agents-toggle"]', side)
      : focus.act === 'open-docs-doc' ? $(`[data-act="open-docs-doc"][data-doc="${CSS.escape(focus.path)}"]`, side) : null;
    next?.focus({ preventScroll:true });
  }
}
function refreshDocsStage(p) {
  const host = $('#readerHost'), info = docsInfoOf(p);
  if (!host || project()?.id !== p.id || S.route.view !== 'docs') return;
  const path = docsSelected(p);
  host.dataset.path = path; host.dataset.fallback = '0';
  host.innerHTML = docsReaderHTML(p, info, path);
  bindDocsReaders(p);
}
function refreshDocsPage(p, { initial = false } = {}) {
  const info = docsInfoOf(p);
  if (!info || (info.failed && !info.docs)) return;
  const strip = $('#docsStrip');
  if (strip) strip.innerHTML = docsStripHTML(p, info);
  refreshDocsSide(p);
  const host = $('#readerHost'), path = docsSelected(p);
  if (!host) return;
  if (initial || host.dataset.fallback === '1' || (path === 'MEMORY.md' && !docsRaw(p))) {
    const top = $('.docs-mem-scroll', host)?.scrollTop || 0;
    host.dataset.path = path; host.dataset.fallback = '0';
    host.innerHTML = docsReaderHTML(p, info, path);
    if (top) { const scroll = $('.docs-mem-scroll', host); if (scroll) scroll.scrollTop = top; }
    bindDocsReaders(p);
  } else {
    void refreshReaders();
  }
}
ACT['open-docs-doc'] = el => {
  const p = project(), path = String(el?.dataset?.doc || 'MEMORY.md');
  if (!p) return;
  if (path === 'MEMORY.md') (S.docsRaw ||= {})[p.id] = false;
  const info = docsInfoOf(p);
  if (info?.failed && !info.docs && path !== 'MEMORY.md') { go({ view:'doc', doc:path }, { from:el }); return; }
  if (S.route.view === 'docs' && docsSelected(p) === path) { if (path === 'MEMORY.md') refreshDocsStage(p); return; }
  go({ view:'docs', doc:path }, { from:el });
};
ACT['docs-window'] = el => {
  S.docsWin = Number(el?.dataset?.win) === 7 ? 7 : 30;
  const p = project(); if (p) refreshDocsPage(p);
};
ACT['docs-agents-toggle'] = () => {
  const p = project(); if (!p) return;
  (S.docsAgentsOpen ||= {})[p.id] = !S.docsAgentsOpen[p.id];
  refreshDocsSide(p);
};
ACT['docs-memory-raw'] = () => {
  const p = project(); if (!p) return;
  (S.docsRaw ||= {})[p.id] = true;
  refreshDocsStage(p);
};
ACT['docs-memory-lines'] = () => {
  const p = project(); if (!p) return;
  (S.docsRaw ||= {})[p.id] = false;
  refreshDocsStage(p);
};
ACT['docs-keep'] = async el => {
  const p = project(), info = docsInfoOf(p), key = el?.dataset?.key;
  if (!p || !info?.memory || !key) return;
  const on = el.getAttribute('aria-pressed') !== 'true';
  el.disabled = true;
  try {
    const { keep } = await api(`${pathFor(p.id)}/docs/keep`, { method:'POST', body:{ key, on } });
    const line = info.memory.lines.find(l => l.key === key);
    if (line) { line.kept = keep.includes(key); if (line.kept) line.unused = false; }
    await loadDocs(p, { force:true });
    refreshDocsPage(p);
  } catch (error) { toast(error.message); el.disabled = false; }
};
// One question before anything is deleted from the Docs page.
function docsConfirm({ title, words = '', note = '', yes = 'Delete', anchor, run }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'line-command-dialog node-delete-dialog';
  dialog.setAttribute('aria-labelledby', 'docsConfirmTitle');
  dialog.innerHTML = `<form><h2 id="docsConfirmTitle">${esc(title)}</h2>${words ? `<p class="node-delete-words">${esc(words.length > 200 ? `${words.slice(0, 199)}…` : words)}</p>` : ''}${note ? `<p>${esc(note)}</p>` : ''}<p class="command-error" role="alert" hidden></p><footer><button type="button" class="btn" data-cancel>Cancel</button><button type="submit" class="btn danger">${esc(yes)}</button></footer></form>`;
  document.body.append(dialog);
  dialog.addEventListener('close', () => { dialog.remove(); if (anchor?.isConnected) anchor.focus(); });
  $('[data-cancel]', dialog).onclick = () => dialog.close();
  $('form', dialog).onsubmit = async e => {
    e.preventDefault();
    const submit = $('button[type="submit"]', dialog); submit.disabled = true;
    try { await run(); dialog.close(); }
    catch (error) { const message = $('.command-error', dialog); message.hidden = false; message.textContent = error.message; submit.disabled = false; }
  };
  dialog.showModal();
  $('[data-cancel]', dialog).focus();
}
ACT['docs-forget'] = el => {
  const p = project(), text = el?.dataset?.text || '';
  if (!p || !text) return;
  docsConfirm({ title:`Delete ${el.dataset.tag || 'this line'} from MEMORY.md?`, words:text, note:'Agents stop seeing it. Recover in Raw Markdown brings it back.', anchor:el, run:async () => {
    await api(`${pathFor(p.id)}/docs/forget`, { method:'POST', body:{ text } });
    delete S.docs[docKey(p.id, 'MEMORY.md')];
    await loadDocs(p, { force:true });
    refreshDocsPage(p);
  } });
};
// A project doc goes to Deleted for a week; Undo puts it back where it was.
ACT['docs-delete'] = el => {
  const p = project(), path = el?.dataset?.doc || '';
  if (!p || !DOC_AT.test(path)) return;
  const name = path.split('/').pop();
  docsConfirm({ title:`Delete ${name}?`, note:'Agents stop seeing it. Deleted keeps it for 7 days.', anchor:el, run:async () => {
    const { removed } = await api(`${pathFor(p.id)}/docs/delete`, { method:'POST', body:{ path } });
    delete S.docs[docKey(p.id, path)];
    await loadDocs(p, { force:true });
    if (project()?.id === p.id && S.route.view === 'docs' && docsSelected(p) === path) go({ view:'docs' }, { replace:true });
    else if (project()?.id === p.id && S.route.view === 'docs') refreshDocsPage(p);
    toast(`${name} deleted`, removed ? { label:'Undo', fn:async () => {
      try {
        await api(`${pathFor(p.id)}/files/restore`, { method:'POST', body:{ removed } });
        await loadDocs(p, { force:true });
        if (project()?.id === p.id && S.route.view === 'docs') go({ view:'docs', doc:path });
      } catch (error) { toast(error.message); }
    } } : null);
  } });
};
ACT['docs-pin'] = async el => {
  const p = project(), path = el?.dataset?.doc;
  if (!p || !path) return;
  const on = el.getAttribute('aria-pressed') !== 'true';
  el.disabled = true;
  try {
    const { prompt } = await api(`${pathFor(p.id)}/docs/prompt`, { method:'POST', body:{ path, on } });
    const info = docsInfoOf(p);
    if (info) for (const doc of info.docs || []) if (doc.path === path) doc.inPrompt = prompt.includes(path);
    $$(`[data-act="docs-pin"][data-doc="${CSS.escape(path)}"]`).forEach(button => button.setAttribute('aria-pressed', String(prompt.includes(path))));
    await loadDocs(p, { force:true });
  } catch (error) { toast(error.message); }
  // The same button turns it off again, so it is never left disabled, whichever way the call went.
  finally { el.disabled = false; }
};
ACT['docs-new'] = el => {
  const p = project(); if (!p) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'line-command-dialog';
  dialog.setAttribute('aria-labelledby', 'docsNewTitle');
  dialog.innerHTML = `<form><h2 id="docsNewTitle">New doc</h2><label for="docsNewTitleInput">Title</label><input id="docsNewTitleInput" name="title" maxlength="120" required autocomplete="off" placeholder="Deploy to production"><p class="command-error" role="alert" hidden></p><footer><button type="button" class="btn" data-cancel>Cancel</button><button type="button" class="btn" data-agent>${ic('spark', 14)}Ask an agent</button><button type="submit" class="btn primary">Create</button></footer></form>`;
  document.body.append(dialog);
  dialog.addEventListener('close', () => { dialog.remove(); if (el?.isConnected) el.focus(); });
  $('[data-cancel]', dialog).onclick = () => dialog.close();
  // An agent writes it instead: a new Line asking for this doc, with Project doc chosen, kept as a draft to run from there.
  $('[data-agent]', dialog).onclick = () => {
    const input = $('input', dialog), title = input.value.trim();
    if (!title) { input.focus(); return; }
    dialog.close();
    docsAskLine(p, { text:title, make:{ kind:'doc', sub:'auto' } }).catch(error => toast(error.message));
  };
  $('form', dialog).onsubmit = async event => {
    event.preventDefault();
    const input = $('input', dialog), submit = $('button[type="submit"]', dialog), title = input.value.trim();
    if (!title) { input.focus(); return; }
    submit.disabled = true;
    try {
      const made = await api(`${pathFor(p.id)}/docs/new`, { method:'POST', body:{ title } });
      await loadState(p.id, { force:true });
      await loadDoc(p, made.path, { force:true });
      await loadDocs(p, { force:true });
      dialog.close();
      S.freshDoc = made.path;
      go({ view:'docs', doc:made.path });
    } catch (error) {
      const message = $('.command-error', dialog);
      message.hidden = false; message.textContent = error.message; submit.disabled = false;
    }
  };
  dialog.showModal();
  $('input', dialog).select();
};
// The box under a project doc: Add note puts your words in the file as they are, under "Added by you"; Ask an agent makes a Line with the change as a draft to run.
SEND.docs = async payload => {
  const p = project(), path = docsSelected(p);
  if (!p || !DOC_AT.test(path) || (!String(payload?.text || '').trim() && !payload?.files?.length)) return;
  await SEND.doc({ text:String(payload.text || ''), files:payload.files || [] });
  loadDocs(p, { force:true }).catch(() => {});
};
// Ask an agent from a doc: the new Line holds the ask as a draft (Not sent), so the agent starts only when you press Run there.
async function docsAskLine(p, { text, files = [], make = null, flags = null }) {
  const words = String(text || '').trim();
  if (!words && !files.length) return;
  const attachments = files.length ? await uploadFiles(p, files) : [];
  const wf = String(flags?.workflow || '').trim();
  const wfBody = typeof flags?.workflows === 'boolean' ? { workflows:flags.workflows, workflow:flags.workflows ? wf : '' } : (wf ? { workflows:true, workflow:wf } : {});
  const saved = await api(`${pathFor(p.id)}/unsent`, { method:'POST', body:{ text:words, attachments, topic:'new', ...(make ? { make } : {}), ...wfBody } });
  if (!saved?.slug) throw new Error('The Task could not be created.');
  await loadState(p.id, { force:true });
  go({ view:'line', line:saved.slug });
}
ACT['docs-ask-agent'] = el => { const form = el.closest('form.composer'); if (form) sendComposer(form, 'docs-agent'); };
SEND['docs-agent'] = async payload => {
  const p = project(), path = docsSelected(p), asked = String(payload?.text || '').trim();
  if (!p || !DOC_AT.test(path) || (!asked && !payload?.files?.length)) return;
  await docsAskLine(p, { text:[`Update ${path}.`, asked].filter(Boolean).join('\n\n'), files:payload.files || [], make:{ kind:'doc', sub:'auto' }, flags:payload.flags });
};
