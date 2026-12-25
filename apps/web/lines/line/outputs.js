// What the Works of a task made.
function collectRunOutputs(p, l, r, { reportFiles = false, doc = null } = {}) {
  const s = r?.s;
  if (!s || !isWork(s)) return { pages:[], pics:[], files:[], all:[] };
  const hasEntry = typeof fileEntry === 'function';
  const rawPics = hasEntry ? (s.pictures || []).filter(pic => fileEntry(p, pic.path)) : [];
  const cPages = typeof canvasPages === 'function' ? canvasPages(p, s, rawPics) : [];
  const inherited = r?.inheritedPaths || null;
  const rawOuts = [...cPages, ...(s.outputs || [])].filter(o => (!inherited || !o?.path || !inherited.has(o.path)) && (typeof outputThere === 'function' ? outputThere(p, o) : Boolean(o?.path)));
  const seen = new Set();
  const pages = [], pics = [], files = [];
  const pushPage = (path, title = '', kind = 'page', extra = {}) => {
    if (!path || seen.has(path)) return;
    seen.add(path);
    if (extra.thumbPath) seen.add(extra.thumbPath);
    const label = extra.code
      ? (title || String(path).split('/').pop())
      : (typeof pageTitleFor === 'function' ? pageTitleFor(p, path, title) : (title || String(path).split('/').pop()));
    pages.push({ kind, path, title:label, stepId:s.id, agent:r.agent, agentName:r.agentName, isPage:true, ...extra });
  };
  const pushPic = (path, title = '', canvasSource = '') => {
    if (!path || seen.has(path)) return;
    seen.add(path);
    pics.push({ kind:'picture', path, title:title || String(path).split('/').pop(), canvasSource, stepId:s.id, agent:r.agent, agentName:r.agentName, isPicture:true });
  };
  const pushFile = o => {
    const key = o.path || o.line || '';
    if (!key || seen.has(key)) return;
    seen.add(key);
    const title = typeof outputName === 'function' ? outputName(p, o) : (o.title || String(key).split('/').pop());
    files.push({ ...o, title, stepId:s.id, agent:r.agent, agentName:r.agentName, isPage:false, isPicture:false });
  };
  const pairCanvasPic = (picPath, fallbackTitle = '') => {
    const c = typeof canvasByPath === 'function' ? canvasByPath(p, picPath) : null;
    const cp = c && typeof canvasPage === 'function' ? canvasPage(p, c) : null;
    if (cp && (!hasEntry || fileEntry(p, cp.path))) {
      const thumbPath = (!hasEntry || fileEntry(p, picPath)) ? picPath : '';
      pushPage(cp.path, cp.title || fallbackTitle || c.title || '', 'page', { thumbPath, canvasSource:c.source || '' });
      return true;
    }
    return false;
  };
  const promoteCanvas = (c, fallbackTitle = '') => {
    if (!c) return false;
    if ([...pages, ...pics].some(o => o.canvasSource === c.source) || (c.path && seen.has(c.path))) return true;
    if (c.path && (!hasEntry || fileEntry(p, c.path))) {
      const title = fallbackTitle || c.title || 'Canvas';
      if (!pairCanvasPic(c.path, title)) pushPic(c.path, title, c.source);
      return true;
    }
    return false;
  };
  for (const o of rawOuts) {
    if (o.kind === 'page' && o.code && /\.html?$/i.test(o.path || '')) {
      pushPage(o.path, typeof outputName === 'function' ? outputName(p, o) : o.title, 'page', { code:true, phone:Boolean(o.phone) });
    } else if (o.kind === 'page' && !o.code && (!hasEntry || fileEntry(p, o.path))) {
      const c = canvasForExplorerPath(p, o.path);
      if (c) {
        const thumbPath = c.path && (!hasEntry || fileEntry(p, c.path)) ? c.path : '';
        const picTitle = rawPics.find(x => x.path === c.path)?.title || '';
        const explicitTitle = o.title || picTitle || c.title || '';
        pushPage(o.path, explicitTitle, 'page', { thumbPath, canvasSource:c.source || '' });
      } else if (typeof isStandalonePagePath === 'function' && isStandalonePagePath(p, o.path)) {
        pushPage(o.path, typeof outputName === 'function' ? outputName(p, o) : o.title, 'page', { phone:Boolean(o.phone) });
      } else {
        pushFile(o);
      }
    } else if (o.kind === 'picture' && (!hasEntry || fileEntry(p, o.path))) {
      if (!pairCanvasPic(o.path, typeof outputName === 'function' ? outputName(p, o) : o.title)) {
        const c = typeof canvasByPath === 'function' ? canvasByPath(p, o.path) : null;
        pushPic(o.path, typeof outputName === 'function' ? outputName(p, o) : o.title, c?.source || '');
      }
    } else if (o.kind !== 'picture') {
      const c = !o.code && o.kind !== 'artifact' && o.kind !== 'line' ? canvasForFilePath(p, o.path) : null;
      if (c && promoteCanvas(c, o.path === c.source || o.path === c.path ? (typeof outputName === 'function' ? outputName(p, o) : o.title) : '')) continue;
      pushFile(o);
    }
  }
  for (const pic of rawPics) {
    if (seen.has(pic.path)) continue;
    if (pairCanvasPic(pic.path, pic.title)) continue;
    const c = typeof canvasByPath === 'function' ? canvasByPath(p, pic.path) : null;
    pushPic(pic.path, pic.title || c?.title || 'Picture', c?.source || '');
  }
  // Also surface standalone HTML pages in the Line's folder that this Work wrote (madeByWork).
  if (typeof workResultPages === 'function') {
    for (const pg of workResultPages(p, l, s)) if (!inherited?.has(pg.path)) pushPage(pg.path, pg.title, 'page');
  }
  // The station payload caps discovered outputs. Also expose local files explicitly linked in the saved report.
  if (reportFiles && typeof linkedPath === 'function' && s.detail) {
    const folder = `files/${l.slug}/`;
    const report = docResultText(doc) || workResultText(p, s);
    const sIdx = (l?.stations || []).findIndex(st => st === s || (s.id && st.id === s.id));
    const priorStations = sIdx > 0 ? l.stations.slice(0, sIdx) : [];
    for (const link of LINE_STATUS.markdownLinks(report)) {
      if (link.image) continue;
      const path = linkedPath(s.detail, link.href);
      if (!path.startsWith(folder) || inherited?.has(path) || seen.has(path) || [...pages, ...pics].some(o => o.canvasSource === path)) continue;
      const file = fileEntry(p, path);
      if (!file || file.folder) continue;
      const c = canvasForFilePath(p, path);
      if (c) {
        if (inherited?.has(c.source) || (c.path && inherited?.has(c.path))) continue;
        if ([...pages, ...pics].some(o => o.canvasSource === c.source) || (c.path && seen.has(c.path))) continue;
        const cFile = fileEntry(p, c.source);
        const cMtime = Number(cFile?.mtime || c.mtime || file.mtime) || 0;
        const shownEarlier = Boolean(c.path && priorStations.some(st => (st.pictures || []).some(pic => pic.path === c.path)));
        const minTime = shownEarlier ? s.startedAt : s.startedAt - 60000;
        const inWindow = !s.startedAt || !cMtime || (cMtime >= minTime && (!s.endedAt || cMtime <= s.endedAt + 5000));
        if (inWindow) {
          const title = (path === c.source || path === c.path ? link.name : '') || c.title || 'Canvas';
          promoteCanvas(c, title);
        }
        continue;
      }
      if (!s.startedAt || !file.mtime || file.mtime >= s.startedAt - 60000) {
        if (typeof isStandalonePagePath === 'function' && isStandalonePagePath(p, path)) {
          pushPage(path, link.name || file.title || '', 'page');
        } else if (/\.(png|jpe?g|webp|gif|svg)$/i.test(path)) {
          const shownEarlier = priorStations.some(st => (st.pictures || []).some(pic => pic.path === path));
          if (!shownEarlier) pushPic(path, link.name || file.title || '');
        } else {
          pushFile({ kind:'document', path, title:link.name });
        }
      }
    }
  }
  return { pages, pics, files, all:[...pages, ...pics, ...files] };
}

