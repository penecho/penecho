// The Line page, first part: names of runs, and the bar that shows where a workflow stands.
// One Topic on one page: its line across the top, its one Markdown file down the middle, and on the right the detail of whichever piece of work you open.
const LIVE = {};
const LINE_FOLDED_KEY = 'penecho-line-folded-v1';
if (typeof S === 'object' && S) S.lineFolded = true;
// Folding the line points the way it goes, so it never looks like the panel icon that hides projects right beside it.
if (typeof ICONS === 'object' && ICONS) Object.assign(ICONS, { foldIn:'<path d="M11 17l-5-5 5-5M18 17l-5-5 5-5"/>', foldOut:'<path d="M13 17l5-5-5-5M6 17l5-5-5-5"/>' });
const liveOf = (p, l) => LIVE[`${p.id}:${l.slug}`] ||= {};
const topicApi = (p, l, verb) => `${pathFor(p.id)}/topics/${encodeURIComponent(l.slug)}/${verb}`;
const displayRunLabel = (s, fallback = 'Run') => {
  if (typeof stepLabel === 'function' && s) {
    const out = stepLabel(s);
    if (out) return String(out).replace(/^Work(?=$|\s+\d+$)/, 'Run');
  }
  const raw = String(s?.label || '').replace(/^Work(?=$|\s+\d+$)/, 'Run');
  return raw || fallback;
};
const plainOut = text => String(text || '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*\*/g, '').replace(/`/g, '');
const DIFF_LINES = 800;
function diffHTML(files) {
  if (!files.length) return '<p class="muted">No changes on this branch yet.</p>';
  return files.map(f => `<section class="diff"><header><code>${esc(f.path)}</code><span class="row-diff"><i>+${f.add}</i> <u>−${f.del}</u></span></header><div class="diff-body">${f.lines.slice(0, DIFF_LINES).map(L => {
    const cls = L.startsWith('@@') ? 'hk' : L[0] === '+' ? 'add' : L[0] === '-' ? 'del' : '';
    return `<div class="dl ${cls}"><code>${esc(L)}</code></div>`;
  }).join('')}${f.lines.length > DIFF_LINES ? `<div class="dl hk"><code>${f.lines.length - DIFF_LINES} more lines</code></div>` : ''}</div></section>`).join('');
}
// The files right in the line's folder. A folder inside it, such as an agent's scratch runs or caches, is one entry of its own, not every file in it.
const topicFiles = (p, l) => { const at = `files/${l.slug}/`; return p.files.filter(f => f.path.startsWith(at) && !f.path.slice(at.length).includes('/') && !/\.penecho\.json$|\.diagram\.json$|\.explorer\.html$|merge-arrow\.svg$/.test(f.path)); };
function topicFolders(p, l) {
  const at = `files/${l.slug}/`, count = new Map();
  for (const f of p.files) if (f.path.startsWith(at)) { const rest = f.path.slice(at.length), cut = rest.indexOf('/'); if (cut > 0) { const dir = at + rest.slice(0, cut); count.set(dir, (count.get(dir) || 0) + 1); } }
  return [...count].sort((a, b) => a[0].localeCompare(b[0])).map(([path, files]) => ({ path, files }));
}
const folderChip = f => `<button type="button" class="file-ref" data-act="open-folder" data-path="${esc(f.path)}" title="${esc(`${f.files} ${f.files === 1 ? 'file' : 'files'}`)}">${ic('files', 15)}<span>${esc(f.path.split('/').pop())}</span></button>`;
// A folder opens in the Vault, unfolded down to it.
ACT['open-folder'] = el => {
  const p = project(), path = el.dataset.path, dirs = ((S.vaultDirs ||= Object.create(null))[p.id] ||= Object.create(null));
  path.split('/').forEach((seg, i, all) => { dirs[`/${all.slice(0, i + 1).join('/')}`] = true; });
  go({ view:'vault' });
  $(`#vaultTree details.tree-dir[data-dir="${CSS.escape(`/${path}`)}"]`)?.scrollIntoView({ block:'start' });
};
function fileChip(f) {
  const name = f.path.split('/').pop();
  const md = /\.md$/i.test(name), act = f.workPreview ? 'preview-work-file' : md ? 'open-doc' : 'open-asset';
  return `<button type="button" class="file-ref" data-act="${act}" data-${md ? 'doc' : 'path'}="${esc(f.path)}">${ic(FILE_ICON(name), 15)}<span>${esc(name)}</span></button>`;
}
function askFiles(ask, p = project(), pending = false) {
  if (!ask.files?.length) return '';
  return `<div class="ask-files">${ask.files.map(f => pending ? `<button type="button" class="file-ref" disabled title="Saving attachment">${ic(FILE_ICON(f.name), 15)}<span>${esc(f.name)}</span></button>` : f.image && fileEntry(p, f.path) ? `<button type="button" class="ask-img" data-act="open-asset" data-path="${esc(f.path)}"><img src="${esc(assetUrl(p, f.path))}" alt="${esc(f.name)}"><span>${esc(f.name)}</span></button>` : `<button type="button" class="file-ref" data-act="open-asset" data-path="${esc(f.path)}">${ic(FILE_ICON(f.name), 15)}<span>${esc(f.name)}</span></button>`).join('')}</div>`;
}
// Pictures you attached or marked up belong to your words, not to the result.
function resultPictures(p, l) {
  const yours = new Set([...(l?.ask?.files || []), ...(l?.ask?.later || []).flatMap(x => x.files || [])].map(f => f.path));
  return (l?.pictures || []).filter(pic => fileEntry(p, pic.path) && !yours.has(pic.path));
}
const resultFiles = (p, l) => { const yours = new Set([...(l?.ask?.files || []), ...(l?.ask?.later || []).flatMap(x => x.files || [])].map(f => f.path)), pics = new Set((l?.pictures || []).map(pic => pic.path)); return topicFiles(p, l).filter(f => !yours.has(f.path) && !pics.has(f.path) && !/\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(f.path)); };
// Files an earlier Work on the line already showed as its own belong to that Work, not to the one after it.
// Files on the line no Work's result names belong to the Work that was running when they were written: one already there when a
// Work started was made by one before it. Without times to go by, they belong to the latest Work.
const madeByWork = (p, l, s) => {
  const works = l.stations.filter(x => isWork(x) && x.state !== 'todo' && (x.state !== 'off' || Number(x.startedAt) > 0)), i = works.indexOf(s);
  if (i < 0 || s.off === 'discarded') return [];
  const theirs = new Set(works.filter(x => x !== s).flatMap(x => (x.outputs || []).map(o => o.path)));
  const start = i > 0 ? Number(s.startedAt) || 0 : 0;
  const nextStart = works.slice(i + 1).map(x => Number(x.startedAt) || 0).find(Boolean) || 0;
  if (i < works.length - 1 && !nextStart) return [];
  const SLACK = 60000;
  const fallback = latestWork(l) || works[works.length - 1];
  return resultFiles(p, l).filter(f => {
    if (theirs.has(f.path)) return false;
    const t = Number(f.mtime) || 0;
    if (!t) return s === fallback;
    return !(start && t < start - SLACK) && !(nextStart && t >= nextStart - SLACK);
  });
};
const madeByLatest = (p, l, s) => latestWork(l) === s ? madeByWork(p, l, s) : [];
const shortPath = path => String(path).replace(/^\/(?:Users|home)\/[^/]+/, '~');
// What you put on a line yourself: an Ask, a note, a drawing. None of it is work.
const isYours = LINE_STATUS.isYours;
const isWork = LINE_STATUS.isWork;
const isEnd = LINE_STATUS.isEnd;
const latestWork = l => [...l.stations].reverse().find(x => isWork(x) && x.state !== 'todo' && x.state !== 'off');
// Work you stopped, a stopped Work you discarded, or one carried on under your next Ask, stays greyed out and counts for nothing.
const OFF_TEXT = { stopped:'Stopped by you', discarded:'Discarded', ended:'Stopped' };
const offText = s => OFF_TEXT[s.off] || OFF_TEXT.stopped;
// Why a Work stopped, in plain words (N5): its usage limit, an error, or you.
const STOP_WHY = { limit:'Stopped: hit its usage limit', error:'Stopped with an error', stopped:'You stopped it' };
const stopWhyOf = s => s.off === 'discarded' ? '' : s.stopWhy || (s.off === 'stopped' ? 'stopped' : s.state === 'error' ? 'error' : '');
// "2:10pm", with the day when it is not today.
function clockOf(iso) {
  const d = new Date(iso); if (!+d) return '';
  const h = d.getHours(), m = d.getMinutes(), time = `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`;
  if (d.toDateString() === new Date().toDateString()) return time;
  return `${d.toLocaleDateString(undefined, d - Date.now() > 6 * 864e5 ? { month:'short', day:'numeric' } : { weekday:'short' })} ${time}`;
}
const stopWhyWords = s => { const why = stopWhyOf(s), at = why === 'limit' && s.resetsAt ? clockOf(s.resetsAt) : ''; return why ? `${STOP_WHY[why]}${at ? `, resets ${at}` : ''}` : ''; };
// Estimated prompt tokens (~4 UTF-8 bytes per token) while measured model usage is not on record yet.
// A Work that carried its own conversation on did not start from the line file, so it says nothing.
function contextWords(s) {
  const c = s.context; if (!c?.sent || c.resumed) return '';
  const est = typeof tokensForSize === 'function' ? tokensForSize(c.sent) : Math.ceil(c.sent / 4);
  const shown = est >= 1e6 ? `${+(est / 1e6).toFixed(1)}M` : typeof fmtTokens === 'function' ? fmtTokens(est) : est >= 1000 ? `${(est / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(est);
  return `≈ ${shown} prompt tokens sent (estimated, including PenEcho instructions)`;
}
// The two faces with a baton passing between them, when one agent carried on after another stopped.
function handoffHTML(s) {
  const c = s.carriedFrom; if (!c?.agent) return '';
  return `<div class="lpp-handoff"><span class="ho-faces" aria-hidden="true">${av(c.agent, 20)}<span class="ho-track"><i class="ho-baton"></i></span>${av(s.agent, 20)}</span><span>${esc(agentInfo(s.agent).name)} carried on after ${esc(agentInfo(c.agent).name)} stopped</span></div>`;
}
// Which docs were in the prompt and which this Work read, each opening the Docs tab at that file.
function workDocsHTML(s) {
  const inPrompt = Array.isArray(s?.promptDocs) ? s.promptDocs : [], read = Array.isArray(s?.docsRead) ? s.docsRead : [];
  if (!inPrompt.length && !read.length) return '';
  const link = path => `<button type="button" class="lpp-doc" data-act="open-docs-doc" data-doc="${esc(path)}" title="${esc(path)}">${esc(path)}</button>`;
  const links = paths => paths.map(link).join('<span class="lpp-docs-sep">,</span>');
  return `<p class="lpp-docs">${inPrompt.length ? `<span class="lpp-docs-g"><span class="lpp-docs-k">In prompt:</span>${links(inPrompt)}</span>` : ''}${read.length ? `<span class="lpp-docs-g"><span class="lpp-docs-k">Read:</span>${links(read)}</span>` : ''}</p>`;
}
function wfFallbackNoteHTML(s) {
  if (!s?.ranWith || !s?.insteadOf) return '';
  return `<div class="lpp-sub"><p class="lpp-context">${esc(`Ran on ${s.ranWith}: ${s.insteadOf}`)}</p></div>`;
}
function wfFormatClock(v) {
  if (!v) return '';
  const ts = typeof v === 'number' ? v : Date.parse(String(v));
  if (!Number.isFinite(ts) || ts <= 0) return String(v);
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
function isOrphanedTerminalWorkflow(wf) {
  if (!wf || !Array.isArray(wf.steps) || !wf.steps.length) return false;
  if (wf.state !== 'stopped' && wf.state !== 'done') return false;
  return !wf.steps.some(st => Boolean(st?.workId || st?.attempts?.length));
}
function allWorkflowRuns(l) {
  const out = [];
  const hasSteps = wf => Boolean(wf && Array.isArray(wf.steps) && wf.steps.length);
  const cur = hasSteps(l?.workflow) ? l.workflow : null;
  if (Array.isArray(l?.workflowRuns)) {
    for (const wf of l.workflowRuns) {
      if (!hasSteps(wf)) continue;
      if (cur && ((cur.run && wf.run && cur.run === wf.run) || wf === cur)) out.push(cur);
      else out.push(wf);
    }
  }
  if (cur && !out.includes(cur)) out.push(cur);
  return out;
}
function workflowStepHasWork(st, stepId) {
  if (!st || !stepId) return false;
  if (st.workId === stepId) return true;
  return Array.isArray(st.attempts) && st.attempts.some(a => a?.workId === stepId);
}
function workflowForStep(l, stepId) {
  if (!l || !stepId) return null;
  const runs = allWorkflowRuns(l);
  for (let i = runs.length - 1; i >= 0; i--) {
    if (runs[i].steps.some(st => workflowStepHasWork(st, stepId))) return runs[i];
  }
  return null;
}
function isCurrentWorkflowRun(l, wf) {
  if (!l?.workflow || !wf) return false;
  return wf === l.workflow || Boolean(wf.run && l.workflow.run && wf.run === l.workflow.run);
}
function canShowWorkflowResult(l, wf, running) {
  if (!wf?.steps?.length || running) return false;
  return wf.state === 'done' || wf.state === 'paused'
    || (wf.state === 'stopped' && !isCurrentWorkflowRun(l, wf) && Boolean(wf.resultStepId || wf.resultSteps?.length));
}
function resolveWorkflowResultRuns(l, t) {
  return canShowWorkflowResult(l, t?.workflow, t?.running) ? workflowMakers(t) : [];
}
// The Works of a workflow that make its result: the finished steps that are not checks. While it is at work, the ones finished so far.
function workflowMakers(t) {
  const wf = t?.workflow;
  const runs = Array.isArray(t?.runs) ? t.runs : [];
  if (!wf?.steps?.length) return [];
  const validRun = workId => runs.find(r => r?.s?.id === workId && r.s.off !== 'discarded' && !r.s.off) || null;
  if (Array.isArray(wf.resultSteps)) {
    const out = [];
    const seenWork = new Set();
    for (const entry of wf.resultSteps) {
      if (!entry?.workId || seenWork.has(entry.workId)) continue;
      const run = validRun(entry.workId);
      if (!run) continue;
      seenWork.add(entry.workId);
      const stepDef = wf.steps.find(st => st.id === entry.stepId);
      out.push({
        run,
        stepId:entry.stepId || '',
        stepName:entry.name || stepDef?.name || entry.stepId || '',
        workId:entry.workId,
        ...(entry.isFix || stepDef?.fixes ? { isFix:true } : {}),
        ...(entry.round > 1 ? { round:entry.round } : {}),
      });
    }
    return out;
  }
  const hasStepKindMeta = wf.steps.some(st => st.isChecking || st.type || st.fixes || st.review);
  if (hasStepKindMeta) {
    const out = [];
    const seenWork = new Set();
    for (const st of wf.steps) {
      if (st.state !== 'done' || !st.workId || seenWork.has(st.workId)) continue;
      if (st.isChecking || st.type === 'review' || st.type === 'grill' || st.type === 'panel') continue;
      if (wf.steps.some(o => o.fixes === st.id)) continue;
      const run = validRun(st.workId);
      if (!run) continue;
      seenWork.add(st.workId);
      out.push({
        run,
        stepId:st.id || '',
        stepName:st.name || st.id || '',
        workId:st.workId,
        ...(st.fixes ? { isFix:true } : {}),
        ...(st.loopRound > 1 ? { round:st.loopRound } : {}),
      });
    }
    if (out.length) return out;
    const lastGrill = [...wf.steps].reverse().find(st => st.state === 'done' && st.workId && st.type === 'grill');
    if (lastGrill) {
      const run = validRun(lastGrill.workId);
      if (run) return [{ run, stepId:lastGrill.id || '', stepName:lastGrill.name || lastGrill.id || '', workId:lastGrill.workId }];
    }
    return [];
  }
  const wfResult = (wf.resultStepId ? validRun(wf.resultStepId) : null) || runs.findLast(r => r.s.state === 'done' && !r.isOp && !r.s.off) || null;
  if (!wfResult) return [];
  const stepDef = wf.steps.find(st => st.workId === wfResult.s.id);
  return [{ run:wfResult, stepId:stepDef?.id || '', stepName:stepDef?.name || stepDef?.id || '', workId:wfResult.s.id, ...(stepDef?.fixes ? { isFix:true } : {}) }];
}
function mainWorkflowResultRun(t, resultRuns = null, fallbackRun = null) {
  const list = Array.isArray(resultRuns) && resultRuns.length
    ? resultRuns
    : (Array.isArray(t?.resultRuns) && t.resultRuns.length ? t.resultRuns : []);
  if (!list.length) return fallbackRun ? { run:fallbackRun, stepId:'', stepName:'', idx:0 } : null;
  const wf = t?.workflow;
  if (wf?.mainResultStepId) {
    const idx = list.findIndex(item => item?.run?.s?.id === wf.mainResultStepId || item?.workId === wf.mainResultStepId);
    if (idx >= 0) return { ...list[idx], idx };
  }
  const wfSteps = Array.isArray(wf?.steps) ? wf.steps : [];
  for (let i = list.length - 1; i >= 0; i--) {
    const item = list[i];
    const stDef = item?.stepId ? wfSteps.find(st => st.id === item.stepId) : null;
    if (!item?.isFix && !stDef?.fixes) return { ...item, idx:i };
  }
  return { ...list[0], idx:0 };
}
function wfReviewLineHTML(l, s, wf = null) {
  wf = wf || workflowForStep(l, s?.id) || l?.workflow;
  if (!wf || !s || !isWork(s) || (s.review && Number.isFinite(Number(s.review.p0)))) return '';
  const steps = Array.isArray(wf.steps) ? wf.steps : [];
  const resultWorkId = wf.resultWorkId || wf.resultStepId || (() => {
    for (let i = steps.length - 1; i >= 0; i--) {
      const st = steps[i];
      if (!st?.workId || st.state !== 'done') continue;
      const station = stationById(l, st.workId);
      if (station && !(station.review && Number.isFinite(Number(station.review.p0)))) return st.workId;
    }
    return '';
  })();
  if (resultWorkId && resultWorkId !== s.id) return '';
  const wfWorkIds = new Set(steps.map(st => st?.workId).filter(Boolean));
  const revStation = [...(l.stations || [])].reverse().find(x => isWork(x) && (!wfWorkIds.size || wfWorkIds.has(x.id)) && x.review && Number.isFinite(Number(x.review.p0)));
  if (!revStation) return '';
  const r = revStation.review;
  const serious = (Number(r.p0) || 0) + (Number(r.p1) || 0);
  const smaller = (Number(r.p2) || 0) + (Number(r.p3) || 0);
  let summary = 'nothing found';
  if (r.na) summary = 'not applicable';
  else if (serious === 0 && smaller > 0) summary = `nothing serious, ${smaller} smaller ${smaller === 1 ? 'finding' : 'findings'}`;
  else if (serious > 0 && smaller === 0) summary = `${serious} serious ${serious === 1 ? 'finding' : 'findings'}`;
  else if (serious > 0 && smaller > 0) summary = `${serious} serious, ${smaller} smaller ${smaller === 1 ? 'finding' : 'findings'}`;
  const revStep = steps.find(st => st.workId === revStation.id);
  const who = revStation.ranWith || (revStation.agent ? agentInfo(revStation.agent).name : '') || revStep?.agent || 'reviewer';
  return `<button type="button" class="lp-wf-reviewed" data-act="wf-line-step" data-line="${esc(l.id)}" data-step="${esc(revStation.id)}">${ic('challenger', 13)}<span>${esc(`Reviewed by ${who}: ${summary}`)}</span></button>`;
}
// A Line that is a talk about a workflow (PE-1879) shows the one it made or is changing, with a way into the editor.
function lineWorkflowTalkBarHTML(p, l) {
  const t = l?.workflowTalk;
  if (!t?.id || t.gone || (typeof HOSTED !== 'undefined' && HOSTED)) return '';
  return `<div class="lp-wf-bar lp-wf-talk" role="region" aria-label="${esc(`Workflow: ${t.name || t.id}`)}"><span class="lp-wf-name">${ic('workflow', 13)}<span>${esc(t.name || t.id)}</span></span><div class="lp-wf-end"><button type="button" class="btn sm primary" data-act="wf-edit" data-wf="${esc(t.id)}">Open</button></div></div>`;
}
function lineWorkflowBarHTML(p, l) {
  const wf = l?.workflow;
  if (!wf || !Array.isArray(wf.steps) || !wf.steps.length) return '';
  const line = esc(l.id);
  const loopMeta = wf.loopState && wf.loopState.maxRounds > 0
    ? `<span class="lp-wf-badge">${esc(`Round ${wf.loopState.round || 1}/${wf.loopState.maxRounds}`)}</span>`
    : '';
  const stepChips = wf.steps.map((st, idx) => {
    const state = st.state || 'next';
    const name = esc(st.name || st.id || `Step ${idx + 1}`);
    const cls = `lp-wf-step is-${state}${st.workId ? ' is-link' : ''}`;
    const stRound = st.round || st.loopRound || 0;
    const stMaxRounds = st.maxRounds || st.loopMaxRounds || 0;
    const stTag = st.loopId && stRound > 0 && stMaxRounds > 0 ? ` · R${stRound}/${stMaxRounds}` : '';
    let inner = `<span>${name}${stTag ? esc(stTag) : ''}</span>`;
    if (state === 'done') inner = `<span>${name}${stTag ? esc(stTag) : ''}</span><span class="lp-wf-tick" aria-hidden="true">${ic('check', 11)}</span>`;
    else if (state === 'running') inner = `<i class="lp-wf-dot" aria-hidden="true"></i><span>${name}${stTag ? esc(stTag) : ''}${st.agent ? ` · ${esc(st.agent)}` : ''}</span>`;
    else if (state === 'waiting') inner = `<span>${name}${stTag ? esc(stTag) : ''}${st.agent ? ` · ${esc(st.agent)}` : ''}</span>`;
    const why = st.why || (state === 'skipped' ? 'Skipped' : '');
    const titleAttr = why ? ` title="${esc(why)}"` : '';
    const aria = state === 'skipped'
      ? ` aria-label="${esc(why ? `${st.name || st.id}: ${why}` : `${st.name || st.id}: skipped`)}"`
      : '';
    const node = st.workId
      ? `<button type="button" class="${cls}" data-act="wf-line-step" data-line="${line}" data-step="${esc(st.workId)}"${titleAttr}${aria}>${inner}</button>`
      : `<span class="${cls}"${titleAttr}${aria}>${inner}</span>`;
    return `${idx ? '<span class="lp-wf-sep" aria-hidden="true">→</span>' : ''}${node}`;
  }).join('');
  let tail = '';
  const readOnly = typeof HOSTED !== 'undefined' && HOSTED?.read;
  if (!readOnly && !l.archived && !l.closed) {
    if (wf.state === 'running') {
      const stalledBits = wf.stalledReason
        ? `<span class="lp-wf-badge is-stalled" title="${esc(wf.stalledReason)}">Stalled</span><button type="button" class="btn sm primary" data-act="wf-line-retry-step" data-line="${line}">Retry step</button>`
        : '';
      tail = `<div class="lp-wf-end">${stalledBits}<button type="button" class="btn sm lp-wf-stop" data-act="wf-line-stop" data-line="${line}">Stop workflow</button></div>`;
    } else if (wf.state === 'paused') {
      const reason = wf.loopState?.pauseReason || wf.note || 'Paused at round limit';
      tail = `<div class="lp-wf-end"><span class="lp-wf-wait">${esc(reason)}</span><button type="button" class="btn sm primary" data-act="wf-line-resume-loop" data-line="${line}">Run more rounds</button><button type="button" class="btn sm" data-act="wf-line-finish" data-line="${line}">Finish as-is</button></div>`;
    } else if (wf.state === 'waiting') {
      const waitStep = wf.steps.find(st => st.state === 'waiting') || wf.steps.find(st => st.state === 'next');
      const who = waitStep?.agent || 'agent';
      const clock = wfFormatClock(wf.retryAt);
      const waitText = clock ? `Waiting for ${who}, back about ${clock}` : `Waiting for ${who}`;
      tail = `<div class="lp-wf-end"><span class="lp-wf-wait">${esc(waitText)}</span><button type="button" class="btn sm primary" data-act="wf-line-try-now" data-line="${line}">Try now</button></div>`;
    } else if (wf.state === 'stopped') {
      const stopStep = wf.steps.find(st => st.state === 'stopped' || st.state === 'error' || st.state === 'waiting') || wf.steps.find(st => st.state === 'next') || wf.steps[wf.steps.length - 1];
      const stepName = stopStep?.name || 'step';
      tail = `<div class="lp-wf-end"><span class="lp-wf-stopped">${esc(`Stopped at ${stepName}`)}</span><button type="button" class="btn sm primary" data-act="wf-line-retry-step" data-line="${line}" data-step="${esc(stopStep?.id || '')}">${esc(`Run ${stepName} again`)}</button><button type="button" class="btn sm" data-act="wf-line-finish" data-line="${line}">Finish without it</button></div>`;
    }
  }
  return `<div class="lp-wf-bar" role="region" aria-label="${esc(`Workflow: ${wf.name || wf.id}`)}"><span class="lp-wf-name">${ic('workflow', 13)}<span>${esc(wf.name || wf.id)}</span>${loopMeta}</span><div class="lp-wf-steps">${stepChips}</div>${tail}</div>`;
}
ACT['wf-line-step'] = el => {
  const p = project(), l = lineById(p, el.dataset.line || S.route?.line), s = l && stationById(l, el.dataset.step);
  if (!l || !s) return;
  if (typeof scrollToItem === 'function') scrollToItem(s.id);
  if (typeof pickStep === 'function') pickStep(l, s, { scroll:true });
};
ACT['wf-line-stop'] = async el => {
  const p = project(), l = lineById(p, el.dataset.line || S.route?.line);
  if (!l) return;
  el.disabled = true;
  try { await act(l, 'workflow-stop', {}, p); } catch (err) { toast(err.message); el.disabled = false; }
};
ACT['wf-line-try-now'] = async el => {
  const p = project(), l = lineById(p, el.dataset.line || S.route?.line);
  if (!l) return;
  el.disabled = true;
  try { await act(l, 'workflow-try-now', {}, p); } catch (err) { toast(err.message); el.disabled = false; }
};
ACT['wf-line-retry-step'] = async el => {
  const p = project(), l = lineById(p, el.dataset.line || S.route?.line);
  if (!l) return;
  el.disabled = true;
  try { await act(l, 'workflow-retry', { step:el.dataset.step || '' }, p); } catch (err) { toast(err.message); el.disabled = false; }
};
ACT['wf-line-resume-loop'] = async el => {
  const p = project(), l = lineById(p, el.dataset.line || S.route?.line);
  if (!l) return;
  el.disabled = true;
  try { await act(l, 'workflow-resume-loop', { extraRounds:2 }, p); } catch (err) { toast(err.message); el.disabled = false; }
};
ACT['wf-line-finish'] = async el => {
  const p = project(), l = lineById(p, el.dataset.line || S.route?.line);
  if (!l) return;
  el.disabled = true;
  try { await act(l, 'workflow-finish', {}, p); } catch (err) { toast(err.message); el.disabled = false; }
};
const workSubHTML = s => { const hand = handoffHTML(s), ctx = contextWords(s), tokens = typeof tokenWorkHTML === 'function' ? tokenWorkHTML(s) : '', docs = workDocsHTML(s); return hand || ctx || tokens || docs ? `<div class="lpp-sub">${hand}${tokens}${docs}${!tokens && ctx ? `<p class="lpp-context">${esc(ctx)}</p>` : ''}</div>` : ''; };
// The Work another agent can carry on: the latest one, if it stopped, and nothing runs on the line.
function carryWork(l) {
  if (l.running || (typeof lineWorking === 'function' && lineWorking(l)) || l.archived || l.closed) return null;
  const s = [...l.stations].reverse().find(x => isWork(x) && !x.unsent && x.state !== 'todo' && (x.state !== 'off' || x.off === 'stopped'));
  return s && (s.state === 'error' || s.off === 'stopped') ? s : null;
}
// The Work whose Asks can be sent again (PE-403): the latest Work, if it failed, stopped or was discarded, with an Ask of its own, and nothing running on the line.
function resendWork(l) {
  if (l.running || l.archived || l.closed) return null;
  const works = l.stations.filter(x => isWork(x) && !x.unsent), s = works[works.length - 1];
  if (!s || !(s.state === 'error' || (s.state === 'off' && (s.off === 'stopped' || s.off === 'discarded')))) return null;
  const i = l.stations.indexOf(s), near = [];
  for (let j = i - 1; l.stations[j]?.kind === 'ask'; j--) near.push(l.stations[j]);
  for (let j = i + 1; l.stations[j]?.kind === 'ask'; j++) near.push(l.stations[j]);
  return near.some(x => !x.unsent && !x.finishedAsk) ? s : null;
}
const resendButton = (l, s) => `<button type="button" class="btn sm lp-resend" data-act="resend-work" data-line="${esc(l.id)}" data-step="${esc(s.id)}" title="Its Ask goes back to Not sent, here, so you can choose who runs it">${ic('send', 14)}Send again</button>`;
const continueButton = (l, s, cls = 'btn sm primary') => s?.canContinue && can('continue-work') && !l.archived && !l.closed
  ? `<button type="button" class="${cls} lp-continue" data-act="continue-work" data-line="${esc(l.id)}" data-step="${esc(s.id)}" title="Continue in the same session without dropping previous work">${ic('play', 14)}Continue</button>` : '';
const lineContinue = (l, cls) => l.status === 'stopped' && !lineWorking(l) && l.continueStep
  ? continueButton(l, stationById(l, l.continueStep), cls) : '';
// A Work waiting for the one running to end (PE-558). Remove from queue gives its Ask back as Not sent; Stop would end the running Work too.
const isQueued = (l, s) => isWork(s) && s.state === 'todo' && !s.unsent && !l.closed && !l.archived && l.stations.some(x => x !== s && isWork(x) && x.state === 'active');
const unqueueButton = (l, s, running) => `<button type="button" class="btn sm lp-unqueue" data-act="unqueue-work" data-line="${esc(l.id)}" data-step="${esc(s.id)}" title="${esc(running ? `Waits for ${agentInfo(running.agent).name} to finish. Its Ask goes back to Not sent.` : 'Its Ask goes back to Not sent.')}">${ic('x', 14)}Remove from queue</button>`;
// A queued Work can start at once, in a conversation of its own, while the Work ahead of it carries on.
const startQueuedButton = (l, s) => availableAgents().length ? `<button type="button" class="btn sm primary lp-start-queued" data-act="start-queued" data-line="${esc(l.id)}" data-step="${esc(s.id)}" title="Starts now, beside the active Run. Both run at once.">${ic('play', 15)}Start now</button>` : '';
const carryButton = (l, s) => (availableAgents().length && (typeof can !== 'function' || can('carry-on')) ? `<button type="button" class="btn sm primary lp-carry" data-act="carry-on" data-line="${esc(l.id)}" data-step="${esc(s.id)}" aria-haspopup="menu">Carry on with${ic('down', 14)}</button>` : '');
// Stop is there while a job (or an Orchestrator background review) is actively running or waiting to start on this line (not on an idle Needs-you pause).
const canStop = l => !l.closed && !l.archived && (Boolean(l.running) || l.stations.some(s => isWork(s) && (s.state === 'active' || (s.state === 'todo' && l.status === 'working'))) || (typeof LINE_STATUS !== 'undefined' && Boolean(LINE_STATUS.lineReviewing?.(l))));
// What Stop on the line ends: every Work at work on it, and an Orchestrator review. With more than one, it says Stop all, so it is never taken for the Stop of one Work.
const runningWorks = l => l.stations.filter(s => isWork(s) && s.state === 'active');
const runningCount = l => runningWorks(l).length + (typeof LINE_STATUS !== 'undefined' && LINE_STATUS.lineReviewing?.(l) ? 1 : 0);
const lineStopButton = (l, cls = 'btn sm') => {
  if (l.elsewhere || !canStop(l)) return '';
  const all = runningCount(l) > 1;
  return `<button type="button" class="${cls}${all ? ' is-all' : ''}" data-act="line-do" data-verb="stop" data-line="${esc(l.id)}"${all ? ' title="Stops every agent working on this Task"' : ''}>${ic(all ? 'stopall' : 'stop', 14)}${all ? 'Stop all' : 'Stop'}</button>`;
};
// Stop on one Work: a small icon with the Work's own status, on its card and in its panel, away from the Line's button. The others at work go on.
// The server says which Work it can stop alone; one from before this says nothing, and Stop on the line is all there is.
const canStopWork = (l, s) => !l.closed && !l.archived && !l.elsewhere && isWork(s) && s.state === 'active' && s.stopOne === true;
const workStopButton = (l, s) => canStopWork(l, s)
  ? `<button type="button" class="lp-wstop" data-act="work-stop" data-line="${esc(l.id)}" data-step="${esc(s.id)}" title="Stop this Run" aria-label="Stop ${esc(stepLabel(s))}">${ic('stop', 12)}</button>` : '';
const waitingWhyOf = l => l?.why || l?.stations?.find(s => isWork(s) && s.state === 'wait')?.why || '';
const isBlockedWaitingWhy = why => why === 'Not sent' || /^Out of credits/i.test(why || '') || /^Working on /i.test(why || '');
function isWaitingReplyLine(l) {
  if (!l || l.closed || l.archived || l.elsewhere || l.running) return false;
  if (l.asking?.kind === 'tool' && l.asking.answerable) return false;
  if (typeof l.waitingForReply === 'boolean') return l.waitingForReply;
  if (l.status === 'waiting' && !isBlockedWaitingWhy(waitingWhyOf(l)) && openQuestions(l).length) return true;
  if (l.status === 'waiting') {
    if (l.workflow?.state === 'paused') return false;
    const why = waitingWhyOf(l);
    return Boolean(why) && !isBlockedWaitingWhy(why);
  }
  return false;
}
// Followed conversations are controlled by the app or terminal where they started.
function followedStopTarget(l, s) {
  if (!l.elsewhere || l.closed || l.archived || !s || !isWork(s) || !(s.state === 'active' || s.asked)) return null;
  if (s.stopIn) return s.stopIn;
  // Older servers report ownership only for the Line. Use it only for one unambiguous Work.
  if (!l.running || s.agent !== l.runAgent || l.stations.some(other => other !== s && isWork(other) && (other.state === 'active' || other.asked))) return null;
  const chat = l.conversations?.[s.agent] || (l.conversation?.agent === s.agent ? l.conversation : null);
  return { agent:s.agent, app:chat?.opensApp || (chat?.canOpen && chat.app), terminal:Boolean(chat?.terminal) };
}
function followedStopButton(l, s, target) {
  const name = target.app || agentInfo(target.agent).name;
  const opens = S.thisComputer && target.app;
  const hint = opens ? `Open ${name}, then stop the running conversation there.` : target.terminal
    ? `Stop this Run in the original ${name} terminal.` : `Stop this conversation in ${name} on the computer where it is running.`;
  return `<button type="button" class="btn sm followed-stop" data-act="${opens ? 'open-desktop' : 'stop-help'}" data-line="${esc(l.id)}" data-step="${esc(s.id)}" data-agent="${esc(target.agent)}" data-stop-hint="${esc(hint)}" title="${esc(hint)}">${ic('stop', 14)}${opens ? `Stop in ${esc(name)}` : 'How to stop'}</button>`;
}
// Only finished work can be reviewed. A server from before this says nothing about it, and then the page offers nothing.
const canReview = LINE_STATUS.canReview;
// Finished, not marked Reviewed and not moved past by a later Ask of yours (PE-1779).
const needsReview = LINE_STATUS.needsReview;
// A sub-Line the Orchestrator runs, and one waiting on a question the Orchestrator answers (PE-1779).
const orchOwned = LINE_STATUS.orchOwned;
const orchAnswers = LINE_STATUS.orchAnswers;
const isReviewed = s => canReview(s) && s.reviewed;
const READABLE = /\.(md|markdown|txt)$/i;
const MD_FENCE_OPEN = /^\s*(`{3,}|~{3,})/;
const MD_RESULT_OPEN = /^\s*<!--\s*result:[^\n]*-->\s*$/;
const MD_RESULT_CLOSE = /^\s*<!--\s*\/result\s*-->\s*$/;
const MD_WRAPPER_LINE = /^\s*<!--\s*(?:result:[^\n]*|\/result|penecho:[^\n]*)\s*-->\s*$/;
const mdFenceCloser = (lines, start, ch, len) => {
  for (let i = start + 1; i < lines.length; i++) {
    const m = MD_FENCE_OPEN.exec(lines[i]);
    if (m && m[1][0] === ch && m[1].length >= len && /^\s*$/.test(lines[i].slice(m[0].length))) return i;
  }
  return -1;
};
const mdResultCloser = (lines, start) => {
  let unclosedFallback = -1;
  for (let i = start + 1; i < lines.length; i++) {
    if (MD_RESULT_CLOSE.test(lines[i])) return i;
    const fm = MD_FENCE_OPEN.exec(lines[i]);
    if (fm) {
      const close = mdFenceCloser(lines, i, fm[1][0], fm[1].length);
      if (close > i) {
        if (unclosedFallback < 0) {
          for (let j = i + 1; j < close; j++) {
            if (!MD_RESULT_CLOSE.test(lines[j])) continue;
            let next = j + 1;
            while (next < lines.length && !lines[next].trim()) next++;
            if (next >= lines.length || /^## /.test(lines[next])) {
              unclosedFallback = j;
              break;
            }
          }
        }
        i = close;
      }
    }
  }
  return unclosedFallback;
};
const mdSection = (md, name) => {
  const lines = String(md).split(/\r?\n/);
  let at = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trimEnd() === `## ${name}`) { at = i; break; }
    if (MD_RESULT_OPEN.test(lines[i])) { const close = mdResultCloser(lines, i); if (close > i) { i = close; continue; } }
    const fm = MD_FENCE_OPEN.exec(lines[i]);
    if (fm) { const close = mdFenceCloser(lines, i, fm[1][0], fm[1].length); if (close > i) i = close; }
  }
  if (at < 0) return '';
  let end = lines.length;
  for (let i = at + 1; i < lines.length; i++) {
    if (/^## /.test(lines[i])) { end = i; break; }
    if (MD_RESULT_OPEN.test(lines[i])) { const close = mdResultCloser(lines, i); if (close > i) { i = close; continue; } }
    const fm = MD_FENCE_OPEN.exec(lines[i]);
    if (fm) { const close = mdFenceCloser(lines, i, fm[1][0], fm[1].length); if (close > i) i = close; }
  }
  const slice = lines.slice(at + 1, end), skip = new Set();
  for (let i = 0; i < slice.length; i++) {
    if (MD_RESULT_OPEN.test(slice[i])) {
      skip.add(i);
      const close = mdResultCloser(slice, i);
      if (close > i) skip.add(close);
      continue;
    }
    if (MD_WRAPPER_LINE.test(slice[i])) skip.add(i);
    const fm = MD_FENCE_OPEN.exec(slice[i]);
    if (fm) { const close = mdFenceCloser(slice, i, fm[1][0], fm[1].length); if (close > i) i = close; }
  }
  return slice.filter((_, i) => !skip.has(i)).join('\n').trim();
};

// ---------- The line, down the side, with room for words ----------
const firstLine = text => String(text || '').replace(/\s*\n\s*/g, ' ').trim();
// What apps add around your words when a conversation is read back: their own context blocks, an interrupted marker, attachment notes. None of it is what you asked. A tag you typed yourself, like <b>, has no dash in it and stays.
const askOnly = text => LINE_STATUS.askOnly(text);
const askVisible = s => Boolean(s?.make || s?.pendingFiles?.length || LINE_STATUS.askVisible(s));
const dayOf = when => { const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(when || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString(undefined, { month:'short', day:'numeric' }) : ''; };
const stateWord = s => s.finishedAsk ? 'finished and reviewed' : s.isTodo ? 'todo' : s.toReview ? 'not all reviewed' : s.unsent ? 'not sent' : s.state === 'off' ? offText(s).toLowerCase() : s.state === 'done' ? 'done' : s.state === 'active' ? 'in progress' : s.state === 'wait' ? (s.finished || s.kind === 'merge' ? 'finished' : 'needs you') : s.state === 'error' ? 'stopped' : 'not started';
