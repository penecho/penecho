// The steps of a workflow, their rounds and agents. What a check found is in findings.js, the bar under the steps in relay.js.
function wfStepDurationText(step, station) {
  if (step?.state === 'running' || station?.state === 'active') {
    const start = Number(step?.startedAt) || Number(station?.startedAt) || 0;
    if (start > 0) return wfFormatDuration(Math.max(0, Date.now() - start));
    return typeof formatRunElapsed === 'function' && station ? formatRunElapsed(station) : '';
  }
  if (Number.isFinite(step?.durationMs) && step.durationMs >= 0) return wfFormatDuration(step.durationMs);
  if (Number.isFinite(step?.startedAt) && Number.isFinite(step?.endedAt) && step.endedAt >= step.startedAt) {
    return wfFormatDuration(step.endedAt - step.startedAt);
  }
  if (Number.isFinite(station?.startedAt) && Number.isFinite(station?.endedAt) && station.endedAt >= station.startedAt) {
    return wfFormatDuration(station.endedAt - station.startedAt);
  }
  return String(station?.took || '');
}

function wfStepKind(step, station) {
  const st = step?.state || 'next';
  if (st === 'done') return 'done';
  if (st === 'running' || station?.state === 'active') return 'run';
  if (st === 'waiting') return 'wait';
  if (st === 'stopped' || st === 'error' || station?.state === 'error' || station?.off === 'stopped') return 'bad';
  if (st === 'skipped') return 'skip';
  return step?.cond ? 'cond' : 'next';
}


// The latest spoken update or thought summary beneath a running Work comes from its activity rows.
const LN_PROG_WORDS = 300;
// Something a person should not have to read: a command, a long or absolute path, a web address, code.
const LN_PROG_CODE = /\$\s*\(|\\[A-Za-z]{2,}|&&|\|\||=>|\b[A-Z][A-Z0-9_]{2,}=\S|(?:^|\s)--?[a-z][\w-]*[= ]\S|https?:\/\/|(?:^|[\s(])(?:~|\/Users|\/tmp|\/var|\/private|\/home|[A-Za-z]:\\)[\\/]|(?:[\w.@-]+[\\/]){4,}\w|\{[^}]*;[^}]*\}/;
const LN_PROG_CMD = /^(?:node|npm|npx|pnpm|yarn|git|gh|rg|grep|sed|awk|cat|ls|cd|curl|wget|python3?|bash|sh|zsh|swift|xcodebuild|open|kill|pkill|ps|lsof|brew|docker|make|cargo|go|tsc|jq|find|xargs|head|tail|wc|echo|printf|export|chmod|mkdir|rm|mv|cp|ssh|scp)\s+\S/;
const LN_PROG_LITERAL = /^(?:\{\s*(?:["}]|$)|\[\s*(?:["{\[\]\d-]|(?:true|false|null)\b|$)|["'][^"']+["']\s*:|[$%]\s+\S)/;
// A sentence with a command in it, in or out of backticks.
function lnProgCode(sentence) {
  const trimmed = sentence.trim();
  if (LN_PROG_CODE.test(trimmed) || LN_PROG_CMD.test(trimmed) || LN_PROG_LITERAL.test(trimmed)) return true;
  for (const m of sentence.matchAll(/`([^`\n]+)`/g)) if (m[1].length > 48 || (/\s/.test(m[1].trim()) && LN_PROG_CMD.test(m[1].trim()))) return true;
  return false;
}
const lnProgWordCount = s => (s.match(/[\u3040-\u30ff\u4e00-\u9fff]/g) || []).length / 2 + s.replace(/[\u3040-\u30ff\u4e00-\u9fff]/g, ' ').split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w)).length;
// A short prose block from a spoken update or thought summary.
function lnSayWords(raw) {
  // Only the start of what was said is read, and a very long word is not weighed.
  const text = String(raw || '').slice(0, 3000).replace(/<!--[\s\S]*?(?:-->|$)/g, ' ').replace(/```[\s\S]*?(?:```|$)/g, ' ').replace(/<\/?[A-Za-z][^>\n]{0,200}>/g, ' ');
  const paras = []; let para = [];
  for (const line of text.split(/\r?\n/).map(s => s.trim())) {
    if (!line) { if (para.length) paras.push(para.join(' ')); para = []; continue; }
    // A table row, a rule and a heading say nothing about what is being done.
    if (/^\||^[-*_=]{3,}$|^#{1,6}\s/.test(line)) continue;
    if (LN_PROG_CMD.test(line) || LN_PROG_LITERAL.test(line)) continue;
    para.push(line.replace(/^(?:[-*•>]|\d+[.)])\s+/, ''));
  }
  if (para.length) paras.push(para.join(' '));
  for (const p of paras) {
    const good = [], parts = [];
    // "vs." and "e.g." end no sentence.
    for (const piece of p.split(/(?<=[.!?])\s+|(?<=[。！？])/)) {
      if (parts.length && /\b(?:vs|e\.g|i\.e|cf|approx|fig)\.$/i.test(parts[parts.length - 1])) parts[parts.length - 1] += ` ${piece}`; else parts.push(piece);
    }
    for (const sentence of parts) {
      // A link is its label; the address behind it is not read.
      const linked = sentence.slice(0, 600).replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
      if (lnProgCode(linked)) continue;
      const plain = linked.replace(/[*`#>|]+/g, '').replace(/\s+/g, ' ').trim();
      if (lnProgWordCount(plain) >= 2) good.push(plain);
    }
    if (!good.length) continue;
    const out = good.reduce((block, sentence) => block ? `${block}${/[。！？]$/.test(block) ? '' : ' '}${sentence}` : sentence, '');
    return out.length > LN_PROG_WORDS ? clipClean(out, LN_PROG_WORDS) : out;
  }
  return '';
}
function lnProgressOf(p, l, station) {
  if (!station?.id || station.state !== 'active' || station.reviewing || typeof activityOf !== 'function') return '';
  const a = activityOf(p, l);
  if (!a?.rows?.size) return '';
  const key = `${a.seq}:${a.rows.size}`, memo = (a.prog ||= new Map()).get(station.id);
  if (memo?.key === key) return memo.text;
  const rows = [...a.rows.values()];
  let text = '';
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    if (!r || r.step !== station.id) continue;
    if (r.kind === 'start') break;
    if (r.kind !== 'say') continue;
    text = lnSayWords(r.text);
    if (text) break;
  }
  a.prog.set(station.id, { key, text });
  return text;
}
const lnNowWords = (station, choosing = false) => choosing ? 'Choosing a workflow' : station?.reviewing ? 'Reviewing the work…' : '';
const lnProgressHTML = (p, l, station) => { const text = lnProgressOf(p, l, station); return text ? `<p class="ln-prog" data-no-i18n>${esc(text)}</p>` : ''; };
// The words under every running node of the Line, so the feed is drawn again only when they move.
const lnProgressSig = (p, l) => (l.stations || []).filter(s => isWork(s) && s.state === 'active' && !s.reviewing).map(s => `${s.id}:${lnProgressOf(p, l, s)}`).join('|');

