// The brief beside a Line: what happens now and what is next.
function lineBriefHelpers(m, life) {
  const tasks = m?.tasks || [];
  const work = tasks.length ? tasks : (m?.items || []).filter(i => i.type === 'sub');
  const stepKey = ['changes', 'build', 'design', 'plan', 'idea'].find(step => work.some(i => i.step === step))
    || (tasks.length ? 'changes' : 'idea');
  const serverStage = life?.brief?.stageHelpers?.[stepKey];
  const fallback = DEFAULT_STAGE_HELPERS[stepKey] || DEFAULT_STAGE_HELPERS.changes;
  const stageTasks = tasks.filter(t => t.step === stepKey);
  const usedSkills = [...new Set(stageTasks.flatMap(t => t.skills || []))];
  const usedOps = [...new Set(stageTasks.flatMap(t => t.challengers || []))];
  const skills = [...new Set([...usedSkills, ...(serverStage?.skills || fallback.skills || [])])].slice(0, 3);
  const opinions = [...new Set([...usedOps, ...(serverStage?.opinions || fallback.opinions || [])])].slice(0, 3);
  return { line:serverStage?.line || fallback.line, skills, opinions };
}

function lineBriefNow(p, l, m, life) {
  const MAX_NOW = 380;
  const b = life?.brief;
  if (b?.now) {
    const s = String(b.now).replace(/\s+/g, ' ').trim();
    if (s.length <= MAX_NOW) return s;
    const sents = s.split(/(?<=[.!?。！？])\s+/).map(x => x.trim()).filter(Boolean);
    let out = '';
    for (const x of sents) {
      const next = out ? `${out} ${x}` : x;
      if (next.length <= MAX_NOW) { out = next; continue; }
      if (!out) out = endSentence(clipClean(x, MAX_NOW));
      break;
    }
    return out || clipClean(s, MAX_NOW);
  }
  const stations = l.stations || [];
  const doneWorks = stations.filter(s => isWork(s) && !s.off && s.state === 'done' && s.challenge?.role !== 'brief' && (workResultText(p, s) || s.summary));
  const textOf = s => String(s?.summary || workResultText(p, s) || '');
  const latest = doneWorks.at(-1);
  if (latest) {
    const explicit = extractExplicitNow(workResultText(p, latest));
    if (explicit) return endSentence(explicit);
  }
  if (!doneWorks.length) {
    return (typeof lineWorking === 'function' && lineWorking(l)) ? 'Working on this Task…' : stations.length ? 'Ready for your review.' : 'Ready to start.';
  }
  const nonChallenge = doneWorks.filter(s => !s.challenge);
  const latestFix = latest?.challenge?.role === 'feedback' ? latest : null;
  const latestMain = latestFix
    ? (doneWorks.find(s => s.id && s.id === latestFix.challenge?.work) || nonChallenge.at(-1) || null)
    : latest;
  const buildTask = (m?.tasks || []).find(t => t.step === 'build' && t.runs.some(r => r.kind === 'work' && r.s.state === 'done' && !r.s.off));
  const buildWork = buildTask?.runs.find(r => r.kind === 'work' && r.s.state === 'done' && !r.s.off)?.s || null;
  const baseWork = buildWork
    || nonChallenge.find(s => s.diff && (s.diff.add || s.diff.del || s.diff.files))
    || nonChallenge.find(s => {
      const ask = stepAskWords(l, s);
      return STEP_BUILD_RE.test(ask) && !STEP_PLAN_RE.test(ask) && !STEP_DESIGN_RE.test(ask);
    })
    || (latestMain && nonChallenge.length >= 2 && briefExcerpt(textOf(latestMain), 140).length < 110
      ? nonChallenge[nonChallenge.indexOf(latestMain) - 1] || null
      : null);

  const chosen = [];
  for (const s of [baseWork, latestMain, latestFix]) {
    if (s && !chosen.includes(s)) chosen.push(s);
  }
  const parts = [];
  let usedLen = 0;
  for (let i = 0; i < chosen.length; i++) {
    const sentences = extractBriefSentences(textOf(chosen[i]));
    if (!sentences.length) continue;
    const leftAfter = chosen.length - 1 - i;
    const fairCap = leftAfter > 0
      ? Math.max(120, Math.min(200, MAX_NOW - usedLen - leftAfter * 95))
      : (MAX_NOW - usedLen);
    let addedForWork = 0;
    let workLen = 0;
    for (const rawS of sentences) {
      const s = endSentence(rawS);
      if (!s) continue;
      if (parts.some(prev => isSimilarSentence(prev, s))) continue;
      const sep = parts.length ? 1 : 0;
      const fitsTotal = usedLen + sep + s.length <= MAX_NOW;
      const fitsFair = addedForWork === 0
        ? (usedLen + sep + s.length <= MAX_NOW - leftAfter * 60)
        : (workLen + 1 + s.length <= fairCap && fitsTotal);
      if (fitsTotal && fitsFair) {
        parts.push(s);
        usedLen += sep + s.length;
        workLen += (addedForWork ? 1 : 0) + s.length;
        addedForWork++;
        continue;
      }
      if (!parts.length) {
        const clipped = clipClean(rawS, MAX_NOW);
        if (clipped) {
          const ended = endSentence(clipped);
          parts.push(ended);
          usedLen += ended.length;
          addedForWork++;
        }
        break;
      }
      break;
    }
  }
  return parts.join(' ') || 'Ready for your review.';
}

