// What Autopilot is doing.
function apFallbackSummary(p) {
  const active = allLines(p).filter(l => l && !l.archived && !l.closed);
  const ready = [], running = [], waiting = [];
  for (const l of active) {
    const st = typeof lineState === 'function' ? lineState(l) : (l.status || 'done');
    const orch = typeof LINE_STATUS !== 'undefined' && LINE_STATUS.orchOwned(l);
    const orchAns = typeof LINE_STATUS !== 'undefined' && LINE_STATUS.orchAnswers(l);
    if (st === 'working' || l.running || orchAns) {
      running.push({ id:l.id, title:l.title || l.id, agent:l.agent || 'claude', sub:orchAns ? 'Waiting on parent Task' : (l.summary || 'Running on Autopilot') });
    } else if (orch) {
      continue;
    } else if (st === 'wait' || l.asking || l.questions > 0) {
      waiting.push({ id:l.id, title:l.title || l.id, question:l.summary || 'Needs your answer to finish.' });
    } else if (st === 'done' || st === 'ready' || st === 'review') {
      ready.push({ id:l.id, title:l.title || l.id, sub:l.summary || 'Verified and ready' });
    }
  }
  return {
    ready:ready.slice(0, 5),
    running:running.slice(0, 5),
    waiting:waiting.slice(0, 3),
    weekly:{ finishedAutonomously:ready.length, autoFixed:0, askedYou:waiting.length },
    clusters:[],
    recentTasks:active.slice(0, 6).map(l => ({
      id:l.id, title:l.title || l.id, sub:l.summary || '', who:l.agent || 'claude',
      updatedAt:Number(l.updatedAt) || Number(l.statusAt) || Number(l.lastActivityAt) || 0,
      lineId:l.id, lineTitle:l.title || l.id, whyBadge:'in Task',
      whyDetail:`Grouped in "${l.title || l.id}". Click to file into another Task or keep loose.`,
      state:l.status === 'waiting' ? 'ask' : l.status === 'working' ? 'run' : 'done',
      stateLabel:l.status === 'waiting' ? '1 question' : l.status === 'working' ? 'Running' : 'Ready',
    })),
  };
}

function loadAutopilotSummary(p, { force = false } = {}) {
  if (!p || p.myCanvases || p.quickLines || (typeof HOSTED !== 'undefined' && HOSTED) || typeof api !== 'function') return;
  const rec = AP_HOME.byProj.get(p.id);
  const rev = p.rev || '';
  if (!force && rec && (rec.pending || (rec.rev === rev && Date.now() - rec.at < 15000))) return;
  const entry = { ...(rec || {}), pending:true, rev, at:Date.now() };
  AP_HOME.byProj.set(p.id, entry);
  api(`${pathFor(p.id)}/autopilot-summary`).then(data => {
    AP_HOME.byProj.set(p.id, { data, rev, at:Date.now(), pending:false });
    if (project()?.id === p.id) paintAutopilotHome(project());
  }).catch(() => {
    const cur = AP_HOME.byProj.get(p.id);
    if (cur) cur.pending = false;
  });
}

