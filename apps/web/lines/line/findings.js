// What a check found, and where each finding went: fixed, declined with a reason, or left for you.
globalThis.linesAddPhrases?.({
  Declined:'未采纳', 'Partly declined':'部分未采纳', 'Not fixed':'未修好', 'Fix it anyway':'仍然修复',
}, [
  [/^(\d+) declined$/, '$1 个未采纳'],
  [/^Declined in step (\d+)$/, '第 $1 步未采纳'],
  [/^Partly declined in step (\d+)$/, '第 $1 步部分未采纳'],
  [/^Not fixed in step (\d+)$/, '第 $1 步未修好'],
  [/^See step (\d+)$/, '见第 $1 步'],
]);

// The counts, as coloured words without boxes: "1 P0", "2 P1", or "7/9 passed".
function wfSevSummaryParts(verdict, findings = []) {
  if (verdict && verdict.kind === 'checklist' && !verdict.na && !verdict.unknown) {
    const pass = Number(verdict.pass) || 0;
    const fail = Number(verdict.fail) || 0;
    const unverified = Number(verdict.unverified) || 0;
    const blocked = Number(verdict.blocked) || (verdict.blockedReason ? 1 : 0);
    const issues = fail + unverified + blocked;
    const checkedTotal = pass + issues;
    const parts = [];
    if (issues > 0) {
      if (checkedTotal > 0) parts.push(`<span class="lt-fpill is-plain">${pass}/${checkedTotal} passed</span>`);
      if (fail > 0) parts.push(`<span class="lt-fpill is-fail">${fail} failed</span>`);
      if (unverified > 0) parts.push(`<span class="lt-fpill is-unverified">${unverified} unverified</span>`);
      if (blocked > 0) parts.push(`<span class="lt-fpill is-blocked">${blocked} blocked</span>`);
    }
    return {
      isChecklist:true,
      pass,
      fail,
      unverified,
      blocked,
      checkedTotal,
      passed:issues === 0 && pass > 0,
      counts:{ P0:0, P1:0, P2:0, P3:0, FAIL:fail, UNVERIFIED:unverified, BLOCKED:blocked },
      parts,
      serious:issues,
      smaller:0,
      total:issues,
    };
  }
  const counts = { P0:0, P1:0, P2:0, P3:0 };
  if (verdict && !verdict.na && !verdict.unknown) {
    counts.P0 = Number(verdict.p0) || 0;
    counts.P1 = Number(verdict.p1) || 0;
    counts.P2 = Number(verdict.p2) || 0;
    counts.P3 = Number(verdict.p3) || 0;
  }
  if (!counts.P0 && !counts.P1 && !counts.P2 && !counts.P3 && findings.length) {
    for (const f of findings) if (counts[f.sev] != null) counts[f.sev] += 1;
  }
  const parts = [];
  for (const sev of ['P0', 'P1', 'P2', 'P3']) {
    if (!counts[sev]) continue;
    parts.push(`<span class="lt-fpill is-${sev.toLowerCase()}">${counts[sev]} ${sev}</span>`);
  }
  return { isChecklist:false, counts, parts, serious:counts.P0 + counts.P1, smaller:counts.P2 + counts.P3, total:counts.P0 + counts.P1 + counts.P2 + counts.P3 };
}
function wfFindingFateHTML(out) {
  const icon = out.key === 'fixed' ? ic('check', 12)
    : out.key === 'fixing' ? '<span class="lt-fdot" aria-hidden="true"></span>'
    : out.key === 'open' || out.key === 'declined' ? '<span class="lt-fring is-open" aria-hidden="true"></span>'
    : '<span class="lt-fring" aria-hidden="true"></span>';
  const stepMore = out.stepNum && out.key === 'fixed' ? ` <span class="lt-fl-st">in step ${out.stepNum}</span>` : '';
  return `<span class="lt-fate is-${out.key}" title="${esc(out.text)}">${icon}<span>${esc(out.short)}${stepMore}</span></span>`;
}
function wfStepFindingsLedgerHTML(l, steps, st, station, helpers, { canEdit = false, running = false } = {}) {
  const verdict = wfStepVerdictOf(st), findings = wfStepFindingsOf(st);
  if (!verdict && !findings.length) return '';
  if (verdict?.na || verdict?.unknown) return '';
  const sum = wfSevSummaryParts(verdict, findings);
  const listKey = `${l.id}:${st.workId || st.id}`;
  const listOpen = LINE_LIFE.findingsListOpen.has(listKey) ? LINE_LIFE.findingsListOpen.get(listKey) : true;
  const line = esc(l.id);
  const sep = '<span class="lt-found-sep" aria-hidden="true">·</span>';
  const fixStep = steps.find(x => x?.fixes === st.id) || null;
  const ownChls = (helpers?.opinions || []).filter(h => h.relay === undefined);
  const chlForFinding = f => {
    if (!ownChls.length) return null;
    if (ownChls.length === 1) return ownChls[0];
    if (!f.challenger) return null;
    const k = String(f.challenger).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    return ownChls.find(c => {
      const ck = String(c.name || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
      const ik = String(c.id || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
      return (ck && ck === k) || (ik && ik === k);
    }) || null;
  };
  if (!sum.total) {
    if (sum.isChecklist) {
      if (!sum.passed) return '';
      return `<div class="lt-found is-clean"><span class="lt-fpill is-ok">${ic('check', 12)}<span>${esc(`${sum.pass}/${sum.pass} checks passed`)}</span></span></div>`;
    }
    return `<div class="lt-found is-clean"><span class="lt-fpill is-ok">${ic('check', 12)}<span>Nothing to fix</span></span></div>`;
  }
  const leadClean = !sum.isChecklist && sum.serious === 0 ? `<span class="lt-fpill is-ok">${ic('check', 12)}<span>Nothing serious</span></span>${sep}` : '';
  const summaryInner = `${leadClean}${sum.parts.join(sep)}`;
  const foundEchoAttrs = ` data-echo-rev="${esc(st.id)}"${fixStep ? ` data-echo-fix-found="${esc(fixStep.id)}"` : ''}${ownChls.length === 1 ? ` data-echo-chl-found="${esc(ownChls[0].id || ownChls[0].name)}"` : ''}`;
  const effectiveFindings = findings.length
    ? findings
    : (sum.isChecklist && verdict?.blockedReason ? [{ sev:'BLOCKED', text:verdict.blockedReason }] : []);
  const summaryEl = effectiveFindings.length
    ? `<button type="button" class="lt-found" data-act="lt-findings-toggle" data-key="${esc(listKey)}"${foundEchoAttrs} aria-expanded="${listOpen}" aria-label="Toggle review findings">${summaryInner}<span class="lt-fchv" aria-hidden="true">${ic('down', 12)}</span></button>`
    : `<div class="lt-found is-static"${foundEchoAttrs}>${summaryInner}</div>`;
  if (!effectiveFindings.length || !listOpen) return summaryEl;
  const m = { steps, st };
  const sevRank = { BLOCKED:0, FAIL:1, UNVERIFIED:2, P0:3, P1:4, P2:5, P3:6 };
  const ordered = effectiveFindings.map((f, idx) => ({ f, idx })).sort((a, b) => (sevRank[a.f.sev] ?? 9) - (sevRank[b.f.sev] ?? 9) || a.idx - b.idx);
  const rows = ordered.map(({ f, idx }) => {
    const clean = cleanFindingDisplay(f);
    const out = wfFindingOutcome(m, l, f);
    const fKey = `${listKey}:${idx}`;
    const open = LINE_LIFE.findingDetailOpen.has(fKey);
    const chl = chlForFinding(f);
    const echoChl = chl ? ` data-echo-chl="${esc(chl.id || chl.name)}"` : '';
    const echoFix = fixStep && out.key === 'fixed' ? ` data-echo-fix="${esc(fixStep.id)}"` : '';
    let detailHtml = '';
    if (open) {
      const detRows = [];
      if (clean.detail) detRows.push(`<div class="lt-fx-r"><span class="lt-fx-k">Detail</span><span data-no-i18n>${esc(clean.detail)}</span></div>`);
      if (chl && station) detRows.push(`<div class="lt-fx-r"><span class="lt-fx-k">Challenger</span><span><button type="button" class="lt-fx-chl" data-act="wf-helper" data-line="${line}" data-step="${esc(station.id)}" data-tab="challengers" data-helper="${esc(chl.key)}">${ic('challenger', 12)}<span data-no-i18n>${esc(chl.name)}</span></button></span></div>`);
      if (clean.where) detRows.push(`<div class="lt-fx-r"><span class="lt-fx-k">Where</span><span><code data-no-i18n>${esc(clean.where)}</code></span></div>`);
      if (out.station) detRows.push(`<div class="lt-fx-r"><span class="lt-fx-k">Closure</span><span><button type="button" class="lt-txt-btn" data-act="line-work" data-line="${line}" data-step="${esc(out.station.id)}">${esc(out.text)}</button></span></div>`);
      if (!detRows.length) detRows.push(`<div class="lt-fx-r"><span class="lt-fx-k">Status</span><span>${esc(out.text)}</span></div>`);
      const canFixOne = canEdit && !running && ['left', 'open', 'declined'].includes(out.key);
      const fixAsk = `Fix this ${f.sev} finding from ${station ? displayRunLabel(station) : (st.name || 'review')}: ${clean.headline}${clean.detail ? ` ${clean.detail}` : ''}${clean.where ? ` (${clean.where})` : ''}`;
      const fixOneBtn = canFixOne
        ? `<div class="lt-ask-fix"><button type="button" class="lt-btn-fix" data-act="lt-fix-remaining" data-line="${line}" data-key="${esc(fKey)}" data-ask="${esc(fixAsk)}" data-label="Fix finding"${LINE_LIFE.fixBusy.has(`${l.id}:${fKey}`) ? ' disabled' : ''}>${out.key === 'declined' ? 'Fix it anyway' : 'Fix this finding'}</button></div>`
        : '';
      detailHtml = `<div class="lt-fx">${detRows.join('')}${fixOneBtn}</div>`;
    }
    return `<div class="lt-fl" data-echo-finding="${esc(fKey)}" data-echo-rev="${esc(st.id)}"${echoChl}${echoFix}><button type="button" class="lt-fl-h" data-act="lt-finding-toggle" data-key="${esc(fKey)}" aria-expanded="${open}"><span class="lt-sev is-${esc(f.sev.toLowerCase())}">${esc(f.sev)}</span><span class="lt-fl-txt" data-no-i18n>${esc(clean.headline)}</span>${wfFindingFateHTML(out)}${out.why ? `<span class="lt-fl-why" data-no-i18n>${esc(out.why)}</span>` : ''}</button>${detailHtml}</div>`;
  }).join('');
  return `${summaryEl}<div class="lt-flist"><div class="lt-flist-in">${rows}</div></div>`;
}
function wfFixClosureHTML(l, steps, st, k, { canEdit = false, running = false } = {}) {
  if (!st?.fixes) return '';
  const rev = steps.find(x => x?.id === st.fixes);
  if (!rev) return '';
  const verdict = wfStepVerdictOf(rev), findings = wfStepFindingsOf(rev);
  if (!verdict || verdict.na || verdict.unknown) return '';
  const sum = wfSevSummaryParts(verdict, findings);
  const revStation = rev.workId ? stationById(l, rev.workId) : null;
  const line = esc(l.id);
  const sep = '<span class="lt-found-sep" aria-hidden="true">·</span>';
  const fixAction = (count, label, ask) => {
    if (!canEdit || running || !count) return '';
    const fixKey = `fix:${st.workId || rev.workId || st.id}`;
    const busyKey = `${l.id}:${fixKey}`;
    return `<button type="button" class="lt-txt-btn" data-act="lt-fix-remaining" data-line="${line}" data-key="${esc(fixKey)}" data-ask="${esc(ask)}" data-label="${esc(label)}"${LINE_LIFE.fixBusy.has(busyKey) ? ' disabled' : ''}>${esc(label)}</button>`;
  };
  const smallerLabel = sum.counts.P2 && !sum.counts.P3 ? `${sum.counts.P2} P2 left, optional`
    : sum.counts.P3 && !sum.counts.P2 ? `${sum.counts.P3} P3 left, optional`
    : `${sum.smaller} smaller left, optional`;
  const fixSmallerBtn = sum.smaller > 0
    ? fixAction(
        sum.smaller,
        sum.smaller === 1 ? 'Fix it too' : sum.smaller === 2 ? 'Fix both' : `Fix all ${sum.smaller}`,
        `Fix the ${sum.smaller} remaining smaller ${sum.smaller === 1 ? 'finding' : 'findings'} from ${revStation ? displayRunLabel(revStation) : (rev.name || 'the review')}${revStation?.detail ? ` (${revStation.detail})` : ''}.`
      )
    : '';
  if (k === 'skip') {
    if (sum.serious === 0) {
      const lead = sum.isChecklist ? 'All checks passed.' : 'Nothing serious to fix.';
      const skipLine = `<div class="lt-skip-t">${lead} <b>${esc(st.why || 'Fix step skipped')}</b></div>`;
      const leftRow = sum.smaller > 0 ? `<div class="lt-close"><span class="lt-fpill is-p2">${esc(smallerLabel)}</span>${fixSmallerBtn}</div>` : '';
      return `${skipLine}${leftRow}`;
    }
    return '';
  }
  if (k !== 'done') return '';
  const parts = [], tally = wfFixTally(steps, st);
  if (tally?.fixed) {
    const fixedCopy = sum.isChecklist && tally.fixed === tally.serious
      ? `${sum.serious} check ${sum.serious === 1 ? 'issue' : 'issues'} addressed`
      : `${tally.fixed} of ${tally.serious} serious ${tally.serious === 1 ? 'problem' : 'problems'} fixed`;
    parts.push(`<span class="lt-fpill is-ok">${tally.fixed === tally.serious ? ic('check', 12) : ''}<span>${fixedCopy}</span></span>`);
  }
  if (tally?.declined) parts.push(`<span class="lt-fpill is-declined">${tally.declined} declined</span>`);
  if (sum.smaller > 0) parts.push(`<span class="lt-fpill is-p2">${esc(smallerLabel)}</span>`);
  else if (tally && tally.fixed === tally.serious) parts.push('<span class="lt-fpill is-plain">Nothing left</span>');
  if (!parts.length) return '';
  return `<div class="lt-close">${parts.join(sep)}${fixSmallerBtn}</div>`;
}
// The step that follows a check and fixes what it found (P0 and P1, or only P0, as the Fix automatically setting says).
// A finished fix step has fixed a finding unless its own report declined it (modules/workflows/run/fix-report.js reads that).
function wfFindingOutcome(m, l, f) {
  const steps = m?.steps || [], stId = m?.st?.id || '';
  const at = stId ? steps.findIndex(x => x?.fixes === stId) : -1, fix = at >= 0 ? steps[at] : null, n = at + 1;
  const isCheckSev = f?.sev === 'FAIL' || f?.sev === 'UNVERIFIED' || f?.sev === 'BLOCKED';
  const mode = (typeof WF !== 'undefined' && WF?.rules?.autoFix) || 'p0p1';
  const station = fix?.workId ? stationById(l, fix.workId) : null, kind = fix ? wfStepKind(fix, station) : 'skip';
  const inFixStep = () => {
    if (kind === 'run') return { key:'fixing', text:`Fixing in step ${n}`, short:'Fixing', stepNum:n, cls:'is-run', station };
    if (kind === 'bad') return { key:'open', text:`Step ${n} stopped`, short:'Still open', stepNum:n, cls:'is-bad', station };
    if (kind !== 'done') return { key:'open', text:`To fix in step ${n}`, short:'To fix', stepNum:n, cls:'is-open', station };
    const one = fix.fixReport?.declined?.find(d => d.at === wfStepFindingsOf(m.st).indexOf(f));
    if (one) {
      const short = one.open ? 'Not fixed' : one.partly ? 'Partly declined' : 'Declined';
      return { key:'declined', text:`${short} in step ${n}`, short, stepNum:n, cls:'is-open', station, why:one.why || '' };
    }
    if (fix.fixReport?.unsure) return { key:'answered', text:`See step ${n}`, short:`See step ${n}`, stepNum:n, cls:'', station };
    return { key:'fixed', text:`Fixed in step ${n}`, short:'Fixed', stepNum:n, cls:'is-fixed', station };
  };
  if (isCheckSev) {
    if (fix && mode !== 'off' && fix.fixesOn === 'checks' && kind !== 'skip') return inFixStep();
    const label = f.sev === 'BLOCKED' ? 'Blocked' : f.sev === 'UNVERIFIED' ? 'Unverified' : 'Not passed';
    const short = f.sev === 'BLOCKED' ? 'Blocked' : f.sev === 'UNVERIFIED' ? 'Unverified' : 'Failed';
    return { key:'open', text:label, short, stepNum:0, cls:'is-bad', station:null };
  }
  const sevs = !fix || mode === 'off' ? [] : (fix.fixesOn === 'p0' || mode === 'p0') ? ['P0'] : ['P0', 'P1'];
  if (!sevs.includes(f.sev) || kind === 'skip') return { key:'left', text:'Left', short:'Left', stepNum:0, cls:'', station:null };
  return inFixStep();
}
// What a finished fix step did with the serious ones: { serious, fixed, declined, unsure }, or null when there was nothing for it to fix.
function wfFixTally(steps, st) {
  const rev = steps.find(x => x?.id && x.id === st?.fixes), verdict = rev ? wfStepVerdictOf(rev) : null;
  if (!verdict || verdict.na || verdict.unknown) return null;
  const serious = wfSevSummaryParts(verdict, wfStepFindingsOf(rev)).serious;
  if (!serious) return null;
  const declined = Math.min(serious, st.fixReport?.declined?.length || 0), unsure = Math.min(serious - declined, st.fixReport?.unsure || 0);
  return { serious, fixed:serious - declined - unsure, declined, unsure };
}