function collectResultOutputs(p, l, resultRuns, fallbackRun = null) {
  const list = Array.isArray(resultRuns) ? resultRuns.filter(item => item?.run) : [];
  if (list.length < 2) {
    const single = list[0]?.run || fallbackRun;
    return single ? collectRunOutputs(p, l, single, { reportFiles:true }) : { pages:[], pics:[], files:[], all:[] };
  }
  const pages = [], pics = [], files = [];
  const buckets = { pages, pics, files };
  const seen = new Map();
  const upsert = (bucketName, item) => {
    const key = item?.path || item?.line || '';
    if (!key) return;
    const prev = seen.get(key);
    if (prev) {
      if (prev.bucket === bucketName) {
        buckets[bucketName][prev.idx] = item;
      } else {
        const oldArr = buckets[prev.bucket];
        oldArr.splice(prev.idx, 1);
        for (let i = prev.idx; i < oldArr.length; i++) {
          const k = oldArr[i]?.path || oldArr[i]?.line || '';
          if (k) seen.set(k, { bucket:prev.bucket, idx:i });
        }
        const nextIdx = buckets[bucketName].push(item) - 1;
        seen.set(key, { bucket:bucketName, idx:nextIdx });
      }
      return;
    }
    const nextIdx = buckets[bucketName].push(item) - 1;
    seen.set(key, { bucket:bucketName, idx:nextIdx });
  };
  for (const item of list) {
    const got = collectRunOutputs(p, l, item.run, { reportFiles:true });
    for (const o of got.pages) upsert('pages', o);
    for (const o of got.pics) upsert('pics', o);
    for (const o of got.files) upsert('files', o);
  }
  const pageThumbs = new Set(pages.map(o => o.thumbPath).filter(Boolean));
  const finalPics = pageThumbs.size ? pics.filter(o => !pageThumbs.has(o.path)) : pics;
  return { pages, pics:finalPics, files, all:[...pages, ...finalPics, ...files] };
}

function collectTaskOutputs(p, l, t) {
  const seen = new Set(), pages = [], pics = [], files = [];
  for (const r of t.runs || []) {
    if (!isWork(r.s) || (r.s.off && r.s.off !== 'stopped')) continue;
    const got = collectRunOutputs(p, l, r);
    for (const o of got.pages) if (!seen.has(o.path)) { seen.add(o.path); pages.push(o); }
    for (const o of got.pics) if (!seen.has(o.path)) { seen.add(o.path); pics.push(o); }
    for (const o of got.files) {
      const k = o.path || o.line || '';
      if (k && !seen.has(k)) { seen.add(k); files.push(o); }
    }
  }
  return [...pages, ...pics, ...files];
}

function panelResultFilesHTML(p, l, s, doc) {
  const { all } = collectRunOutputs(p, l, { s, agent:s.agent }, { reportFiles:true, doc });
  if (!all.length) return '';
  return `<h3 id="lppResultFilesTitle">Files</h3><div class="lt-out-line">${all.map(o => foldedOutChipHTML(p, l, o)).join('')}</div>`;
}

function runStartedMs(s, l = null, p = null) {
  if (!s) return 0;
  const direct = Number(s.startedAt) || (s.reviewing ? Date.parse(s.reviewPending?.startedAt || '') || 0 : 0);
  if (direct > 0) return direct;
  if (l?.running && Number(l.runStarted) > 0) return Number(l.runStarted);
  if (p && l && typeof activityOf === 'function') {
    const a = activityOf(p, l);
    if (a?.running && Number(a.started) > 0) return Number(a.started);
  }
  return 0;
}

