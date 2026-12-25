// What the panel shows of a Work: the task, the result, copying.
function panelBody(p, l, s) {
  if (isOrchReview(s)) {
    // What the reviewer did sits under Details, as a Work's steps do, and shows live while it reads.
    const open = detailsOpen(s);
    return `<div class="lpp-scroll" id="lppScroll">
      <div id="lppLive"></div>
      <div id="lppOrchReview"></div>
      <div class="lpp-more-in" id="lppDetails" ${open ? '' : 'hidden'}><section class="act" id="lppRows" aria-label="What the reviewer did"></section></div>
    </div>
    <footer class="lpp-bottom">
      <div class="lpp-bottom-bar">
        <button type="button" class="lpp-foot" id="lppFoot" data-act="panel-details" data-step="${esc(s.id)}" aria-expanded="${open}" aria-controls="lppDetails"><span>Details<span id="lppCount"></span></span>${ic(open ? 'down' : 'up', 14)}</button>
        <div class="lpp-foot-acts" id="lppWhereActs"><button type="button" class="wc-act" data-act="line-work" data-line="${esc(l.id)}" data-step="${esc(s.workId)}"><span>Open ${esc(s.workLabel)}</span>${ic('right', 12)}</button></div>
      </div>
      <div id="lppWhere">${orchReviewPanelWhere(l, s)}</div>
    </footer>`;
  }
  if (s.kind === 'meeting' && typeof meetingPanelBody === 'function') return meetingPanelBody(p, l, s);
  // Finished with nothing merged has no merge to show, even on a Topic that once had a branch.
  if (s.kind === 'merge' && (s.state === 'wait' || (s.state === 'done' && !s.finished))) return `<div class="lpp-scroll" id="lppScroll">${mergePanel(p, l, s)}</div>`;
  if (s.kind === 'deliver' || s.finished) {
    const files = topicFiles(p, l), folders = topicFolders(p, l);
    return `<div class="lpp-scroll" id="lppScroll"><div class="sc-todo">${ic(s.isTodo ? 'box' : 'check', 30)}<h3>${s.state === 'todo' ? 'Not finished yet' : stepLabel(s)}</h3>${files.length || folders.length ? `<div class="msg-files center">${folders.map(folderChip).join('')}${files.map(fileChip).join('')}</div>` : ''}</div></div>`;
  }
  const latest = latestWork(l) === s;
  // One kind at a time: the result and what the Work made, its steps, its helpers, or how it ran. Under it, the verdict.
  const tab = panelTabNow(l, s, wfPanelHelpersModel(p, l, s), wfHelperMem(l, s));
  const pane = (key, inner, cls = '') => `<div class="lpp-pane${cls}" role="tabpanel" id="lppPane-${key}" aria-labelledby="lppHTab-${key}"${tab === key ? '' : ' hidden'}>${inner}</div>`;
  return `<div class="lpp-htabs-host" id="lppHTabs"></div>
  <div class="lpp-scroll" id="lppScroll"${tab === 'result' ? '' : ` data-htab="${tab}"`}>
    ${pane('result', `<div id="lppRouting"></div>
    <section class="result lt-inline-q" id="lppResult" aria-label="Result" tabindex="-1"></section>
    <section class="lpp-result-files" id="lppResultFiles" tabindex="-1" aria-labelledby="lppResultFilesTitle" hidden></section>
    <div class="result-files" id="lppDocs"></div>
    ${latest ? `<div id="lppMade">${panelMade(p, l)}</div>` : ''}`)}
    ${pane('steps', `<div id="lppLive"></div><section class="act" id="lppRows" aria-label="What the agent did"></section><div id="lppChanges"></div>`)}
    ${pane('challengers', '<div class="lpp-helpers" id="lppChallengers"></div>')}
    ${pane('skills', '<div class="lpp-helpers" id="lppSkills"></div>')}
    ${pane('sublines', '<div class="lpp-helpers" id="lppSublines"></div>')}
    ${pane('run', `<div class="lpp-run-grid" id="lppRunInfo">${runInfoHTML(l, s)}</div>`)}
  </div>
  <footer class="lpp-bottom is-work"><div class="lpp-foot-top" id="lppVerdict">${panelFootTopHTML(p, l, s)}</div></footer>`;
}
const detailsOpen = s => Boolean(S.detailsShown?.[s.id] ?? (s.state === 'active' || s.state === 'error' || s.asked));
// What the agent made that is not a picture or standalone HTML page (standalone HTML pages show as direct visual cards with the result).
function panelMade(p, l) {
  const files = resultFiles(p, l).filter(f => !isStandalonePagePath(p, f.path)), folders = topicFolders(p, l);
  return `${files.length || folders.length ? `<div class="conv-files msg-files">${folders.map(folderChip).join('')}${files.map(fileChip).join('')}</div>` : ''}`;
}
// A Work's result may end with a task section the server also parses into s.tasks. The cards below say it, so the raw section is
// left out of the text and of what Copy takes.
function withoutTaskSection(text) {
  const source = String(text ?? '');
  if (!/^#{2,6}\s+Tasks for you\s*$/im.test(source)) return source;
  const lines = source.split('\n'), out = [];
  let skipping = false, level = 0, fence = null;
  for (const raw of lines) {
    const line = raw.replace(/\r$/, '');
    if (fence) {
      if (new RegExp(`^\\s*${fence.ch === '`' ? '`' : '~'}{${fence.len},}\\s*$`).test(line)) fence = null;
      if (!skipping) out.push(raw);
      continue;
    }
    const fm = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fm) { fence = { ch:fm[1][0], len:fm[1].length }; if (!skipping) out.push(raw); continue; }
    const hm = /^(#{1,6})\s+(.*?)\s*$/.exec(line);
    if (hm) {
      if (skipping && hm[1].length <= level) skipping = false;
      if (!skipping && hm[1].length >= 2 && /^Tasks for you$/i.test(hm[2])) { skipping = true; level = hm[1].length; continue; }
    }
    if (!skipping) out.push(raw);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
const taskStateOf = task => task?.state === 'done' || task?.state === 'skipped' ? task.state : 'open';
const taskEditKey = (l, s, index) => `${l.id}/${s.id}/${index}`;
function taskLinkHTML(link) {
  const text = String(link || '').trim();
  if (!text) return '';
  return /^(?:https?:|mailto:)/i.test(text)
    ? `<a class="lp-task-url" href="${esc(text)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>`
    : `<span class="lp-task-url">${esc(text)}</span>`;
}
function taskCardHTML(p, l, s, task, index) {
  const state = taskStateOf(task), copy = String(task.copy || ''), link = String(task.link || '').trim();
  const editing = state === 'open' && S.taskEdit === taskEditKey(l, s, index);
  const readOnly = Boolean(l.archived || l.closed || (typeof HOSTED !== 'undefined' && HOSTED?.read));
  const mark = state === 'done' ? ic('check', 14) : state === 'skipped' ? ic('minus', 14) : '<span class="lp-task-box" aria-hidden="true"></span>';
  const acts = [];
  if (copy) acts.push(`<button type="button" class="btn sm lp-task-copy" data-act="task-copy" title="Copy this text">${ic('copy', 13)}<span>Copy</span></button>`);
  if (!readOnly) {
    if (state === 'open') {
      if (editing) {
        acts.push(`<input type="text" class="lp-task-link" inputmode="url" placeholder="Link (optional)" aria-label="Link (optional)" value="${esc(task.link || '')}"><button type="button" class="btn sm primary" data-act="task-save">Save</button><button type="button" class="btn sm" data-act="task-cancel">Cancel</button>`);
      } else {
        acts.push(`<button type="button" class="btn sm primary" data-act="task-done">Done</button><button type="button" class="btn sm" data-act="task-skip">Skip</button>`);
      }
    } else {
      acts.push(`<button type="button" class="btn sm" data-act="task-undo">Undo</button>`);
    }
  }
  return `<article class="lp-task is-${state}" data-task-index="${index}" data-line="${esc(l.id)}" data-step="${esc(s.id)}">
    <div class="lp-task-head"><span class="lp-task-mark" aria-hidden="true">${mark}</span><span class="lp-task-title">${esc(task.text)}</span></div>
    ${copy ? `<pre class="lp-task-block">${esc(copy)}</pre>` : ''}
    ${link ? `<div class="lp-task-url-row">${taskLinkHTML(link)}</div>` : ''}
    ${acts.length ? `<div class="lp-task-acts">${acts.join('')}</div>` : ''}
  </article>`;
}
function tasksHTML(p, l, s, tasks) {
  if (!Array.isArray(tasks) || !tasks.length) return '';
  return `<section class="lp-tasks" aria-label="Tasks for you">${tasks.map((task, index) => taskCardHTML(p, l, s, task, index)).join('')}</section>`;
}
// What a Work's result holds, for showing and for copying alike.
function resultParts(p, s, doc) {
  const md = doc?.md, tasks = Array.isArray(s.tasks) ? s.tasks : [];
  const pics = (s.pictures || []).filter(pic => fileEntry(p, pic.path)), raw = doc?.workResult || (md ? mdSection(md, 'Result') : ''), text = raw ? (tasks.length ? withoutTaskSection(raw) : raw) : (s.state === 'todo' ? '' : s.fullOut || s.out), stopped = s.state === 'active' ? '' : md ? mdSection(md, 'Stopped') : s.state === 'error' ? s.why : '';
  const links = LINE_STATUS.markdownLinks(text).map(link => ({ name:link.name, path:linkedPath(s.detail, link.href) })).filter(f => fileEntry(p, f.path) && !pics.some(pic => pic.path === f.path));
  return { pics, text, stopped, links };
}
// ---------- Copy: the raw words, with what is attached ----------
const docsFile = (p, rel) => p?.vault?.path ? `${p.vault.path.replace(/[\\/]+$/, '')}/${rel}` : rel;
const isPicturePath = path => /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(path);
const copiedLabel = paths => filesLabel({ attachments:paths.length, what:paths.every(isPicturePath) ? 'picture' : 'file' });
const canCopyFiles = () => S.thisComputer && typeof navigator !== 'undefined' && /Mac/.test(navigator.platform || '');
// Words and files never share a paste: Claude's box and OpenCode's keep only the files and cancel the words, and Codex's keeps only the words. So each has a button of its own, and your words are never at risk.
const filesApart = paths => paths.length > 0 && canCopyFiles();
// Where a file has no button of its own, its path is what reaches the agent. In the form a pasted Ask takes, so PenEcho still tells your words from the list if this comes back from a conversation.
// What it refers to comes first, so your own words are read last, as the request.
const copyForm = (p, { words, paths, refers = [] }, { inlineFiles = false } = {}) => [...refers, String(words || '').trim(), paths.length && (inlineFiles || !filesApart(paths)) ? ['Attached:', ...paths.map(rel => docsFile(p, rel))].join('\n') : ''].filter(Boolean).join('\n\n');
// A quote as the server tells it: background, each line marked, so an agent does not take the earlier words for a new request.
const referForm = (file, { label, words }) => {
  const quoted = String(words || '').split('\n').filter(line => line.trim());
  return [`For context only, not a new request: this refers to ${label} in ${file}${quoted.length ? ', which said:' : '.'}`, ...quoted.map(line => `> ${line}`)].join('\n');
};
function askParts(p, l, s, steers = []) {
  const seen = new Set(), paths = [], words = [], refers = [];
  for (const ask of [s, ...steers]) {
    for (const f of [...(ask.files || []), ...(ask.pictures || [])]) {
      if (f?.path && !seen.has(f.path) && fileEntry(p, f.path)) { seen.add(f.path); paths.push(f.path); }
    }
    const text = (typeof challengeAskPlainText === 'function' && challengeAskPlainText(l, ask)) || askOnly(ask.text);
    if (text) words.push(text);
    for (const r of ask.refers || []) refers.push(referForm(docsFile(p, (r.step && stationById(l, r.step)?.detail) || l.topicPath), r));
  }
  return { words:words.join('\n\n'), paths, refers };
}
// What a Work has attached is what its panel shows: its pictures, the files its result links to, and on the latest Work the files made on this line.
function workParts(p, l, s, doc) {
  const { pics, links, text, stopped } = resultParts(p, s, doc), made = latestWork(l) === s ? madeByLatest(p, l, s) : [];
  return { words:text || stopped, paths:[...new Set([...pics, ...links, ...made].map(f => f.path))] };
}
const copyForcedKeys = new Map();
const copyPartsOf = async (p, l, s, taskId = '') => {
  if (s.kind === 'ask') {
    // The grouped bubble owns its steers even when folded. Raw thread buttons copy one step.
    const task = taskId && lineStepsModel(p, l)?.tasks.find(t => t.id === taskId && t.ask?.id === s.id);
    return askParts(p, l, s, task?.steers);
  }
  if (s.kind === 'canvas') return canvasParts(p, l, s);
  let doc = null;
  if (s.detail) {
    const known = docById(s.detail, p), entryMtime = fileEntry(p, s.detail)?.mtime || 0;
    const settled = s.state !== 'active' && s.state !== 'todo';
    const hasKnownResult = Boolean(known?.md && mdSection(known.md, 'Result'));
    const missing = settled && Boolean(s.out) && !hasKnownResult;
    const forceKey = `${p.id}|${s.detail}|${s.state}|${s.out || ''}|${entryMtime}`;
    const force = missing && copyForcedKeys.get(s.detail) !== forceKey;
    try {
      doc = await loadDoc(p, s.detail, { force });
      if (force && (mdSection(doc?.md || '', 'Result') || !mdSection(doc?.md || '', 'Now'))) copyForcedKeys.set(s.detail, forceKey);
    } catch {
      if (!hasKnownResult && settled) throw new Error('Could not load the full result. Try again.');
      doc = known;
    }
  }
  return workParts(p, l, s, doc);
};
const copiedNow = (l, s) => (S.copied?.line === l.id && S.copied.step === s.id ? S.copied : null);
ACT['copy-menu'] = el => {
  const hasWords = el.dataset.hasWords === '1' || (!el.dataset.refs && Boolean(el.dataset.files));
  const files = el.dataset.files || '';
  const refs = el.dataset.refs || '';
  const hasDetail = el.dataset.hasDetail === '1';
  const items = [];
  if (hasWords) items.push({ label:files ? 'Copy text' : 'Copy result', icon:'copy', fn:() => ACT['copy-step'](el) });
  if (files) items.push({ label:`Copy ${files}`, icon:'clip', fn:() => ACT['copy-files'](el) });
  if (refs) {
    if (items.length) items.push({ sep:true });
    items.push({
      label:hasDetail ? 'Copy file paths' : 'Copy Task file path',
      note:hasDetail ? 'Run & Task .md' : 'Task .md',
      icon:'doc',
      fn:() => ACT['copy-refs'](el),
    });
  }
  if (!items.length) return;
  const stepId = el.dataset.step || '';
  const resolveAnchor = el.closest?.('#lppHead') && stepId ? () => {
    const escId = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(stepId) : stepId;
    const target = $(`#lppHead [data-act="copy-menu"][data-step="${escId}"]`, $('#lpPanel') || document);
    return target && menuAnchorRect(target) ? target : null;
  } : null;
  openMenu(el, items, { align:'right', resolveAnchor });
};
ACT['copy-step'] = async el => {
  const p = project(), l = lineById(p, S.route.line), s = l && stationById(l, el.dataset.step); if (!s) return;
  let parts;
  try { parts = await copyPartsOf(p, l, s, el.closest?.('article[data-task-id]')?.dataset.taskId); }
  catch (err) { toast(err?.message || 'Could not load the full result. Try again.'); return; }
  const { paths } = parts;
  const inlineFiles = s.kind === 'ask' || s.kind === 'canvas';
  const splitFiles = !inlineFiles && filesApart(paths);
  await copyText(copyForm(p, parts, { inlineFiles }), splitFiles ? `Copied the text. Paste it, then copy ${copiedLabel(paths)}.` : 'Copied');
  S.copied = splitFiles ? { line:l.id, step:s.id } : null;
  refreshLine();
};
ACT['copy-files'] = async el => {
  const p = project(), l = lineById(p, S.route.line), s = l && stationById(l, el.dataset.step); if (!s) return;
  let parts;
  try { parts = await copyPartsOf(p, l, s); }
  catch (err) { toast(err?.message || 'Could not load the full result. Try again.'); return; }
  const { paths } = parts;
  // If the files cannot go on the clipboard, where they are still can.
  if (!await pasteboard({ paths })) { await copyText(paths.map(rel => docsFile(p, rel)).join('\n'), 'Could not copy the files, so their paths are copied instead.'); return; }
  toast(`Copied ${copiedLabel(paths)}. Press ${typeof navigator !== 'undefined' && /Mac/.test(navigator.platform || '') ? '⌘V' : 'Ctrl+V'} in the same box.`);
  S.copied = null;
  refreshLine();
};
// A picture the result links to is shown above it, or as a file under it, so Reading leaves out its Markdown instead of showing "!Title".
// Cloud gets a Task without its Run files (PE-2601), so a result's own links resolve from where its Run file would be.
const workLinkBase = (l, s) => s?.detail || (l?.slug && s?.id ? `works/${l.slug}/${s.id}.md` : '');
const withoutShownPictures = (p, s, pics, text, base = s.detail) => (base ? String(text).replace(/!\[[^\]]*\]\(([^)\s]+)\)/g, (m, href) => { const at = linkedPath(base, href); return pics.some(pic => pic.path === at) || fileEntry(p, at) ? '' : m; }) : text);
// Codex's Windows sandbox could not start, so its commands did not run (service.js CODEX_SANDBOX_NOTE): the recovery card offers Settings, where Full access is the way out.
// The saved agent the Work ran with opens for editing, its Access field there; one PenEcho made itself has no Access to change.
ACT['sandbox-settings'] = el => {
  openSettings('agents');
  const x = settingsUp() && savedPreset(el.dataset.id);
  if (x && !x.auto) openPresetForm(x);
};
// The answer comes first. A short plain paragraph at the top is said larger, as the Line page says it; a list, a heading or a long one is not.
function leadsPlainly(text) {
  const first = String(text || '').trim().split(/\n\s*\n/)[0] || '';
  return first.length > 0 && first.length <= 200 && !first.includes('\n') && !/^(?:#|[-*+>|~`!<]|\d+[.)]\s)/.test(first.replace(/^\*\*/, ''));
}
function resultHTML(p, l, s, doc) {
  if (doc?.loading) return '<div class="lpp-loading" role="status" aria-live="polite"><span class="spin" aria-hidden="true"></span><span>Loading result…</span></div>';
  const { pics, text, stopped, links } = resultParts(p, s, doc), source = S.resultMode === 'source';
  const tasks = Array.isArray(s.tasks) ? s.tasks : [];
  const pages = workResultPages(p, l, s, links);
  const pagePaths = new Set(pages.map(pg => pg.path));
  const otherLinks = links.filter(f => !pagePaths.has(f.path));
  const ask = typeof workAsking === 'function' ? workAsking(l, s) : (s?.asking || (l?.asking && (!l.asking.step || l.asking.step === s?.id) ? l.asking : null));
  if (ask?.kind === 'tool') return askedHTML(l, s);
  if (s.state === 'todo') return queuedCardHTML(l, s) || `<p class="muted lpp-empty">Not started yet.</p>`;
  const why = isWork(s) ? stopWhyWords(s) : '';
  const card = panelStatusCardOn(l, s);
  const isStoppedWork = isWork(s) && s.off !== 'discarded' && (s.state === 'off' || s.state === 'error');
  const stoppedDetail = isStoppedWork && typeof stoppedWorkDetailHTML === 'function'
    ? stoppedWorkDetailHTML(p, l, s, { doc, inPanel:true, hasResultText:Boolean(text) })
    : '';
  if (s.state === 'off' && !text && !pics.length && !pages.length && !stopped && !why && !tasks.length && !stoppedDetail) return `${card ? panelStatusCardHTML(l, s) : ''}<p class="muted lpp-empty">${s.off === 'discarded' ? 'Discarded.' : 'Stopped before it started.'}</p>`;
  // An error says what went wrong under its plain words; a limit or your Stop says all there is in them.
  const raw = stopped && (!why || stopWhyOf(s) === 'error') ? stopped : '';
  const statusTop = card ? panelStatusCardHTML(l, s, raw && raw !== why ? raw : '') : stopped || why ? `<div class="at-error ${s.state === 'off' ? 'is-off' : ''}" role="alert">${ic('hint', 16)}<span>${why ? `<strong>${esc(why)}</strong>` : ''}${raw ? `${why ? '<br>' : ''}${esc(raw)}` : ''}</span></div>` : '';
  const panelChooser = topicChooserHTML(p, l, s, { inPanel:true });
  const linkBase = workLinkBase(l, s);
  const said = text ? withoutShownPictures(p, s, pics, text, linkBase) : '';
  return `${s.state === 'active' && !text && !pics.length && !pages.length && !panelChooser && !stopped && !tasks.length ? '<p class="lpp-empty">Working. The result shows here when it ends.</p>' : ''}${queuedCardHTML(l, s)}${statusTop}
    ${stoppedDetail}
    ${pics.length ? `<div class="result-pics">${pics.map(pic => `<figure class="lpp-fig">${picButton(p, l, pic, 'result-pic')}<figcaption><span>${esc(pic.title)}</span>${l.archived || l.closed ? '' : `<button type="button" class="link" data-act="conv-about" data-path="${esc(pic.path)}">Ask about this</button>`}</figcaption></figure>`).join('')}</div>` : ''}
    ${pages.length ? `<div class="result-pages${pages.length > 1 ? ' is-grid' : ''}" role="group" aria-label="Designed pages">${pages.map(pg => pagePreviewCardHTML(p, l, pg, { inPanel:true })).join('')}</div>` : ''}
    ${text && source ? `<div class="lpp-src-bar" role="group" aria-label="Markdown source"><span>Markdown source</span><button type="button" class="btn sm" data-act="result-mode" data-mode="read">${ic('left', 14)}Back to reading</button></div>` : ''}
    ${text ? `<div class="result-text">${source ? `<div class="src">${highlightSource(text)}</div>` : `<div class="at-say${leadsPlainly(said) ? ' has-lead' : ''}">${hintedSay(s, said, t => sayHTML(t, (label, href) => workFileAnchor(label, href, p, doc || { path:linkBase })))}</div>`}</div>` : !pics.length && !pages.length && !stopped && !tasks.length && s.state === 'done' ? '<p class="muted lpp-empty">The agent left no message for this one.</p>' : ''}
    ${tasks.length ? tasksHTML(p, l, s, tasks) : ''}
    ${otherLinks.length ? `<div class="result-files">${otherLinks.map(f => fileChip({ path:f.path, workPreview:true })).join('')}</div>` : ''}
    ${panelChooser}
    ${orchRateCardHTML(s, l)}`;
}
async function fillPanel(p, l, s) {
  if (typeof isOrchReview === 'function' && isOrchReview(s)) {
    const paintReviewCard = () => {
      const host = $('#lppOrchReview');
      if (!host) return;
      const next = orchReviewPanelHTML(p, l, s);
      if (host.dataset.h !== next) { host.dataset.h = next; host.innerHTML = next; }
    };
    paintReviewCard();
    if (s.reviewing && S.detailsShown?.[s.id] === undefined) {
      const box = $('#lppDetails'), foot = $('#lppFoot');
      if (box?.hidden) {
        box.hidden = false;
        if (foot) {
          foot.setAttribute('aria-expanded', 'true');
          $('svg', foot)?.replaceWith(Object.assign(document.createElement('span'), { innerHTML:ic('down', 14) }).firstElementChild);
        }
      }
    }
    if ($('#lppRows')) {
      const a0 = activityOf(p, l);
      const autoReq = a0.loaded && needsFullActivityForStep(a0, s) ? autoFullActivityForStep(p, l, s) : null;
      if (autoReq) await autoReq;
      else await loadActivity(p, l).catch(() => {});
      if (!autoReq && needsFullActivityForStep(activityOf(p, l), s)) {
        if (S.cur === p.id && S.lineSel?.id === s.id) paintRows(p, l, s);
        const retryFull = autoFullActivityForStep(p, l, s);
        if (retryFull) await retryFull;
      }
      if (s.detail && typeof loadDoc === 'function' && !rowsOfStep(activityOf(p, l), s).length) {
        await loadDoc(p, s.detail).catch(() => {});
      }
      if (S.cur === p.id && S.lineSel?.id === s.id) {
        paintRows(p, l, s);
        if (S.reviewPanelMode === 'raw') paintReviewCard();
      }
    }
    return;
  }
  if (s.kind === 'meeting' && typeof fillMeetingPanel === 'function') { await fillMeetingPanel(p, l, s); return; }
  const routingHost = $('#lppRouting');
  if (routingHost) {
    const next = wfFallbackNoteHTML(s);
    if (routingHost.dataset.h !== next) { routingHost.dataset.h = next; routingHost.innerHTML = next; }
  }
  const stillHere = () => S.cur === p.id && S.lineSel?.id === s.id && S.route.view === 'line' && S.route.line === l.id;
  const host = $('#lppResult');
  if (host) {
    const first = s.detail ? docById(s.detail, p) : null;
    const paint = (doc, loading = false) => {
      const cur = document.activeElement;
      const ask = typeof workAsking === 'function' ? workAsking(l, s) : (s?.asking || (l?.asking && (!l.asking.step || l.asking.step === s?.id) ? l.asking : null));
      const rev = ('questionRev' in s ? s.questionRev : l.questionRev) || '';
      const waitReply = typeof workWaitingReply === 'function' ? workWaitingReply(l, s) : Boolean(s.waitingReply);
      const identity = JSON.stringify([l.id, s.id, rev, waitReply, ask]);
      const unchanged = host.dataset.prompt === identity;
      if (unchanged && host.contains(cur) && (cur?.closest?.('.q-card') || cur?.classList?.contains('rate-note-input') || cur?.classList?.contains('lp-task-link'))) return;
      host.dataset.prompt = identity;
      const scroller = $('#lppScroll'), prevTop = scroller ? scroller.scrollTop : 0;
      syncPanelHead(p, l, s, doc);
      syncPanelFoot(p, l, s);
      syncPanelHelpers(p, l, s);
      const next = resultHTML(p, l, s, loading ? { loading:true } : doc);
      if (host.dataset.h !== next) {
        host.dataset.h = next;
        host.innerHTML = next;
        if (typeof isPanelScrollHeld === 'function' && isPanelScrollHeld(scroller)) {
          if (typeof nudgePanelScrollHold === 'function') nudgePanelScrollHold(scroller);
        } else if (scroller && prevTop) {
          scroller.scrollTop = prevTop;
        }
        if (typeof flPreviewMount === 'function') flPreviewMount();
      }
      const files = $('#lppResultFiles');
      if (files) {
        const nextFiles = panelResultFilesHTML(p, l, s, doc);
        if (files.dataset.h !== nextFiles) {
          files.dataset.h = nextFiles;
          files.hidden = !nextFiles;
          keepFocusIn(files, () => { files.innerHTML = nextFiles; });
        }
      }
    };
    paint(first, Boolean(s.detail && !first && s.state !== 'active' && s.state !== 'todo'));
    const chooser = host.querySelector?.('.q-card');
    if (chooser && host._revealed !== host.dataset.prompt && !(typeof isPanelRestoringScroll === 'function' && isPanelRestoringScroll($('#lppScroll')))) {
      host._revealed = host.dataset.prompt;
      chooser.scrollIntoView?.({ block:'nearest' });
    }
    clearTimeout(host._resultRetryTimer);
    host._resultRetryTimer = 0;
    const reqSeq = (host._resultSeq = (host._resultSeq || 0) + 1);
    if (s.detail) {
      const entryMtime = fileEntry(p, s.detail)?.mtime || 0;
      const missingResult = s.state !== 'active' && s.state !== 'todo' && Boolean(s.out) && !(first?.md && mdSection(first.md, 'Result'));
      const missingStopped = s.state === 'error' && !(first?.md && mdSection(first.md, 'Stopped'));
      const firstResult = first && typeof docResultText === 'function' ? docResultText(first) : '';
      const staleResult = Boolean(
        first && s.state !== 'active' && s.state !== 'todo' && (
          (typeof workDocIsStale === 'function' && workDocIsStale(p, s, first))
          || (s.fullOut && firstResult && firstResult.trim() !== String(s.fullOut).trim() && !first.workResult)
        )
      );
      const forceKey = `${s.detail}|${s.state}|${s.endedAt || 0}|${s.out || ''}|${entryMtime}`;
      const force = (missingResult || missingStopped || staleResult) && host._forcedResultKey !== forceKey;
      const prevShown = typeof workResultText === 'function' ? workResultText(p, s) : '';
      const retries = [1500, 3000, 6000, 10000], staleRetries = [1500, 3000];
      const fetchDetail = (attempt, mustForce, staleAttempt = 0) => loadDoc(p, s.detail, { force:mustForce }).then(doc => {
        if (!stillHere() || $('#lppResult') !== host || host._resultSeq !== reqSeq) return;
        const freshText = typeof docResultText === 'function' ? docResultText(doc) : '';
        if (typeof setWorkDocCache === 'function' && doc) setWorkDocCache(p, s, freshText, { mtime:doc.mtime });
        paint(doc);
        if (freshText && freshText !== prevShown && typeof paintLineLifecycle === 'function') {
          const cur = project(), line = cur && lineById(cur, l.id);
          if (line && S.route?.view === 'line' && S.route.line === l.id) paintLineLifecycle(cur, line);
        }
        const stillMissing = (missingResult && !(doc?.md && mdSection(doc.md, 'Result'))) || (missingStopped && !(doc?.md && mdSection(doc.md, 'Stopped')));
        if (!stillMissing || staleAttempt >= staleRetries.length) {
          if (force) host._forcedResultKey = forceKey;
          return;
        }
        host._resultRetryTimer = setTimeout(() => {
          if (stillHere() && $('#lppResult') === host && host._resultSeq === reqSeq) fetchDetail(attempt, true, staleAttempt + 1);
        }, staleRetries[staleAttempt]);
      }).catch(() => {
        if (!stillHere() || $('#lppResult') !== host || host._resultSeq !== reqSeq) return;
        // A missing or unreadable file must not leave a permanent loading skeleton; the saved summary or empty state is still useful.
        if (attempt >= retries.length) { paint(first); return; }
        host._resultRetryTimer = setTimeout(() => {
          if (stillHere() && $('#lppResult') === host && host._resultSeq === reqSeq) fetchDetail(attempt + 1, true, staleAttempt);
        }, retries[attempt]);
      });
      fetchDetail(0, force);
    }
  }
  // What this piece of work changed. Work older than this page's records counts the branch as a whole, if it is the latest.
  const changes = $('#lppChanges'), wholeBranch = !s.diff && latestWork(l) === s && l.branch && l.diff?.files && !l.landed;
  if (changes && (s.diff || wholeBranch)) api(s.diff ? `${topicApi(p, l, 'diff')}?step=${encodeURIComponent(s.id)}` : topicApi(p, l, 'diff')).then(data => {
    if (!stillHere()) return;
    liveOf(p, l).diff = data;
    const sig = JSON.stringify(data.files.map(f => [f.path, f.add, f.del]));
    if (changes.dataset.sig !== sig) { changes.dataset.sig = sig; changes.innerHTML = changesCard(l, data.files); }
    // Documents this Work changed can be read as they are, before anything is merged. The ones the whole branch changes are on the Memory page.
    const docs = $('#lppDocs');
    if (docs && s.diff && !l.landed && l.branch) { const next = data.files.filter(f => READABLE.test(f.path)).map(f => `<button type="button" class="file-ref" data-act="open-branch-doc" data-line="${esc(l.id)}" data-path="${esc(f.path)}">${ic('doc', 15)}<span>${esc(f.path)}</span></button>`).join(''); if (docs.dataset.h !== next) { docs.dataset.h = next; docs.innerHTML = next; } }
  }).catch(() => {});
  const whole = $('#stepDiff');
  if (whole) api(topicApi(p, l, 'diff')).then(data => { if (stillHere() && $('#stepDiff')) $('#stepDiff').innerHTML = diffHTML(data.files) + (data.truncated ? '<p class="muted">This change is too large to show in full.</p>' : ''); }).catch(() => {});
  if ($('#lppRows')) {
    const a0 = activityOf(p, l);
    const autoReq = a0.loaded && needsFullActivityForStep(a0, s) ? autoFullActivityForStep(p, l, s) : null;
    if (autoReq) await autoReq;
    else await loadActivity(p, l).catch(() => {});
    if (stillHere() && !autoReq && needsFullActivityForStep(activityOf(p, l), S.lineSel)) {
      if (!S.flying) paintRows(p, l, S.lineSel);
      const retryFull = autoFullActivityForStep(p, l, S.lineSel);
      if (retryFull) await retryFull;
    }
    if (stillHere()) {
      if (S.flying) S.flyMissed = true;
      else {
        paintRows(p, l, S.lineSel);
        if ((S.lineSel.state === 'off' || S.lineSel.state === 'error') && S.lineSel.off !== 'discarded') {
          const rHost = $('#lppResult');
          if (rHost) {
            const docNow = S.lineSel.detail && typeof docById === 'function' ? docById(S.lineSel.detail, p) : null;
            const next = resultHTML(p, l, S.lineSel, docNow);
            if (rHost.dataset.h !== next) { rHost.dataset.h = next; rHost.innerHTML = next; if (typeof flPreviewMount === 'function') flPreviewMount(); }
          }
        }
      }
    }
  }
}
function panelInto(p, l, s, { animate = false } = {}) {
  const panel = $('#lpPanel'), page = $('#linePage'); if (!panel || !page) return;
  const prevStepId = panel.dataset.step || S.lineSel?.id || '';
  if (prevStepId && !panel.hidden && $('#lppScroll', panel) && typeof capturePanelScrollNow === 'function') {
    capturePanelScrollNow(p?.id, l?.id, prevStepId, { includeAnchor:true, flush:true });
  }
  if (typeof stopPanelScrollHold === 'function') stopPanelScrollHold();
  // Closed or replaced, the panel takes its entry with it: a finishing width animation would otherwise keep the Line narrow while the panel is gone.
  cancelPanelEntryAnims();
  const entering = animate && panel.hidden && !reducedMotion();
  // The docked Work panel takes its room from the Line as it slides in, so measure the Line before that layout change.
  const mainEl = entering && workPanelDocked() ? $('.lp-main', page) : null;
  const mainStart = mainEl ? mainEl.getBoundingClientRect() : null;
  // A Work or the Topic takes the panel: the Steps, Helper proof or Brief panel is closed.
  if (typeof closeLifePanelState === 'function') closeLifePanelState();
  panel.dataset.lifeH = '';
  panelRoute = S.route;
  if (S.lineSel?.id !== s?.id) { S.reviewPanelMode = 'summary'; S.discardAsk = null; }
  if (!s || S.resultPanelOrigin?.line !== l.id) S.resultPanelOrigin = null;
  S.lineSel = s || null;
  // With no Work open, the line's Topic, if it is in one (merge.js).
  const shown = typeof topicPlaceHTML === 'function' ? topicPlaceHTML(p, l) : '', topic = s ? '' : shown;
  page.classList.toggle('has-panel', Boolean(s || topic));
  if (typeof syncBriefColumn === 'function') syncBriefColumn(l);
  if (typeof syncStudyColumn === 'function') syncStudyColumn(p, l);
  panel.hidden = !s && !topic;
  panel.dataset.step = s?.id || '';
  if (!s) {
    S.panelPopped = false;
    panel.innerHTML = topic;
    panel.dataset.h = topic;
    syncPanelPop();
    return;
  }
  if (typeof getRawRunScroll === 'function') {
    const tabKey = `${l.id}:${s.id}`;
    const existingMem = LINE_LIFE.wfHelperTab.get(tabKey);
    const rawSaved = getRawRunScroll(p.id, l.id, s.id);
    const freshSaved = getFreshRunScroll(p.id, l.id, s.id);
    if (existingMem?.explicit) {
      LINE_LIFE.wfHelperTab.set(tabKey, { ...existingMem, explicit:false });
    } else if (freshSaved?.tab && !existingMem?.tab) {
      LINE_LIFE.wfHelperTab.set(tabKey, { ...(existingMem || {}), tab:freshSaved.tab });
    } else if (rawSaved && !freshSaved) {
      LINE_LIFE.wfHelperTab.delete(tabKey);
    }
  }
  panel.dataset.h = '';
  const head = panelHead(l, s);
  panel.innerHTML = `<header class="lpp-head" id="lppHead">${head}</header>${panelBody(p, l, s)}`;
  const scroller = $('#lppScroll', panel);
  if (scroller) {
    if (typeof bindPanelScrollTracking === 'function') bindPanelScrollTracking(p, l, s, scroller);
    const activeTab = scroller.getAttribute('data-htab') || 'result';
    const savedTab = typeof getFreshRunTabScroll === 'function' ? getFreshRunTabScroll(p.id, l.id, s.id, activeTab) : null;
    if (savedTab && typeof restorePanelScrollPosition === 'function') {
      restorePanelScrollPosition(scroller, savedTab);
    } else if (activeTab === 'steps' && s.state === 'active' && typeof showPanelBottom === 'function') {
      showPanelBottom(scroller);
    } else {
      scroller.scrollTop = 0;
    }
  }
  const headEl = $('#lppHead', panel);
  if (headEl) headEl.dataset.h = head;
  const verdictEl = $('#lppVerdict', panel), runEl = $('#lppRunInfo', panel);
  if (verdictEl) verdictEl.dataset.h = verdictEl.innerHTML;
  if (runEl) runEl.dataset.h = runEl.innerHTML;
  translatePanelPart(headEl);
  translatePanelPart(verdictEl);
  translatePanelPart(runEl);
  syncPanelPop();
  if (!panel.dataset.rateBound) {
    panel.dataset.rateBound = '1';
    panel.addEventListener('keydown', e => {
      choiceKeydown(e);
      if (panel.classList.contains('is-result-sheet') && e.key === 'Tab' && !$('#menu')) {
        const stops = $$('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]', panel)
          .filter(el => el.tabIndex >= 0 && el.getClientRects().length);
        const at = stops.indexOf(e.target);
        if (stops.length && (at < 0 || (e.shiftKey ? at === 0 : at === stops.length - 1))) {
          e.preventDefault();
          stops[e.shiftKey ? stops.length - 1 : 0].focus();
        }
      }
      // The tabs move with the arrow keys, as tabs do.
      if (e.target.getAttribute?.('role') === 'tab' && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
        const tabs = $$('[role="tab"]', e.target.parentElement), at = tabs.indexOf(e.target);
        const to = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (at + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
        e.preventDefault();
        tabs[to]?.focus();
        tabs[to]?.click();
      }
      if (e.key === 'Enter' && e.target.classList?.contains('rate-note-input')) {
        const save = e.target.closest('[data-rate-box]')?.querySelector('.rate-note-save');
        if (save) { e.preventDefault(); save.click(); }
      }
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.target.classList?.contains('q-input')) {
        e.preventDefault();
        e.target.closest('.q-custom')?.querySelector('button[data-act]')?.click();
      }
    });
    panel.addEventListener('input', rememberQuestionDraft);
  }
  // Put the cached activity in the panel before it enters.
  if ($('#lppRows')) {
    const a = activityOf(p, l);
    if (a.loaded || stepLive(a, s, l)) paintRows(p, l, s);
  }
  if (entering) {
    const anims = [], timing = { duration:220, easing:'cubic-bezier(.2,.8,.2,1)' }, docked = workPanelDocked();
    // Page zoom (and Task-page zoom on mainEl) multiplies what getBoundingClientRect reports; keyframes stay in each element's own CSS pixels.
    const scale = (() => { try { const s = window.PenEchoPageScale?.layoutScale?.(); return Number.isFinite(s) && s > 0 ? s : 1; } catch { return 1; } })();
    const mainZoom = (() => {
      try {
        const raw = mainEl && typeof getComputedStyle === 'function' ? String(getComputedStyle(mainEl)?.zoom || '').trim() : '';
        const v = raw.endsWith('%') ? parseFloat(raw) / 100 : parseFloat(raw);
        return Number.isFinite(v) && v > 0 ? v : 1;
      } catch { return 1; }
    })();
    // Both edges cross the same pixels on the same clock: the Line gives up room while the panel takes it.
    const gap = docked && mainStart ? mainStart.right - panel.getBoundingClientRect().left : 0;
    const slide = Number.isFinite(gap) && gap > 0.5 ? gap / scale : 0;
    const mainNow = mainStart ? mainEl.getBoundingClientRect() : null;
    if (mainNow && mainStart.width > mainNow.width + 0.5) {
      const mainScale = scale * mainZoom;
      const move = mainEl.animate?.([{ width:`${mainStart.width / mainScale}px` }, { width:`${mainNow.width / mainScale}px` }], timing);
      if (move) anims.push(move);
    }
    const from = !docked ? 'translateY(18px)' : slide ? `translateX(${slide}px)` : 'translateX(100%)';
    const slideAnim = panel.animate?.([{ transform:from, opacity:0.6 }, { transform:'none', opacity:1 }], timing);
    if (slideAnim) anims.push(slideAnim);
    panelEntryAnims = anims;
  }
  fillPanel(p, l, s);
}

// ---------- What the agent did ----------
const ACTIVITY = {};
const activityInFlight = new Map();
const activityAutoFullTried = new Map();
const ACT_TAIL_LIMIT = 200;
const ACT_WINDOW_SIZE = 150;
const activityOf = (p, l) => ACTIVITY[`${p.id}:${l.slug}`] ||= { rows:new Map(), seq:0, total:0, truncated:false, fullLoaded:false, windowExpanded:false, running:false, started:0, heardAt:0, heardAts:{}, now:'', nows:{}, loaded:false };
function needsFullActivityForStep(a, s) {
  if (!a || !s || !a.truncated) return false;
  if (s.state === 'todo') return false;
  return rowsOfStep(a, s).length === 0;
}
function autoFullActivityForStep(p, l, s) {
  if (!p || !l || !s) return null;
  const a = activityOf(p, l);
  if (!a.loaded || !needsFullActivityForStep(a, s)) return null;
  const lineKey = `${p.id}:${l.slug}`;
  const fullFlightKey = `${lineKey}:full`;
  if (activityInFlight.has(fullFlightKey)) return activityInFlight.get(fullFlightKey).catch(() => {});
  const tryKey = `${lineKey}:${s.id}:${a.seq}:${a.total}`;
  if (activityAutoFullTried.get(lineKey) === tryKey) return null;
  activityAutoFullTried.set(lineKey, tryKey);
  return loadActivity(p, l, { full:true }).then(() => {
    if (S.cur === p.id && S.route?.view === 'line' && (S.route.line === l.id || S.route.line === l.slug) && S.lineSel?.id === s.id) {
      if (S.flying) S.flyMissed = true;
      else paintRows(p, l, S.lineSel);
    }
  }).catch(() => {});
}