function lineBriefHTML(p, l, m, life, { inDrawer = false } = {}) {
  const b = life?.brief;
  const firstAsk = (l.stations || []).find(s => s.kind === 'ask' && !s.challenge);
  const askedRaw = b?.asked || (firstAsk?.text ? `“${stepPlain(typeof askOnly === 'function' ? askOnly(firstAsk.text) : firstAsk.text, 180)}”` : `“${l.title || ''}”`);
  const nowRaw = lineBriefNow(p, l, m, life);
  const docPath = b?.docPath || l.topicPath || '';
  const docLabel = docPath ? (docPath.length > 32 ? docPath.split('/').slice(-2).join('/') : docPath) : '';
  const helpers = lineBriefHelpers(m, life);
  const needs = m?.needs || { decisions:[], next:null, footnotes:{ notChecked:[], openTasks:[] }, realDecisions:[] };
  const decItems = needs.decisions || [];
  const next = needs.next || null;
  const realDecisions = needs.realDecisions || [];
  const ncList = needs.footnotes?.notChecked || [];
  const openList = needs.footnotes?.openTasks || [];
  const lineTokens = typeof tokenLineHTML === 'function' ? tokenLineHTML(l) : '';
  const briefTokens = b?.tokens || Math.max(1, Math.ceil((askedRaw.length + nowRaw.length) / 4));

  // The Brief links to each pending decision in the task feed.
  const needsSection = decItems.length ? `<div class="lb-sec is-needs">
      <div class="lb-k">Needs you</div>
      <div class="lb-left-list">${decItems.map(item => `<div class="lb-left-row is-pointer"><span class="lb-need-dot" aria-hidden="true"></span><span class="lb-left-t">${esc(item.text)}</span>${leftActionButtonHTML(l, item)}</div>`).join('')}</div>
    </div>` : '';

  // 2. Compact 1-line Next step (direct 1-click Start synced with thread #lpNext).
  let nextSection = '';
  if (next) {
    const line = esc(l.id), key = esc(next.key || next.work?.id || '');
    const primary = next.steps?.[0];
    const nextLabel = next.kind === 'chosen' ? next.title : (primary?.label || next.title || 'Continue');
    const actionBtn = primary?.compose
      ? `<button type="button" class="lt-btn is-ghost lb-next-go" data-act="lt-next-compose" data-line="${line}" data-placeholder="${esc(primary.placeholder || 'Describe what you want…')}">Describe</button>`
      : primary?.ask
        ? `<button type="button" class="lt-btn is-ghost lb-next-go" data-act="lt-next-go" data-line="${line}" data-key="${key}" data-path="${esc(primary.path || '')}" data-ask="${esc(primary.ask)}" data-title="${esc(nextLabel)}"${next.kind === 'decline' ? ' data-decline="1"' : ''} title="${esc(nextSay(primary.ask))}">Start</button>`
        : '';
    nextSection = `<div class="lb-sec is-next">
      <div class="lb-k">Next step</div>
      <div class="lb-next-row">
        <span class="lb-next-t">${esc(nextLabel)}</span>
        ${actionBtn}
        <button type="button" class="lb-next-off" data-act="lt-next-off" data-line="${line}" data-key="${key}" data-work="${esc(next.work?.id || '')}" title="Not now" aria-label="Dismiss next step">×</button>
      </div>
    </div>`;
  }

  // 6. Quiet footnotes at bottom of Brief (no Start buttons, never counted in Needs you).
  const ncKey = `nc:${l.id}`, openKey = `open:${l.id}`;
  const ncOpen = LINE_LIFE.footnotesOpen.has(ncKey);
  const openOpen = LINE_LIFE.footnotesOpen.has(openKey);
  const footParts = [];
  if (ncList.length) {
    const label = `${ncList.length} ${ncList.length === 1 ? 'thing' : 'things'} not checked`;
    footParts.push(`<div class="lb-fn-group">
      <button type="button" class="lb-fn-btn" data-act="lt-footnotes-toggle" data-key="${esc(ncKey)}" aria-expanded="${ncOpen}">${esc(label)}</button>
      ${ncOpen ? `<ul class="lb-fn-list">${ncList.map(it => `<li>${it.workId ? `<button type="button" class="lb-fn-item" data-act="line-work" data-line="${esc(l.id)}" data-step="${esc(it.workId)}">${esc(it.text)}</button>` : `<span>${esc(it.text)}</span>`}</li>`).join('')}</ul>` : ''}
    </div>`);
  }
  if (openList.length) {
    const label = `${openList.length} planned ${openList.length === 1 ? 'item' : 'items'} not started`;
    footParts.push(`<div class="lb-fn-group">
      <button type="button" class="lb-fn-btn" data-act="lt-footnotes-toggle" data-key="${esc(openKey)}" aria-expanded="${openOpen}">${esc(label)}</button>
      ${openOpen ? `<ul class="lb-fn-list">${openList.map(it => `<li>${it.workId ? `<button type="button" class="lb-fn-item" data-act="line-work" data-line="${esc(l.id)}" data-step="${esc(it.workId)}">${esc(it.text)}</button>` : `<span>${esc(it.text)}</span>`}</li>`).join('')}</ul>` : ''}
    </div>`);
  }
  const footnotesSection = footParts.length ? `<div class="lb-sec is-footnotes">${footParts.join('')}</div>` : '';

  return `${inDrawer ? '' : '<div class="lb-resize" id="lpBriefResize" role="separator" aria-orientation="vertical" aria-label="Resize Brief panel" title="Drag to resize · Double-click to reset"></div>'}<div class="lb-inner${inDrawer ? ' is-drawer' : ''}">
    ${inDrawer ? '' : `<header class="lb-head"><h4>Brief${docPath ? ` <button type="button" class="lb-doc-link" data-act="life-open-doc" data-doc="${esc(docPath)}" title="Open ${esc(docPath)}"><code>${esc(docLabel)}</code></button>` : ''}</h4></header>`}
    ${life?.autoFormed ? '<p class="lb-auto"><span class="hm-ap-badge">Auto-formed</span> Gathered from related tasks</p>' : ''}
    ${needsSection}
    ${nextSection}
    ${window.CodeMapImpact?.slot(l) || ''}
    <div class="lb-sec">
      <div class="lb-k">Asked for</div>
      <p class="lb-p">${esc(askedRaw)}</p>
    </div>
    <div class="lb-sec">
      <div class="lb-k">Now</div>
      <p class="lb-p">${esc(nowRaw)}</p>
    </div>
    <div class="lb-sec">
      <div class="lb-k">Helpers on the current step</div>
      <div class="lb-help-card">
        <p class="lb-help-line">${esc(helpers.line)}</p>
        <div class="lb-chips">${helpers.skills.map(h => `<span class="lt-pill sk">${esc(h)}</span>`).join('')}${helpers.opinions.map(h => `<span class="lt-pill op">${esc(h)}</span>`).join('')}</div>
      </div>
    </div>
    ${realDecisions.length ? `<div class="lb-sec">
      <div class="lb-k">Decisions</div>
      <div class="lb-dec">${realDecisions.map(d => `<b>${esc(lineShortDate(d.when) || d.when)}</b><span>${d.taskId ? `<button type="button" class="lb-dec-link" data-act="lt-goto" data-line="${esc(l.id)}" data-task="${esc(d.taskId)}">${esc(stepPlain(d.what, 110))}</button>` : esc(stepPlain(d.what, 110))}</span>`).join('')}</div>
    </div>` : ''}
    ${footnotesSection}
    <footer class="lb-foot">
      <span>Brief ~${briefTokens} tokens · read by every fresh AI</span>
      ${lineTokens ? `<div class="lb-tokens">${lineTokens}</div>` : ''}
    </footer>
  </div>`;
}