// What stands on the Home right now: the lines asking you something, the ones finished, and the ones under way. The summary comes from
// the server and can be a moment old, so a line that has asked or started again since is shown as it is now, once.
const HOME_ROWS = 5;
// The summary's stock words say what the mark already does, so a row says what the line itself last said instead.
const HOME_STOCK = new Set(['Verified and ready', 'Running on Autopilot', 'Needs your decision to finish.', 'Needs your answer to finish.']);
function homeNow(p, data) {
  const byId = new Map(allLines(p).map(l => [l.id, l])), seen = new Set(), asks = [], done = [], runs = [];
  const add = (item, kind) => {
    const l = byId.get(item.id);
    if (seen.has(item.id) || l?.archived) return;
    seen.add(item.id);
    const mark = l && Array.isArray(l.stations) && typeof rowMark === 'function' ? rowMark(p, l) : '';
    const facts = l && Array.isArray(l.stations) && typeof rowFacts === 'function' ? rowFacts(l) : null;
    const stock = item.question || item.sub || '', own = !stock || HOME_STOCK.has(stock);
    const row = { id:item.id, title:l?.title || item.title, say:own ? facts?.words || '' : stock, own, at:Number(item.updatedAt) || facts?.at || 0 };
    if (mark === 'you' || (kind === 'ask' && mark !== 'run')) asks.push(row);
    else if (mark === 'run' || kind === 'run') {
      const took = l && mark === 'run' && typeof laneSince === 'function' ? laneSince(l).split(' · ')[1] || '' : '';
      runs.push({ ...row, agent:item.agent || l?.agent || '', took });
    } else done.push(row);
  };
  for (const x of data.waiting || []) add(x, 'ask');
  for (const x of data.running || []) add(x, 'run');
  for (const x of data.ready || []) add(x, 'done');
  return { asks, done:done.slice(0, Math.max(0, HOME_ROWS - asks.length)), runs:runs.slice(0, HOME_ROWS) };
}
// One row of a drawn line, as on the Line page: its mark on the line, the title, what it says, and the time or the one thing to do.
function homeRowHTML(p, x, { mark, agent = '', end = '' }) {
  return `<div class="hm-n is-${mark}"><span class="hm-nd">${lnMark(mark, agent)}</span><button type="button" class="hm-go" data-act="open-line" data-line="${esc(x.id)}"><strong data-no-i18n>${esc(x.title)}</strong>${x.say ? `<span class="hm-say"${x.own ? ' data-no-i18n' : ''}>${esc(x.say)}</span>` : ''}</button>${end}</div>`;
}

function autopilotFiledTasksHTML(p, tasks = []) {
  const filed = tasks.filter(t => !t.lineId || (t.lineTitle && t.title?.trim().toLowerCase() !== t.lineTitle.trim().toLowerCase()));
  if (!filed.length) return '';
  const rows = filed.map(t => homeRowHTML(p, t, {
    mark:t.state === 'run' ? 'run' : t.state === 'ask' ? 'ask' : 'ok', agent:t.who,
    end:`<button type="button" class="hm-ap-lpill" data-act="ap-task-why" data-task="${esc(t.id)}" aria-label="See why this task was filed here or move it">${ic('branch', 12)}<span>${esc(t.lineTitle || 'Loose')}</span></button>`,
  }));
  return `<section aria-label="Task filing"><h2>Task filing</h2>${rows.join('')}</section>`;
}