function formatRunElapsedFrom(start) {
  if (!start) return '';
  const sec = Math.max(1, Math.floor((Date.now() - start) / 1000));
  if (sec < 60) return `0m ${String(sec).padStart(2, '0')}s`;
  const min = Math.floor(sec / 60), rem = sec % 60;
  if (min < 60) return `${min}m ${String(rem).padStart(2, '0')}s`;
  const hr = Math.floor(min / 60);
  return `${hr}h ${min % 60}m`;
}

function formatRunElapsed(s, l = null, p = null) {
  if (!s) return '';
  if (s.took) return s.took;
  return formatRunElapsedFrom(runStartedMs(s, l, p));
}

function taskDefaultScore(t) {
  const ch = Math.max(0, Number(t?.changeRounds) || 0);
  return Math.max(3, Math.round((5 - 0.5 * ch) * 10) / 10);
}


function isTaskOpen(l, t, lastId) {
  // The latest request is always open; an earlier one opens by itself only while it still needs something.
  if (t.id === lastId) return true;
  const key = `${l.id}:${t.id}`;
  if (LINE_LIFE.openTasks.has(key)) return LINE_LIFE.openTasks.get(key);
  return LN_LOUD.has(t.stateKey) || Boolean(t.wfWaiting);
}
// An earlier request that still needs something, or is still at work: it never folds away.
const LN_LOUD = new Set(['ask', 'parent', 'run', 'err', 'unsent', 'queued']);
// The latest three requests have their own rows, as does older work that still needs attention.
const RECENT_REQUEST_COUNT = 3;
function tasksInHistory(tasks) {
  return new Set(tasks.slice(0, -RECENT_REQUEST_COUNT).filter(t => !LN_LOUD.has(t.stateKey) && !t.wfWaiting));
}

function outOpenAttrs(p, l, o) {
  if (o.isPage && !o.code) return `data-act="open-page" data-path="${esc(o.path)}"`;
  if (o.canvasSource && canvasByPath(p, o.canvasSource)?.slides) return `data-act="open-deck" data-canvas="${esc(o.canvasSource)}" data-path="${esc(o.path)}"`;
  if (o.isPicture) return `data-act="preview-asset" data-path="${esc(o.path)}"`;
  return `data-act="open-output" data-kind="${esc(o.kind || 'document')}" data-path="${esc(o.path || '')}"${o.line ? ` data-line="${esc(o.line)}"` : ''}${o.code ? ` data-code="1" data-topic="${esc(l.id)}" data-step="${esc(o.stepId || '')}"` : ''}`;
}

function foldedOutChipHTML(p, l, o, cls = '') {
  const isChosen = cls.includes('is-chosen');
  const label = o.isPage || o.isPicture ? o.title : (o.title || String(o.path || '').split('/').pop());
  const looksCodeFile = !o.isPage && !o.isPicture && /\.[a-z0-9]{1,8}$/i.test(label);
  const typeCls = o.isPage ? 't-page' : o.isPicture ? 't-pic' : looksCodeFile ? 't-file' : 't-doc';
  const tip = o.code && typeof shortPath === 'function' ? shortPath(o.path) : (o.path || label);
  return `<button type="button" class="lt-out-chip ${typeCls}${cls}" ${outOpenAttrs(p, l, o)} title="Open ${esc(tip)}">${isChosen ? '<i class="lt-out-ck" aria-hidden="true">✓</i>' : '<i class="lt-fi" aria-hidden="true"></i>'}<span>${esc(label)}</span></button>`;
}

function outThumbHTML(p, l, o, icon) {
  const image = o.thumbPath || (o.isPicture ? o.path : '');
  const url = image ? assetUrl(p, image) : o.code ? codePagePreviewUrl(p, l, o.stepId, o.path) : pagePreviewUrl(p, o.path);
  const unavailable = o.code && !url ? 'Preview available on the host computer' : 'Preview unavailable';
  const media = !url ? '' : image
    ? `<img src="${esc(url)}" data-preview-image="${esc(url)}" alt="" loading="lazy" decoding="async" data-preview-state="loading">`
    : `<span class="fl-page-preview" data-page-url="${esc(url)}" data-preview-state="loading" inert></span>`;
  return `<span class="lt-page-stage" aria-hidden="true">${media}<span class="lt-page-fb">${ic(icon, 20)}<span class="lt-preview-loading">Loading preview…</span><span class="lt-preview-unavailable">${unavailable}</span></span></span>`;
}

