// The project's first page: what needs the person, and its topics.
// The desk: Token savings, Topics, what needs you, and the lines.
// It is worked out from what is in the folder, so a project has no type to choose.

// ---------- What the folder holds decides what the home shows ----------
// A project whose lines are all archived or deleted is empty again: it starts over on the empty project page, not on a list of nothing,
// whatever those lines left in the folder. A folder of notes or Canvases that never had a line keeps its own page.
const hadLines = p => p.landed.length > 0 || (p.deleted?.lines.length || 0) > 0;
function homeShape(p) {
  if (!hasContent(p) || (!p.lines.length && hadLines(p))) return 'empty';
  if (p.code || allLines(p).length) return 'map';
  return p.pictures.some(c => c.hasPicture) ? 'canvas' : 'notes';
}
// A project with lines shows them; a folder of notes, Canvases or files with no line shows what is in it.
const showsMap = p => Boolean(p.lines.length || p.landed.length);
const composerWords = p => ({
  map:'Start a new task. Type / for quick starts.',
  canvas:'Start a new task. Type / for quick starts.',
  notes:'Write a note. Type / to ask an agent.',
}[homeShape(p)] || 'Start a new task');

const isGrillStop = l => lineState(l) === 'wait' && currentStation(l).kind === 'grill';
// What Reply answers, in the agent's words.
const replyWords = l => { const cur = currentStation(l); return isGrillStop(l) ? questionIn(l.result?.text) || plainOut(cur.out || cur.why) : askedYou(l); };
// The box on that Topic's page is where you answer.
ACT['need-reply'] = el => {
  const p = project(), l = lineById(p, el.dataset.line);
  if (l) rememberReply(p, l, replyWords(l));
  const wantedStep = el.dataset.step || '';
  const canChooseLocal = Boolean(l && !l.closed && !l.archived && !l.elsewhere && !(typeof HOSTED !== 'undefined' && HOSTED?.read));
  const waitStep = (wantedStep && typeof stationById === 'function' && l ? stationById(l, wantedStep) : null)
    || l?.stations?.find(s => isWork(s) && ((s.asking?.kind === 'tool' && s.asking.answerable && s.asking.isBlocking !== false) || (canChooseLocal && s.questions?.length)))
    || (canChooseLocal ? l?.stations?.find(s => isWork(s) && s.waitingReply) : null)
    || l?.stations?.find(s => isWork(s) && (s.asked || (s.asking?.kind === 'tool' && s.asking.isBlocking !== false))) || l?.stations?.find(s => isWork(s) && s.state === 'wait')
    || l?.stations?.find(s => isWork(s) && (s.asking || s.questions?.length));
  go({ view:'line', line:el.dataset.line, ...(waitStep ? { step:waitStep.id } : {}) }, { from:el });
  let tries = 0;
  const focus = () => {
    if (S.route?.line !== el.dataset.line || (waitStep && S.route.step !== waitStep.id)) return;
    const target = S.flying ? null : ($('#lpPanel .q-card .q-input') || $('#lpPanel .q-card button') || $('#lpPanel .q-card'));
    if (target && (!waitStep || !target.closest || target.closest('.q-card')?.dataset.step === waitStep.id)) {
      target.scrollIntoView?.({ block:'nearest' });
      target.focus?.();
    } else if (tries++ < 40) setTimeout(focus, 50);
  };
  focus();
};
// A note written in the box lands in the grid. You stay where you are.
async function quickNote(text, files = []) {
  const p = project(), title = titleFromText(text || files[0]?.name || 'Note');
  const made = await api(`${pathFor(p.id)}/notes`, { method:'POST', body:{ title, text:text && text !== title ? text : '' } });
  await loadState(p.id, { force:true });
  if (files.length) {
    const refs = await uploadFiles(p, files, 'files');
    await loadState(p.id, { force:true });
    const doc = await loadDoc(project(), made.path, { force:true });
    await saveDoc(project(), doc, appendedMd(doc, '', refs));
    await loadState(p.id, { force:true });
  }
  await loadProjects();
  refreshAfterChange();
}
ACT['new-note-quick'] = () => newNote().catch(error => toast(error.message));