function homeAnswersHTML() {
  return '';
}
function paintAutopilotHome(p) {
  const host = $('#hmAutopilot');
  if (!host) return;
  const html = autopilotHomeHTML(p);
  if (host.dataset.h === html) return;
  const held = host.contains(document.activeElement) ? { ...document.activeElement.dataset } : null;
  host.innerHTML = host.dataset.h = html;
  host.parentElement.hidden = !html;
  if (typeof linesTranslateTree === 'function' && typeof linesIsZh === 'function' && linesIsZh()) linesTranslateTree(host);
  if (held?.act) $$('[data-act]', host).find(button => Object.entries(held).every(([key, value]) => button.dataset[key] === value))?.focus({ preventScroll:true });
}
function autopilotHomeHTML(p) {
  if (!p || p.myCanvases || p.quickLines || (typeof HOSTED !== 'undefined' && HOSTED)) return '';
  if (!allLines(p).length) return '';
  const data = AP_HOME.byProj.get(p.id)?.data || apFallbackSummary(p);
  const clusters = (data.clusters || []).filter(cl => cl && cl.sharedKey && !String(cl.sharedKey).toLowerCase().includes('[object ') && !String(cl.title || '').toLowerCase().includes('[object '));
  const w = data.weekly || { finishedAutonomously:0, autoFixed:0, askedYou:0 };

  const { asks, done, runs } = homeNow(p, data);
  const readyRows = [
    ...asks.map(x => homeRowHTML(p, x, { mark:'ask', end:`<button type="button" class="hm-act" data-act="need-reply" data-line="${esc(x.id)}">Answer</button>` })),
    ...done.map(x => homeRowHTML(p, x, { mark:'ok', end:x.at ? `<span class="hm-rc-when" data-t="${x.at}">${esc(recentAgo(x.at))}</span>` : '' })),
  ].join('') || '<p class="hm-ap-empty">All caught up — finished, self-verified work appears here.</p>';

  const runRows = runs.length
    ? runs.map(x => homeRowHTML(p, x, { mark:'run', agent:x.agent, end:x.took ? `<span class="hm-rc-when">${esc(x.took)}</span>` : '' })).join('')
    : '<div class="hm-ap-empty-row"><p class="hm-ap-empty">Nothing running right now — hand off a goal and let Autopilot handle the steps.</p><button type="button" class="hm-act" data-act="new-line">New task</button></div>';

  const n = (count, words) => (count ? `<span><strong>${count}</strong> ${words}</span>` : '');
  const tallied = n(w.finishedAutonomously, 'finished on their own') + n(w.autoFixed, 'auto-fixed') + n(w.askedYou, 'asked you');
  const tally = tallied ? `<footer class="hm-ap-tally">${tallied}</footer>` : '';

  const clustersHTML = clusters.length ? `<section class="hm-ap-clusters" aria-label="Auto-formed Tasks">${clusters.map(cl => {
    const open = AP_HOME.openClusters.has(cl.id);
    return `<div class="hm-ap-cluster">
      <div class="hm-ap-cl-head">
        <span class="hm-ap-badge">Auto-formed</span>
        <strong>${esc(cl.title)}</strong>
        <span class="hm-ap-cl-sub">${cl.tasks.length} loose tasks touching <code>${esc(cl.sharedKey)}</code> · ~${cl.briefTokens || 120} tokens Brief</span>
        <div class="hm-ap-cl-acts">
          <button type="button" class="btn sm ghost-b" data-act="ap-cluster-toggle" data-cluster="${esc(cl.id)}" aria-expanded="${open}">${open ? 'Hide details' : 'See how it formed'}</button>
          <button type="button" class="btn sm ghost-b" data-act="ap-cluster-undo" data-cluster="${esc(cl.id)}" data-title="${esc(cl.title)}">Undo</button>
        </div>
      </div>
      ${open ? `<div class="hm-ap-cl-body"><p>${esc(cl.reason)}</p><ul>${cl.tasks.map(t => `<li><button type="button" class="link" data-act="open-line" data-line="${esc(t.id)}">${esc(t.title)}</button><span>${esc(t.file || '')}</span></li>`).join('')}</ul></div>` : ''}
    </div>`;
  }).join('')}</section>` : '';

  return `<section class="hm-ap" aria-label="Autopilot overview">
    <div class="hm-ap-grid">
      <article class="hm-ap-card">
        <header class="hm-ap-head"><h2>Ready for you</h2></header>
        <div class="hm-ap-list">${readyRows}</div>
      </article>
      <article class="hm-ap-card">
        <header class="hm-ap-head"><h2>Running on Autopilot</h2></header>
        <div class="hm-ap-list is-live">${runRows}</div>
        ${tally}
      </article>
    </div>
    ${clustersHTML}
    ${autopilotFiledTasksHTML(p, data.recentTasks)}
  </section>`;
}

function apClosePop() {
  AP_HOME.pop?.remove();
  AP_HOME.pop = null;
  AP_HOME.popAnchor = null;
}

ACT['ap-cluster-toggle'] = el => {
  const id = el.dataset.cluster; if (!id) return;
  if (AP_HOME.openClusters.has(id)) AP_HOME.openClusters.delete(id);
  else AP_HOME.openClusters.add(id);
  refreshDesk();
};

ACT['ap-cluster-undo'] = async el => {
  const p = project(), id = el.dataset.cluster, title = el.dataset.title || 'Auto-formed Task';
  if (!p || !id) return;
  try {
    await api(`${pathFor(p.id)}/undo-auto-form`, { method:'POST', body:{ lineId:id } });
    loadAutopilotSummary(p, { force:true });
    if (typeof toast === 'function') {
      toast(`Unpacked “${title}” — PenEcho will keep those tasks separate`, {
        label:'Restore',
        fn:async () => {
          await api(`${pathFor(p.id)}/undo-auto-form`, { method:'POST', body:{ lineId:id, restore:true } });
          loadAutopilotSummary(p, { force:true });
        },
      });
    }
  } catch (err) {
    if (typeof toast === 'function') toast(err.message);
  }
};