// ---------- The drawn line (PE-1931, B1) ----------
// The page is one line from the first request to the last thing that happened. Everything on it is a node: a mark on the line, and what it says beside it.
const LN_WORD = { ok:'Done', ask:'Needs your answer', stop:'Stopped', run:'Working', todo:'Not started', none:'Skipped' };
// Who is doing it sits in the circle: a running step turns its ring around that agent's face, and a step that has not started shows the agent it is planned for, dimmed.
// A step with no agent yet keeps the empty circle.
const lnMark = (kind, agent = '', tip) => {
  const face = agent && agent !== 'you' && (kind === 'run' || kind === 'todo') && typeof av === 'function' ? av(agent, 24, tip) : '';
  const word = LN_WORD[kind] || LN_WORD.todo;
  return `<span class="ln-gl is-${kind}${face ? ' has-face' : ''}" role="img" aria-label="${esc(face && typeof agentInfo === 'function' ? `${word}, ${agentInfo(agent).name}` : word)}">${face || ({ ok:'✓', ask:'?', stop:'!', none:'–' })[kind] || ''}</span>`;
};
const lnNode = (cls, mark, body, attrs = '') => `<div class="ln-n${cls ? ` ${cls}` : ''}"${attrs}><span class="ln-nd">${mark}</span><div class="ln-bd">${body}</div></div>`;
const lnTime = (t, started = 0, fmt = 'run') => (t ? `<span class="ln-tm"${started ? ` data-started="${started}" data-tm-fmt="${fmt}"` : ''}>${esc(t)}</span>` : '');
const lnSay = text => (typeof inlineSay === 'function' ? inlineSay(text) : esc(text));
const lnFace = (id, tip) => (id && id !== 'you' && typeof av === 'function' ? av(id, 22, tip) : lnMark('ok'));
// One row of the line: a name, one sentence, and the time at the right. It opens the Work's details when there is a Work.
function lnRowHTML(l, { name = '', say = '', time = '', started = 0, step = '', tip = '', focus = '', cls = '', live = false, own = false } = {}) {
  const words = `<span class="ln-txt">${name ? `<span class="ln-nm"${own ? ' data-no-i18n' : ''}>${esc(name)}</span>` : ''}${say ? `${name ? ' ' : ''}<span class="ln-say${live ? ' is-live' : ''}"${live ? '' : ' data-no-i18n'}>${live ? esc(say) : lnSay(say)}</span>` : ''}</span>${lnTime(time, started)}`;
  if (!step) return `<div class="ln-row ${cls}">${words}</div>`;
  return `<button type="button" class="ln-row ln-hit ${cls}" data-act="line-work" data-line="${esc(l.id)}" data-step="${esc(step)}"${focus ? ` data-result-focus="${esc(focus)}"` : ''} aria-controls="lpPanel" aria-pressed="${S.lineSel?.id === step}"${tip ? ` title="${esc(tip)}"` : ''}>${words}</button>`;
}
// What the person wrote, whole: numbered lines stand in a small grid so a long one keeps its edge.
function lnSaidHTML(text) {
  const lines = String(text || '').split('\n');
  return lines.map((line, i) => {
    const m = /^\s*(\d{1,2}[.)])\s+(.+)$/.exec(line);
    if (m) return `<span class="ln-num"><span>${esc(m[1])}</span><span>${lnSay(m[2])}</span></span>`;
    return `${lnSay(line)}${i < lines.length - 1 ? '\n' : ''}`;
  }).join('');
}
const lnAskLong = text => String(text || '').split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 80)), 0) > 3;
// A request shows at most three whole lines, never a half one; a longer one has an arrow that opens it. A long result is cut the same way.
// Measured after the paint, because only then is a height known, and all of them together: each measuring after a change lays the whole page out again.
function lnFitTexts(hosts) {
  const all = q => hosts.flatMap(host => [...(host?.querySelectorAll?.(q) || [])]).filter(el => !isLater(el));
  const asks = all('.ln-ask'), clamps = all('.lt-res-txt[data-clamp="1"]');
  for (const el of clamps) el.classList.add('is-clamp');
  const size = el => { const height = el.clientHeight; return { el, height, over:Boolean(height) && el.scrollHeight > height + 4 }; };
  const askSizes = asks.map(size), clampSizes = clamps.map(size);
  for (const { el, height, over:long } of askSizes) {
    if (!height) continue;
    const open = el.classList.contains('is-all'), over = !open && long;
    el.classList.toggle('is-over', over);
    const bubble = el.closest('.ln-said');
    const more = bubble?.querySelector('.lt-ask-toggle');
    if (more) more.hidden = !open && !over;
    bubble?.classList.toggle('is-foldable', Boolean(more && (open || over)));
  }
  for (const { el, height, over } of clampSizes) {
    if (!height) continue;
    el.classList.toggle('is-clamp', over);
    const btn = el.nextElementSibling?.classList?.contains('lt-res-all') ? el.nextElementSibling : null;
    if (btn) btn.hidden = !over;
  }
}
function lnFitAfterPaint(host) {
  holdOldWorks(host); lnFitWatch(host); lnFitTexts([host]);
  if (lineBottomHold?.box.contains(host)) lineBottomHold.schedule();
}
const lnFitWidths = new WeakMap();
function lnFitWatch(host) {
  if (!host || typeof ResizeObserver === 'undefined' || lnFitWidths.has(host)) return;
  lnFitWidths.set(host, host.clientWidth);
  new ResizeObserver(() => {
    const width = host.clientWidth;
    if (lnFitWidths.get(host) === width) return;
    lnFitWidths.set(host, width);
    lnFitTexts([host]);
  }).observe(host);
  // A font that comes later changes the heights. With all of them here, measuring again would tell nothing new.
  if (typeof document !== 'undefined' && document.fonts?.status === 'loading') document.fonts.ready.then(() => lnFitTexts([host])).catch(() => {});
}