function wfChangeMenuHTML(p, l, t, { label = 'Change', curWfId = '', isNone = false, chosenBy = '', icon = false, title = '' } = {}) {
  const line = esc(l.id), taskId = esc(t.id);
  const menuKey = `${l.id}:${t.id}`;
  const open = LINE_LIFE.wfChangeMenuKey === menuKey;
  const busy = LINE_LIFE.wfChangeBusy.has(l.id);
  const list = (typeof WF !== 'undefined' && Array.isArray(WF.list) ? WF.list : []).filter(w => w && w.enabled !== false && w.valid !== false);
  const items = list.length
    ? list.map(w => {
        const checked = !isNone && curWfId === w.id;
        const desc = checked && chosenBy ? `Chosen by ${chosenBy}` : (w.description || '');
        return `<button type="button" role="menuitemradio" aria-checked="${checked}" data-act="wf-change-pick" data-line="${line}" data-task="${taskId}" data-wf="${esc(w.id)}"${busy ? ' disabled' : ''}><div class="mi-n">${esc(w.name || w.id)}</div>${desc ? `<div class="mi-d">${esc(desc)}</div>` : ''}</button>`;
      }).join('')
    : '<div class="wf-menu-empty">Loading workflows…</div>';
  const menuHtml = open
    ? `<div class="wf-menu" role="menu" aria-label="Choose a workflow" data-wf-menu-key="${esc(menuKey)}">
        <div class="wf-menu-list">${items}</div>
        <hr>
        <button type="button" role="menuitemradio" aria-checked="${Boolean(isNone)}" data-act="wf-change-pick" data-line="${line}" data-task="${taskId}" data-wf="none"${busy ? ' disabled' : ''}><div class="mi-n">No workflow</div><div class="mi-d">Clear the pick and run it as one Run</div></button>
      </div>`
    : '';
  const btnTitle = title || (isNone ? 'Use a workflow' : 'Change workflow');
  const wfIcon = icon ? `<span class="lt-wf-pick-ic" aria-hidden="true">${ic('workflow', 12)}</span>` : '';
  return `<span class="wf-menuwrap"><button type="button" class="lt-wf-pick${isNone ? ' is-none' : ''}${open ? ' is-open' : ''}" aria-haspopup="menu" aria-expanded="${open}" data-act="wf-change-menu" data-line="${line}" data-task="${taskId}" title="${esc(btnTitle)}"${busy ? ' disabled' : ''}>${wfIcon}<span class="lt-wf-pick-lbl">${esc(label)}</span><span class="lt-wf-pick-chv" aria-hidden="true">${ic('down', 10)}</span></button>${menuHtml}</span>`;
}

function wfSubPartsHTML(p, l, step) {
  if (step?.type !== 'auto' || typeof subLinesOf !== 'function') return '';
  const subs = subLinesOf(p, l).filter(x => x && !x.archived && !x.closed &&
    LINE_STATUS.workflowOwnsPart(step, x, () => x.stations?.find(LINE_STATUS.isWork)?.startedAt));
  if (!subs.length) return '';
  const readOnly = typeof HOSTED !== 'undefined' && HOSTED?.read;
  const key = `${l.id}:wfsub:${step.workId || step.id || 'auto'}`;
  const why = lineRouteSay(l);
  const whyOpen = LINE_LIFE.subWhyOpen.has(key) ? LINE_LIFE.subWhyOpen.get(key) : true;
  const { filtersHtml, visible } = lnSubFilterSlice(subs, key);
  const metas = visible.map(sub => lnSubTimelineMeta(sub));
  const maxSec = Math.max(0, ...metas.map(m => m.totalSec));
  const showGantt = maxSec > 0 && (visible.length >= 2 || metas.some(m => m.switched));
  const swNotes = [...new Set(metas.map(m => m.switchNote).filter(Boolean))];
  const inspectBtn = step.workId
    ? `<button type="button" class="subl-link" data-act="wf-helper" data-line="${esc(l.id)}" data-step="${esc(step.workId)}" data-tab="sublines" data-helper="sub:${esc(visible[0]?.id || '')}">Compare in panel</button>`
    : '';
  return `<div class="wf-sub-parts subl is-wf-parts" role="region" aria-label="Subtasks">
    <div class="subl-head">
      <div class="subl-head-l">
        <span class="subl-k">Subtasks</span>
        <span class="subl-ratio">${lnSubRatioHTML(subs)}</span>
      </div>
      <div class="subl-head-r">
        ${inspectBtn}
        ${why ? `<button type="button" class="subl-link" data-act="lt-subs-why" data-key="${esc(key)}" data-result-focus="${esc(key)}:why" aria-expanded="${whyOpen}">${whyOpen ? 'Hide why' : 'Why split'}</button>` : ''}
      </div>
    </div>
    ${lnSubProgressRuleHTML(subs)}
    ${why && whyOpen ? `<div class="subl-why ln-why"><p>${why}</p></div>` : ''}
    ${filtersHtml}
    <div class="subl-list">${visible.map((sub, idx) => lnSubRowHTML(p, l, sub, { readOnly, extraCls:'wf-sub-part', gantt:showGantt ? { meta:metas[idx], maxSec } : null })).join('')}</div>
    ${swNotes.length ? `<div class="lt-g-why" data-no-i18n>${esc(swNotes.join(' '))}</div>` : ''}
  </div>`;
}


function workResultSkeletonHTML(s) {
  return s && !s.out && !s.fullOut
    ? '<div class="lt-res-skeleton" aria-hidden="true"><i class="wf-sk"></i><i class="wf-sk"></i><i class="wf-sk"></i></div>'
    : '';
}

// Unified Job Header Bar (Design 2): flush 0px-to-100% header showing workflow progress OR agent attribution,
// where clicking the header title opens the Node Detail panel.
function wfStripHTML(p, l, t, { mode = 'workflow', readOnly = false, inline = false } = {}) {
  const line = esc(l.id);
  const canEdit = !readOnly && !l.archived && !l.closed;
  const allowChange = wfPref('allowChange') && canEdit;
  const tag = inline ? 'span' : 'div';
  const cls = inline ? 'wf-strip is-inline' : 'wf-strip is-bar';
  if (mode === 'choosing') {
    const change = allowChange && !t.runs.some(r => r.s.state === 'done')
      ? wfChangeMenuHTML(p, l, t, { label:'Change', isNone:false }) : '';
    return change ? `<${tag} class="${cls}" role="region" aria-label="Choosing a workflow">${change}</${tag}>` : '';
  }
  if (mode === 'none') {
    const info = t.workflowNone || {};
    const canAct = allowChange && (t.running || !t.accepted);
    if (!canAct) return '';
    const undo = info.by === 'user' && info.prevWorkflowId
      ? `<button type="button" class="lt-wf-undo" data-act="wf-change-pick" data-line="${line}" data-task="${esc(t.id)}" data-wf="${esc(info.prevWorkflowId)}">Undo</button>` : '';
    return `<${tag} class="${cls}" role="region" aria-label="No workflow">${wfChangeMenuHTML(p, l, t, { label:'No workflow', isNone:true, icon:true, title:'Use a workflow' })}${undo}</${tag}>`;
  }
  return '';
}