ACT['ap-task-why'] = el => {
  const p = project(), taskId = el.dataset.task;
  if (!p || !taskId) return;
  if (AP_HOME.pop && AP_HOME.popAnchor === el) { apClosePop(); return; }
  apClosePop();
  const data = AP_HOME.byProj.get(p.id)?.data || apFallbackSummary(p);
  const task = (data.recentTasks || []).find(t => t.id === taskId);
  if (!task) return;
  const targets = allLines(p).filter(l => l && !l.archived && !l.closed && l.id !== task.lineId).slice(0, 6);
  const pop = document.createElement('div');
  pop.className = 'hm-ap-pop';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', 'Why this task is here');
  pop.innerHTML = `<div class="hm-ap-pop-head"><strong>Why it is here</strong><button type="button" class="icon-btn tiny" data-pop-close aria-label="Close">${ic('x', 13)}</button></div>
    <p class="hm-ap-pop-why">${esc(task.whyDetail)}</p>
    <div class="hm-ap-pop-sec">Move to another Task (PenEcho learns for next time)</div>
    <div class="hm-ap-pop-list">
      ${targets.map(l => `<button type="button" class="hm-ap-pop-item" data-move-line="${esc(l.id)}" data-move-title="${esc(l.title || l.id)}">${ic('branch', 13)}<span>${esc(l.title || l.id)}</span></button>`).join('')}
      ${task.lineId ? `<button type="button" class="hm-ap-pop-item is-loose" data-move-line="" data-move-title="">${ic('x', 13)}<span>Keep loose (no Task)</span></button>` : ''}
    </div>`;
  document.body.append(pop);
  AP_HOME.pop = pop; AP_HOME.popAnchor = el;
  const r = el.getBoundingClientRect();
  const vw = window.innerWidth || 1280, vh = window.innerHeight || 800;
  const pw = pop.offsetWidth || 300, ph = pop.offsetHeight || 220;
  const left = Math.max(8, Math.min(r.right - pw, vw - pw - 8));
  // Strictly clamp below the 46px consistent top header bar (PE-1552).
  let top = r.bottom + 8;
  if (top + ph > vh - 8 && r.top - ph - 8 >= 54) top = r.top - ph - 8;
  top = Math.max(54, Math.min(top, Math.max(54, vh - ph - 8)));
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
  pop.addEventListener('click', async e => {
    if (e.target.closest('[data-pop-close]')) { apClosePop(); return; }
    const btn = e.target.closest('[data-move-line]');
    if (!btn) return;
    const prevLineId = task.lineId || '', prevLineTitle = task.lineTitle || '';
    const nextLineId = btn.dataset.moveLine || '', nextLineTitle = btn.dataset.moveTitle || '';
    apClosePop();
    try {
      await api(`${pathFor(p.id)}/move-task`, { method:'POST', body:{ taskId:task.id, taskTitle:task.title, lineId:nextLineId, lineTitle:nextLineTitle } });
      loadAutopilotSummary(p, { force:true });
      if (typeof toast === 'function') {
        toast(nextLineId ? `Moved to “${nextLineTitle}” · Learned for next time` : 'Kept as a loose quick task', {
          label:'Undo',
          fn:async () => {
            await api(`${pathFor(p.id)}/move-task`, { method:'POST', body:{ taskId:task.id, taskTitle:task.title, lineId:prevLineId, lineTitle:prevLineTitle } });
            loadAutopilotSummary(p, { force:true });
          },
        });
      }
    } catch (err) {
      if (typeof toast === 'function') toast(err.message);
    }
  });
  setTimeout(() => {
    const out = ev => {
      if (!AP_HOME.pop || AP_HOME.pop.contains(ev.target) || AP_HOME.popAnchor?.contains(ev.target)) return;
      apClosePop();
      document.removeEventListener('pointerdown', out);
    };
    document.addEventListener('pointerdown', out);
  }, 0);
};