function lnAskToolsHTML(p, l, t) {
  const s = t?.ask;
  if (!s || t.unsent || typeof nodeTools !== 'function') return '';
  const readOnly = Boolean(p?.readOnly || (typeof HOSTED === 'object' && HOSTED?.read));
  const copyBtns = typeof toolCopy === 'function' && typeof askParts === 'function' ? toolCopy(s, askParts(p, l, s, t.steers)) : [];
  const referBtn = !readOnly && !l.archived && !l.closed && (typeof actOff !== 'function' || !actOff('line-refer'))
    ? nodeTool('line-refer', 'refer', 'Refer to this in the box', s)
    : '';
  const delBtn = !readOnly && !l.archived && !l.closed && (typeof nodeBlockedByActiveRun !== 'function' || !nodeBlockedByActiveRun(l, s)) && (typeof actOff !== 'function' || !actOff('yours-drop'))
    ? deleteTool(l, s)
    : '';
  return nodeTools(l, s, [...copyBtns, referBtn, delBtn], typeof copiedNow === 'function' ? Boolean(copiedNow(l, s)) : false);
}
// Option B (conversation): your Asks sit on the right in a calm tinted bubble, with no left timeline or tail.
// Long Asks clamp to three whole lines with a clean expand arrow; unsent Asks render as a Design 1 Staged Draft Ledger (zero dashed cage, 1px hairline, single launch bar).
function lnAskHTML(p, l, t, isOpen, { latest = true, strip = '', unsent = '' } = {}) {
  const schedule = scheduleAsksIn(t.ask ? cleanAskBody(t.ask.text || '') : t.title || '');
  const text = schedule.text.trim();
  const key = `${l.id}:${t.id}`;
  const all = LINE_LIFE.askExpanded.has(key);
  const foldable = Boolean(text && (all || lnAskLong(text)));
  const toggleBtn = text
    ? `<button type="button" class="lt-ask-toggle" data-act="lt-ask-toggle" data-key="${esc(key)}" data-result-focus="${esc(key)}:ask" aria-expanded="${all}" aria-label="${all ? 'Show less' : 'Show all'}"${foldable ? '' : ' hidden'}><span class="lt-chev" aria-hidden="true">${ic('down', 14)}</span></button>`
    : '';
  const askBody = text ? `<div class="ln-ask${latest ? ' is-late' : ''}${all ? ' is-all' : ''}" data-no-i18n>${lnSaidHTML(text)}</div>` : '';
  const said = [];
  if (t.unsent) {
    const heldReason = t.ask?.held?.reason || '';
    const isHeldWaiting = heldReason === 'computer' || (heldReason === 'busy' && typeof HOSTED === 'object' && HOSTED);
    const isSending = Boolean(t.ask && typeof cloudRunSending === 'function' && cloudRunSending(p, l, t.ask.id));
    const canEditDraft = Boolean(t.ask && !l.archived && !l.closed && !isHeldWaiting && !p.readOnly && !(typeof HOSTED === 'object' && HOSTED?.read));
    const canSteer = Boolean(t.ask && !isSending && !isHeldWaiting && l.running && l.runAgent && typeof runChoice === 'function' && runChoice(p, l, t.ask)?.mode === 'steer');
    const stepAttr = t.ask ? `data-line="${esc(l.id)}" data-step="${esc(t.ask.id)}"` : '';
    const ownBtns = canEditDraft
      ? `<span class="unsent-own"><button type="button" class="ln-draft-qbtn" data-act="unsent-edit" ${stepAttr}>${ic('pen', 12)}<span>Edit</span></button><button type="button" class="ln-draft-qbtn is-danger" data-act="unsent-drop" ${stepAttr}>${ic('trash', 12)}<span>Delete</span></button></span>`
      : '';
    const headRight = `${toggleBtn}${ownBtns}`;
    said.push(`<div class="ln-draft-head" data-morph-key="draft-head"><span class="ln-draft-state${isSending ? ' is-live' : ''}"><span class="ln-draft-dot" aria-hidden="true"></span><span class="ln-tm">${isSending ? 'Sending…' : 'Not sent'}</span>${canSteer ? '<em class="ln-draft-steer">Ready to steer active run</em>' : ''}</span>${headRight ? `<div class="ln-draft-head-r">${headRight}</div>` : ''}</div>`);
  }
  const quotes = (t.ask ? askQuotesHTML(l, t.ask) : '') + scheduleAskHTML(schedule.refs);
  if (quotes) said.push(`<div class="ln-ask-quotes" data-morph-key="quotes">${quotes}</div>`);
  if (askBody) {
    const side = !t.unsent && toggleBtn ? `<span class="ln-side">${toggleBtn}</span>` : '';
    said.push(`<div class="ln-row" data-morph-key="row">${askBody}${side}</div>`);
  }
  if (isOpen !== false) {
    const canPics = typeof askPictures === 'function' && typeof fileEntry === 'function';
    const attached = ask => {
      const pics = canPics ? askPictures(p, l, { ...ask, ...(ask.pendingFiles ? { pendingFiles:ask.pendingFiles.filter(f => f.image) } : { files:(ask.files || []).filter(f => f.image) }) }, { draftTile:Boolean(t.unsent) }) : '';
      const others = (ask.pendingFiles || ask.files || []).filter(f => !f.image);
      return `${pics}${others.length && typeof askFiles === 'function' ? askFiles({ files:others }, p, Boolean(ask.pendingFiles)) : ''}`;
    };
    if (t.ask) said.push(attached(t.ask));
    for (const st of t.steers || []) {
      const body = cleanAskBody(st.text || ''), when = lineShortDate(st.when || '');
      const stTags = askTagsHTML(p, l, st);
      said.push(`<div class="lt-added" data-step="${esc(st.id)}" data-morph-key="added-${esc(st.id)}"><b>Added${when ? ` ${esc(when)}` : ''}</b>${body ? `<span data-no-i18n>${lnSay(body)}</span>` : ''}${attached(st)}${stTags ? `<div class="ln-ask-tags">${stTags}</div>` : ''}</div>`);
    }
  }
  const tags = t.ask ? askTagsHTML(p, l, t.ask) : '';
  if (tags) said.push(`<div class="ln-ask-tags" data-morph-key="tags">${tags}</div>`);
  if (unsent) said.push(unsent);
  const tools = lnAskToolsHTML(p, l, t);
  const hasMedia = Boolean((t.ask?.files?.length || t.ask?.pendingFiles?.length || t.steers?.length) && !t.unsent);
  const hoverTime = !t.unsent && t.when ? `<span class="ln-tm ln-ask-tm">${esc(t.when)}</span>` : '';
  const row = `<div class="ln-ask-row" data-morph-key="ask-row"><div class="ln-said${hasMedia ? ' has-media' : ''}${foldable ? ' is-foldable' : ''}" data-ask-key="${esc(key)}" data-morph-key="said">${said.filter(Boolean).join('')}</div></div>`;
  const foot = !t.unsent && (hoverTime || tools) ? `<div class="ln-bubble-foot" data-morph-key="foot">${hoverTime}${tools}</div>` : '';
  const parts = [row, foot];
  if (isOpen !== false && strip) parts.push(strip);
  const stepData = t.unsent && t.ask ? ` data-step="${esc(t.ask.id)}"` : '';
  return `<div class="ln-n ln-you${latest ? ' is-late' : ' is-old'}${t.unsent ? ' is-unsent is-todo' : ''}"${stepData}><div class="ln-bd">${parts.filter(Boolean).join('')}</div></div>`;
}