function lnWfHeadHTML(p, l, t, { readOnly = false, stepsOpen = true, canToggleSteps = false, resultRun = null } = {}) {
  const wf = t.workflow, steps = wf?.steps || [], line = esc(l.id);
  const canEdit = !readOnly && !l.archived && !l.closed;
  const allowChange = wfPref('allowChange') && canEdit;
  const stations = steps.map(st => (st.workId ? stationById(l, st.workId) : null));
  // A Not started or Stopped Task with nothing running is not working, even if its workflow still says running.
  const idle = wf.state === 'running' && !l.starting && !(typeof lineWorking === 'function' && lineWorking(l))
    && (l.status === 'not-started' || l.status === 'stopped' || steps.some(st => st.idle));
  const kinds = steps.map((st, i) => {
    const k = wfStepKind(st, stations[i]);
    return idle && k === 'run' ? 'bad' : k;
  });
  const hasAsk = Boolean(t.waiting);
  const activeIdx = kinds.findIndex(k => k === 'run' || k === 'wait' || k === 'bad');
  const isLive = wf.state === 'running' && !hasAsk && !idle;
  const isAsk = hasAsk || wf.state === 'waiting';
  const isIdle = idle && !isAsk;
  const notStarted = isIdle && (l.status === 'not-started' || steps.some(st => st.idle && st.why === 'Not started'));
  const isBad = !isLive && !isAsk && !notStarted && (isIdle || wf.state === 'stopped' || kinds.some(k => k === 'bad'));
  const doneCount = kinds.filter(k => k === 'done').length;
  const askIdx = activeIdx >= 0 ? activeIdx : steps.findIndex((st, i) => {
    const station = stations[i];
    return station && (station.state === 'wait' || station.asked || (typeof workQuestions === 'function' && workQuestions(l, station).length));
  });
  const stepNum = (askIdx >= 0 ? askIdx : Math.max(0, doneCount - 1)) + 1;
  const subTxt = isLive ? `Step ${stepNum} of ${steps.length} · Working`
    : isAsk ? `Step ${stepNum} of ${steps.length} · Needs you`
    : notStarted ? `Step ${stepNum} of ${steps.length} · Not started`
    : isBad ? `Step ${stepNum} of ${steps.length} · Stopped`
    : `${doneCount} of ${steps.length} steps ran`;
  const subCls = isLive ? ' is-live' : isAsk ? ' is-ask' : isBad ? ' is-bad' : '';

  const inspectableStations = steps
    .map((st, i) => ({ st, station:stations[i], k:kinds[i] }))
    .filter(x => x.station && x.k !== 'skip' && x.station.state !== 'todo');
  const firstTarget = inspectableStations.find(x => x.k === 'run' || x.k === 'wait' || x.k === 'bad')?.station
    || inspectableStations[0]?.station
    || resultRun?.s
    || null;
  const wfWorkIds = inspectableStations.map(x => x.station.id);
  const headOpen = Boolean(S.lineSel?.id && wfWorkIds.includes(S.lineSel.id));

  const right = [];
  const isCurWf = isCurrentWorkflowRun(l, wf);
  if (wf.stalledReason && wf.state === 'running' && canEdit && isCurWf) {
    right.push(`<span class="lp-wf-badge is-stalled" title="${esc(wf.stalledReason)}">Stalled</span>`);
    right.push(`<button type="button" class="lt-btn is-primary" data-act="wf-line-retry-step" data-line="${line}">Retry</button>`);
  }
  if (wf.canChange && allowChange && isCurWf) {
    const step1 = steps[0] || {}, s1Id = step1.agentId || '';
    const step1Agent = (step1.agent && step1.agent !== s1Id) ? step1.agent : ((s1Id && typeof agentInfo === 'function' ? agentInfo(s1Id)?.name : '') || step1.agent || '');
    right.push(wfChangeMenuHTML(p, l, t, { label:'Change', curWfId:wf.id, chosenBy:step1Agent }));
  } else if ((wf.state === 'running' || isAsk) && canEdit && isCurWf) {
    right.push(wf.stopAfterCurrent
      ? '<span class="wf-why">Stopping after this step…</span>'
      : `<button type="button" class="lt-jhead-stop" data-act="wf-line-stop" data-line="${line}">Stop workflow</button>`);
  }
  if (canToggleSteps && wfPref('showSteps')) {
    const wkKey = `${l.id}:${t.id}`;
    right.push(`<button type="button" class="lt-jhead-toggle lt-wk" data-act="lt-steps" data-line="${line}" data-task="${esc(t.id)}" data-key="${esc(wkKey)}" data-result-focus="${esc(wkKey)}:wk" aria-expanded="${stepsOpen}"><span>Steps</span>${ic('down', 11)}</button>`);
  }
  const leftInner = `
      <span class="lt-jhead-ic" aria-hidden="true">${ic('workflow', 14)}</span>
      <span class="lt-jhead-name wf-name"${wf.description ? ` title="${esc(wf.description)}"` : ''}>${esc(wf.name || wf.id)}</span>
      <span class="lt-jhead-sub${subCls}"><span aria-hidden="true">· </span><span>${esc(subTxt)}</span></span>`;
  const leftEl = firstTarget
    ? `<button type="button" class="lt-jhead-l lt-jhead-hit${headOpen ? ' is-on' : ''}" data-act="line-work" data-line="${line}" data-step="${esc(firstTarget.id)}" data-wf-steps="${esc(wfWorkIds.join(','))}" data-result-focus="${esc(`${l.id}:${t.id}:wfagent`)}" aria-controls="lpPanel" aria-pressed="${headOpen}" title="Open in Node Detail (with step switcher)">${leftInner}</button>`
    : `<div class="lt-jhead-l">${leftInner}</div>`;
  return `<div class="lt-jhead is-wf wf-strip" role="region" aria-label="${esc(`Workflow: ${wf.name || wf.id}`)}">
    ${leftEl}
    ${right.length ? `<div class="lt-jhead-r">${right.join('')}</div>` : ''}
  </div>`;
}

function lnDirectHeadHTML(p, l, t, run, { readOnly = false, multiRun = false, stepsOpen = false, none = false } = {}) {
  const s = run?.s;
  if (!s) return '';
  const line = esc(l.id);
  const rawText = workResultText(p, s);
  const { opening } = workSummaryParts(rawText, run.summary);
  const metaBits = lnWorkMetaBits(run, opening);
  const isOpen = S.lineSel?.id === s.id;
  const agTip = workAgentTip(s, run.agentName || '', run.agent || s.agent || '');
  const face = run.agent && run.agent !== 'you' && typeof av === 'function' ? av(run.agent, 20, agTip || undefined) : '';
  const noneControls = none ? wfStripHTML(p, l, t, { mode:'none', readOnly, inline:true }) : '';
  const wkKey = `${l.id}:${t.id}`;
  const toggleBtn = multiRun
    ? `<button type="button" class="lt-jhead-toggle lt-wk" data-act="lt-steps" data-line="${line}" data-task="${esc(t.id)}" data-key="${esc(wkKey)}" data-result-focus="${esc(wkKey)}:wk" aria-expanded="${stepsOpen}"><span>Steps</span>${ic('down', 11)}</button>` : '';
  const rightHtml = `${noneControls}${toggleBtn}`;
  return `<div class="lt-jhead is-direct">
    <button type="button" class="lt-jhead-l lt-jhead-hit${isOpen ? ' is-on' : ''}" data-act="line-work" data-line="${line}" data-step="${esc(s.id)}" data-result-focus="${esc(`${l.id}:${t.id}:${s.id}:wkagent`)}" aria-controls="lpPanel" aria-pressed="${isOpen}" title="Open Run details">
      ${face}
      <span class="lt-jhead-name" data-no-i18n${agTip ? ` title="${esc(agTip)}"` : ''}>${esc(run.agentName || stepLabel(s))}</span>
      ${metaBits.length ? `<span class="lt-jhead-sub">${esc(metaBits.join(' · '))}</span>` : ''}
    </button>
    ${rightHtml ? `<div class="lt-jhead-r">${rightHtml}</div>` : ''}
  </div>`;
}