// Helpers that stepped in: each Challenger with what it checked, what it found and what fixed it.
function helperRelay(l) {
  const out = [];
  for (const b of l?.stations || []) {
    if (!isWork(b) || b.off || b.challenge?.role !== 'brief') continue;
    const target = lineStation(l, b.challenge.work);
    const fix = l.stations.find(x => isWork(x) && !x.off && x.challenge?.role === 'feedback' && x.challenge.work === b.challenge.work && x.index > b.index) || null;
    const skills = target ? (stepAsksOf(l, target).find(a => a.skills?.length)?.skills || []) : [];
    const n = parseInt(String(b.challenge.verdict || ''), 10) || 0;
    const clean = /^(nothing|not applicable)/i.test(b.challenge.verdict || '');
    out.push({ brief:b, target, fix, skills, names:b.challenge.names || [], verdict:b.challenge.verdict || '', n, clean });
  }
  return out;
}
function relayStatus(r) {
  if (r.brief.state === 'active') return { cls:'is-run', text:'Checking' };
  if (r.fix?.state === 'active') return { cls:'is-run', text:'Fixing' };
  if (r.clean) return { cls:'is-done', text:'Nothing to fix' };
  if (r.fix?.state === 'done') {
    const need = [r.brief, r.fix].filter(needsReview).length;
    return need ? { cls:'is-review', text:'Fixed · to review' } : { cls:'is-done', text:'Fixed · reviewed' };
  }
  return { cls:'is-fix', text:r.n ? `${r.n} to fix` : 'To fix' };
}
function relayTitle(r) {
  const who = challengeNames({ names:r.names }), what = r.target ? displayRunLabel(r.target) : 'a Run';
  if (r.brief.state === 'active') return `${who} is checking ${what}`;
  if (r.clean) return `${who} checked ${what}: nothing to fix`;
  if (r.fix?.state === 'done') return `${who} found ${r.n ? stepCount(r.n, 'issue') : 'issues'} in ${what}; ${displayRunLabel(r.fix)} fixed them`;
  return `${who} found ${r.n ? stepCount(r.n, 'issue') : 'issues'} in ${what}`;
}
function relayHTML(l) {
  const relay = helperRelay(l);
  if (!relay.length) return '';
  const on = LINE_LIFE.line === l.id && LINE_LIFE.mode === 'proof' ? Number(LINE_LIFE.arg) || 0 : -1;
  return `<div class="lp-relay">
    <div class="lp-relay-head"><strong>How helpers stepped in</strong></div>
    <div class="lp-relay-list">${relay.map((r, idx) => { const st = relayStatus(r); return `<button type="button" class="lp-relay-row${on === idx ? ' on' : ''}" data-act="life-open" data-mode="proof" data-arg="${idx}">
      <span class="lp-relay-step">Check</span>
      <span class="lp-relay-main"><strong>${esc(relayTitle(r))}</strong><span>${esc(stepPlain(r.fix?.out || r.brief.out || ''))}</span></span>
      <span class="lp-relay-state ${st.cls}">${esc(st.text)}</span>${ic('right', 14)}
    </button>`; }).join('')}</div>
  </div>`;
}