// The Work a person stopped, until they say they have seen it. That is not an error: it keeps its way on.
function lnYouStopped(t) {
  const r = t.runs?.at(-1);
  return r && !t.running && r.s.state === 'off' && r.s.off === 'stopped' && !r.s.reviewed && !r.s.passed ? r : null;
}
// A folded request: what came of it, in one row under it.
function foldedResHTML(p, l, t) {
  const stopped = lnYouStopped(t) || (t.runs?.length === 1 && t.runs[0].s.off === 'stopped' ? t.runs[0] : null);
  const run = t.running ? t.liveRun : !t.errored && stopped ? stopped : t.errored ? ([...t.runs].reverse().find(r => r.s.state === 'error' || r.s.off === 'stopped') || t.mainRun) : t.mainRun;
  const kind = t.running ? 'run' : t.errored || stopped ? 'stop' : t.waiting ? 'ask' : t.unsent || t.queued || t.parentWaiting ? 'todo' : t.declined ? 'none' : 'ok';
  const multiRes = !t.running && !t.errored && !stopped && t.resultRuns?.length >= 2;
  const mainResRun = multiRes ? (mainWorkflowResultRun(t, t.resultRuns, run)?.run || run) : run;
  let say = '', live = false;
  if (t.running && run) { say = lnNowWords(run.s, t.workflowChoosing); live = true; }
  else if (t.queued) { say = 'Starts when the active Run has saved its result'; live = true; }
  else if (t.errored || stopped) say = (run && (stopWhyWords(run.s) || run.summary)) || 'Stopped';
  else if (t.parentWaiting) { say = 'Waiting on parent'; live = true; }
  else if (t.ask?.finishedAsk) { say = 'Finished & reviewed'; live = true; }
  else if (multiRes) say = mainResRun?.summary || t.resultRuns.findLast(x => x?.run?.summary)?.run?.summary || run?.summary || '';
  else say = run?.summary || '';
  const step = run && !t.unsent && run.s.state !== 'todo' ? (multiRes ? (mainResRun?.s?.id || run.s.id) : run.s.id) : '';
  const outs = !t.running && run
    ? (multiRes ? collectResultOutputs(p, l, t.resultRuns, run).all : collectRunOutputs(p, l, run, { reportFiles:true }).all)
    : [];
  const chosenPaths = t.chosen?.paths?.length ? t.chosen.paths : [t.chosen?.path];
  const chosen = outs.filter(o => chosenPaths.includes(o.path));
  const kept = chosen.length ? chosen : t.declined ? [] : outs;
  const visual = kept.filter(o => o.isPage || o.isPicture);
  const files = kept.filter(o => !o.isPage && !o.isPicture);
  const previews = outputPreviewGridHTML(p, l, t, visual, step);
  const made = singleLineOutputsHTML(p, l, t, files);
  if (!step && !say && !made && !previews) return '';
  const progress = t.running && run ? lnProgressHTML(p, l, run.s) : '';
  const agTip = run?.s ? workAgentTip(run.s, run.agentName || '', run.agent || run.s.agent || '') : '';
  return lnNode(`ln-was${t.errored ? ' is-stop' : ''}`, lnMark(kind, kind === 'run' ? run?.agent : '', agTip || undefined), `${say || (t.running && step) ? lnRowHTML(l, { name:t.running ? run?.agentName : '', say, step, tip:agTip, live, time:!run || t.unsent || t.queued ? '' : t.running ? formatRunElapsed(run.s, l, p) : run.s.took || '', started:!run || t.unsent || t.queued || !t.running ? 0 : runStartedMs(run.s, l, p), cls:'lt-row-sum', focus:`${l.id}:${t.id}:${step}:was` }) : ''}${progress}${previews}${made}`);
}

function outputPreviewGridHTML(p, l, t, items, step = '') {
  if (!items.length) return '';
  const grid = `${l.id}:${t.id}:${step}`;
  const chosenPaths = new Set(t.chosen?.paths?.length ? t.chosen.paths : (t.chosen?.path ? [t.chosen.path] : []));
  const boxes = items.map(o => {
    const chosen = chosenPaths.has(o.path), dim = t.declined || (chosenPaths.size && !chosen);
    const icon = o.isPage ? 'page' : o.canvasSource ? 'canvas' : 'image';
    const copyPath = o.code && !codePagePreviewUrl(p, l, o.stepId, o.path);
    const label = `${copyPath ? 'Copy path for' : 'Open'} ${o.title}${chosen ? ', chosen' : ''}`;
    const title = esc(o.title);
    const canvas = o.canvasSource && typeof canvasByPath === 'function' ? canvasByPath(p, o.canvasSource) : null;
    const ppt = canvas?.slides && typeof pptDownloadButton === 'function' ? pptDownloadButton(canvas, 'line-pic-edit line-ppt-download') : '';
    if (ppt) {
      const edit = `<button type="button" class="line-pic-edit" data-act="open-canvas" data-canvas="${esc(o.canvasSource)}" data-doc="${esc(l.topicPath || '')}" title="Edit on canvas" aria-label="Edit ${title} on canvas">${ic('pen', 14)}<span>Edit on canvas</span></button>`;
      return `<div class="lt-page-box is-slides${chosen ? ' is-chosen' : ''}${dim ? ' is-dim' : ''}">
        <div class="lt-slide-card">
          <button type="button" class="lt-page-thumb" ${outOpenAttrs(p, l, o)} data-result-focus="${esc(`${grid}:output:${o.path}`)}" title="${title}" aria-label="${esc(label)}">
            ${outThumbHTML(p, l, o, icon)}
          </button>
          <div class="lt-slide-acts result-pic-acts">${edit}${ppt}</div>
        </div>
        <div class="lt-page-foot"><span class="lt-page-name" title="${title}" data-no-i18n>${title}</span>${chosen ? '<span class="lt-page-chosen" aria-hidden="true">✓</span>' : ''}</div>
        <button type="button" class="lt-preview-retry" data-act="lt-preview-retry" aria-label="Retry preview for ${title}">Retry preview</button>
      </div>`;
    }
    const edit = o.canvasSource ? `<button type="button" class="lt-page-edit" data-act="open-canvas" data-canvas="${esc(o.canvasSource)}" data-doc="${esc(l.topicPath || '')}" title="Edit on canvas" aria-label="Edit ${title} on canvas">${ic('pen', 14)}</button>` : '';
    return `<div class="lt-page-box${chosen ? ' is-chosen' : ''}${dim ? ' is-dim' : ''}">
      <button type="button" class="lt-page-thumb" ${outOpenAttrs(p, l, o)} data-result-focus="${esc(`${grid}:output:${o.path}`)}" title="${title}" aria-label="${esc(label)}">
        ${outThumbHTML(p, l, o, icon)}
        <span class="lt-page-foot"><span class="lt-page-name" title="${title}" data-no-i18n>${title}</span>${chosen ? '<span class="lt-page-chosen" aria-hidden="true">✓</span>' : ''}${copyPath ? ic('copy', 14) : ''}</span>
      </button>${edit}
      <button type="button" class="lt-preview-retry" data-act="lt-preview-retry" aria-label="Retry preview for ${title}">Retry preview</button>
    </div>`;
  }).join('');
  return `<div class="lt-page-strip" data-output-grid="${esc(grid)}" role="group" aria-label="Run output previews">${boxes}</div>`;
}

