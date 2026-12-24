// The result of a task and what can be done with it.
// Pic 3 Action Bar directly below every finished result: Copy, Thumbs Up/Down (+ quick feedback tray on down), and More menu.
function lnActionBarHTML(p, l, t, run) {
  const s = run?.s;
  if (!s || s.state !== 'done') return '';
  const readOnly = typeof HOSTED !== 'undefined' && HOSTED?.read;
  const locked = Boolean(readOnly || l.archived || l.closed);
  const key = `${l.id}:${s.id}`;
  const line = esc(l.id), taskId = esc(t.id), step = esc(s.id);
  const copied = LINE_LIFE.copiedKey === key;
  const rate = s.rating || '';
  const rateable = !locked && typeof canRate === 'function' && canRate(s);
  const status = copied ? 'Copied'
    : rate === 'good' ? 'Marked helpful'
    : rate === 'bad' ? 'Feedback noted'
    : '';
  const copyBtn = `<button type="button" class="lt-ic-act${copied ? ' is-copied' : ''}" data-act="lt-copy-result" data-line="${line}" data-task="${taskId}" data-step="${step}" title="Copy result" aria-label="Copy result">${ic(copied ? 'check' : 'copy', 15)}</button>`;
  const thumbs = rateable ? `<span class="lt-ic-pair">
    <button type="button" class="lt-ic-act${rate === 'good' ? ' is-good' : ''}" data-act="lt-thumb-rate" data-line="${line}" data-task="${taskId}" data-step="${step}" data-rating="good" aria-pressed="${rate === 'good'}" title="Helpful" aria-label="Helpful">${ic('thumbUp', 15)}</button>
    <button type="button" class="lt-ic-act${rate === 'bad' ? ' is-bad' : ''}" data-act="lt-thumb-rate" data-line="${line}" data-task="${taskId}" data-step="${step}" data-rating="bad" aria-pressed="${rate === 'bad'}" title="Needs improvement" aria-label="Needs improvement">${ic('thumbDown', 15)}</button>
  </span>` : '';
  const moreBtn = `<button type="button" class="lt-ic-act" data-act="lt-result-menu" data-line="${line}" data-task="${taskId}" data-step="${step}" aria-haspopup="menu" aria-expanded="false" title="More actions" aria-label="More actions">${ic('more', 15)}</button>`;
  let tray = '';
  if (rateable && rate === 'bad') {
    const activeSet = new Set(String(s.ratingNote || '').split(/\s*[·,]\s*/).map(x => x.trim().toLowerCase()).filter(Boolean));
    tray = `<div class="lt-fb-tray" role="group" aria-label="Quick feedback"><span class="lt-fb-lbl">What could be better?</span>${LT_FB_CHIPS.map(ch => {
      const on = activeSet.has(ch.toLowerCase());
      return `<button type="button" class="lt-fb-chip${on ? ' is-on' : ''}" data-act="lt-fb-chip" data-line="${line}" data-task="${taskId}" data-step="${step}" data-chip="${esc(ch)}" aria-pressed="${on}">${esc(ch)}</button>`;
    }).join('')}</div>`;
  }
  return `<div class="lt-act-bar" role="toolbar" aria-label="Result actions">${copyBtn}${thumbs}${moreBtn}${status ? `<span class="lt-act-status">${esc(status)}</span>` : ''}</div>${tray}`;
}

