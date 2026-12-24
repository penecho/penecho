// The example projects offered to someone new, and the empty page.
function renderExamplesOffer() {
  const el = $('#examplesOffer');
  if (!el) return;
  const offer = !HOSTED && !(typeof EMBED !== 'undefined' && EMBED) && S.examplesOffer && typeof S.examplesOffer === 'object' ? S.examplesOffer : null;
  if (!offer) {
    if (!el.hidden || el.innerHTML) { el.hidden = true; el.innerHTML = ''; delete el.dataset.sig; }
    return;
  }
  const lang = typeof linesLang === 'function' ? linesLang() : 'en';
  const sig = `${offer.version || 3}:${lang}`;
  if (!el.hidden && el.dataset.sig === sig) return;
  el.dataset.sig = sig;
  el.hidden = false;
  el.setAttribute('aria-label', lang === 'zh' ? '新的示例项目' : 'New example projects');
  el.innerHTML = `<span class="ex-offer-ic" aria-hidden="true">${ic('spark', 15)}</span>`
    + `<div class="ex-offer-copy">`
    + `<strong class="ex-offer-title">3 new example projects are ready</strong>`
    + `<span class="ex-offer-sub">Explore College Math &amp; Physics, PulseBoard coding workflows &amp; UI template, and an Excel-to-PPT strategy deck.</span>`
    + `</div>`
    + `<div class="ex-offer-acts">`
    + `<button type="button" class="btn sm primary" data-act="accept-examples-offer">Add new examples</button>`
    + `<button type="button" class="btn sm ghost-b" data-act="dismiss-examples-offer">Not now</button>`
    + `</div>`;
  if (typeof linesTranslateTree === 'function' && typeof linesIsZh === 'function' && linesIsZh()) linesTranslateTree(el);
}
ACT['accept-examples-offer'] = async () => {
  if (examplesOfferBusy) return;
  examplesOfferBusy = true;
  const host = $('#examplesOffer');
  const buttons = host ? [...host.querySelectorAll('button')] : [];
  for (const b of buttons) b.disabled = true;
  const prevCur = S.cur;
  const prevSummary = prevCur ? summaryOf(prevCur) : null;
  const wasLegacyDemo = Boolean(prevSummary?.example && EXAMPLE_PROJECTS.every(x => x.name !== prevSummary.name));
  try {
    const res = await api('/examples/offer', { method:'POST', body:{ action:'accept' } });
    S.examplesOffer = null;
    await loadProjects();
    renderRail();
    renderExamplesOffer();
    const appProj = S.projects.find(p => p.example === 'app' && !p.archived)
      || (Array.isArray(res?.projects) ? res.projects.find(p => p.example === 'app') : null);
    const curStillExists = Boolean(prevCur && summaryOf(prevCur));
    const shouldSwitch = Boolean(appProj) && (!prevCur || S.newPage || S.quickStart || !curStillExists || wasLegacyDemo);
    if (shouldSwitch) {
      await switchProject(appProj.id);
      toast('Added 3 new example projects.');
    } else if (appProj) {
      toast('Added 3 new example projects.', { label:'Open', fn:() => switchProject(appProj.id) });
    } else {
      toast('Added 3 new example projects.');
    }
  } catch (error) {
    for (const b of buttons) b.disabled = false;
    toast(error.message);
  } finally {
    examplesOfferBusy = false;
  }
};
ACT['dismiss-examples-offer'] = async () => {
  if (examplesOfferBusy) return;
  examplesOfferBusy = true;
  const host = $('#examplesOffer');
  const buttons = host ? [...host.querySelectorAll('button')] : [];
  for (const b of buttons) b.disabled = true;
  try {
    await api('/examples/offer', { method:'POST', body:{ action:'dismiss' } });
    S.examplesOffer = null;
    renderExamplesOffer();
    toast('Skipped. You can open any example later from an empty project.');
  } catch (error) {
    for (const b of buttons) b.disabled = false;
    toast(error.message);
  } finally {
    examplesOfferBusy = false;
  }
};
ACT['open-example'] = async el => {
  const kind = el.dataset.kind;
  const spec = EXAMPLE_PROJECTS.find(x => x.kind === kind);
  let s = S.projects.find(p => p.example === kind && (!spec || p.name === spec.name) && !p.missing && !p.archived);
  if (!s) {
    el.disabled = true;
    try { const { project } = await api('/examples', { method:'POST', body:{ kind } }); await loadProjects(); s = summaryOf(project.id); }
    catch (error) { toast(error.message); return; }
    finally { el.disabled = false; }
  }
  if (s) switchProject(s.id);
};
const LEGEND = [['note', 'Note', 'your words'], ['ask', 'Ask', 'for an agent'], ['canvas', 'Canvas', 'a drawing'], ['work', 'Run', 'agent reply']];
const legendHTML = () => `<div class="node-legend" aria-label="What a task holds"><div class="legend-row">${LEGEND.map(([k, name, words]) => `<span><i class="mk mk-${k}"></i><b>${name}</b>${words}</span>`).join('')}</div></div>`;
function emptyWhereHTML(p) {
  const docs = p.vault?.path || '', code = (p.vault?.code?.[0] || {}).path || '';
  const openable = Boolean(S.thisComputer && S.openFolderLabel);
  const pathBtn = (which, folder, prefix = '') => `<button type="button" class="empty-path" data-act="project-folder" data-which="${which}" data-path="${esc(folder)}" title="${esc(openable ? `${S.openFolderLabel}: ${folder}` : `Copy ${folder}`)}">${prefix}<code>${esc(folder)}</code>${openable ? ic('arrow', 12) : ''}</button>`;
  return `<div class="where empty-meta">
    <span class="empty-meta-item">${pathBtn('docs', docs)}<button type="button" class="empty-meta-link" data-act="choose-folder">Change</button></span>
    <span class="empty-meta-dot" aria-hidden="true">·</span>
    <span class="empty-meta-item">${code
      ? `${pathBtn('code', code, ic('code', 13))}<button type="button" class="empty-meta-link" data-act="edit-code">Change</button>`
      : `<button type="button" class="empty-meta-link is-accent" data-act="edit-code">+ Link code folder</button>`}</span>
  </div>`;
}
// Compact agent status pill bar at the top right of an empty project, with a direct link to Your agents (presets/default model).
function emptyAgentsHTML() {
  const agents = S.agents || [], known = typeof S.thisComputer === 'boolean', state = a => npAgentState(a);
  const ready = agents.filter(a => state(a) === 'ready' && a.runs !== false), apps = agents.filter(a => state(a) === 'ready' && a.runs === false);
  const fix = agents.filter(a => state(a) === 'fix'), checking = !known || agents.some(a => state(a) === 'checking');
  const available = [...ready, ...apps], total = available.length;
  const tip = [ready.length ? `Ready: ${ready.map(a => a.name).join(', ')}` : '', apps.length ? `In their apps: ${apps.map(a => a.name).join(', ')}` : ''].filter(Boolean).join(' · ');
  const avatars = !checking && total ? `<span class="avs" aria-hidden="true">${available.slice(0, 4).map(a => av(a.id, 22)).join('')}</span>` : '';
  const count = checking
    ? `<span class="empty-agent-state"><i class="spin"></i>Checking…</span>`
    : total
      ? `<span class="empty-agents-count" title="${esc(tip)}">${ready.length ? `${total} ${total === 1 ? 'agent' : 'agents'} ready` : `${apps.length} in ${apps.length === 1 ? 'its app' : 'their apps'}`}</span>`
      : `<span class="empty-agent-state">${known ? 'No agent found' : 'Finding agents…'}</span>`;
  const warn = fix.length && !checking
    ? `<button type="button" class="empty-agents-warn" data-act="open-setup" title="${esc(`${fix.map(a => a.name).join(', ')} cannot run an Ask until fixed`)}">${fix.length} need${fix.length === 1 ? 's' : ''} a fix</button>`
    : '';
  const manage = `<button type="button" class="empty-agents-manage" data-act="open-agents" title="Manage presets, default model and effort"><span>Your agents</span>${ic('right', 13)}</button>`;
  const more = S.thisComputer ? `<button type="button" class="icon-btn tiny empty-agents-more" data-act="empty-agents-menu" aria-haspopup="menu" aria-label="Agent setup options" title="Set up agents or check again">${ic('more', 15)}</button>` : '';
  return `<div class="empty-agents-bar">${avatars}${count}${warn}${manage}${more}</div>`;
}
ACT['empty-agents-menu'] = el => {
  const checking = typeof S.thisComputer !== 'boolean' || (S.agents || []).some(a => npAgentState(a) === 'checking');
  openMenu(el, [
    { label:'Your agents', icon:'agents', fn:() => ACT['open-agents']() },
    { label:'Set up agents', icon:'gear', fn:() => ACT['open-setup']() },
    { label:checking ? 'Checking…' : 'Check again', icon:'retry', disabled:checking, fn:() => ACT['np-recheck']() },
  ], { align:'right' });
};
// Repainted only when something changed, so a click or focus survives a check.
function refreshEmptyAgents() {
  const host = $('#emptyAgents');
  if (host) {
    const html = emptyAgentsHTML();
    if (host.dataset.h !== html) {
      const focused = host.contains(document.activeElement) ? document.activeElement.dataset.act : '';
      host.innerHTML = host.dataset.h = html;
      if (focused) host.querySelector(`[data-act="${focused}"]:not([disabled])`)?.focus();
    }
  }
}
function emptyHTML(p) {
  if (p.quickLines) {
    return `<div class="page empty-page fresh-page">
      <div class="empty-inner">
        <header class="empty-head">
          <div class="empty-title-col">
            <h1>Quick Tasks</h1>
            <div class="where empty-meta"><span class="empty-meta-item"><button type="button" class="empty-path" data-act="project-folder" data-which="docs" data-path="${esc(p.vault?.path || '')}" title="${esc(p.vault?.path || '')}"><code>${esc(p.vault?.path || '')}</code>${S.thisComputer && S.openFolderLabel ? ic('arrow', 12) : ''}</button></span></div>
          </div>
          <section class="empty-agents" id="emptyAgents" aria-label="Your agents">${emptyAgentsHTML()}</section>
        </header>
        <section class="empty-hero" aria-label="Start a Quick Task">
          <div class="dock-wrap is-inline is-inviting">${composerHTML('home-' + p.id, { placeholder:'Ask anything without a project, or open New task…', preview:true })}</div>
        </section>
      </div>
    </div>`;
  }
  return `<div class="page empty-page fresh-page">
    <div class="empty-inner">
      <div id="agentsHint">${typeof agentsSetupHintHTML === 'function' ? agentsSetupHintHTML() : ''}</div>
      <header class="empty-head">
        <div class="empty-title-col">
          <h1>${esc(p.name)}</h1>
          ${emptyWhereHTML(p)}
        </div>
        <section class="empty-agents" id="emptyAgents" aria-label="Your agents">${emptyAgentsHTML()}</section>
      </header>
      ${typeof hostedMcpHandoffHTML === 'function' ? hostedMcpHandoffHTML(p) : ''}
      <section class="empty-hero" aria-label="Start your first task">
        <div class="dock-wrap is-inline is-inviting">${composerHTML('home-' + p.id, { placeholder:can('canvas') ? 'Ask an agent, write a note, or type / for quick starts…' : 'Write a note, ask an agent, or type / for quick starts…', preview:true })}</div>
      </section>
      <div class="start-two">
        <button type="button" class="start-action start-canvas start-canvas-btn" data-act="draw-line">
          <span class="start-action-ic">${ic('pen', 19)}</span>
          <span class="start-action-body"><strong>Open the Canvas</strong><span>Draw a diagram or note — it becomes your first task.</span></span>
          <span class="start-action-go" aria-hidden="true">${ic('right', 15)}</span>
        </button>
        <button type="button" class="start-action start-code start-code-btn" data-act="start-sync" ${S.syncing ? 'disabled' : ''}>
          <span class="start-action-ic">${S.syncing ? '<i class="spin"></i>' : ic(p.code ? 'retry' : 'code', 19)}</span>
          <span class="start-action-body"><strong>${S.syncing ? 'Syncing…' : p.code ? 'Sync recent conversations' : 'Sync from a code folder'}</strong><span>${esc(p.code ? SYNC_WHY : 'Import recent conversations from agents in that folder.')}</span></span>
          <span class="start-action-go" aria-hidden="true">${ic('right', 15)}</span>
        </button>
      </div>
      ${skillPairHTML(p, { slim:true })}
      ${examplesHTML()}
      <footer class="empty-foot">
        ${legendHTML()}
        <button type="button" class="link starter" data-act="starter-prompt">Working in your own agent? Copy starter prompt</button>
      </footer>
    </div>
  </div>`;
}
const hasContent = p => allLines(p).length || p.notes.length || p.pictures.length || p.files.some(f => f.path.startsWith('files/'));
function homeHTML(p) {
  fvBackTo(`${p.id}:home`);
  requestAnimationFrame(fvPendingTry);
  if (homeShape(p) === 'empty' && !p.tokens?.records?.length) return emptyHTML(p);
  return `<div class="page home desk">
    <div class="desk-main">
      <div id="agentsHint">${typeof agentsSetupHintHTML === 'function' ? agentsSetupHintHTML() : ''}</div>
      ${typeof hostedMcpHandoffHTML === 'function' ? hostedMcpHandoffHTML(p) : ''}
      <div id="hmPersonal">${typeof paHomeHTML === 'function' ? paHomeHTML(p) : ''}</div>
      <div id="hmRoutines">${typeof homeRoutinesHTML === 'function' ? homeRoutinesHTML(p) : ''}</div>
      <div class="home-overview">
        <div id="hmRecent">${recentLinesHTML(p)}</div>
        <div id="hmStatistics">${homeStatisticsHTML(p)}</div>
      </div>
      ${p.archived ? `<section class="archived-note" aria-label="Archived"><span>${ic('archive', 15)}This project is archived.</span><button type="button" class="btn sm" data-act="project-restore">Restore</button></section>` : ''}
      ${p.lines.length || p.synced || p.quickLines ? '' : syncOfferHTML()}
      ${p.quickLines ? '' : skillOfferHTML(p)}
      <div id="lineWarnings">${lineWarningsHTML(p)}</div>
      <div id="cloudConflicts">${typeof cloudConflictsHTML === 'function' ? cloudConflictsHTML(p) : ''}</div>
      <div id="hmNeeds"></div>
      <div id="hmWeek"></div>
      ${showsMap(p) ? panoHTML() : `<div id="homeBelow">${belowHTML(p)}</div>`}
    </div>
    <div class="dock-wrap"><div class="plan-tray" id="planTray" hidden></div></div>
  </div>`;
}
// A file on its own is not an ask. It waits in Canvases & files until you say what to do with it.
async function addFilesToProject(p, files) {
  await uploadFiles(p, files, 'files');
  await loadState(p.id, { force:true });
  refreshAfterChange();
  toast(files.length === 1 ? `${files[0].name} added to Canvases & files` : `${files.length} files added to Canvases & files`);
}
// From a conversation (`here`) a message stays there, and only a prototype or being grilled starts something new.
SEND.home = async ({ text, files, refers = [], quotes = [], box = '', flags, cmd }, here = null) => {
  const p = project(), c = { flags, files, cmd };
  const plan = detectPath(text || files.map(f => f.name).join(', '), c, p);
  if (plan.kind === 'canvas') { newCanvas(); return; }
  if (plan.kind === 'note' && !here) { if (plan.stay) await quickNote(text, files); else await newNote(text.replace(/^(note|remember)[:\s]*/i, ''), files); return; }
  // An attachment with no words is not an ask: it goes to Canvases & files, and an agent starts only when you say what to do with it.
  if (!here && !text && files.length && !flags.topic && !cmd && !flags.make) { await addFilesToProject(p, files); return; }
  const words = text || (files.every(f => f.source) ? 'See the picture.' : `Use ${files.map(f => f.name).join(', ')}`);
  // A prototype or being grilled starts something new. Anything else may belong to work already here.
  const kinds = plan.kinds || ['ask', 'work'], plain = kinds.every(k => k === 'ask' || k === 'work');
  // A line chosen while it was still being saved is asked for by the name the server gave it.
  const chosen = flags.topic ? savedId(flags.topic) : '';
  const topic = !plain && here && chosen === here.id ? 'new' : chosen || 'new';
  // An existing Topic in a conversation stays with its agent unless you chose another. A new Topic uses Settings' default agent (or legacy project fallback).
  const defaultAgent = (typeof defaultPreset === 'function' && defaultPreset()?.agent) || p.defaultAgent;
  const agent = flags.agent || (topic === 'new' ? defaultAgent : '');
  const beside = embedCanvas();
  // The Ask is on its line at once, and the agent is starting while you read it. The folder is written behind it.
  const onto = topic === 'new' ? null : lineById(p, topic) || null, working = availableAgents().length > 0;
  if (onto && working) Object.assign(onto, { status:'working', statusAt:Date.now() });
  if (onto && onto === here) S.panelShut = null;
  const make = flags.make || null;
  const challengers = Array.isArray(flags?.challengers) ? flags.challengers : [];
  const skills = Array.isArray(flags?.skills) ? flags.skills : [];
  const wfPicked = flags?.workflows === false ? '' : String(flags?.workflow || '').trim();
  const took = {
    text,
    files:[...files],
    refers:[...quotes],
    make,
    challengers,
    skills,
    ...(typeof flags?.workflows === 'boolean' ? { workflows:flags.workflows } : {}),
    ...(wfPicked ? { workflow:wfPicked } : {}),
  };
  const off = !onto && Boolean(targetBody(p, boxTarget(c, p)).offMain);
  const e = showAtOnce(p, { kind:'ask', text:words, took, here:onto, sent:true, status:working ? 'working' : 'not-started', offMain:off });
  if (onto && onto !== here) go({ view:'line', line:onto.id });
  saveBehind(e, box || boxKey(onto ? `conv-${p.id}-${onto.slug}` : `home-${p.id}`), took, async line => {
    const attachments = files.length ? await uploadFiles(p, files) : [];
    if (beside.canvas) {
      const view = await embedCanvasReady();
      if (view) beside.canvasView = view;
    }
    const chl = typeof challengersBody === 'function' ? challengersBody(challengers) : {};
    const skl = typeof skillsBody === 'function' ? skillsBody(skills) : {};
    return api(`${pathFor(p.id)}/topics`, { method:'POST', body:{ text:words, kinds, path:plan.path, agent, attachments, refers:refers.map(savedId), topic:onto ? line : topic, ...(make ? { make } : {}), ...chl, ...skl, ...(typeof flags?.workflows === 'boolean' ? { workflows:flags.workflows } : {}), ...(wfPicked ? { workflow:wfPicked } : {}), ...(off ? { offMain:true } : {}), ...beside } });
  }).then(made => {
    if (!made) return;
    if (S.cur === p.id && S.route.view === 'line' && S.route.line === made.slug) pollActivity();
    if (!working) toast('No agent is installed here, so copy the prompt into one you run yourself.', { label:'Copy prompt', fn:() => { const l = lineById(project(), made.slug); if (l) copyText(agentPrompt(project(), l).text, 'Copied the prompt'); } });
  });
};

SEND.step = payload => SEND.home(payload, lineById(project(), S.route.line));
SEND.newline = SEND.home;