// A folder written the short way inside the home folder, and a day without the time.
const homeShort = path => String(path || '').replace(/^(\/Users|\/home)\/[^/]+(?=\/|$)/, '~').replace(/^[A-Za-z]:\\Users\\[^\\]+(?=\\|$)/, '~');
const dayWhen = ms => { const d = new Date(ms), now = new Date(); return d.toDateString() === now.toDateString() ? 'today' : d.toLocaleDateString([], { month:'short', day:'numeric', ...(d.getFullYear() !== now.getFullYear() ? { year:'numeric' } : {}) }); };
// PenEcho's own words in the page's language; several names with " + " between them one by one.
const trWords = words => (typeof linesT === 'function' ? String(words ?? '').split(' + ').map(w => linesT(w)).join(' + ') : words);
// ---------- The home: the week, what needs you, and the lines ----------
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
// Asks written and not sent yet, newest first.
const unsentAsks = p => p.lines.flatMap(l => l.stations.filter(s => s.unsent).map(s => ({ l, s, at:stepTime(s) }))).sort((a, b) => b.at - a.at);
// When a time comes from the server it may be a number or a date in words.
const timeOf = v => (typeof v === 'number' ? v : v ? Date.parse(v) || 0 : 0);

// ---------- The project's Topics ----------
// The knowledge Topics agents keep in topics/, each a tile with a short line of its own: one node for each of its Lines, drawn as on All lines,
// the newest next to Now. Needs you first, then working, then the newest. A tile shows only its lines in All lines; its icon opens the Topic.
// Today / 7 days / All here is the same choice as Token savings'. Folded, the tiles become compact chips.
const TOPIC_NODES = 8;
const TOPIC_NODE = { you:'you', run:'working', review:'review', done:'done', todo:'todo', bad:'stopped', unsent:'unsent' };
const TOPIC_WORDS = { you:'Needs you', working:'Working', review:'To review', done:'Finished', todo:'Todo', stopped:'Stopped', unsent:'Not sent', quiet:'Notes' };
const TOPIC_RANK = { you:0, stopped:1, working:2, review:3, unsent:4, todo:5, done:6, quiet:7 };
const PERIODS = [['today', 'Today'], ['week', '7 days'], ['all', 'All']];
const periodNow = () => S.tokenPeriod || 'week';
// Where the chosen period starts, as the token totals count it.
const periodSince = (period = periodNow(), now = Date.now()) => { const d = new Date(now); d.setUTCHours(0, 0, 0, 0); return period === 'today' ? +d : period === 'week' ? +d - 6 * 86400000 : 0; };
const topicFilter = p => (p?.projectTopics !== false && Pano.topic?.[p.id] && (p.knowledge || []).some(t => t.path === Pano.topic[p.id]) ? Pano.topic[p.id] : '');
const topicNodeOf = (p, l) => (l.archived ? 'done' : TOPIC_NODE[rowMark(p, l)] || 'quiet');
function periodHTML(label) {
  const period = periodNow();
  return `<div class="tp-period" role="group" aria-label="${esc(label)}">${PERIODS.map(([v, w]) => `<button type="button" data-act="token-period" data-period="${v}" aria-pressed="${period === v}">${w}</button>`).join('')}</div>`;
}
function topicsCardHTML(p) {
  if (p.projectTopics === false) return '';
  const topics = p.knowledge || [];
  if (!topics.length) return buildTopicsHTML(p);
  const bySlug = new Map(allLines(p).map(l => [l.slug, l])), since = periodSince(), on = topicFilter(p), folded = Boolean(homeChoice(p).topicsFolded);
  const list = topics.map(t => {
    const lines = t.lines.map(slug => bySlug.get(slug)).filter(Boolean).map(l => ({ l, at:rowFacts(l).at || 0, s:topicNodeOf(p, l) })).sort((a, b) => a.at - b.at);
    const n = {}; for (const x of lines) n[x.s] = (n[x.s] || 0) + 1;
    return { t, lines, n, rank:Math.min(9, ...lines.map(x => TOPIC_RANK[x.s])), at:Math.max(0, ...lines.map(x => x.at)) };
  }).sort((a, b) => ((a.rank <= 2 || b.rank <= 2) ? a.rank - b.rank : 0) || b.at - a.at || a.t.title.localeCompare(b.t.title));
  const head = `<header class="tp-head"><button type="button" class="tp-fold" data-act="topics-fold" aria-expanded="${!folded}" aria-controls="topicTiles">${ic('down', 16)}<h2>Topics</h2><em>${topics.length}</em></button>${periodHTML('Period for Topics and Token savings')}<button type="button" class="hm-all" data-act="go-view" data-view="topics">All Topics</button></header>`;
  const more = '<button type="button" class="hm-all tp-more" data-act="topics-more" aria-controls="topicTiles" aria-expanded="false" hidden>View more</button>';
  const mark = n => n.you ? `<span class="tp-marks"><span class="tp-mk is-you" title="${esc(plural(n.you, 'needs you', 'need you'))}"><b aria-hidden="true">!</b>${n.you}</span></span>` : '';
  const dot = n => (n.you ? 'you' : n.working ? 'working' : n.review ? 'review' : '');
  if (folded) return `<section class="hm-card hm-topics is-folded" aria-label="Topics">${head}<div class="tp-chips" id="topicTiles">${list.map(({ t, n }) => `<button type="button" class="tp-chip${on === t.path ? ' is-on' : ''}" data-act="topic-filter" data-topic="${esc(t.path)}" aria-pressed="${on === t.path}" title="${esc(t.title)}"><i class="tp-dot ${dot(n)}"></i><span>${esc(t.title)}</span></button>`).join('')}</div>${more}</section>`;
  const node = x => `<button type="button" class="tp-nd s-${x.s}" data-act="open-line" data-line="${esc(x.l.id)}" data-tip="${esc(x.l.title)}" data-tip-s="${x.s}" data-tip-meta="${esc(`${TOPIC_WORDS[x.s]}${x.at ? ` · ${shortWhen(x.at)}` : ''}`)}" aria-label="${esc(`${x.l.title}, ${TOPIC_WORDS[x.s]}`)}"></button>`;
  const lane = ({ lines }) => {
    const live = lines.filter(x => x.at >= since), shown = live.slice(-TOPIC_NODES), before = lines.length - shown.length;
    return `<span class="tp-lane"><i class="tp-rail"></i>${before ? `<i class="tp-old" title="${esc(`${plural(before, 'earlier task', 'earlier tasks')}`)}">${'<b></b>'.repeat(Math.min(before, 3))}</i>` : ''}${shown.map(node).join('')}<i class="tp-now"></i></span>`;
  };
  return `<section class="hm-card hm-topics" aria-label="Topics">${head}<div class="tp-tiles" id="topicTiles">${list.map(x => {
    const { t, n } = x, quiet = !x.lines.some(y => y.at >= since), fresh = (S.topicsNew?.[p.id] || []).some(y => y.path === t.path);
    // An agent changed this Topic since you last opened the Topics tab: it carries the memory's spark (state.js).
    return `<div class="tp-tile${on === t.path ? ' is-on' : ''}${quiet && !fresh ? ' is-quiet' : ''}${n.you ? ' has-you' : ''}${fresh ? ' is-new' : ''}">
      <button type="button" class="tp-tile-main" data-act="topic-filter" data-topic="${esc(t.path)}" aria-pressed="${on === t.path}" title="${esc(t.goal ? `${t.title}\n${t.goal}` : t.title)}">${ic('note', 14)}<span class="tp-tt">${esc(t.title)}</span>${fresh ? `<i class="grew-spark" aria-label="Changed">${ic('spark', 12)}</i>` : ''}</button>
      <button type="button" class="tp-doc" data-act="open-doc" data-doc="${esc(t.path)}" aria-label="Open the Topic ${esc(t.title)}" title="Open the Topic">${ic('arrow', 13)}</button>
      <div class="tp-row2">${lane(x)}${mark(n)}</div></div>`;
  }).join('')}</div>${more}</section>`;
}
// Use the actual wrapping of both the tile grid and the variable-width chips.
const topicListWidths = new WeakMap();
function fitTopicRows(list) {
  const items = Array.from(list.children), more = list.nextElementSibling;
  const expanded = Boolean(homeChoice(project()).topicsExpanded);
  for (const item of items) item.hidden = false;
  let rows = 0, lastTop;
  const overflow = items.findIndex(item => {
    const top = item.offsetTop;
    if (top !== lastTop) rows++;
    lastTop = top;
    return rows > 2;
  });
  if (overflow < 0 && document.activeElement === more) {
    const last = items.at(-1);
    (last?.querySelector('button') || last)?.focus();
  }
  more.hidden = overflow < 0;
  more.textContent = expanded ? 'Show fewer' : 'View more';
  more.setAttribute('aria-expanded', String(expanded));
  if (overflow >= 0 && !expanded) {
    for (const item of items.slice(overflow)) {
      if (item.contains(document.activeElement)) more.focus({ preventScroll:true });
      item.hidden = true;
    }
  }
}
const topicSizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(entries => {
  for (const { target, contentRect } of entries) {
    if (!target.isConnected || topicListWidths.get(target) === contentRect.width) continue;
    topicListWidths.set(target, contentRect.width);
    fitTopicRows(target);
    seeChangedTiles(project());
  }
}) : null;
function observeTopicRows(list) {
  if (!list || topicListWidths.has(list)) return;
  topicListWidths.set(list, list.getBoundingClientRect().width);
  fitTopicRows(list);
  topicSizeObserver?.observe(list);
}
ACT['topics-more'] = el => {
  const list = el.previousElementSibling, firstHidden = list.querySelector(':scope > [hidden]');
  setHomeChoice(project(), { topicsExpanded:Boolean(firstHidden) });
  fitTopicRows(list);
  if (firstHidden) {
    const topic = firstHidden.matches('button') ? firstHidden : firstHidden.querySelector('button');
    topic.focus();
    seeChangedTiles(project());
  }
};
// A tile shows only its Topic's lines in All lines; pressing it again, its × or Escape shows them all.
function setTopicFilter(p, path) {
  (Pano.topic ||= {})[p.id] = path;
  if (!path) delete Pano.topic[p.id];
  Pano.update(); refreshDesk();
}
ACT['topic-filter'] = el => { const p = project(), path = el.dataset.topic; seeTopic(p, path); setTopicFilter(p, topicFilter(p) === path ? '' : path); };
// The pink is news once, not for good (PE-545): pressing a tile sees its Topic, and the home that showed the pink for a while sees
// all it showed. Only what was on screen when the wait began is cleared, so a Topic changed meanwhile still gets its turn.
const TILE_PINK_MS = 8000;
let tilePinkTimer = 0;
function seeTopic(p, path) {
  const left = (S.topicsNew?.[p.id] || []).filter(t => t.path !== path);
  if (left.length === (S.topicsNew?.[p.id] || []).length) return;
  if (left.length) S.topicsNew[p.id] = left; else delete S.topicsNew[p.id];
  renderProjbar();
}
function seeChangedTiles(p) {
  if (tilePinkTimer || !topicsGrew(p)) return;
  const visiblePaths = () => new Set($$('#hmWeek .tp-tile.is-new:not([hidden]) [data-topic]').map(el => el.dataset.topic));
  const visible = visiblePaths();
  const shown = new Set(S.topicsNew[p.id].filter(t => visible.has(t.path)));
  if (!shown.size) return;
  const wait = () => {
    if (document.hidden) { tilePinkTimer = setTimeout(wait, 1000); return; }
    tilePinkTimer = 0;
    if (S.route.view !== 'home' || project()?.id !== p.id || !S.topicsNew?.[p.id]) return;
    const gone = visiblePaths();
    const left = S.topicsNew[p.id].filter(t => !shown.has(t) || !gone.has(t.path));
    if (left.length) S.topicsNew[p.id] = left; else delete S.topicsNew[p.id];
    // The pink fades out on the tiles before the card is drawn again without it.
    for (const tile of $$('#hmWeek .tp-tile.is-new')) if (gone.has(tile.querySelector('[data-topic]')?.dataset.topic) && !left.some(t => t.path === tile.querySelector('[data-topic]').dataset.topic)) tile.classList.remove('is-new');
    setTimeout(() => { refreshDesk(); renderProjbar(); }, 600);
  };
  tilePinkTimer = setTimeout(wait, TILE_PINK_MS);
}
ACT['topic-filter-clear'] = () => {
  const p = project(), path = topicFilter(p);
  setTopicFilter(p, '');
  $(`#hmWeek [data-act="topic-filter"][data-topic="${CSS.escape(path)}"]`)?.focus({ preventScroll:true });
};
ACT['topics-fold'] = () => { const p = project(); setHomeChoice(p, { topicsFolded:!homeChoice(p).topicsFolded }); refreshDesk(); $('#hmWeek [data-act="topics-fold"]')?.focus({ preventScroll:true }); };
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || e.defaultPrevented || S.route?.view !== 'home') return;
  const p = project();
  if (!p || !topicFilter(p) || $('#menu') || document.querySelector('dialog[open]') || ['#lightbox', '#switcher'].some(id => $(id) && !$(id).hidden) || e.target.closest?.('input, textarea, select, [contenteditable="true"], .composer')) return;
  e.preventDefault();
  ACT['topic-filter-clear']();
});