// What came of a request: full unfolded result by default, structured Checked / Not checked rows, redesigned previews, files, and Pic 3 action bar.
function lnResultHTML(p, l, t, run, outs, { latest = true, soft = false, afterWf = false, hideRunChrome = false, subs = [], resultRuns = null } = {}) {
  const s = run.s;
  const composedParts = Array.isArray(resultRuns) && resultRuns.length ? resultRuns : [{ run, stepId:'', stepName:'' }];
  const mainEntry = composedParts.length >= 2 ? mainWorkflowResultRun(t, composedParts, run) : { ...composedParts[0], idx:0 };
  const mainIdx = Number.isInteger(mainEntry?.idx) && mainEntry.idx >= 0 ? mainEntry.idx : 0;
  const firstRun = mainEntry?.run || run;
  const firstS = firstRun.s;
  const isMainResult = run === t.mainRun
    || Boolean(t.workflow?.resultStepId && s.id === t.workflow.resultStepId)
    || Boolean(composedParts.length && s.id === composedParts[composedParts.length - 1].run?.s?.id);
  const showChecks = Boolean(t.checks?.length && isMainResult);
  const showNotChecked = Boolean(t.notChecked && isMainResult);
  const partTexts = composedParts.map(part => (part?.run?.s ? workResultText(p, part.run.s) : ''));
  const partMeta = composedParts.length >= 2 ? partTexts.map(lnScanRunVerificationMeta) : null;
  const stripOptsForPart = idx => ({
    stripChecked:showChecks,
    stripNotChecked:showNotChecked,
    checks:showChecks ? t.checks : [],
    notChecked:showNotChecked ? t.notChecked : '',
    notCheckedItems:showNotChecked ? t.notCheckedItems : [],
    supersededTestPass:Boolean(isMainResult && partMeta && partMeta.slice(idx + 1).some(m => m.hasTestPass)),
    supersededNotChecked:Boolean(isMainResult && partMeta && partMeta.slice(idx + 1).some(m => m.hasAuthoritativeNc)),
    stripEmptyNotChecked:Boolean(isMainResult),
  });
  const rawText = partTexts[mainIdx] || workResultText(p, firstS);
  const firstStripOpts = stripOptsForPart(mainIdx);
  const firstSrc = Array.isArray(firstS?.tasks) && firstS.tasks.length && typeof withoutTaskSection === 'function' ? withoutTaskSection(rawText) : rawText;
  const firstCleanText = lnStripResultBlocks(firstSrc, firstStripOpts);
  const { lead, body, points, left } = workSummaryParts(firstCleanText || rawText, firstRun.summary);
  const previewItems = [...outs.pages, ...outs.pics];
  const previewPaths = new Set(previewItems.flatMap(o => [o.path, o.thumbPath].filter(Boolean)));
  const leadOut = { html:'' };
  const mdBody = lnRenderFullMarkdown(p, l, firstS, firstCleanText, lead, previewPaths, { ...firstStripOpts, alreadyStripped:true, leadOut });

  const headCls = `lt-res-head ln-lead${soft || lead.length > 240 ? ' is-soft' : ''}`;
  const headHTML = leadOut.html
    ? `<div class="${headCls} is-linked"><span class="lt-res-head-txt" data-no-i18n>${leadOut.html}</span><button type="button" class="lt-res-head-open" ${resultPanelAttrs(l, t, firstS.id)} title="Open Run details" aria-label="Open Run details">${ic('right', 14)}</button></div>`
    : `<button type="button" class="${headCls}" ${resultPanelAttrs(l, t, firstS.id)}><span${lead ? ' data-no-i18n' : ''}>${esc(lead || stepLabel(firstS))}</span>${ic('right', 14)}</button>`;
  const txtParts = [headHTML];
  const list = items => `<ul class="ln-pts" data-no-i18n>${items.map(x => `<li><span>${esc(x)}</span></li>`).join('')}</ul>`;
  if (mdBody !== null) {
    if (mdBody) txtParts.push(`<div class="lt-res-md" data-no-i18n>${mdBody}</div>`);
  } else {
    if (body) txtParts.push(`<p class="ln-body" data-no-i18n>${esc(body)}</p>`);
    if (points.length) txtParts.push(points.length > 1 ? `<div class="lt-res-points">${list(points)}</div>` : `<p class="ln-body" data-no-i18n>${esc(points[0])}</p>`);
    if (left.length) txtParts.push(`<div class="lt-res-left"><b>Left</b>${left.length > 1 ? list(left) : `<span data-no-i18n>${esc(left[0])}</span>`}</div>`);
  }
  if (showChecks || showNotChecked) {
    txtParts.push(`<div class="lt-res-checks">
      ${showChecks ? `<div class="lt-chk-row lt-proof"><span class="lt-chk-k is-ok">✓ Checked</span><span class="lt-chk-v" data-no-i18n>${t.checks.map(c => `<span class="lt-chk-y">${esc(c)}</span>`).join('<span aria-hidden="true">; </span>')}</span></div>` : ''}
      ${showNotChecked ? `<div class="lt-chk-row lt-not"><span class="lt-chk-k is-warn">Not checked</span><span class="lt-chk-v" data-no-i18n>${esc(t.notChecked)}</span></div>` : ''}
    </div>`);
  }
  const parts = [`<div class="lt-res-txt">${txtParts.join('')}</div>`];
  if (!resultPaneShows(l, t)) parts.push(outputPreviewGridHTML(p, l, t, previewItems, s.id));
  parts.push(lnPickedHTML(l, t));
  const reviewed = hideRunChrome || (t.workflow?.steps?.length && wfPref('showSteps')) ? '' : wfReviewLineHTML(l, s, t.workflow);
  parts.push(singleLineOutputsHTML(p, l, t, outs.files), reviewed, typeof schedulesMadeHTML === 'function' ? schedulesMadeHTML(l, s.id) : '');
  parts.push(lnActionBarHTML(p, l, t, run));
  parts.push(lnRecallHTML(p, l, t, run, composedParts));
  const batonHtml = hideRunChrome ? '' : lnRelayBatonHTML(p, l, t, { afterWf, subs, resultRun:run });
  return `<div class="lt-res${soft ? ' is-soft' : ''}${afterWf ? ' is-after-wf' : ''}${batonHtml ? ' has-baton' : ''}" data-step="${esc(s.id)}">${batonHtml}${parts.filter(Boolean).join('')}</div>`;
}