// Server Brief (line-grouping.js): loaded once per change of the project.
function lineLifecycleKey(p, l) { return `${p?.id || ''}:${l?.slug || l?.id || ''}`; }
function seedLineLifecycle(p, l, data, rev = '') {
  if (!p || !l || data === undefined) return;
  const k = lineLifecycleKey(p, l);
  LINE_LIFE.cache.set(k, { data:data || null, rev:rev || p.rev || '', at:Date.now(), pending:false });
}
function loadLineLifecycle(p, l, { force = false } = {}) {
  if (!p || !l || (typeof HOSTED !== 'undefined' && HOSTED) || typeof api !== 'function') return;
  if (!$('#lpBrief') && !$('#lpLifecycle')) return;
  if (!force && typeof lineNeedsFull === 'function' && lineNeedsFull(p, l.id) && !S.noLineOpenApi) return;
  const k = lineLifecycleKey(p, l), rev = p.rev || '';
  const prev = LINE_LIFE.cache.get(k);
  if (!force && prev && (prev.pending || (prev.rev === rev && Date.now() - prev.at < 15000))) return;
  LINE_LIFE.cache.set(k, { ...(prev || {}), pending:true, rev, at:Date.now() });
  api(`${pathFor(p.id)}/lines/${encodeURIComponent(l.slug || l.id)}/lifecycle`).then(res => {
    LINE_LIFE.cache.set(k, { data:res?.lifecycle || null, rev, at:Date.now(), pending:false });
    if (project()?.id === p.id && S.route?.view === 'line' && S.route.line === l.id) paintLineLifecycle(p, l);
  }).catch(() => {
    const cur = LINE_LIFE.cache.get(k);
    if (cur) cur.pending = false;
  });
}