// A line's node says what it is the moment the pointer or focus reaches it: the browser's own title tip waits about a second.
// One card for the page, outside the tiles so their lanes do not clip it; moving along a lane moves it without fading again.
const NodeTip = { el:null, at:null };
function nodeTipShow(node) {
  let tip = NodeTip.el;
  if (!tip) { tip = NodeTip.el = document.createElement('div'); tip.className = 'nd-tip'; tip.setAttribute('aria-hidden', 'true'); document.body.append(tip); }
  const again = NodeTip.at && tip.classList.contains('is-on');
  NodeTip.at = node;
  const t = text => typeof linesT === 'function' ? linesT(text) : text;
  tip.innerHTML = `<b>${esc(t(node.dataset.tip))}</b><span>${node.dataset.tipS ? `<i class="nd-tip-dot s-${esc(node.dataset.tipS)}"></i>` : ''}${esc(t(node.dataset.tipMeta || ''))}</span>`;
  tip.classList.toggle('is-moving', Boolean(again));
  const vp = typeof pageViewport === 'function' ? pageViewport() : { width:innerWidth, height:innerHeight };
  const r = typeof pageRect === 'function' ? pageRect(node) : node.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight, gap = 9;
  const below = r.top - h - gap < 4;
  const x = Math.round(Math.max(6, Math.min(vp.width - w - 6, r.left + r.width / 2 - w / 2)));
  tip.style.left = `${x}px`;
  tip.style.top = `${Math.round(below ? r.bottom + gap : r.top - h - gap)}px`;
  tip.style.setProperty('--arrow', `${Math.round(r.left + r.width / 2 - x)}px`);
  tip.classList.toggle('is-below', below);
  tip.classList.add('is-on');
}
function nodeTipHide() { NodeTip.at = null; NodeTip.el?.classList.remove('is-on', 'is-moving'); }
// The Topics card repaints in place; the card follows the same line's new node, or goes if it is gone.
function nodeTipFollow() {
  if (!NodeTip.at || NodeTip.at.isConnected) return;
  const next = $(`#hmWeek .tp-nd[data-line="${CSS.escape(NodeTip.at.dataset.line)}"]`);
  next && next.matches(':hover, :focus-visible') ? nodeTipShow(next) : nodeTipHide();
}
// The same card explains the Docs page's use counts.
const NODE_TIP_AT = '.tp-nd[data-tip], .docs-count[data-tip]';
document.addEventListener('pointerover', e => { const n = e.target.closest?.(NODE_TIP_AT); if (n) nodeTipShow(n); else if (NodeTip.at) nodeTipHide(); });
document.addEventListener('focusin', e => { const n = e.target.closest?.(NODE_TIP_AT); if (n && n.matches(':focus-visible')) nodeTipShow(n); else if (NodeTip.at) nodeTipHide(); });
['pointerdown', 'click', 'scroll', 'blur'].forEach(t => addEventListener(t, () => NodeTip.at && nodeTipHide(), true));
document.addEventListener('keydown', e => { if (e.key === 'Escape' && NodeTip.at) nodeTipHide(); }, true);