// ---------- One line per step: who ran it, and the helpers it had ----------
const WF_ACCESS_WORDS = /^(?:full access|project folders|project \+ docs|reviewed|folders)$/i;
// "Claude Code · claude-opus-5-5 · medium": the runner, its model without the provider's path, the effort without the word "effort", and never the access.
// A name the person gave a saved agent stays as they wrote it. A saved agent with no model says the model its Work recorded. The full name is the tooltip.
function wfAgentParts(label, agentId, station) {
  const raw = String(label || '').trim();
  const runner = agentId && typeof agentInfo === 'function' ? String(agentInfo(agentId)?.name || '') : '';
  const same = word => { const k = String(word || '').trim().toLowerCase(); return Boolean(k) && (k === runner.toLowerCase() || k === String(agentId || '').toLowerCase()); };
  const concrete = value => (typeof WORK_PRICING !== 'undefined' ? WORK_PRICING.concreteModel(value) : String(value || '').slice(String(value || '').lastIndexOf('/') + 1).trim());
  const isAlnum = ch => (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9');
  const expandsAlias = (full, short) => {
    const f = String(full || '').toLowerCase(), s = String(short || '').toLowerCase();
    if (!f || !s || f === s || s.includes('/')) return false;
    let pos = f.indexOf(s);
    while (pos >= 0) {
      const beforeOk = pos === 0 || !isAlnum(f[pos - 1]);
      const afterOk = pos + s.length === f.length || !isAlnum(f[pos + s.length]);
      if (beforeOk && afterOk) return true;
      pos = f.indexOf(s, pos + 1);
    }
    return false;
  };
  let recorded = station && typeof WORK_PRICING !== 'undefined'
    ? WORK_PRICING.modelOf(station)
    : (concrete(station?.picked?.model) || concrete(station?.tokens?.requestModelId) || concrete(station?.tokens?.requestModel) || concrete(station?.tokens?.lastRequest?.model) || concrete(station?.selected?.model) || concrete(station?.resolvedModel));
  const tokenModel = concrete(station?.tokens?.requestModelId) || concrete(station?.tokens?.requestModel) || concrete(station?.tokens?.lastRequest?.model);
  if (tokenModel && expandsAlias(tokenModel, recorded)) recorded = tokenModel;
  const resolved = concrete(station?.resolvedModel);
  if (resolved && (!recorded || expandsAlias(resolved, recorded))) recorded = resolved;
  const recordedEffort = String(station?.picked?.effort || station?.selected?.effort || '').trim();
  const appendDetails = (base, { hasModel = false, hasEffort = false } = {}) => {
    const bits = [base].filter(Boolean);
    const low = base.toLowerCase();
    if (!hasModel && recorded && !low.includes(recorded.toLowerCase())) bits.push(recorded);
    if (!hasEffort && recordedEffort) {
      const re = new RegExp(`\\b${recordedEffort.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\$&')}\\s+effort\\b`, 'i');
      if (!re.test(base)) bits.push(`${recordedEffort} effort`);
    }
    return bits.join(' · ');
  };
  const words = raw.split(/\s+·\s+/).map(x => x.trim()).filter(Boolean);
  const baseName = raw || runner;
  const out = { name:baseName, model:'', effort:'', given:true, full:appendDetails(baseName) };
  if (!words.length || !same(words[0])) return out;
  let model = '', effort = '', modelWordIdx = -1, effortWordIdx = -1, fits = true;
  for (let i = 1; i < words.length; i++) {
    const word = words[i];
    const lvl = /^(\S+)\s+effort$/i.exec(word);
    if (WF_ACCESS_WORDS.test(word)) continue;
    if (lvl && !effort) { effort = lvl[1]; effortWordIdx = i; }
    else if (!lvl && !model && /^\S+$/.test(word)) { model = concrete(word); modelWordIdx = i; }
    else { fits = false; break; }
  }
  if (!fits) return out;
  const hadModel = Boolean(model), hadEffort = Boolean(effort);
  if (!model && recorded) model = recorded;
  if (!effort && recordedEffort) effort = recordedEffort;
  let fullBase = raw;
  const updated = words.slice();
  let changed = false;
  if (hadModel && recorded && modelWordIdx > 0 && recorded.toLowerCase() !== model.toLowerCase() && !expandsAlias(model, recorded)) {
    model = recorded;
    updated[modelWordIdx] = recorded;
    changed = true;
  }
  if (hadEffort && recordedEffort && effortWordIdx > 0 && recordedEffort.toLowerCase() !== effort.toLowerCase()) {
    effort = recordedEffort;
    updated[effortWordIdx] = `${recordedEffort} effort`;
    changed = true;
  }
  if (changed) fullBase = updated.join(' · ');
  return { name:words[0], model, effort, given:false, full:appendDetails(fullBase, { hasModel:hadModel, hasEffort:hadEffort }) };
}
function workAgentTip(s, label = '', agentId = '') {
  const id = agentId || s?.agent || '';
  const runner = id && typeof agentInfo === 'function' ? String(agentInfo(id)?.name || '') : '';
  const low = String(label || '').trim().toLowerCase();
  const bare = !low || low === String(id).toLowerCase() || (runner && low === runner.toLowerCase());
  const raw = (!bare ? label : (s?.ranWith || s?.savedAgent || label)) || runner;
  return wfAgentParts(raw, id, s).full || '';
}
// What helped a step, from what PenEcho recorded and never guessed: the Skills its prompt gave (the workflow's own, or the person's on the Ask), and its
// challengers (the check's own, or one the person picked that ran on this Work). `relays` is helperRelay(l), read once for the Line.
function wfStepHelpers(l, st, station, relays = []) {
  const out = { skills:[], opinions:[] }, seen = new Set();
  const add = (list, h) => { const k = `${h.kind}:${String(h.name).toLowerCase()}`; if (!h.name || seen.has(k)) return; seen.add(k); list.push(h); };
  if (!station) return out;
  for (const h of st?.helpers?.skills || []) add(out.skills, { kind:'skill', key:`skill:${h.id || h.name}`, id:h.id || '', name:h.name, ...(h.description ? { description:h.description } : {}) });
  if (typeof stepAsksOf === 'function') for (const name of stepAsksOf(l, station).find(a => a.skills?.length)?.skills || []) add(out.skills, { kind:'skill', key:`skill:${name}`, id:'', name, onAsk:true });
  for (const h of st?.helpers?.opinions || []) add(out.opinions, { kind:'opinion', key:`so:${h.id || h.name}`, id:h.id || '', name:h.name, ...(h.description ? { description:h.description } : {}) });
  relays.forEach((r, idx) => { if (r.target?.id === station.id) for (const name of r.names || []) add(out.opinions, { kind:'opinion', key:`relay:${idx}:${name}`, name, relay:idx }); });
  return out;
}
function wfHelperRowHTML(line, st, station, k, helpers, { l = null, direct = false } = {}) {
  const mem = l && station && S.lineSel?.id === station.id ? LINE_LIFE.wfHelperTab.get(`${l.id}:${station.id}`) : null;
  const verdict = st ? wfStepVerdictOf(st) : null;
  const findings = st ? wfStepFindingsOf(st) : [];
  const ownChls = (helpers.opinions || []).filter(h => h.relay === undefined);
  const chlCountBadge = h => {
    if (h.kind !== 'opinion' || h.relay !== undefined || k !== 'done' || !verdict || verdict.na || verdict.unknown) return '';
    let mine = [];
    if (ownChls.length <= 1) {
      if (verdict.kind === 'checklist') {
        const fail = Number(verdict.fail) || 0, unverified = Number(verdict.unverified) || 0, blocked = Number(verdict.blocked) || (verdict.blockedReason ? 1 : 0);
        const total = findings.length || (fail + unverified + blocked);
        const hasP0 = findings.some(f => f.sev === 'FAIL' || f.sev === 'BLOCKED') || fail > 0 || blocked > 0;
        const hasSer = hasP0 || findings.some(f => f.sev === 'UNVERIFIED') || unverified > 0;
        const cls = total ? (hasP0 ? ' has-p0' : hasSer ? ' has-hit' : '') : ' is-clean';
        return `<span class="wf-h-cnt${cls}" aria-hidden="true">(${total})</span>`;
      }
      const total = findings.length || ((verdict.p0 || 0) + (verdict.p1 || 0) + (verdict.p2 || 0) + (verdict.p3 || 0));
      const hasP0 = findings.some(f => f.sev === 'P0') || (verdict.p0 || 0) > 0;
      const hasSer = hasP0 || findings.some(f => f.sev === 'P1') || (verdict.p1 || 0) > 0;
      const cls = total ? (hasP0 ? ' has-p0' : hasSer ? ' has-hit' : '') : ' is-clean';
      return `<span class="wf-h-cnt${cls}" aria-hidden="true">(${total})</span>`;
    }
    if (findings.some(f => Boolean(f.challenger))) {
      mine = wfChallengerFindingsFor(h, ownChls, findings);
      const hasP0 = mine.some(f => f.sev === 'P0'), hasSer = hasP0 || mine.some(f => f.sev === 'P1');
      const cls = mine.length ? (hasP0 ? ' has-p0' : hasSer ? ' has-hit' : '') : ' is-clean';
      return `<span class="wf-h-cnt${cls}" aria-hidden="true">(${mine.length})</span>`;
    }
    return '';
  };
  const isBtnOn = h => {
    if (!mem) return false;
    const matchTab = h.kind === 'skill' ? mem.tab === 'skills' : mem.tab === 'challengers';
    return Boolean(matchTab && mem.focus === h.key);
  };
  const names = list => list.map((h, n) => {
    const isChl = h.kind === 'opinion';
    const echoAttr = isChl ? ` data-echo-chl="${esc(h.id || h.name)}"` : '';
    const tabAttr = isChl ? ' data-tab="challengers"' : ' data-tab="skills"';
    const tip = isChl ? 'Click to see what this Challenger found' : 'Click to see how this Skill helped';
    return `<span class="wf-h-item${isChl ? ' is-chl' : ''}">${n ? '<span class="wf-h-dot" aria-hidden="true">·</span>' : ''}<button type="button" class="wf-h-name${isChl ? ' is-chl' : ''}${isBtnOn(h) ? ' is-on' : ''}" data-act="wf-helper" data-line="${line}" data-step="${esc(station.id)}" data-helper="${esc(h.key)}"${tabAttr}${echoAttr} title="${esc(tip)}">${esc(h.name)}</button>${chlCountBadge(h)}</span>`;
  }).join('');
  const group = (list, icon, label, cls) => (list.length ? `<span class="wf-h-grp${cls}"><span class="wf-h-ic" title="${label}">${ic(icon, 12)}</span><span class="wf-h-lbl">${label}: </span><span class="wf-h-list">${names(list)}</span></span>` : '');
  return `<div class="wf-helpers${direct ? ' is-direct' : ''}" role="group" aria-label="${esc(`Helpers in ${st?.name || 'this step'}`)}">${group(helpers.skills, 'skill', 'Skills', '')}${group(helpers.opinions, 'challenger', 'Challengers', ' is-op')}${k === 'run' ? '<span class="wf-h-live">· in use now</span>' : ''}</div>`;
}

function wfFoldedAgentsHTML(l, t) {
  const steps = t?.workflow?.steps || [], line = esc(l.id);
  const items = [];
  steps.forEach((st, i) => {
    const station = st.workId ? stationById(l, st.workId) : null;
    const k = wfStepKind(st, station);
    if (!station || k === 'skip' || station.state === 'todo') return;
    const agId = st.agentId || station.agent || '';
    const runnerName = agId && typeof agentInfo === 'function' ? String(agentInfo(agId)?.name || '') : '';
    const stAgLow = String(st.agent || '').trim().toLowerCase();
    const stBare = !stAgLow || stAgLow === String(agId).toLowerCase() || (runnerName && stAgLow === runnerName.toLowerCase());
    const agName = (!stBare ? st.agent : (station.ranWith || station.savedAgent || runnerName || st.agent)) || '';
    const ag = wfAgentParts(agName, agId, station);
    const hasFace = Boolean(agId && agId !== 'you' && typeof av === 'function');
    const agTip = ag.full || undefined;
    let mark = '';
    if (k === 'done') mark = hasFace ? `${av(agId, 18, agTip)}<span class="lt-lbadge is-ok" aria-hidden="true">✓</span>` : lnMark('ok');
    else if (k === 'run') mark = lnMark('run', agId, agTip);
    else if (k === 'bad') mark = lnMark('stop');
    else if (k === 'wait') mark = lnMark('wait');
    else if (hasFace) mark = av(agId, 18, agTip);
    items.push({
      station,
      stepId:st.id || '',
      fixes:Boolean(st.fixes),
      name:st.name || st.id || `Step ${i + 1}`,
      ag,
      mark,
      time:wfStepDurationText(st, station),
    });
  });
  if (!items.length) {
    for (const r of t?.runs || []) {
      const s = r?.s;
      if (!s || s.off === 'discarded' || s.state === 'todo') continue;
      const agId = r.agent || s.agent || '';
      const runnerName = agId && typeof agentInfo === 'function' ? String(agentInfo(agId)?.name || '') : '';
      const ag = wfAgentParts(r.agentName || s.ranWith || s.savedAgent || runnerName, agId, s);
      const hasFace = Boolean(agId && agId !== 'you' && typeof av === 'function');
      const agTip = ag.full || undefined;
      const done = s.state === 'done' && !s.off;
      const mark = done
        ? (hasFace ? `${av(agId, 18, agTip)}<span class="lt-lbadge is-ok" aria-hidden="true">✓</span>` : lnMark('ok'))
        : s.state === 'active' ? lnMark('run', agId, agTip)
        : (s.state === 'error' || s.off === 'stopped') ? lnMark('stop')
        : (hasFace ? av(agId, 18, agTip) : '');
      items.push({
        station:s,
        stepId:'',
        fixes:false,
        name:r.roleText || displayRunLabel(s),
        ag,
        mark,
        time:wfStepDurationText(null, s),
      });
    }
  }
  if (!items.length) return '';
  const showTime = items.length === 1;
  const chips = items.map((it, idx) => {
    const isSel = Boolean(S.lineSel?.id === it.station.id);
    const tip = [it.name, it.ag.full || it.ag.name, it.time].filter(Boolean).join(' · ');
    const sep = idx ? '<span class="lt-wfa-arr" aria-hidden="true">→</span>' : '';
    const wfAttr = it.stepId ? ` data-wf-step="${esc(it.stepId)}"` : '';
    const fixAttr = it.fixes && it.stepId ? ` data-echo-fix-row="${esc(it.stepId)}"` : '';
    return `${sep}<button type="button" class="lt-wfa-step${isSel ? ' is-on' : ''}${it.fixes ? ' is-fix-step' : ''}" data-act="line-work" data-line="${line}" data-step="${esc(it.station.id)}"${wfAttr}${fixAttr} data-result-focus="${esc(`${l.id}:${t.id}:wfa:${idx}`)}" aria-controls="lpPanel" aria-pressed="${isSel}" title="${esc(tip)}"><span class="lt-wfa-ic">${it.mark}</span><span class="lt-wfa-nm">${esc(it.name)}</span>${it.ag.name ? `<span class="lt-wfa-ag" data-no-i18n>${esc(it.ag.name)}</span>` : ''}${showTime && it.time ? `<span class="lt-wfa-tm">${esc(it.time)}</span>` : ''}</button>`;
  }).join('');
  return `<div class="lt-wf-folded-agents" role="group" aria-label="Workflow agents">${chips}</div>`;
}
function wfRoundIssuesHTML(findings, issueKey, { extraClass = '', fallbackBlocked = '' } = {}) {
  const list = Array.isArray(findings) && findings.length
    ? findings
    : (fallbackBlocked ? [{ sev:'BLOCKED', text:fallbackBlocked }] : []);
  if (!list.length) return '';
  const expanded = Boolean(issueKey && LINE_LIFE.roundIssuesOpen.has(issueKey));
  const shown = expanded ? list : list.slice(0, 3);
  const moreCount = list.length - shown.length;
  const rows = shown.map(f => {
    const clean = cleanFindingDisplay(f);
    const det = clean.detail ? ` <span class="lt-rnd-issue-det">${esc(clean.detail)}</span>` : '';
    return `<div class="lt-rnd-issue"><span class="lt-sev is-${esc(String(f.sev || '').toLowerCase())}">${esc(f.sev)}</span><span class="lt-rnd-issue-txt" data-no-i18n>${esc(clean.headline)}${det}</span></div>`;
  }).join('');
  const toggleBtn = list.length > 3 && issueKey
    ? `<button type="button" class="lt-txt-btn lt-rnd-more" data-act="lt-round-issues-toggle" data-key="${esc(issueKey)}" aria-expanded="${expanded}">${esc(expanded ? 'Show fewer' : `Show ${moreCount} more`)}</button>`
    : '';
  return `<div class="lt-rnd-issues${extraClass ? ` ${extraClass}` : ''}">${rows}${toggleBtn}</div>`;
}
function wfLoopRoundsHTML(l, wf) {
  const ls = wf?.loopState;
  const rounds = Array.isArray(ls?.rounds) ? ls.rounds : [];
  if (rounds.length < 2 && !(rounds.length === 1 && wf?.state === 'paused')) return '';
  const line = esc(l.id);
  const sep = '<span class="lt-found-sep" aria-hidden="true">·</span>';
  const rows = rounds.map(r => {
    const steps = Array.isArray(r.steps) ? r.steps : [];
    const buildSteps = steps.filter(s => !s.isChecking);
    const checkStep = [...steps].reverse().find(s => s.isChecking) || null;
    const v = checkStep?.verdict || null;
    const findings = Array.isArray(checkStep?.findings) ? checkStep.findings : [];
    let verdictInner = '';
    if (v && !v.na && !v.unknown) {
      const sum = wfSevSummaryParts(v, findings);
      if (sum.isChecklist) {
        verdictInner = !sum.total && sum.passed
          ? `<span class="lt-fpill is-ok">${ic('check', 12)}<span>${esc(`${sum.pass}/${sum.pass} checks passed`)}</span></span>`
          : sum.parts.join(sep);
      } else {
        verdictInner = sum.total
          ? sum.parts.join(sep)
          : `<span class="lt-fpill is-ok">${ic('check', 12)}<span>Nothing to fix</span></span>`;
      }
    } else if (checkStep?.state === 'running') {
      verdictInner = '<span class="lt-fpill is-plain">Checking…</span>';
    } else if (checkStep?.state === 'stopped') {
      verdictInner = '<span class="lt-fpill is-fail">Stopped</span>';
    } else if (buildSteps.some(s => s.state === 'running')) {
      verdictInner = '<span class="lt-fpill is-plain">Working…</span>';
    } else if (buildSteps.some(s => s.state === 'stopped')) {
      verdictInner = '<span class="lt-fpill is-fail">Stopped</span>';
    }
    const checkWork = checkStep?.workId && stationById(l, checkStep.workId) ? checkStep.workId : '';
    const verdictEl = verdictInner
      ? (checkWork
          ? `<button type="button" class="lt-rnd-verdict" data-act="line-work" data-line="${line}" data-step="${esc(checkWork)}">${verdictInner}</button>`
          : `<span class="lt-rnd-verdict">${verdictInner}</span>`)
      : '';
    const showStepName = buildSteps.length > 1;
    const fixNotes = buildSteps.filter(s => s.summary).map(s => {
      const wId = s.workId && stationById(l, s.workId) ? s.workId : '';
      const label = showStepName && s.name ? `<span class="lt-rnd-step-nm">${esc(s.name)}</span> ` : '';
      const body = `<span class="lt-rnd-fix-txt" data-no-i18n>${esc(s.summary)}</span>`;
      return wId
        ? `<div class="lt-rnd-prog"><button type="button" class="lt-rnd-fix" data-act="line-work" data-line="${line}" data-step="${esc(wId)}">${label}${body}</button></div>`
        : `<div class="lt-rnd-prog"><span class="lt-rnd-fix">${label}${body}</span></div>`;
    }).join('');
    const issueKey = `${l.id}:rnd:${wf?.run || 1}:${r.round}`;
    const issuesBlock = wfRoundIssuesHTML(findings, issueKey, { fallbackBlocked:v?.blockedReason || '' });
    const isCur = r.round === ls.round;
    return `<div class="lt-rnd-row${isCur ? ' is-cur' : ''}"><div class="lt-rnd-head"><span class="lt-rnd-num">${esc(`Round ${r.round}`)}</span>${verdictEl}</div>${fixNotes}${issuesBlock}</div>`;
  }).join('');
  const maxR = ls.maxRounds || rounds.length;
  return `<div class="lt-wf-rounds" role="region" aria-label="Round progress"><div class="lt-rnd-title"><span>Round progress</span><span class="lt-rnd-meta">${esc(`${rounds.length}/${maxR}`)}</span></div><div class="lt-rnd-list">${rows}</div></div>`;
}
function wfFoldedSummaryHTML(l, t, { canEdit = false, running = false } = {}) {
  const steps = t?.workflow?.steps || [];
  const agentsRow = wfFoldedAgentsHTML(l, t);
  let foundRow = '', issuesRow = '', closure = '';
  const rev = [...steps].reverse().find(st => st?.isChecking && (wfStepVerdictOf(st) || wfStepFindingsOf(st).length));
  if (rev) {
    const verdict = wfStepVerdictOf(rev), findings = wfStepFindingsOf(rev);
    if (verdict && !verdict.na && !verdict.unknown) {
      const sum = wfSevSummaryParts(verdict, findings);
      const sep = '<span class="lt-found-sep" aria-hidden="true">·</span>';
      const fix = steps.find(st => st?.fixes === rev.id) || null;
      const fixStation = fix?.workId ? stationById(l, fix.workId) : null;
      const fixK = fix ? wfStepKind(fix, fixStation) : '';
      closure = fix ? wfFixClosureHTML(l, steps, fix, fixK, { canEdit, running }) : '';
      if (sum.isChecklist) {
        if (!sum.total) {
          foundRow = sum.passed
            ? `<div class="lt-found is-clean"><span class="lt-fpill is-ok">${ic('check', 12)}<span>${esc(`${sum.pass}/${sum.pass} checks passed`)}</span></span></div>`
            : '';
        } else {
          foundRow = `<div class="lt-found is-static">${sum.parts.join(sep)}</div>`;
          const foldedKey = `${l.id}:folded:${rev.workId || rev.id}`;
          issuesRow = wfRoundIssuesHTML(findings, foldedKey, { extraClass:'is-folded', fallbackBlocked:verdict.blockedReason || '' });
        }
      } else {
        foundRow = sum.total
          ? `<div class="lt-found is-static">${sum.serious === 0 ? `<span class="lt-fpill is-ok">${ic('check', 12)}<span>Nothing serious</span></span>${sep}` : ''}${sum.parts.join(sep)}</div>`
          : `<div class="lt-found is-clean"><span class="lt-fpill is-ok">${ic('check', 12)}<span>Nothing to fix</span></span></div>`;
      }
    }
  }
  const roundsRow = wfLoopRoundsHTML(l, t?.workflow);
  if (!agentsRow && !foundRow && !issuesRow && !closure && !roundsRow) return '';
  return `<div class="lt-wf-folded">${agentsRow}${foundRow}${issuesRow}${closure}${roundsRow}</div>`;
}

function waitingRunHasResult(p, l, r) {
  const s = r?.s;
  if (!s || !isWork(s) || s.state !== 'wait' || s.off) return false;
  if (typeof workAsking === 'function' && workAsking(l, s)?.kind === 'tool') return false;
  const raw = workResultText(p, s).trim();
  const stripped = raw.replace(WAITING_SUMMARY_RE, '').trim();
  if (stripped) {
    const qs = typeof workQuestions === 'function' ? workQuestions(l, s) : [];
    const waitReply = !qs.length && typeof workWaitingReply === 'function' && workWaitingReply(l, s);
    const sameAsOnlyQuestion = (qs.length === 1 && stripped === String(qs[0].text || '').trim())
      || (waitReply && stripped === String(s.why || waitingWhyOf(l) || s.out || '').trim());
    if (!sameAsOnlyQuestion) return true;
  }
  return collectRunOutputs(p, l, r, { reportFiles:true }).all.length > 0;
}
function lnStepsHTML(p, l, t, runsByStepId, { readOnly = false, questions = new Map(), resultShown = '', subsByStep = new Map(), restSubs = [], latest = true } = {}) {
  const steps = t.workflow.steps || [], line = esc(l.id);
  const canEdit = !readOnly && !l.archived && !l.closed;
  const canWfAct = canEdit && isCurrentWorkflowRun(l, t.workflow);
  const showHelpers = wfPref('showHelpers');
  const relays = showHelpers && typeof helperRelay === 'function' ? helperRelay(l) : [];
  const stations = steps.map(st => (st.workId ? stationById(l, st.workId) : null));
  const kinds = steps.map((st, i) => wfStepKind(st, stations[i]));
  const settled = !kinds.some(k => k === 'run' || k === 'wait' || k === 'bad');
  const lastDone = kinds.findLastIndex(k => k === 'done');
  const rows = steps.map((st, i) => {
    const station = stations[i], k = kinds[i];
    const hasQuestion = Boolean(station && questions.has(station.id));
    // The rows of a finished or unstarted step are the whole workflow; with Show steps off only what is going on now is here.
    if (!wfPref('showSteps') && !['run', 'wait', 'bad'].includes(k) && !hasQuestion && station?.state !== 'wait') return '';
    const run = station ? runsByStepId.get(station.id) : null;
    const showWaitingStepResult = Boolean(station && run && !resultShown && waitingRunHasResult(p, l, run));
    const hasWork = Boolean(station) && k !== 'skip' && station.state !== 'todo';
    const agId = st.agentId || station?.agent || '';
    const runnerName = agId && typeof agentInfo === 'function' ? String(agentInfo(agId)?.name || '') : '';
    const stAgLow = String(st.agent || '').trim().toLowerCase();
    const stBare = !stAgLow || stAgLow === String(agId).toLowerCase() || (runnerName && stAgLow === runnerName.toLowerCase());
    const agName = (!stBare ? st.agent : (station?.ranWith || station?.savedAgent || runnerName || st.agent)) || '';
    const question = station ? questions.get(station.id) || '' : '';
    if (station) questions.delete(station.id);
    const clock = wfFormatClock(t.workflow?.retryAt);
    const closureHtml = st.fixes ? wfFixClosureHTML(l, steps, st, k, { canEdit, running:Boolean(t.running) }) : '';
    const tally = st.fixes && k === 'done' ? wfFixTally(steps, st) : null;
    let say = '', live = false;
    if (question) say = '';
    else if (k === 'run') { say = showWaitingStepResult ? '' : lnNowWords(station); live = !showWaitingStepResult; }
    else if (k === 'done') say = (resultShown && station?.id === resultShown) ? '' : (run?.summary || stepPlain((typeof workWords === 'function' && station ? workWords(l, station) : '') || station?.out || '', 160));
    else if (k === 'wait') { say = st.why || (clock ? `Waiting for ${st.agent || 'an available model'}, back about ${clock}` : `Waiting for ${st.agent || 'an available model'}`); live = true; }
    else if (k === 'cond') say = st.cond || '';
    else if (k === 'skip') say = closureHtml ? '' : (st.why || 'Skipped');
    else if (k === 'bad' && st.idle) say = st.why || '';
    const name = st.name || st.id || `Step ${i + 1}`;
    const ag = wfAgentParts(agName, agId, station);
    const rawTime = wfStepDurationText(st, station);
    const time = rawTime || (k === 'skip' ? 'Skipped' : k === 'cond' ? 'If needed' : k === 'next' ? 'Next' : '');

    const hasFace = Boolean(agId && agId !== 'you' && typeof av === 'function');
    const agTip = ag.full || undefined;
    let mark = '';
    if (question) {
      mark = hasFace && !t.parentWaiting
        ? `${av(agId, 20, agTip)}<span class="lt-lbadge is-ask" aria-hidden="true">?</span>`
        : lnMark(t.parentWaiting ? 'todo' : 'ask');
    } else if (k === 'done') {
      mark = hasFace ? `${av(agId, 20, agTip)}<span class="lt-lbadge is-ok" aria-hidden="true">✓</span>` : lnMark('ok');
    } else if (k === 'run') {
      mark = lnMark('run', agId, agTip);
    } else if (k === 'bad') {
      mark = lnMark('stop');
    } else if (k === 'skip') {
      mark = '<span class="lt-lgl is-skip" role="img" aria-label="Skipped">—</span>';
    } else if (k === 'wait') {
      mark = lnMark('wait');
    } else {
      mark = lnMark('todo', agId, agTip);
    }

    const stPills = [];
    const stRound = st.round || st.loopRound || 0;
    const stMaxRounds = st.maxRounds || st.loopMaxRounds || 0;
    if (st.loopId && stRound > 0 && stMaxRounds > 0) stPills.push(`<span class="wf-step-pill">${esc(`Round ${stRound}/${stMaxRounds}`)}</span>`);
    const stepStart = k === 'run' ? (Number(st?.startedAt) || runStartedMs(station, l, p) || 0) : 0;
    const headInner = `<span class="ln-nd lt-lrow-ic">${mark}</span><span class="lt-lrow-body"><span class="lt-lrow-top"><span class="lt-lrow-title ln-nm">${esc(name)}</span>${stPills.join('')}${ag.name ? `<span class="lt-lrow-agent" data-no-i18n title="${esc(ag.full)}">${esc(ag.name)}</span>` : ''}</span>${say ? `<span class="lt-lrow-say ln-say${live ? ' is-live' : ''}"${live || k === 'cond' || k === 'skip' ? '' : ' data-no-i18n'}>${live ? esc(say) : lnSay(say)}</span>` : ''}</span><span class="lt-lrow-tm ln-tm"${stepStart ? ` data-started="${stepStart}" data-tm-fmt="wf"` : ''}>${esc(time)}</span>`;
    const isSel = Boolean(station && S.lineSel?.id === station.id);
    const row = hasWork
      ? `<button type="button" class="lt-lrow-hit ln-row ln-hit wf-step-pick" data-act="line-work" data-line="${line}" data-step="${esc(station.id)}" data-result-focus="${esc(`${l.id}:${t.id}:wf:${i}`)}" aria-controls="lpPanel" aria-pressed="${isSel}"${ag.full ? ` title="${esc(ag.full)}"` : ''}>${headInner}</button>`
      : `<div class="lt-lrow-hit ln-row wf-step-pick"${ag.full ? ` title="${esc(ag.full)}"` : ''}>${headInner}</div>`;

    const extra = [];
    if (showWaitingStepResult) {
      extra.push(lnResultHTML(p, l, t, run, collectRunOutputs(p, l, run, { reportFiles:true }), { latest, soft:true, hideRunChrome:true }));
    }
    if (question) extra.push(question);
    else if (k === 'run' && station && !showWaitingStepResult) extra.push(lnProgressHTML(p, l, station));
    const helpers = showHelpers && hasWork ? wfStepHelpers(l, st, station, relays) : null;
    if (st.isChecking && k === 'done') {
      const ledgerHtml = wfStepFindingsLedgerHTML(l, steps, st, station, helpers, { canEdit, running:Boolean(t.running) });
      if (ledgerHtml) extra.push(ledgerHtml);
    }
    if (closureHtml) extra.push(closureHtml);
    const subPartsHtml = wfSubPartsHTML(p, l, st);
    if (subPartsHtml) extra.push(subPartsHtml);
    if (helpers && (helpers.skills.length || helpers.opinions.length)) extra.push(wfHelperRowHTML(line, st, station, k, helpers, { l }));
    if (k === 'bad') {
      extra.push(`<p class="ln-lead lt-errline">${esc((station ? (stopWhyWords(station) || station.why) : '') || st.why || 'Stopped before finishing.')}</p>`);
      if (station && typeof stoppedWorkDetailHTML === 'function') extra.push(stoppedWorkDetailHTML(p, l, station));
    }
    if (station && run && !showWaitingStepResult && ((k === 'bad' && !resultShown) || (i === lastDone && settled && !resultShown))) {
      const outs = collectRunOutputs(p, l, run);
      extra.push(outputPreviewGridHTML(p, l, t, [...outs.pages, ...outs.pics], run.s.id), singleLineOutputsHTML(p, l, t, outs.files));
      if (typeof schedulesMadeHTML === 'function') extra.push(schedulesMadeHTML(l, station.id));
    }
    if (k === 'run' && station) extra.push(lnStopOneHTML(l, station));
    if (canWfAct && k === 'wait') extra.push(`<div class="lt-acts wf-step-acts"><button type="button" class="lt-btn is-primary" data-act="wf-line-try-now" data-line="${line}">Try now</button><button type="button" class="lt-link" data-act="wf-line-stop" data-line="${line}">Stop workflow</button></div>`);
    if (canWfAct && k === 'bad') extra.push(`<div class="lt-acts wf-step-acts"><button type="button" class="lt-btn is-primary" data-act="wf-line-retry-step" data-line="${line}" data-step="${esc(st.id || '')}">${esc(`Run ${st.name || 'step'} again`)}</button><button type="button" class="lt-link" data-act="wf-line-finish" data-line="${line}">Finish without it</button>${t.primaryWork && station?.id === t.primaryWork.id ? lnStopActsHTML(l, t, { links:true }) : ''}</div>`);
    const cls = `ln-n ln-st lt-lrow wf-step-row is-${k}${hasWork ? ' is-click' : ''}${question || k === 'bad' ? ' is-need' : ''}${k === 'run' ? ' is-live' : ''}${['cond', 'next'].includes(k) ? ' is-todo' : ''}${isSel ? ' is-panel-step' : ''}${st.fixes ? ' is-fix-step' : ''}${tally && tally.fixed === tally.serious ? ' is-good' : ''}`;
    const extraHtml = extra.filter(Boolean).join('');
    const node = `<div class="${cls}"${station ? ` data-step="${esc(station.id)}"` : ''} data-wf-step="${esc(st.id)}"${st.fixes ? ` data-echo-fix-row="${esc(st.id)}"` : ''}>${row}${extraHtml ? `<div class="ln-bd lt-lrow-extra">${extraHtml}</div>` : ''}</div>`;
    const under = subsByStep.get(st.id) || [];
    // A Sub-Line leaves the line just under the step that started it, before the step after it.
    return under.length ? `${node}${lnSubsHTML(p, l, t, under)}` : node;
  }).filter(Boolean).join('');
  // Defensive fallback: if a mismatched/legacy workflow definition matched zero steps while this turn has executed Runs,
  // still surface each executed Run's agent row (and helpers) so agent attribution never disappears behind "Not run".
  let fallbackRows = '';
  if (!stations.some(Boolean)) {
    const orphanRuns = (t.runs || []).filter(r => r?.s && r.s.off !== 'discarded' && r.s.state !== 'todo');
    fallbackRows = orphanRuns.map((r, idx) => {
      const s = r.s;
      const k = s.state === 'active' ? 'run' : (s.state === 'error' || s.off === 'stopped') ? 'bad' : 'done';
      const agId = r.agent || s.agent || '';
      const runnerName = agId && typeof agentInfo === 'function' ? String(agentInfo(agId)?.name || '') : '';
      const ag = wfAgentParts(r.agentName || s.ranWith || s.savedAgent || runnerName, agId, s);
      const hasFace = Boolean(agId && agId !== 'you' && typeof av === 'function');
      const agTip = ag.full || undefined;
      const mark = k === 'done'
        ? (hasFace ? `${av(agId, 20, agTip)}<span class="lt-lbadge is-ok" aria-hidden="true">✓</span>` : lnMark('ok'))
        : k === 'run' ? lnMark('run', agId, agTip)
        : lnMark('stop');
      const name = r.roleText || displayRunLabel(s);
      const time = wfStepDurationText(null, s);
      const stepStart = k === 'run' ? (runStartedMs(s, l, p) || 0) : 0;
      const isSel = Boolean(S.lineSel?.id === s.id);
      const headInner = `<span class="ln-nd lt-lrow-ic">${mark}</span><span class="lt-lrow-body"><span class="lt-lrow-top"><span class="lt-lrow-title ln-nm">${esc(name)}</span>${ag.name ? `<span class="lt-lrow-agent" data-no-i18n title="${esc(ag.full)}">${esc(ag.name)}</span>` : ''}</span></span><span class="lt-lrow-tm ln-tm"${stepStart ? ` data-started="${stepStart}" data-tm-fmt="wf"` : ''}>${esc(time)}</span>`;
      const row = `<button type="button" class="lt-lrow-hit ln-row ln-hit wf-step-pick" data-act="line-work" data-line="${line}" data-step="${esc(s.id)}" data-result-focus="${esc(`${l.id}:${t.id}:wfo:${idx}`)}" aria-controls="lpPanel" aria-pressed="${isSel}"${ag.full ? ` title="${esc(ag.full)}"` : ''}>${headInner}</button>`;
      const helpers = showHelpers ? wfStepHelpers(l, null, s, relays) : null;
      const extraHtml = helpers && (helpers.skills.length || helpers.opinions.length) ? wfHelperRowHTML(line, null, s, k, helpers, { l }) : '';
      return `<div class="ln-n ln-st lt-lrow wf-step-row is-${k} is-click${isSel ? ' is-panel-step' : ''}" data-step="${esc(s.id)}">${row}${extraHtml ? `<div class="ln-bd lt-lrow-extra">${extraHtml}</div>` : ''}</div>`;
    }).join('');
  }
  const allRows = `${fallbackRows}${rows}`;
  const roundsBlock = wfLoopRoundsHTML(l, t.workflow);
  const pausedBanner = canWfAct && t.workflow?.state === 'paused'
    ? `<div class="lp-wf-paused" role="status"><div class="lp-wf-paused-copy"><span class="lp-wf-paused-title">${esc(t.workflow.loopState?.name ? `${t.workflow.loopState.name} paused` : 'Workflow paused')}</span><span class="lp-wf-paused-why">${esc(t.workflow.loopState?.pauseReason || t.workflow.note || 'Paused after reaching max rounds.')}</span></div><div class="lt-acts wf-step-acts"><button type="button" class="lt-btn is-primary" data-act="wf-line-resume-loop" data-line="${line}">Run more rounds</button><button type="button" class="lt-link" data-act="wf-line-finish" data-line="${line}">Finish as-is</button></div></div>`
    : '';
  const tailSubs = restSubs.length ? lnSubsHTML(p, l, t, restSubs) : '';
  return (allRows || roundsBlock || pausedBanner) ? `<div class="lt-ledger">${allRows}${roundsBlock}${pausedBanner}${tailSubs}</div>` : tailSubs;
}
// With one agent at work the head's Stop is enough. With more, that one says Stop all, so each has its own.
function lnStopOneHTML(l, s) {
  return runningCount(l) > 1 && canStopWork(l, s) ? `<div class="lt-acts"><button type="button" class="lt-link" data-act="work-stop" data-line="${esc(l.id)}" data-step="${esc(s.id)}" aria-label="Stop ${esc(stepLabel(s))}">Stop</button></div>` : '';
}