function loadTaskDocs(p, l, tasks) {
  if (!p || !l || typeof loadDoc !== 'function' || !Array.isArray(tasks)) return;
  if (typeof lineNeedsFull === 'function' && lineNeedsFull(p, l.id) && !(typeof HOSTED !== 'undefined' && HOSTED) && !S.noLineOpenApi) return;
  let queued = 0;
  const enqueue = s => {
    const stoppedReadable = s && (s.state === 'error' || (s.state === 'off' && s.off !== 'discarded'));
    const waitingReadable = s && s.state === 'wait'
      && !(typeof workAsking === 'function' && workAsking(l, s)?.kind === 'tool')
      && Boolean(s.out || s.endedAt || s.outputs?.length);
    if (!isWork(s) || !s.detail || s.fullOut || (s.state !== 'done' && !stoppedReadable && !waitingReadable)) return;
    const k = `${p.id}:${s.detail}`;
    const sig = typeof workDocSig === 'function' ? workDocSig(p, s) : '';
    const prevMeta = LINE_LIFE.docMeta?.get(k);
    if (typeof workDocCacheFresh === 'function' ? workDocCacheFresh(p, s) : LINE_LIFE.docs.has(k)) return;
    const force = Boolean(prevMeta && prevMeta.sig !== sig);
    if (typeof setWorkDocCache === 'function') setWorkDocCache(p, s, null, { sig, pending:true });
    else LINE_LIFE.docs.set(k, null);
    queued++;
    (force ? loadDoc(p, s.detail, { force:true }) : loadDoc(p, s.detail)).then(doc => {
      const text = docResultText(doc);
      if (typeof setWorkDocCache === 'function') setWorkDocCache(p, s, text, { sig, mtime:doc?.mtime });
      else LINE_LIFE.docs.set(k, text);
      const cur = project(), line = cur && lineById(cur, l.id);
      if (line && S.route?.view === 'line' && S.route.line === l.id) paintLineLifecycle(cur, line);
    }).catch(() => {
      if (typeof setWorkDocCache === 'function') setWorkDocCache(p, s, '', { sig, failed:true });
      else LINE_LIFE.docs.set(k, '');
    });
  };
  // Load each turn's primary result first (newest to oldest), including all runs of the latest visible turn first so fallback loads do not expand late.
  const newest = tasks.at(-1);
  if (newest) {
    if (Array.isArray(newest.resultRuns)) {
      for (const item of newest.resultRuns) if (item?.run?.s) enqueue(item.run.s);
    }
    const wfRes = newest.workflow?.resultStepId ? newest.runs.find(r => r.s.id === newest.workflow.resultStepId) : null;
    if (wfRes) enqueue(wfRes.s);
    if (newest.mainRun) enqueue(newest.mainRun.s);
    for (let j = newest.runs.length - 1; j >= 0; j--) {
      enqueue(newest.runs[j].s);
      if (queued >= 16) return;
    }
  }
  for (let i = tasks.length - 2; i >= 0; i--) {
    const t = tasks[i];
    if (Array.isArray(t.resultRuns)) {
      for (const item of t.resultRuns) if (item?.run?.s) enqueue(item.run.s);
    }
    const wfRes = t.workflow?.resultStepId ? t.runs.find(r => r.s.id === t.workflow.resultStepId) : null;
    if (wfRes) enqueue(wfRes.s);
    if (t.mainRun) enqueue(t.mainRun.s);
    const lastRun = t.runs.at(-1);
    if (lastRun && lastRun !== t.mainRun) enqueue(lastRun.s);
    if (queued >= 16) return;
  }
  for (let i = tasks.length - 1; i >= 0; i--) {
    for (const r of tasks[i].runs) {
      enqueue(r.s);
      if (queued >= 20) return;
    }
  }
}