// A project with Lines and no Topics yet builds them on a click: one line whose agent writes them (service.buildTopics).
// While it works, the card opens that line. Only on this computer: penecho.ai builds its own projects' Topics.
const BUILD_TOPICS = 'build-topics';
function buildTopicsHTML(p) {
  if (HOSTED) return '';
  const building = topicsBuilding(p);
  if (building) return `<section class="hm-card hm-topics" aria-label="Topics"><header><h2>Topics</h2></header><button type="button" class="tp-row" data-act="open-line" data-line="${esc(building.id)}"><span class="tp-name"><i class="spin"></i><span>Building Topics</span></span></button></section>`;
  if (!p.lines.some(l => l.job !== BUILD_TOPICS)) return '';
  return `<section class="hm-card hm-topics" aria-label="Topics"><header><h2>Topics</h2><button type="button" class="btn sm primary" data-act="build-topics">Build Topics</button></header></section>`;
}
const topicsBuilding = p => allLines(p).find(l => l.job === BUILD_TOPICS && !l.archived && !['done', 'ready', 'landed', 'closed'].includes(l.status)) || null;
const topicCounts = p => { const bySlug = new Map(allLines(p).map(l => [l.slug, l])); return t => { const lines = t.lines.map(slug => bySlug.get(slug)).filter(Boolean), done = lines.filter(l => l.archived || MAP_FILTERS.done(p, l)).length; return { open:lines.length - done, done }; }; };
const countsHTML = n => `<span class="tp-n">${n.open ? `<b>${n.open} open</b>` : ''}${n.done ? `<i>${n.done} done</i>` : ''}</span>`;
// The Topics tab itself, a tree beside the chosen Topic's page, is topics-page.js.
// In Project settings: Build, or Rebuild once there are Topics.
function topicsSettingsRow(p) {
  if (HOSTED || p.projectTopics === false || !allLines(p).length) return '';
  const n = (p.knowledge || []).length, building = topicsBuilding(p);
  return `<section class="set-row" aria-label="Topics"><div class="set-text"><strong>Topics</strong><p>${building ? 'Being built' : n ? plural(n, 'Topic', 'Topics') : 'None yet'}</p></div>${building ? `<button type="button" class="btn sm" data-act="open-line" data-line="${esc(building.id)}">Open</button>` : n ? '<button type="button" class="btn sm" data-act="rebuild-topics">Rebuild</button>' : '<button type="button" class="btn sm primary" data-act="build-topics">Build Topics</button>'}</section>`;
}
// The saved agent Build and Rebuild Topics run with ('' runs them with the default, as any Ask). The Rebuild box sets it.
const topicsAgent = () => S.presets?.jobs?.topics || '';
function topicsAgentOptionsHTML() {
  const chosen = topicsAgent(), def = defaultPreset(), current = presetById(chosen);
  // Keep an existing assignment when the person hides it from future choices.
  const kept = current?.showInPicker === false ? `<option value="${esc(chosen)}" selected hidden>${esc(current.name)}</option>` : '';
  return `${kept}<option value="">${esc(def ? `Default (${def.name})` : 'Default')}</option>${runPresets().map(x => `<option value="${esc(x.id)}" ${x.id === chosen ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}`;
}
async function setTopicsAgent(id) {
  if (id === topicsAgent()) return;
  S.presets = await api('/agent-presets/jobs', { method:'POST', body:{ job:'topics', id } });
}
// Rebuild asks first: the Topics there are now are put aside, and an agent writes them again from the Lines.
ACT['rebuild-topics'] = el => {
  const p = project(), dialog = document.createElement('dialog');
  dialog.className = 'line-command-dialog';
  dialog.setAttribute('aria-labelledby', 'rebuildTopicsTitle');
  const pick = S.presets ? `<label>Agent<select name="preset">${topicsAgentOptionsHTML()}</select></label>` : '';
  dialog.innerHTML = `<form><h2 id="rebuildTopicsTitle">Rebuild Topics</h2><p>An agent writes them again from this project's Tasks. Topics without related Tasks may not be recreated. Recover brings the previous Topics back.</p>${pick}<p class="command-error" role="alert" hidden></p><footer><button type="button" class="btn" data-cancel>Cancel</button><button type="submit" class="btn primary">Rebuild</button></footer></form>`;
  document.body.append(dialog);
  dialog.addEventListener('close', () => { dialog.remove(); if (el?.isConnected) el.focus(); });
  $('[data-cancel]', dialog).onclick = () => dialog.close();
  $('form', dialog).onsubmit = async e => {
    e.preventDefault();
    const submit = $('[type="submit"]', dialog);
    submit.disabled = true;
    try {
      const preset = $('[name="preset"]', dialog)?.value;
      if (preset !== undefined) await setTopicsAgent(preset);
      const made = await api(`${pathFor(p.id)}/build-topics`, { method:'POST', body:{ rebuild:true } });
      dialog.close();
      await loadState(p.id, { force:true });
      go({ view:'line', line:made.slug });
    } catch (error) { const message = $('.command-error', dialog); message.hidden = false; message.textContent = error.message; submit.disabled = false; }
  };
  dialog.showModal();
};
// Earlier Topics back, from what a rebuild or a Recover put aside. Undo puts the ones they replaced back.
ACT['topics-recover'] = async el => {
  const p = project();
  let versions;
  try { ({ versions } = await api(`${pathFor(p.id)}/topics-versions`)); } catch (error) { toast(error.message); return; }
  if (!versions.length) { toast('No earlier Topics are kept.'); return; }
  const when = at => new Date(at).toLocaleString('en', { month:'short', day:'numeric', hour:'2-digit', minute:'2-digit' });
  openMenu(el, versions.map(v => ({ label:`${when(v.at)} · ${plural(v.topics, 'Topic', 'Topics')}`, icon:'undo', fn:() => restoreTopics(p, v.id) })), { align:'right' });
};
async function restoreTopics(p, id) {
  try {
    const { undo } = await api(`${pathFor(p.id)}/topics-restore`, { method:'POST', body:{ id } });
    await loadState(p.id, { force:true });
    render();
    toast('The earlier Topics are back.', undo ? { label:'Undo', fn:() => restoreTopics(p, undo) } : undefined);
  } catch (error) { toast(error.message); }
}
ACT['build-topics'] = async el => {
  const p = project();
  el.disabled = true;
  try {
    const made = await api(`${pathFor(p.id)}/build-topics`, { method:'POST', body:{} });
    await loadState(p.id, { force:true });
    go({ view:'line', line:made.slug });
  } catch (error) { toast(error.message); el.disabled = false; }
};