function singleLineOutputsHTML(p, l, t, files) {
  if (!files.length) return '';
  const chosenPaths = new Set(t.chosen?.paths?.length ? t.chosen.paths : (t.chosen?.path ? [t.chosen.path] : []));
  const hasChosen = chosenPaths.size > 0;
  const isDeclined = Boolean(t.declined);

  const pills = files.map(o => {
    const isChosen = Boolean(o.path && chosenPaths.has(o.path));
    const isDim = isDeclined || (hasChosen && !isChosen);
    const shortName = o.title || String(o.path || '').split('/').pop();
    return `<span class="lt-out-pill${isChosen ? ' is-chosen' : ''}${isDim ? ' is-dim' : ''}">
      <button type="button" class="lt-out-open lt-file-lk" ${outOpenAttrs(p, l, o)} title="Open ${esc(o.code ? shortPath(o.path) : (o.path || shortName))}">${isChosen ? '<i class="lt-out-ck" aria-hidden="true">✓</i>' : ic('file', 13)}<span data-no-i18n>${esc(shortName)}</span></button>
    </span>`;
  }).join('');
  return `<div class="lt-out-line lt-file-row" role="group" aria-label="Key outputs">${pills}</div>`;
}

// Read the first prose paragraph and the top-level result and follow-up lists from the saved report.
function workSummaryParts(text, fallback = '') {
  const prose = [], lists = { other:[], result:[], left:[] };
  let section = 'other', fence = '', comment = false, opening = true, firstListEnded = false;
  const leftHeading = /^(?:left(?:\s*\/\s*needs attention)?|remaining|follow[- ]ups?|遗留事项|待处理)$/i;
  const resultHeading = /^(?:fixed|changed|built|summary|key points|changes|result|结果|变更|摘要)$/i;
  const otherHeading = /^(?:checked|verification|done when|not checked|assumed|where|files|tests|test results|how it was done)$/i;
  for (const line of String(text || '').split(/\r?\n/)) {
    if (comment || /^\s*<!--/.test(line)) { comment = !line.includes('-->'); continue; }
    const marker = VERIFY_FENCE_RE.exec(line)?.[1];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = '';
      continue;
    }
    if (fence) continue;
    const bullet = /^(?:[-*•+]|\d+[.)])\s+(.+)$/.exec(line.trimEnd());
    const label = stripInlineMd(line.trim());
    const heading = /^#{1,6}\s+(.+)$/.exec(label)?.[1]
      || /^(?:\*\*|__)(.*?)(?:\*\*|__):?\s*$/.exec(line.trim())?.[1] || '';
    const [, title, extra] = /^([^:：]*)(?:[:：]\s*(.*))?$/.exec(heading || label);
    const left = leftHeading.test(title.trim()), result = resultHeading.test(title.trim());
    const sectionLabel = (heading || /[:：]/.test(label)) && (left || result || otherHeading.test(title.trim()));
    if (!bullet && (/^#/.test(label) && heading || sectionLabel)) {
      if (prose.length) opening = false;
      section = left ? 'left' : result ? 'result' : otherHeading.test(title.trim()) ? 'skip' : 'other';
      if (left && extra) lists.left.push(extra);
      if (result && extra && opening) prose.push(extra);
      continue;
    }
    if (bullet) {
      opening = false;
      if (section !== 'skip' && (section !== 'other' || !firstListEnded) && !BRIEF_SKIP_LINE_RE.test(line)) {
        const point = stripInlineMd(bullet[1]).trim();
        if (point) lists[section].push(point);
      }
      continue;
    }
    if (!label || /^\s/.test(line)) {
      if (prose.length && !label) opening = false;
      continue;
    }
    if (lists.other.length) firstListEnded = true;
    if (opening && section !== 'left' && section !== 'skip' && !BRIEF_SKIP_LINE_RE.test(line)) prose.push(label);
    if (section === 'left') lists.left.push(label);
  }
  const points = lists.result.length ? lists.result : lists.other;
  const allSentences = extractBriefSentences(prose.join(' '), { plain:true });
  const sentences = allSentences.slice(0, 2);
  const rawHeadline = sentences[0] || points.shift() || fallback;
  const first = clipClean(rawHeadline, 280) || rawHeadline.slice(0, 280);
  const second = sentences[1] && first.length + sentences[1].length <= 280 ? ` ${sentences[1]}` : '';
  // The Line page says the first sentence whole, then the next few as plain text.
  const rest = allSentences.slice(1);
  let body = '';
  for (const x of rest) { if (!/[.!?。！？…]['"”’)）]*$/.test(x) && x.length < 40) continue; if (body && body.length + x.length > 420) break; body = body ? `${body} ${x}` : x; }
  return { headline:(first === rawHeadline ? first : `${first}…`) + second, lead:rawHeadline, body, points, left:lists.left, opening:prose.join(' ') };
}

function resultPanelAttrs(l, t, step, anchor = '') {
  const key = `${l.id}:${t.id}:${step}:${anchor || 'details'}`;
  const state = anchor ? `data-result-anchor="${anchor}"` : `aria-pressed="${S.lineSel?.id === step}"`;
  return `data-act="line-work" data-line="${esc(l.id)}" data-step="${esc(step)}" data-result-focus="${esc(key)}" aria-controls="lpPanel" ${state}`;
}

function resultDetailsHTML(l, t, run, { anchor = '', more = 0 } = {}) {
  if (!run) return '';
  const attrs = resultPanelAttrs(l, t, run.s.id, anchor);
  if (anchor) return `<button type="button" class="lt-res-more" ${attrs}>+${more} ${anchor === 'files' ? 'more files' : 'more in Details'}</button>`;
  return `<button type="button" class="lt-details-btn" ${attrs}>Details</button>`;
}

// How long the work took for the Job Header's "Worked for X ↗" Node Detail link.
function lnParseDurationMs(text) {
  const s = String(text || '').trim();
  if (!s) return 0;
  let total = 0, matched = false;
  const h = /(\d+(?:\.\d+)?)\s*h\b/i.exec(s);
  const m = /(\d+(?:\.\d+)?)\s*m(?:in)?\b/i.exec(s);
  const sec = /(\d+(?:\.\d+)?)\s*s\b/i.exec(s);
  if (h) { total += Number(h[1]) * 3600000; matched = true; }
  if (m) { total += Number(m[1]) * 60000; matched = true; }
  if (sec) { total += Number(sec[1]) * 1000; matched = true; }
  return matched ? Math.round(total) : 0;
}
function lnWorkedDuration(t, run, l = null) {
  const wf = t?.workflow;
  if (wf) {
    if (Number.isFinite(wf.totalDurationMs) && wf.totalDurationMs > 0) return wfFormatDuration(wf.totalDurationMs);
    if (Number.isFinite(wf.startedAt) && Number.isFinite(wf.endedAt) && wf.endedAt >= wf.startedAt) return wfFormatDuration(wf.endedAt - wf.startedAt);
    const sum = (wf.steps || []).reduce((acc, st) => {
      if (Number.isFinite(st?.durationMs) && st.durationMs > 0) return acc + st.durationMs;
      const station = st?.workId && l ? stationById(l, st.workId) : null;
      if (station && Number.isFinite(station.startedAt) && Number.isFinite(station.endedAt) && station.endedAt >= station.startedAt) {
        return acc + (station.endedAt - station.startedAt);
      }
      return acc + lnParseDurationMs(station?.took);
    }, 0);
    if (sum > 0) return wfFormatDuration(sum);
  }
  const s = run?.s;
  if (s?.took) return String(s.took);
  if (Number.isFinite(s?.startedAt) && Number.isFinite(s?.endedAt) && s.endedAt >= s.startedAt) return wfFormatDuration(s.endedAt - s.startedAt);
  return '';
}
function lnWorkedLabel(t, run) {
  const dur = lnWorkedDuration(t, run);
  return dur ? `Worked for ${dur}` : 'Worked';
}
function lnWorkMetaBits(run, opening = '') {
  const s = run?.s, bits = [];
  if (!s) return bits;
  const agParts = typeof wfAgentParts === 'function' ? wfAgentParts(run.agentName || '', run.agent || s.agent || '', s) : null;
  if (agParts?.model) bits.push(agParts.model);
  if (s.diff && (s.diff.add || s.diff.del)) bits.push(`+${s.diff.add || 0} −${s.diff.del || 0}`);
  if (/\bno code (?:was )?changed\b/i.test(opening)) bits.push('No code changed');
  if (/^(?:uncommitted)[.!]?$/i.test(opening) || /\b(?:is|are|was|were|remains?|left|still) uncommitted\b/i.test(opening)) bits.push('Uncommitted');
  else if (/\bcommitted (?:as|in) [`"]?[0-9a-f]{7,40}\b/i.test(opening)) bits.push('Committed');
  if (/\bnot (?:yet )?deployed\b/i.test(opening)) bits.push('Not deployed');
  return bits;
}

// Detect whether a substantive step's raw Markdown declares a passing test count or authoritative Not checked state.
function lnScanRunVerificationMeta(rawText) {
  const text = String(rawText || '');
  const parsedNc = extractNotCheckedEntries(text, Infinity);
  const hasAuthoritativeNc = parsedNc.length > 0 || hasExplicitNotCheckedStatement(text);
  const lines = text.split(/\r?\n/);
  let fence = null, inComment = false, hasTestPass = false;
  const proseLines = [];
  for (const line of lines) {
    if (inComment) { if (line.includes('-->')) inComment = false; continue; }
    if (/^\s*<!--/.test(line)) { if (!line.includes('-->')) inComment = true; continue; }
    const fm = VERIFY_FENCE_RE.exec(line);
    if (fm) {
      if (!fence) fence = { ch:fm[1][0], len:fm[1].length };
      else if (fm[1][0] === fence.ch && fm[1].length >= fence.len) fence = null;
      continue;
    }
    if (fence) continue;
    proseLines.push(line);
    const tm = /^\s*(?:[-*•+]\s+)?(?:[✓✔]|\[x\])\s+(.+)/i.exec(line);
    if (tm && TEST_PASS_RE.test(tm[1])) hasTestPass = true;
    const dw = DONE_WHEN_LINE_RE.exec(line);
    if (dw && /[✓✔]/.test(dw[1]) && TEST_PASS_RE.test(dw[1])) hasTestPass = true;
  }
  if (!hasTestPass && TEST_PASS_RE.test(proseLines.join('\n'))) hasTestPass = true;
  return { hasTestPass, hasAuthoritativeNc };
}