function qCardIdentity(card) {
  if (!card?.dataset) return '';
  if ('qCard' in card.dataset) {
    return JSON.stringify([
      'topic',
      card.dataset.project || '',
      card.dataset.step || '',
      card.dataset.qCard || '',
      card.dataset.questionRev || '',
    ]);
  }
  if ('reqCard' in card.dataset) {
    return JSON.stringify([
      'tool',
      card.dataset.step || '',
      card.dataset.reqCard || '',
      card.dataset.launch || '',
      card.classList?.contains('is-multi-q') ? 'multi' : card.classList?.contains('is-approval') ? 'approval' : 'single',
    ]);
  }
  return '';
}
function stampTasksNode(el) {
  if (!el || el.nodeType !== 1) return;
  el._rawH = el.outerHTML;
  if (el.classList?.contains('lt-groups')) {
    for (const row of el.children) stampTasksNode(row);
  } else if (el.classList?.contains('lt-row') && el.classList?.contains('is-open')) {
    for (const part of el.children) stampTasksNode(part);
  } else if (el.classList?.contains('lt-body')) {
    for (const sec of el.children) sec._rawH = sec.outerHTML;
  }
}
function stampTasksRaw(root) {
  if (!root || !root.querySelector?.('.q-card, .lp-note-edit')) return;
  for (const child of root.children) stampTasksNode(child);
}
function sameTaskNodes(oldNodes, newNodes) {
  if (oldNodes.length !== newNodes.length) return false;
  for (let i = 0; i < oldNodes.length; i++) {
    const a = oldNodes[i], b = newNodes[i];
    if (a.nodeType !== b.nodeType) return false;
    const ah = a.nodeType === 1 ? (a._rawH ?? a.outerHTML) : a.textContent;
    const bh = b.nodeType === 1 ? b.outerHTML : b.textContent;
    if (ah !== bh) return false;
  }
  return true;
}
function ancestorChain(el, root) {
  const chain = [];
  for (let n = el; n; n = n.parentNode) {
    chain.push(n);
    if (n === root) return chain;
  }
  return null;
}