// ---------- Compact pending list: unsent Asks and stopped lines; reviews stay in All lines ----------
const NEED_FIRST = 3;
const Needs = { more:{} };
// An Ask not sent: its dashed node, its words, and Send, which runs it as Run with does on the line's page.
function unsentRowHTML(p, { l, s, at }) {
  const step = `data-line="${esc(l.id)}" data-step="${esc(s.id)}"`, send = unsentSendHTML(p, l, s, 'Open task');
  return `<div class="nu-row hm-n is-todo" data-line="${esc(l.id)}"><span class="hm-nd">${lnMark('todo')}</span><button type="button" class="nu-words" data-act="open-step" ${step} title="${esc(l.title)}">${esc(plainOut(stopWords(s)))}</button><time>${at ? esc(shortWhen(at)) : ''}</time>${send}</div>`;
}
function needsHTML(p) {
  // Stopped lines are counted in All lines, where they filter; this box holds only Asks waiting to be sent.
  const unsent = unsentAsks(p);
  if (!unsent.length) return '';
  const folded = Boolean(homeChoice(p).needsFolded), rows = Needs.more[p.id] ? unsent : unsent.slice(0, NEED_FIRST), left = unsent.length - rows.length;
  const foot = left ? `<button type="button" class="btn sm" data-act="needs-more">${left} more not sent</button>` : '';
  return `<section class="hm-needs nu-box${folded ? ' is-folded' : ''}" aria-label="Pending work">
    <h2 class="nu-heading"><button type="button" class="hm-fold" data-act="needs-fold" aria-expanded="${!folded}" aria-controls="needsItems">${ic(folded ? 'right' : 'down', 17)}<span>Not sent</span><em>${unsent.length}</em><span class="nu-fold-label">${folded ? 'Show' : 'Hide'}</span></button></h2>
    <div id="needsItems"${folded ? ' hidden' : ''}>${folded ? '' : `${rows.map(r => unsentRowHTML(p, r)).join('')}${foot ? `<div class="nu-more">${foot}</div>` : ''}`}</div>
  </section>`;
}
// Written only when it differs; keep keyboard focus on the corresponding control after a refresh.
function paintNeeds(p) {
  const host = $('#hmNeeds'); if (!host) return;
  const html = needsHTML(p);
  if (host.dataset.h === html) return;
  const active = document.activeElement, held = host.contains(active) ? { line:active.closest('[data-line]')?.dataset.line || '', act:active.dataset.act || '', f:active.dataset.f || '' } : null;
  host.innerHTML = host.dataset.h = html;
  if (!held) return;
  const near = (held.line && $(`[data-line="${CSS.escape(held.line)}"]`, host)) || host;
  const next = held.f ? $(`[data-f="${held.f}"]`, host) : held.act ? $(`[data-act="${held.act}"]`, near) : null;
  (next || $('[data-act="needs-fold"]', host))?.focus({ preventScroll:true });
}
// Keep the visibility choice for this project in this browser, using the existing home preferences.
ACT['needs-fold'] = () => { const p = project(); setHomeChoice(p, { needsFolded:!homeChoice(p).needsFolded }); paintNeeds(p); $('#hmNeeds .hm-fold')?.focus({ preventScroll:true }); };
ACT['needs-more'] = () => { const p = project(); Needs.more[p.id] = true; paintNeeds(p); };
