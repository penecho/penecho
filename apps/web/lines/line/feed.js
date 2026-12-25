// Painting the tasks of a Line without losing what is open or typed.
function syncSiblingsAround(parent, keepChild, nextParent, nextKeepChild, zh) {
  let mutated = false;
  const collectBefore = child => {
    const out = [];
    for (let n = child.previousSibling; n; n = n.previousSibling) out.push(n);
    return out.reverse();
  };
  const collectAfter = child => {
    const out = [];
    for (let n = child.nextSibling; n; n = n.nextSibling) out.push(n);
    return out;
  };
  const beforeOld = collectBefore(keepChild), beforeNew = collectBefore(nextKeepChild);
  if (!sameTaskNodes(beforeOld, beforeNew)) {
    for (const n of beforeOld) n.remove();
    for (const n of beforeNew) {
      if (n.nodeType === 1) {
        stampTasksNode(n);
        if (zh) linesTranslateTree(n);
      }
      parent.insertBefore(n, keepChild);
    }
    mutated = true;
  }
  const afterOld = collectAfter(keepChild), afterNew = collectAfter(nextKeepChild);
  if (!sameTaskNodes(afterOld, afterNew)) {
    for (const n of afterOld) n.remove();
    for (const n of afterNew) {
      if (n.nodeType === 1) {
        stampTasksNode(n);
        if (zh) linesTranslateTree(n);
      }
      parent.appendChild(n);
    }
    mutated = true;
  }
  return mutated;
}
function syncOutputImageStates(root) {
  if (!root?.querySelectorAll) return;
  for (const img of root.querySelectorAll('img[data-preview-state="loading"]')) {
    if (img.complete) img.dataset.previewState = img.naturalWidth > 0 ? 'ready' : 'failed';
  }
}
function paintTasksFeed(tasksEl, html) {
  if (tasksEl.dataset.h === html) return;
  tasksEl.addEventListener('load', outputImageState, true);
  tasksEl.addEventListener('error', outputImageState, true);
  const zh = typeof linesTranslateTree === 'function' && typeof linesIsZh === 'function' && linesIsZh();
  const cur = typeof document !== 'undefined' ? document.activeElement : null;
  const focusKey = cur && tasksEl.contains(cur) ? cur.dataset?.resultFocus : '';
  const restoreFocus = () => {
    if (focusKey && document.activeElement !== cur) resultFocusControl(focusKey)?.focus({ preventScroll:true });
  };
  if (cur && tasksEl.contains(cur)) {
    const activeCard = cur.closest?.('.q-card') || null;
    const activeNote = !activeCard ? (cur.closest?.('.lp-note-edit') || null) : null;
    const keepEl = activeCard || activeNote;
    if (keepEl) {
      const holder = document.createElement('div');
      holder.innerHTML = html;
      let matchEl = null;
      if (activeCard) {
        const cid = qCardIdentity(activeCard);
        if (cid) matchEl = [...holder.querySelectorAll('.q-card')].find(c => qCardIdentity(c) === cid) || null;
      } else if (activeNote) {
        matchEl = [...holder.querySelectorAll('.lp-note-edit')].find(
          n => n.dataset?.line === activeNote.dataset?.line && n.dataset?.step === activeNote.dataset?.step
        ) || null;
      }
      if (matchEl) {
        const keepChain = ancestorChain(keepEl, tasksEl);
        const nextChain = ancestorChain(matchEl, holder);
        if (keepChain && nextChain && keepChain.length === nextChain.length && keepChain.every((n, i) => i === keepChain.length - 1 || n.tagName === nextChain[i].tagName)) {
          let mutated = false;
          for (let i = keepChain.length - 1; i >= 1; i--) {
            const parent = keepChain[i], keepChild = keepChain[i - 1];
            const nextParent = nextChain[i], nextKeepChild = nextChain[i - 1];
            if (parent !== tasksEl && parent.className !== nextParent.className) parent.className = nextParent.className;
            if (syncSiblingsAround(parent, keepChild, nextParent, nextKeepChild, zh)) mutated = true;
          }
          tasksEl.dataset.h = html;
          syncOutputImageStates(tasksEl);
          if (mutated && typeof flPreviewMount === 'function') flPreviewMount();
          lnFitAfterPaint(tasksEl);
          return;
        }
        return;
      }
    }
  }
  tasksEl.dataset.h = html;
  // Running Works repaint the feed as they advance. Keep stable controls and preview frames mounted.
  if (tasksEl.firstElementChild) {
    const holder = document.createElement('div');
    holder.innerHTML = html;
    if (zh) linesTranslateTree(holder);
    // Keep a draft card's DOM (and its loaded attachment images) alive when sending moves it
    // out of .lt-groups-unsent into the main .lt-groups list, or when steering moves it into
    // another task's .lt-added block.
    const oldUnsent = tasksEl.querySelector('.lt-groups-unsent');
    const oldGroups = tasksEl.querySelector('.lt-groups:not(.lt-groups-unsent)');
    const nextGroups = holder.querySelector('.lt-groups:not(.lt-groups-unsent)');
    const escId = id => (typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(id) : String(id).replace(/"/g, '\\"'));
    if (oldUnsent && oldGroups && nextGroups) {
      for (const nextRow of nextGroups.querySelectorAll(':scope > article[data-task-id]')) {
        const tid = nextRow.dataset.taskId;
        if (!tid || oldGroups.querySelector(`:scope > article[data-task-id="${escId(tid)}"]`)) continue;
        const moving = oldUnsent.querySelector(`:scope > article[data-task-id="${escId(tid)}"]`);
        if (moving && !hasLiveIframe(moving)) oldGroups.appendChild(moving);
      }
    }
    if (oldGroups && nextGroups) {
      for (const nextAdded of nextGroups.querySelectorAll('.lt-added[data-step]')) {
        const sid = nextAdded.dataset.step;
        const ownerArticle = nextAdded.closest('article[data-task-id]');
        const ownerId = ownerArticle?.dataset.taskId;
        if (!sid || !ownerId) continue;
        const oldOwner = oldGroups.querySelector(`:scope > article[data-task-id="${escId(ownerId)}"]`);
        const oldSaid = oldOwner?.querySelector('.ln-said');
        if (!oldSaid || oldSaid.querySelector(`.lt-added[data-step="${escId(sid)}"]`)) continue;
        const fromArticle = (oldUnsent && oldUnsent.querySelector(`:scope > article[data-task-id="${escId(sid)}"]`))
          || oldGroups.querySelector(`:scope > article[data-task-id="${escId(sid)}"]`);
        const movingPics = fromArticle?.querySelector('.t-pics');
        if (movingPics && !hasLiveIframe(movingPics)) {
          const shell = document.createElement('div');
          shell.className = 'lt-added';
          shell.dataset.step = sid;
          shell.setAttribute('data-morph-key', `added-${sid}`);
          shell.appendChild(movingPics);
          oldSaid.appendChild(shell);
        }
      }
    }
    morphChildren(tasksEl, holder);
    stampTasksRaw(tasksEl);
    syncOutputImageStates(tasksEl);
    if (typeof flPreviewMount === 'function') flPreviewMount();
    lnFitAfterPaint(tasksEl);
    restoreFocus();
    return;
  }
  tasksEl.innerHTML = html;
  stampTasksRaw(tasksEl);
  if (zh) linesTranslateTree(tasksEl);
  syncOutputImageStates(tasksEl);
  if (typeof flPreviewMount === 'function') flPreviewMount();
  lnFitAfterPaint(tasksEl);
  restoreFocus();
}
function hasLiveIframe(node) {
  return node?.nodeType === 1 && (node.tagName === 'IFRAME' || Boolean(node.querySelector?.('.fl-page-frame, iframe')));
}
// Make old's children match next's, keeping every node that can stay. Moving an iframe reloads it, so nothing is moved: nodes are
// patched where they stand, and only what differs is replaced.
function morphNode(old, next) {
  if (old.nodeType !== next.nodeType || old.nodeName !== next.nodeName) { old.replaceWith(next); return; }
  if (old.nodeType !== 1) { if (old.nodeValue !== next.nodeValue) old.nodeValue = next.nodeValue; return; }
  // A fitted recall strip drawn from the same items stays as it is (its row was shortened to fit the width).
  if (old.classList.contains('rc') && old.dataset.rcSrc && old.dataset.rcSrc === next.dataset.rcSrc && old.querySelector(':scope > .rc-row[data-fit-sig]')) return;
  const samePicBtn = (old.classList.contains('pic-preview') && next.classList.contains('pic-preview'))
    || (old.classList.contains('t-pic-edit') && next.classList.contains('t-pic-edit'))
    || (old.classList.contains('line-pic-edit') && next.classList.contains('line-pic-edit'));
  if ((!samePicBtn && old.getAttribute('data-act') !== next.getAttribute('data-act')) || (old.classList.contains('q-card') && qCardIdentity(old) !== qCardIdentity(next))) {
    old.replaceWith(next);
    return;
  }
  // Another page, or another version of it: a new preview, so it loads afresh.
  if (old.classList.contains('fl-page-preview') && old.dataset.pageUrl !== next.dataset.pageUrl) { old.replaceWith(next); return; }
  const oldPreview = old.hasAttribute('data-preview-state');
  if (oldPreview !== next.hasAttribute('data-preview-state') || old.dataset.previewImage !== next.dataset.previewImage) { old.replaceWith(next); return; }
  for (const a of [...old.attributes]) if (!next.hasAttribute(a.name)) old.removeAttribute(a.name);
  for (const a of [...next.attributes]) {
    if (a.name === 'data-preview-state' || (a.name === 'src' && old.dataset.previewImage)) continue;
    if (a.name === 'aria-expanded' && old.dataset.act === 'lt-result-menu' && typeof currentMenuAnchor === 'function' && currentMenuAnchor() === old) continue;
    if (old.getAttribute(a.name) !== a.value) old.setAttribute(a.name, a.value);
  }
  // The same page: its frame (added after paint) stays as it is.
  if (old.classList.contains('fl-page-preview')) { if (old.querySelector('.fl-page-frame')) return; }
  morphChildren(old, next);
}
function morphChildren(old, next) {
  const b = [...next.childNodes];
  const keyed = b.some(n => n.nodeType === 1 && n.hasAttribute('data-morph-key'))
    && ![...old.childNodes].some(hasLiveIframe);
  if (keyed) {
    const oldByKey = new Map();
    for (const n of [...old.childNodes]) {
      const k = n.nodeType === 1 ? n.getAttribute('data-morph-key') : '';
      if (k && !oldByKey.has(k)) oldByKey.set(k, n);
    }
    const nextKeys = new Set(b.map(n => (n.nodeType === 1 ? n.getAttribute('data-morph-key') : '')).filter(Boolean));
    for (const [k, n] of oldByKey) if (!nextKeys.has(k)) { n.remove(); oldByKey.delete(k); }
    let cursor = old.firstChild;
    for (const nextChild of b) {
      const k = nextChild.nodeType === 1 ? nextChild.getAttribute('data-morph-key') : '';
      const match = k ? oldByKey.get(k) : null;
      if (match) {
        oldByKey.delete(k);
        while (cursor && cursor !== match && !(cursor.nodeType === 1 && cursor.hasAttribute('data-morph-key'))) {
          const drop = cursor;
          cursor = cursor.nextSibling;
          drop.remove();
        }
        if (cursor === match) cursor = match.nextSibling;
        else old.insertBefore(match, cursor);
        morphNode(match, nextChild);
      } else if (cursor && !(cursor.nodeType === 1 && cursor.hasAttribute('data-morph-key'))) {
        const cur = cursor;
        cursor = cursor.nextSibling;
        morphNode(cur, nextChild);
      } else {
        old.insertBefore(nextChild, cursor);
      }
    }
    while (cursor) {
      const drop = cursor;
      cursor = cursor.nextSibling;
      drop.remove();
    }
    return;
  }
  const a = [...old.childNodes];
  for (let i = 0; i < b.length; i++) {
    if (i < a.length) morphNode(a[i], b[i]);
    else old.appendChild(b[i]);
  }
  for (let i = b.length; i < a.length; i++) a[i].remove();
}

function paintLineLifecycle(p, l) {
  if (!p || !l) return;
  if ((l.workflow || l.workflowRuns?.length || l.workflowChoosing || l.workflowNone || (l.stations || []).some(s => s.workflowPick || s.unsent)) && typeof WF !== 'undefined' && !WF.loaded && !WF.promise && typeof loadWorkflows === 'function') {
    void loadWorkflows().then(() => {
      const p2 = typeof project === 'function' ? project() : null;
      const l2 = p2 && typeof lineById === 'function' ? lineById(p2, S.route?.line) : null;
      if (p2 && l2 && l2.id === l.id) paintLineLifecycle(p2, l2);
    });
  }
  // The rows of a running Work give the words under its node, and a stopped Work's rows show what it had already done.
  const liveWork = l.workflow?.state === 'running' || (l.stations || []).some(s => isWork(s) && s.state === 'active' && !s.reviewing);
  const stoppedWork = (l.stations || []).some(s => isWork(s) && (s.state === 'error' || (s.state === 'off' && s.off !== 'discarded')));
  if ((liveWork || stoppedWork) && typeof activityOf === 'function' && typeof loadActivity === 'function') {
    const a = activityOf(p, l);
    if (!a.loaded) {
      void loadActivity(p, l).then(changed => {
        if (!changed) return;
        const p2 = typeof project === 'function' ? project() : null;
        const l2 = p2 && typeof lineById === 'function' ? lineById(p2, S.route?.line) : null;
        if (p2 && l2 && l2.id === l.id) paintLineLifecycle(p2, l2);
      }).catch(() => {});
    }
  }
  const m = lineStepsModel(p, l);
  syncResultPane(p, l, m);
  const life = LINE_LIFE.cache.get(lineLifecycleKey(p, l))?.data;
  if (m?.tasks?.length && lineTasksMode()) loadTaskDocs(p, l, m.tasks);
  const tasksEl = $('#lpTasks');
  const inTasks = Boolean(tasksEl && lineTasksMode());
  if (tasksEl) {
    tasksEl.hidden = !inTasks;
    if (inTasks) {
      for (const st of l.stations || []) {
        if (isWork(st) && st.state === 'active') LINE_LIFE.seenRunningRuns.add(`${l.id}:${st.id}`);
      }
      paintTasksFeed(tasksEl, tasksFeedHTML(p, l, m));
      fitAllRecallRows(tasksEl);
      observeRecallResize(tasksEl);
      if (LINE_LIFE.pendingScrollBottom) {
        LINE_LIFE.pendingScrollBottom = false;
        LINE_LIFE.pendingScrollLatest = false;
        showLineBottom($('#lpScroll'));
      } else if (LINE_LIFE.pendingScrollLatest) {
        LINE_LIFE.pendingScrollLatest = false;
        scrollToLatestTask({ smooth:true });
      }
    }
  }
  syncAskMap(p, l, inTasks ? (m?.tasks || []) : []);
  const briefEl = $('#lpBrief');
  if (briefEl) {
    syncBriefColumn(l);
    const html = lineBriefHTML(p, l, m, life);
    if (briefEl.dataset.h !== html) {
      const inner = briefEl.querySelector('.lb-inner');
      const top = inner ? inner.scrollTop : (briefEl.scrollTop || 0);
      briefEl.dataset.h = html;
      briefEl.innerHTML = html;
      if (!briefEl.hidden) window.CodeMapImpact?.mountImpact(briefEl.querySelector('.cmi-impact'), { projectId:p.id, view:'brief', line:l });
      const nextInner = briefEl.querySelector('.lb-inner');
      if (top) { if (nextInner) nextInner.scrollTop = top; else briefEl.scrollTop = top; }
      if (typeof linesTranslateTree === 'function' && typeof linesIsZh === 'function' && linesIsZh()) linesTranslateTree(briefEl);
    }
  }
  const host = $('#lpLifecycle');
  if (host) {
    // In Tasks view, Challengers and self-fixes live directly inside each Task card — hide the duplicate banner.
    const html = inTasks ? '' : relayHTML(l);
    host.hidden = !html;
    if (host.dataset.h !== html) {
      host.dataset.h = html;
      host.innerHTML = html;
      if (typeof linesTranslateTree === 'function' && typeof linesIsZh === 'function' && linesIsZh()) linesTranslateTree(host);
    }
  }
  if (LINE_LIFE.mode && LINE_LIFE.line === l.id) paintLifePanel(p, l);
}

// ---------- The panel beside the thread: Steps, Helper proof, Brief (used on narrow screens & drill-ins) ----------
function lifeRowHTML(l, i, withButtons = false) {
  const st = i.state, word = { ask:'Needs you', run:'Running', stopped:'Stopped', fix:i.fixN ? `${i.fixN} to fix` : 'To fix', unchecked:'Not checked', review:'To review', queued:'Queued', done:'Done' }[st] || '';
  const open = i.type === 'sub' ? `data-act="open-line" data-line="${esc(i.id)}"` : `data-act="line-work" data-line="${esc(l.id)}" data-step="${esc(i.type === 'unchecked' ? i.work : i.id)}"`;
  const readOnly = typeof HOSTED !== 'undefined' && HOSTED?.read;
  const extra = i.type === 'unchecked' && !readOnly
    ? `<button type="button" class="btn sm lpp-step-do" data-act="work-review" data-line="${esc(l.id)}" data-step="${esc(i.work)}">Check it</button>`
    : withButtons && i.state === 'ask' ? `<button type="button" class="btn sm primary lpp-step-do" ${open}>Answer</button>`
    : withButtons && i.state === 'stopped' ? `<button type="button" class="btn sm lpp-step-do" ${open}>Open</button>` : '';
  return `<li class="lpp-step-item is-${st}">
    <button type="button" class="lpp-step-open" ${open}>
      <span class="lpp-step-line"><b>${esc(i.label)}</b>${i.text ? `<span>${esc(i.text)}</span>` : ''}</span>
      <span class="lpp-step-why">${esc(i.why)}</span>
    </button>
    <span class="lpp-step-state is-${st}">${esc(word)}</span>${extra}
  </li>`;
}
function lifeStepsBody(p, l) {
  const m = lineStepsModel(p, l); if (!m) return '';
  const rows = [], next = nextForYou(p, l, m);
  const NEED_ORDER = ['ask', 'fix', 'unchecked', 'stopped'];
  const needs = m.items.filter(i => NEED_ORDER.includes(i.state)).sort((a, b) => NEED_ORDER.indexOf(a.state) - NEED_ORDER.indexOf(b.state));
  const review = l.stations.filter(needsReview).length;
  if (needs.length || review) {
    rows.push(`<section class="lpp-steps-sec is-next" data-sec="next"><h3>Next for you</h3><ul class="lpp-step-list">${needs.map(i => lifeRowHTML(l, i, true)).join('')}${review ? `<li class="lpp-step-item is-review"><button type="button" class="lpp-step-open" data-act="life-review-next"><span class="lpp-step-line"><b>${esc(stepCount(review, 'Run'))}</b><span>finished, not reviewed by you yet</span></span></button><button type="button" class="btn sm lpp-step-do" data-act="life-review-next">Review next</button></li>` : ''}</ul></section>`);
  } else if (next) rows.push(`<section class="lpp-steps-sec is-next" data-sec="next"><h3>Next for you</h3><p class="lpp-steps-none">${esc(next.verb)} · ${esc(next.sub)}</p></section>`);
  for (const st of m.steps) {
    if (!st.items.length) continue;
    rows.push(`<section class="lpp-steps-sec${LINE_LIFE.arg === st.id ? ' is-on' : ''}" data-sec="${st.id}"><h3>${STEP_IC[st.state]()}${esc(st.name)}<em>${esc(st.sub)}</em></h3><ul class="lpp-step-list">${st.items.map(i => lifeRowHTML(l, i)).join('')}</ul></section>`);
  }
  rows.push('<p class="lpp-steps-rule">Done means finished and reviewed by you.</p>');
  return `<div class="lpp-life-body lpp-steps">${rows.join('')}</div>`;
}
// What a Challenger found, as short lines, from its saved result.
function relayFindings(md) {
  const out = [];
  for (const raw of String(md || '').split('\n')) {
    const m = /^\s*(?:\d+[.)]|[-*•])\s+(.+)/.exec(raw); if (!m) continue;
    let t = m[1], bold = /\*\*(.+?)\*\*/.exec(t);
    t = bold ? bold[1] : t;
    t = t.replace(/\[(?:blocker|fix|note)\]\s*/i, '').replace(/`/g, '').replace(/\s+/g, ' ').trim().replace(/[:—–-]+$/, '').trim();
    if (t.length < 8 || /^(not checked|checked|files?|ran|read|wrote|edited|used)\b/i.test(t)) continue;
    out.push(stepPlain(t, 140));
    if (out.length >= 6) break;
  }
  return out;
}
const relayDoc = (p, s) => {
  if (!s?.detail) return '';
  if (s.fullOut) return String(s.fullOut);
  const doc = typeof docById === 'function' ? docById(s.detail, p) : null;
  if (doc && !(typeof workDocIsStale === 'function' && workDocIsStale(p, s, doc))) {
    const d = docResultText(doc);
    if (d) return d;
  }
  const fresh = typeof workDocCacheFresh === 'function' ? workDocCacheFresh(p, s) : LINE_LIFE.docs.has(`${p.id}:${s.detail}`);
  if (!fresh) return null;
  const d = LINE_LIFE.docs.get(`${p.id}:${s.detail}`);
  return d == null ? null : d;
};
function loadRelayDocs(p, l, r) {
  for (const s of [r.brief, r.fix].filter(Boolean)) {
    const k = `${p.id}:${s.detail}`;
    if (!s.detail || typeof loadDoc !== 'function') continue;
    const sig = typeof workDocSig === 'function' ? workDocSig(p, s) : '';
    const prevMeta = LINE_LIFE.docMeta?.get(k);
    if (typeof workDocCacheFresh === 'function' ? workDocCacheFresh(p, s) : LINE_LIFE.docs.has(k)) continue;
    const force = Boolean(prevMeta && prevMeta.sig !== sig);
    if (typeof setWorkDocCache === 'function') setWorkDocCache(p, s, null, { sig, pending:true });
    else LINE_LIFE.docs.set(k, null);
    (force ? loadDoc(p, s.detail, { force:true }) : loadDoc(p, s.detail)).then(doc => {
      const text = docResultText(doc);
      if (typeof setWorkDocCache === 'function') setWorkDocCache(p, s, text, { sig, mtime:doc?.mtime });
      else LINE_LIFE.docs.set(k, text);
      const cur = project(), line = cur && lineById(cur, l.id);
      if (line && LINE_LIFE.mode === 'proof' && LINE_LIFE.line === l.id) paintLifePanel(cur, line);
    }).catch(() => {
      if (typeof setWorkDocCache === 'function') setWorkDocCache(p, s, '', { sig, failed:true });
      else LINE_LIFE.docs.set(k, '');
    });
  }
}
function lifeProofBody(p, l, idx) {
  const relay = helperRelay(l), r = relay[idx] || relay[0];
  if (!r) return '<div class="lpp-life-body"><p class="lpp-steps-none">No Challenger has run on this Task yet.</p></div>';
  loadRelayDocs(p, l, r);
  const briefMd = relayDoc(p, r.brief), fixMd = relayDoc(p, r.fix);
  const found = briefMd ? relayFindings(briefMd) : [];
  const notCheckedList = [...extractNotCheckedEntries(fixMd || r.fix?.out || ''), ...extractNotCheckedEntries(briefMd || r.brief?.out || '')];
  const notChecked = notCheckedList.length ? [...new Set(notCheckedList)].join('; ') : '';
  const st = relayStatus(r), who = challengeNames({ names:r.names });
  const node = (cls, title, sub, attrs = '') => `<li class="lpp-flow-n ${cls}"><button type="button" class="lpp-flow-b" ${attrs}><b>${esc(title)}</b><span>${esc(sub)}</span></button></li>`;
  const work = s => s ? `data-act="line-work" data-line="${esc(l.id)}" data-step="${esc(s.id)}"` : 'disabled';
  const reviewedBoth = [r.brief, r.fix].filter(Boolean).every(s => !canReview(s) || s.reviewed);
  const flow = `<ol class="lpp-flow">
    ${node('is-made', r.target ? displayRunLabel(r.target) : 'Run', 'Made it', work(r.target))}
    ${node(r.clean ? 'is-done' : 'is-found', displayRunLabel(r.brief), r.brief.state === 'active' ? 'Checking' : r.clean ? 'Nothing to fix' : r.n ? `${r.n} to fix` : 'Found issues', work(r.brief))}
    ${r.clean ? '' : node(r.fix?.state === 'done' ? 'is-done' : 'is-open', r.fix ? displayRunLabel(r.fix) : 'Fix', r.fix ? (r.fix.state === 'done' ? 'Fixed' : 'Fixing') : 'Not fixed yet', work(r.fix))}
    <li class="lpp-flow-n ${reviewedBoth ? 'is-done' : 'is-you'}"><span class="lpp-flow-b is-static"><b>You</b><span>${reviewedBoth ? 'Reviewed' : 'Not reviewed'}</span></span></li>
  </ol>`;
  const pages = ((r.fix?.state === 'done' ? r.fix.outputs : r.target?.outputs) || []).filter(o => o && o.path && (o.kind === 'page' || STEP_PAGE_RE.test(o.path)) && fileEntry(p, o.path)).slice(0, 4);
  const acts = [], pagesHTML = [];
  if (pages.length) pagesHTML.push(`<div class="lpp-proof-pages">${pages.map(o => `<button type="button" class="lp-out" data-act="open-output" data-kind="${esc(o.kind || 'page')}" data-path="${esc(o.path)}" title="${esc(o.path)}"><span class="lp-out-ic">${ic(FILE_ICON(o.path), 16)}</span><strong>${esc(outputName(p, o))}</strong>${ic('right', 14)}</button>`).join('')}</div>`);
  const btns = [];
  if (r.fix) btns.push(`<button type="button" class="btn sm primary" ${work(r.fix)}>Open the fix · ${esc(displayRunLabel(r.fix))}</button>`);
  btns.push(`<button type="button" class="btn sm" ${work(r.brief)}>Open the check · ${esc(displayRunLabel(r.brief))}</button>`);
  if (!reviewedBoth && !(typeof HOSTED !== 'undefined' && HOSTED?.read)) btns.push(`<button type="button" class="btn sm" data-act="life-review-pair" data-line="${esc(l.id)}" data-steps="${esc([r.brief, r.fix].filter(s => s && canReview(s) && !s.reviewed).map(s => s.id).join(','))}">${ic('check', 13)}Mark ${r.fix ? 'both' : 'it'} reviewed</button>`);
  acts.push(`<div class="lpp-proof-btns">${btns.join('')}</div>`, ...pagesHTML);
  const chl = typeof CHL !== 'undefined' && Array.isArray(CHL.list) ? CHL.list.find(x => r.names.some(n => String(n).toLowerCase() === String(x.name).toLowerCase())) : null;
  return `<div class="lpp-life-body lpp-proof">
    <header class="lpp-proof-head"><h3>${esc(relayTitle(r))}</h3><span class="lp-relay-state ${st.cls}">${esc(st.text)}</span></header>
    ${r.skills.length ? `<p class="lpp-proof-guided">Guided by ${esc(r.skills.join(' · '))}</p>` : ''}
    ${flow}
    <section class="lpp-proof-sec"><h4>What ${esc(who)} found</h4>${found.length ? `<ol class="lpp-proof-found">${found.map(t => `<li>${esc(t)}${typeof paFindingActHTML === 'function' ? paFindingActHTML(l, r, t) : ''}</li>`).join('')}</ol>` : `<p>${esc(briefMd === null ? stepPlain(r.brief.out, 220) || 'Loading…' : stepPlain(r.brief.out, 220) || 'Nothing listed.')}</p>`}</section>
    ${notChecked ? `<section class="lpp-proof-sec is-honest"><h4>Not checked</h4><p>${esc(notChecked.replace(/[*_`]+/g, '').trim())}</p></section>` : ''}
    <section class="lpp-proof-sec is-acts"><h4>What you can do</h4>${acts.join('')}</section>
    ${chl ? `<div class="lpp-life-fb"><span>Was this catch helpful?</span><div class="lpp-life-fb-acts"><button type="button" class="btn sm" data-act="life-chl-fb" data-chl="${esc(chl.id)}" data-helpful="1">Helpful catch</button><button type="button" class="btn sm ghost-b" data-act="life-chl-fb" data-chl="${esc(chl.id)}" data-helpful="0">Not a problem</button></div></div>` : ''}
  </div>`;
}
function lifeBriefBody(p, l) {
  const m = lineStepsModel(p, l);
  const life = LINE_LIFE.cache.get(lineLifecycleKey(p, l))?.data;
  return `<div class="lpp-life-body lpp-brief-body">${lineBriefHTML(p, l, m, life, { inDrawer:true })}</div>`;
}
function lifePanelHTML(p, l) {
  const mode = LINE_LIFE.mode;
  if (mode === 'recall') return rcReaderHTML(p);
  const relay = helperRelay(l);
  const tab = (m, label, arg = '') => `<button type="button" class="lpp-life-tab${mode === m ? ' on' : ''}" data-act="life-open" data-mode="${m}" data-arg="${esc(arg)}" role="tab" aria-selected="${mode === m}">${label}</button>`;
  const tabs = `<div class="lpp-life-tabs" role="tablist">
    ${tab('brief', 'Brief')}
    ${tab('steps', 'Steps', mode === 'steps' ? LINE_LIFE.arg : '')}
    ${relay.length ? tab('proof', 'Helper proof', mode === 'proof' ? LINE_LIFE.arg : '0') : ''}
    <button type="button" class="icon-btn tiny lpp-life-close" data-act="life-close-panel" aria-label="Close panel">${ic('x', 16)}</button>
  </div>`;
  const body = mode === 'proof' ? lifeProofBody(p, l, Number(LINE_LIFE.arg) || 0) : mode === 'brief' ? lifeBriefBody(p, l) : lifeStepsBody(p, l);
  return `<div class="lpp-life-wrap">${tabs}${body}</div>`;
}
function paintLifePanel(p, l) {
  const panel = $('#lpPanel'); if (!panel || panel.hidden || !panel.querySelector('.lpp-life-wrap')) return;
  const isRecall = LINE_LIFE.mode === 'recall';
  panel.classList.toggle('is-recall-reader', isRecall);
  panel.classList.toggle('is-mem', isRecall && LINE_LIFE.recallReader?.kind === 'mem');
  panel.classList.toggle('is-doc', isRecall && LINE_LIFE.recallReader?.kind === 'doc');
  const html = lifePanelHTML(p, l);
  if (panel.dataset.lifeH === html) return;
  const body = panel.querySelector('.lpp-life-body'), top = body ? body.scrollTop : 0;
  panel.dataset.lifeH = html;
  panel.innerHTML = html;
  window.CodeMapImpact?.mountImpact(panel.querySelector('.cmi-impact'), { projectId:p.id, view:'brief', line:l });
  const nb = panel.querySelector('.lpp-life-body'); if (nb && top) nb.scrollTop = top;
  if (typeof linesTranslateTree === 'function' && typeof linesIsZh === 'function' && linesIsZh()) linesTranslateTree(panel);
}
// The panel stays until you close it or open a Work: the page refreshing never swaps a Work in over it (S.panelShut, no step in the route).
function openLifecyclePanel(mode, arg = '') {
  const p = project(), l = lineById(p, S.route?.line), page = $('#linePage'), panel = $('#lpPanel');
  if (!p || !l || !page || !panel) return;
  if (mode === 'brief') loadLineLifecycle(p, l);
  LINE_LIFE.mode = mode; LINE_LIFE.line = l.id; LINE_LIFE.arg = String(arg ?? '');
  S.lineSel = null; S.panelShut = l.id; S.panelPopped = false;
  if (S.route.step) { S.route = { view:'line', line:l.id }; if (typeof syncHash === 'function') syncHash(true); }
  $$('#lpThread .lp-work.on, #lpThread .lp-meeting.on, #lpThread .lp-orch-review.on, #lpTasks .lp-orch-review.on').forEach(el => { el.classList.remove('on'); el.setAttribute('aria-pressed', 'false'); });
  $$('#lpTasks .lt-run.is-selected').forEach(el => el.classList.remove('is-selected'));
  $$('#lpTasks .wf-step-row.is-panel-step').forEach(el => el.classList.remove('is-panel-step'));
  $$('#lpList .lps.sel').forEach(el => el.classList.remove('sel'));
  page.classList.add('has-panel');
  syncBriefColumn(l);
  panel.classList.remove('is-popped');
  markPoppedPanel(false);
  panel.hidden = false;
  panel.dataset.step = '';
  panel.dataset.h = '';
  panel.dataset.lifeH = '';
  panel.innerHTML = '<div class="lpp-life-wrap"></div>';
  paintLifePanel(p, l);
  paintLineLifecycle(p, l);
  if (mode === 'steps' && arg) {
    const sec = panel.querySelector(`.lpp-steps-sec[data-sec="${typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(arg) : arg}"]`), body = panel.querySelector('.lpp-life-body');
    if (sec && body) body.scrollTop = Math.max(0, sec.offsetTop - body.offsetTop - 8);
  }
}
const lifePanelOpen = l => Boolean(l && LINE_LIFE.mode && LINE_LIFE.line === l.id);
function closeLifePanelState() {
  LINE_LIFE.mode = '';
  LINE_LIFE.arg = '';
  LINE_LIFE.recallReader = null;
  if (typeof $ === 'function') $('#lpPanel')?.classList?.remove('is-recall-reader', 'is-mem', 'is-doc');
}