// An output you picked, or that you picked none of.
function lnPickedHTML(l, t) {
  const readOnly = typeof HOSTED !== 'undefined' && HOSTED?.read;
  if (t.chosen) {
    const total = (t.outputs || []).filter(o => o.isPage || o.isPicture).length || (t.outputs || []).length;
    return `<div class="lt-kept"><span class="lt-kept-b"><i aria-hidden="true">✓</i>Chosen</span><b data-no-i18n>${esc(t.chosen.title)}</b>${total > 1 ? `<span class="lt-note">accepted output, out of ${total}</span>` : ''}</div>`;
  }
  if (t.declined) {
    const n = t.declined.outputs?.length || t.deliverables?.length || 0;
    const undo = !readOnly && !l.archived && !l.closed && t.reviewedIds.length
      ? `<button type="button" class="lt-link" data-act="lt-unaccept" data-line="${esc(l.id)}" data-task="${esc(t.id)}" data-steps="${esc(t.reviewedIds.join(','))}" title="Clear decline and choose an output">Choose one after all</button>` : '';
    return `<div class="lt-kept is-declined"><span class="lt-declined-b">None chosen</span><span class="lt-note">${n > 1 ? `Declined all ${n} options` : 'Declined'}${t.declined.note ? ` · ${esc(t.declined.note)}` : ''}</span>${undo}</div>`;
  }
  return '';
}

// Legacy Accept helper retained for backward compatibility; Design 2 uses the Pic 3 action bar + editorial Mark all reviewed sign-off.
function lnAcceptHTML() { return ''; }

// The ways on after a stop: the first is the button, the rest are links.
function lnStopActsHTML(l, t, { links = false, retry = true } = {}) {
  const readOnly = typeof HOSTED !== 'undefined' && HOSTED?.read;
  if (readOnly || l.archived || l.closed || !t.primaryWork) return '';
  const w = t.primaryWork, acts = [];
  const cls = () => (links || acts.length ? 'lt-link' : 'lt-btn is-primary');
  const add = html => { if (html) acts.push(html); };
  if (typeof continueButton === 'function') add(continueButton(l, w, cls()));
  if (typeof carryWork === 'function' && carryWork(l) === w && typeof carryButton === 'function') add(carryButton(l, w).replace('btn sm primary', cls()));
  if (typeof resendWork === 'function' && resendWork(l) === w && typeof resendButton === 'function') add(resendButton(l, w).replace('btn sm', cls()));
  if (links) return acts.join('');
  if (!acts.length && !retry) return '';
  if (!acts.length) add(`<button type="button" class="lt-btn is-primary" data-act="line-do" data-verb="retry" data-line="${esc(l.id)}">Retry</button>`);
  return `<div class="lt-acts">${acts.join('')}</div>`;
}

// The questions an agent of this request is waiting on, by the Work that asked.
function taskQuestions(p, l, t) {
  const out = new Map();
  for (const r of t.runs || []) {
    const s = r.s;
    if (!isWork(s) || s.off) continue;
    const html = lnQuestionHTML(p, l, s);
    if (html) out.set(s.id, `<div class="lt-inline-q" data-inline-q-step="${esc(s.id)}">${html}</div>`);
  }
  return out;
}
function lnQuestionHTML(p, l, s) {
  const orch = typeof orchOwned === 'function' && orchOwned(l);
  const ask = typeof workAsking === 'function' ? workAsking(l, s) : null;
  if (ask && ask.isBlocking !== false && typeof askedHTML === 'function') {
    const html = askedHTML(l, s);
    if (html) return html;
  }
  const qs = typeof workQuestions === 'function' ? workQuestions(l, s) : [];
  const waitReply = typeof workWaitingReply === 'function' ? workWaitingReply(l, s) : false;
  return (qs.length > 0 || waitReply) && typeof topicChooserHTML === 'function' ? topicChooserHTML(p, l, s) : '';
}

function wfPref(key) {
  if (typeof WF === 'undefined' || !WF?.rules) return true;
  return WF.rules[key] !== false;
}

function wfFormatDuration(ms, fallback = '') {
  if (Number.isFinite(ms) && ms >= 0) {
    const secs = Math.max(0, Math.round(ms / 1000));
    if (secs < 3600) return `${Math.floor(secs / 60)}m ${String(secs % 60).padStart(2, '0')}s`;
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    return `${h}h ${String(m).padStart(2, '0')}m`;
  }
  return String(fallback || '');
}
