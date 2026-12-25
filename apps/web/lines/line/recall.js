// What an agent remembered, and where it is from.
function rcCopy() {
  const zh = typeof linesIsZh === 'function' && linesIsZh();
  return zh ? {
    memLead:'记得你说过', added:'已记住', updated:'已更新', grpSaved:'新增记忆', grpUpdated:'更新的记忆', docLead:'读了', gone:'已移除',
    moreAria:n => `还有 ${n} 项，展开查看`,
    allAria:(hm, hd) => hm && hd ? `查看本次参考的 ${hm} 条记忆与 ${hd} 份文档` : hm ? `查看本次参考的 ${hm} 条记忆` : `查看本次参考的 ${hd} 份文档`,
    chevAria:'展开记忆与文档', chevAriaClose:'收起',
    grpMem:'你的记忆', grpDoc:'项目文档', viewMem:'在记忆中查看', openDoc:'打开文档',
    lineNo:n => `MEMORY.md 第\u00a0${n}\u00a0行`,
    goneWhy:'运行之后，这份文档被移动或删除了，所以打不开。若已改名，在 docs/ 中找新名字即可。',
    goneTitle:'文档已不在原处',
    local:'本地自动记录 · 0 额外 Token', rowAria:'本次运行的记忆与文档', close:'关闭',
    rdMemFoot:'MEMORY.md · 仅本机', rdDocFoot:'只读预览', openFull:'在文档页打开',
    loading:'正在读取…', memGoneNote:'这条记忆在运行后已被修改或移除，以下为当时记录的原文。',
    docLoadErr:'暂时无法读取这份文档。',
    delMem:'从记忆中删除', delMemTitle:'从 MEMORY.md 删除这条记忆？', delMemNote:'之后的运行不会再看到它。在文档页的 Raw Markdown 中可以恢复。', delMemDone:'已从记忆中删除', del:'删除',
  } : {
    memLead:'Recalled', added:'Remembered', updated:'Updated', grpSaved:'Remembered', grpUpdated:'Updated in memory', docLead:'Read', gone:'Removed',
    moreAria:n => `${n} more, show all`,
    allAria:(hm, hd) => hm && hd ? `Show ${hm} memory and ${hd} doc references` : hm ? `Show ${hm} memory ${hm === 1 ? 'reference' : 'references'}` : `Show ${hd} project ${hd === 1 ? 'doc' : 'docs'}`,
    chevAria:'Show memory and docs', chevAriaClose:'Hide',
    grpMem:'Recalled memories', grpDoc:'Project docs', viewMem:'View in memory', openDoc:'Open doc',
    lineNo:n => `MEMORY.md line\u00a0${n}`,
    goneWhy:'This doc was moved or deleted after the Run, so it can’t be opened. If it was renamed, look for the new name in docs/.',
    goneTitle:'Doc is no longer there',
    local:'Recorded locally · 0 extra tokens', rowAria:'Memory and docs for this Run', close:'Close',
    rdMemFoot:'MEMORY.md · this computer only', rdDocFoot:'Read-only preview', openFull:'Open in Docs',
    loading:'Loading…', memGoneNote:'This line was changed or removed from MEMORY.md after the Run. Saved snapshot:',
    docLoadErr:'Could not open this doc.',
    delMem:'Delete from memory', delMemTitle:'Delete this line from MEMORY.md?', delMemNote:'Agents stop seeing it. Recover in Raw Markdown on the Docs page brings it back.', delMemDone:'Deleted from memory', del:'Delete',
  };
}

function rcCleanWords(text, max) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (!s || s.length <= max) return s;
  const cjk = (s.match(/[\u3400-\u9fff]/g) || []).length > s.length * 0.35;
  if (cjk) {
    const limit = Math.max(6, Math.round(max * 0.55));
    if (s.length <= limit) return s;
    const cut = s.slice(0, limit).replace(/[，,、；;：:的与和及或]$/, '');
    return cut || s.slice(0, limit);
  }
  const words = s.split(' ');
  const out = [];
  let len = 0;
  for (const w of words) {
    const next = len ? len + 1 + w.length : w.length;
    if (next > max && out.length) break;
    out.push(w);
    len = next;
  }
  while (out.length > 2 && /^(?:and|or|the|a|an|to|of|in|on|at|for|with|from|by|as|that|which)$/i.test(out[out.length - 1])) out.pop();
  return out.join(' ').replace(/[,:;—–-]+$/, '').trim() || s.slice(0, max).trim();
}

// 0-token local phrase extraction from a MEMORY.md entry: never cuts a word mid-token.
function rcMemoryPhrases(rawText) {
  let body = String(rawText || '').replace(RC_ENDING_RE, '').replace(/^\s*[-*]\s+/, '').trim();
  body = body.replace(/^Owner:\s*/i, '').trim();
  // 1. Prefer the owner's own quoted words if concise and meaningful.
  const quoted = body.match(/["“「]([^"”」]{6,56})["”」]/);
  let base = '';
  if (quoted && quoted[1].trim().length >= 6) {
    base = quoted[1].trim();
  } else {
    let stripped = body.replace(/\s*\([^)]{10,}\)/g, '').replace(/[.。;；:：]+$/, '').trim();
    const parts = stripped.split(/\s*(?:—|–|;|；)\s*/).filter(Boolean);
    base = parts[0] || stripped;
    // Drop leading subordinate clause ("when ..., <main>" / "if ..., <main>" / "before ..., <main>").
    const sub = base.match(/^(?:when|if|before|after|while)\s+[^,]{6,80},\s*(.+)$/i);
    if (sub && sub[1].trim().length >= 12) base = sub[1].trim();
    base = base
      .replace(/^(?:the\s+replacement|PenEcho\s+design\s+system|PenEcho(?:'s)?)\s+/i, '')
      .replace(/[.。,:;—–-]+$/, '')
      .trim() || stripped;
  }
  const longBase = base.length > 40 && base.indexOf(' and ') >= 14 && base.indexOf(' and ') <= 42
    ? base.slice(0, base.indexOf(' and ')).trim()
    : base;
  const long = rcCleanWords(longBase, 40);
  const tailClause = base.match(/\band\s+(.{10,28})$/i);
  const shortBase = tailClause && tailClause[1].length < long.length ? tailClause[1].trim() : long;
  const short = rcCleanWords(shortBase, 24);
  const tiny = rcCleanWords(short, 16);
  return { long:long || body.slice(0, 32), short:short || long, tiny:tiny || short };
}

function rcTitleFromPath(docPath) {
  const stem = String(docPath || '').split('/').pop().replace(/\.md$/i, '');
  return stem.replace(/[-_]+/g, ' ').replace(/\b[a-z]/g, c => c.toUpperCase()).trim() || docPath;
}

function rcDocTitles(rawTitle, docPath) {
  const base = String(rawTitle || '').trim() || rcTitleFromPath(docPath);
  const clean = base.replace(/\s*\([^)]{4,28}\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  const mainPart = clean.split(/\s*(?:—|–|\s-\s|:\s)\s*/)[0].trim() || clean;
  const long = rcCleanWords(mainPart, 46);
  const noBrand = mainPart.replace(/^PenEcho\s+(?:for\s+)?/i, '').trim() || mainPart;
  const short = rcCleanWords(noBrand.length < long.length ? noBrand : mainPart, 28);
  const tiny = rcCleanWords(short.replace(/\b(?:Guide|Specification|Requirements|Architecture)\b/gi, '').replace(/\s+/g, ' ').trim() || short, 18);
  return { title:base, long:long || base, short:short || long, tiny:tiny || short };
}

function rcDocIsGone(p, l, docPath, explicitGone) {
  if (explicitGone === true) return true;
  const missKey = `${p?.id || ''}:${docPath}`;
  // Light state lists the files of open Lines only; openLines holds Line ids (PE-2203), older states the slug.
  const canTrustFiles = Boolean(p && Array.isArray(p.files) && !p.provisional) && (!p.partial
    || (typeof listsFiles === 'function' && listsFiles(p))
    || (Array.isArray(p.openLines) && ((Boolean(l?.id) && p.openLines.includes(l.id)) || (Boolean(l?.slug) && p.openLines.includes(l.slug)))));
  const marked = LINE_LIFE.missingDocs.has(missKey);
  if (!canTrustFiles) return marked;
  const exists = p.files.some(f => f?.path === docPath);
  // A 404 seen against this same state wins; a newer file list that has the doc again clears it.
  if (exists && marked && LINE_LIFE.missingDocs.get(missKey) === (p.rev ?? '')) return true;
  if (exists) LINE_LIFE.missingDocs.delete(missKey);
  return !exists;
}

function rcItemsForRun(p, l, run, composedParts = null) {
  const runs = [];
  const seenRun = new Set();
  const addRun = r => {
    const st = r?.s || r;
    if (!st || !st.id || seenRun.has(st.id)) return;
    seenRun.add(st.id);
    runs.push(st);
  };
  addRun(run);
  if (Array.isArray(composedParts)) for (const part of composedParts) addRun(part?.run);

  const mems = [], seenMem = new Set();
  const docs = [], seenDoc = new Set();
  const docsInfo = typeof S === 'object' && S?.docsInfo?.[p?.id]?.docs;
  const infoTitleByPath = new Map(Array.isArray(docsInfo) ? docsInfo.map(d => [d.path, d.title]) : []);

  for (const st of runs) {
    const saved = Array.isArray(st.memorySaved) ? st.memorySaved : [];
    const used = Array.isArray(st.memoryUsed) ? st.memoryUsed : [];
    for (const m of [...saved, ...used]) {
      const text = String(m?.text || '').trim();
      if (!text) continue;
      const key = String(m.key || text.toLowerCase());
      const action = saved.includes(m) ? (m.action === 'updated' ? 'updated' : 'added') : '';
      const itemKey = `${action || 'mem'}:${key}`;
      if (seenMem.has(itemKey)) continue;
      seenMem.add(itemKey);
      const endMatch = text.match(RC_ENDING_RE);
      const id = String(m.id || endMatch?.[1] || '').trim();
      const date = String(m.date || endMatch?.[2] || '').trim();
      const line = Number.isInteger(Number(m.line)) && Number(m.line) > 0 ? Number(m.line) : 0;
      const phrases = rcMemoryPhrases(text);
      const gone = LINE_LIFE.forgotMems.has(`${p?.id || ''}\u0001${text}`);
      mems.push({ kind:'mem', action, key:itemKey, memKey:key, id, date, line, section:m.section || '', tag:m.tag || '', text, gone, ...phrases });
    }
    const records = Array.isArray(st.docReads) && st.docReads.length
      ? st.docReads
      : (Array.isArray(st.docsRead) ? st.docsRead.filter(rel => RC_DOC_PATH_RE.test(rel)).map(rel => ({ path:rel, title:infoTitleByPath.get(rel) || '' })) : []);
    for (const d of records) {
      const rel = String(d?.path || '').trim();
      if (!rel || !RC_DOC_PATH_RE.test(rel) || seenDoc.has(rel)) continue;
      seenDoc.add(rel);
      const titles = rcDocTitles(d.title || infoTitleByPath.get(rel) || '', rel);
      const gone = rcDocIsGone(p, l, rel, d.gone);
      docs.push({ kind:'doc', key:`doc:${rel}`, path:rel, gone, ...titles });
    }
  }
  docs.sort((a, b) => (a.gone ? 1 : 0) - (b.gone ? 1 : 0));
  return mems.filter(m => m.action).concat(mems.filter(m => !m.action), docs);
}

const rcKeepDates = html => String(html || '').replace(/\d{4}-\d{2}-\d{2}/g, '<span class="nw">$&</span>');

function rcSegHTML(rcKey, sheetId, it, size, open, L) {
  const keyAttr = esc(it.key), rk = esc(rcKey), sid = esc(sheetId);
  if (it.kind === 'mem') {
    const txt = size === 'long' ? it.long : size === 'short' ? it.short : it.tiny;
    return `<button type="button" class="rc-seg mem${it.gone ? ' is-gone' : ''}" data-act="rc-seg" data-rc="${rk}" data-key="${keyAttr}" aria-expanded="${open}" aria-controls="${sid}">${RC_IC_ECHO}<span class="lead" data-no-i18n>${esc(it.action ? L[it.action] : L.memLead)}</span><span class="q" data-no-i18n>“${esc(txt)}”</span>${it.gone ? `<span class="rc-gone" data-no-i18n>${esc(L.gone)}</span>` : ''}</button>`;
  }
  const txt = size === 'long' ? it.long : size === 'short' ? it.short : it.tiny;
  return `<button type="button" class="rc-seg doc${it.gone ? ' is-gone' : ''}" data-act="rc-seg" data-rc="${rk}" data-key="${keyAttr}" aria-expanded="${open}" aria-controls="${sid}">${RC_IC_DOC}<span class="lead" data-no-i18n>${esc(L.docLead)}</span><span class="q" data-no-i18n>${esc(txt)}</span>${it.gone ? `<span class="rc-gone" data-no-i18n>${esc(L.gone)}</span>` : ''}</button>`;
}

function rcMoreHTML(rcKey, sheetId, all, shown, rest, open, L) {
  const hm = all.filter(i => i.kind === 'mem' && !shown.includes(i)).length;
  const hd = all.filter(i => i.kind === 'doc' && !shown.includes(i)).length;
  const aria = shown.length === 0 ? L.allAria(hm, hd) : L.moreAria(rest);
  return `<button type="button" class="rc-more" data-act="rc-toggle" data-rc="${esc(rcKey)}" aria-expanded="${open}" aria-controls="${esc(sheetId)}" aria-label="${esc(aria)}">`
    + (hm ? `<i class="m">${RC_IC_ECHO}${hm}</i>` : '')
    + (hd ? `<i class="d">${RC_IC_DOC}${hd}</i>` : '')
    + '</button>';
}

function rcRowInnerHTML(rcKey, sheetId, all, list, size, open, L, chev = true) {
  const rest = all.length - list.length;
  return list.map(it => rcSegHTML(rcKey, sheetId, it, size, open, L)).join('')
    + (rest > 0 ? rcMoreHTML(rcKey, sheetId, all, list, rest, open, L) : '')
    + (chev === false && rest > 0 ? '' : `<button type="button" class="rc-chev" data-act="rc-toggle" data-rc="${esc(rcKey)}" aria-expanded="${open}" aria-controls="${esc(sheetId)}" aria-label="${esc(open ? L.chevAriaClose : L.chevAria)}">${RC_IC_CHEV}</button>`);
}

function rcSheetHTML(rcKey, sheetId, all, L) {
  const docs = all.filter(i => i.kind === 'doc');
  let h = `<div class="rc-sheet" id="${esc(sheetId)}">`;
  for (const [action, heading] of [['added', L.grpSaved], ['updated', L.grpUpdated], ['', L.grpMem]]) {
    const mems = all.filter(i => i.kind === 'mem' && i.action === action);
    if (!mems.length) continue;
    h += `<div class="rc-grp mem"><div class="rc-gh">${RC_IC_ECHO}<span data-no-i18n>${esc(heading)}</span><span class="n">${mems.length}</span></div>`;
    h += mems.map(m => {
      const cleanTx = m.text.replace(RC_ENDING_RE, '').trim();
      const metaLeft = [m.id, m.date].filter(Boolean).join(' · ');
      const metaLine = m.line ? `<span data-no-i18n>${esc(L.lineNo(m.line))}</span>` : '';
      const del = m.gone ? '' : `<button type="button" class="rc-del" data-act="rc-forget-mem" data-rc="${esc(rcKey)}" data-key="${esc(m.key)}" aria-label="${esc(L.delMem)}" title="${esc(L.delMem)}">${RC_IC_TRASH}</button>`;
      return `<div class="rc-it${m.gone ? ' is-gone' : ''}" data-key="${esc(m.key)}"><p class="rc-tx" data-no-i18n>${rcKeepDates(esc(cleanTx))}${m.gone ? ` <span class="rc-gone">${esc(L.gone)}</span>` : ''}</p>${metaLeft || metaLine ? `<p class="rc-meta">${metaLeft ? `<span class="mono" data-no-i18n>${esc(metaLeft)}</span>` : ''}${metaLine}</p>` : ''}<span class="rc-acts"><button type="button" class="rc-act" data-act="rc-open-mem" data-rc="${esc(rcKey)}" data-key="${esc(m.key)}" data-no-i18n>${esc(L.viewMem)}</button>${del}</span></div>`;
    }).join('');
    h += '</div>';
  }
  if (docs.length) {
    h += `<div class="rc-grp doc"><div class="rc-gh">${RC_IC_DOC}<span data-no-i18n>${esc(L.grpDoc)}</span><span class="n">${docs.length}</span></div>`;
    h += docs.map(d => d.gone
      ? `<div class="rc-it is-gone" data-key="${esc(d.key)}"><p class="rc-tx" data-no-i18n>${esc(d.title)} <span class="rc-gone">${esc(L.gone)}</span></p><p class="rc-meta"><span class="mono" data-no-i18n>${esc(d.path)}</span></p><p class="rc-why" data-no-i18n>${esc(L.goneWhy)}</p><button type="button" class="rc-act" aria-disabled="true" title="${esc(L.goneTitle)}" data-no-i18n>${esc(L.openDoc)}</button></div>`
      : `<div class="rc-it" data-key="${esc(d.key)}"><p class="rc-tx" data-no-i18n>${esc(d.title)}</p><p class="rc-meta"><span class="mono" data-no-i18n>${esc(d.path)}</span></p><button type="button" class="rc-act" data-act="rc-open-doc" data-rc="${esc(rcKey)}" data-key="${esc(d.key)}" data-doc="${esc(d.path)}" data-no-i18n>${esc(L.openDoc)}</button></div>`).join('');
    h += '</div>';
  }
  h += `<div class="rc-foot" data-no-i18n>${RC_IC_LOCAL}<span>${esc(L.local)}</span></div></div>`;
  return h;
}

function lnRecallHTML(p, l, t, run, composedParts = null) {
  const s = run?.s;
  if (!s) return '';
  const rcKey = `${l.id}:${s.id}`;
  if (s.state === 'active') {
    return `<section class="rc is-wait" data-rc-key="${esc(rcKey)}" aria-hidden="true"><div class="rc-wait">${RC_IC_ECHO}<b style="width:150px"></b><b style="width:110px"></b></div></section>`;
  }
  if (s.state !== 'done') return '';
  const all = rcItemsForRun(p, l, run, composedParts);
  if (!all.length) {
    LINE_LIFE.recallItems.delete(rcKey);
    return '';
  }
  LINE_LIFE.recallItems.set(rcKey, { lineId:l.id, stepId:s.id, items:all });
  if (LINE_LIFE.seenRunningRuns.has(rcKey)) {
    LINE_LIFE.seenRunningRuns.delete(rcKey);
    LINE_LIFE.settlingRecall.add(rcKey);
    setTimeout(() => {
      LINE_LIFE.settlingRecall.delete(rcKey);
      const node = typeof document !== 'undefined' ? document.querySelector(`.rc[data-rc-key="${typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(rcKey) : rcKey}"]`) : null;
      node?.classList?.remove('is-settle');
    }, 1300);
  }
  const L = rcCopy();
  const open = LINE_LIFE.recallOpen.has(rcKey);
  const settle = LINE_LIFE.settlingRecall.has(rcKey);
  const sheetId = `rcSheet-${String(s.id).replace(/[^A-Za-z0-9_-]/g, '_')}`;
  const firstMem = all.find(i => i.kind === 'mem'), firstDoc = all.find(i => i.kind === 'doc');
  const pair = all[1]?.action ? all.slice(0, 2) : [firstMem, firstDoc].filter(Boolean);
  const initialList = all.length <= 2 ? all : pair;
  const rowInner = rcRowInnerHTML(rcKey, sheetId, all, initialList, 'long', open, L, true);
  // What the section is drawn from: a feed repaint with the same source keeps the fitted row as it stands (morphNode).
  const src = rcSourceSig([open ? 1 : 0, settle ? 1 : 0, L.memLead, ...all.map(i => [i.key, i.gone ? 1 : 0, i.text || i.title || '', i.id || '', i.date || '', i.line || ''].join('\u0001'))].join('\u0002'));
  return `<section class="rc${open ? ' is-open' : ''}${settle ? ' is-settle' : ''}" data-rc-key="${esc(rcKey)}" data-rc-src="${src}" data-line="${esc(l.id)}" data-step="${esc(s.id)}" aria-label="${esc(L.rowAria)}"><div class="rc-row">${rowInner}</div><div class="rc-fold"><div>${rcSheetHTML(rcKey, sheetId, all, L)}</div></div></section>`;
}

function rcSourceSig(text) {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return `${text.length.toString(36)}-${(h >>> 0).toString(36)}`;
}

const RC_FITTED = '.rc[data-rc-key]:not(.is-wait)';
// What a strip shows, from everything in full words down to its arrow alone.
function recallFit(rcEl, row, width, L, lang) {
  const rcKey = rcEl.dataset.rcKey || '', all = LINE_LIFE.recallItems.get(rcKey)?.items;
  if (!all?.length) return null;
  const open = LINE_LIFE.recallOpen.has(rcKey);
  const sig = [rcKey, width, open ? 1 : 0, lang, all.map(i => `${i.key}${i.gone ? '!' : ''}`).join('|')].join('\n');
  // Background refreshes repaint with the same items: keep the fitted row (and focus inside it) as is.
  if (row.dataset.fitSig === sig && row.firstElementChild) return null;
  const sheetId = rcEl.querySelector('.rc-sheet')?.id || `rcSheet-${rcKey.replace(/[^A-Za-z0-9_-]/g, '_')}`;
  const firstMem = all.find(i => i.kind === 'mem'), firstDoc = all.find(i => i.kind === 'doc');
  const pair = all[1]?.action ? all.slice(0, 2) : [firstMem, firstDoc].filter(Boolean);
  const levels = [
    { list:all, size:'long', lead:'on' },
    { list:all, size:'short', lead:'on' },
    { list:pair, size:'long', lead:'on' },
    { list:pair, size:'short', lead:'on' },
    { list:pair, size:'tiny', lead:'on' },
    { list:pair, size:'tiny', lead:'off' },
    { list:[all[0]], size:'short', lead:'on' },
    { list:[all[0]], size:'short', lead:'on', chev:false },
    { list:[all[0]], size:'tiny', lead:'on', chev:false },
    { list:[all[0]], size:'tiny', lead:'none', chev:false },
    { list:[], size:'tiny', lead:'none', chev:true },
    { list:[], size:'tiny', lead:'none', chev:false },
  ];
  const draw = lv => {
    rcEl.dataset.lead = lv.lead;
    row.innerHTML = rcRowInnerHTML(rcKey, sheetId, all, lv.list, lv.size, open, L, lv.chev !== false);
  };
  return { row, sig, levels, draw };
}
// All strips take their next size together and are measured once: a long Task is laid out once for each size, not once for each strip.
function fitRecallRows(els) {
  const sized = [...els].filter(Boolean).map(rcEl => { const row = rcEl.querySelector('.rc-row'); return { rcEl, row, width:row?.clientWidth || 0 }; }).filter(x => x.width);
  if (!sized.length) return;
  const L = rcCopy(), lang = typeof linesIsZh === 'function' && linesIsZh() ? 'zh' : 'en';
  let left = sized.map(x => recallFit(x.rcEl, x.row, x.width, L, lang)).filter(Boolean);
  for (const fit of left) fit.row.dataset.fitSig = fit.sig;
  for (let i = 0; left.length; i++) {
    for (const fit of left) fit.draw(fit.levels[i]);
    left = left.filter(fit => i + 1 < fit.levels.length && fit.row.scrollWidth > fit.row.clientWidth + 1);
  }
}
function fitRecallRow(rcEl) { fitRecallRows([rcEl]); }

function fitAllRecallRows(root = typeof document !== 'undefined' ? document : null) {
  if (!root?.querySelectorAll) return;
  fitRecallRows([...root.querySelectorAll(RC_FITTED)].filter(rcEl => !isLater(rcEl)));
}

let rcResizeObs = null, rcObservedHost = null, rcObservedW = 0;
function observeRecallResize(host) {
  if (!host || typeof ResizeObserver !== 'function') return;
  if (rcObservedHost === host && rcResizeObs) return;
  if (rcResizeObs) { try { rcResizeObs.disconnect(); } catch {} rcResizeObs = null; }
  rcObservedHost = host;
  rcObservedW = 0;
  rcResizeObs = new ResizeObserver(entries => {
    const w = Math.round(entries[0]?.contentRect?.width || 0);
    if (w && w !== rcObservedW) {
      rcObservedW = w;
      fitAllRecallRows(host);
    }
  });
  rcResizeObs.observe(host);
}

function rcFindMemoryLineIndex(rawLines, entry) {
  const exact = s => String(s || '').replace(/^\s*[-*]\s+/, '').replace(/\s+/g, ' ').trim();
  const body = s => exact(s).replace(RC_ENDING_RE, '').trim();
  const targetExact = exact(entry?.text);
  const targetBody = body(entry?.text);
  if (!targetBody) return -1;
  const isBullet = line => /^\s*[-*]\s+/.test(String(line || ''));
  const expectedIdx = Number(entry?.line) > 0 ? Number(entry.line) - 1 : -1;
  if (expectedIdx >= 0 && expectedIdx < rawLines.length && isBullet(rawLines[expectedIdx]) && exact(rawLines[expectedIdx]) === targetExact) {
    return expectedIdx;
  }
  const exactIdx = rawLines.findIndex(line => isBullet(line) && exact(line) === targetExact);
  if (exactIdx >= 0) return exactIdx;
  if (expectedIdx >= 0 && expectedIdx < rawLines.length && isBullet(rawLines[expectedIdx]) && body(rawLines[expectedIdx]) === targetBody) {
    return expectedIdx;
  }
  return rawLines.findIndex(line => isBullet(line) && body(line) === targetBody);
}

function rcReaderHTML(p) {
  const rd = LINE_LIFE.recallReader;
  const L = rcCopy();
  if (!rd) return '';
  const isMem = rd.kind === 'mem';
  const icon = isMem ? RC_IC_ECHO : RC_IC_DOC;
  const title = isMem ? 'MEMORY.md' : (rd.title || rcTitleFromPath(rd.path));
  const subParts = isMem ? [rd.id, rd.date, rd.resolvedLine || rd.line ? L.lineNo(rd.resolvedLine || rd.line) : ''].filter(Boolean) : [rd.path];
  let body = '';
  if (rd.loading) {
    body = `<p class="rc-rd-note" data-no-i18n>${esc(L.loading)}</p>`;
  } else if (rd.error) {
    body = `<p class="rc-rd-note" data-no-i18n>${esc(rd.error)}</p>`;
  } else if (isMem) {
    const rawLines = String(rd.md || '').replace(/\r\n/g, '\n').split('\n');
    const hitIdx = rcFindMemoryLineIndex(rawLines, rd);
    const rows = [];
    if (hitIdx < 0) {
      rows.push(`<p class="rc-rd-note" data-no-i18n>${esc(L.memGoneNote)}</p><div class="rd-ln is-hit"><span class="mono">${rd.line || '—'}</span><span data-no-i18n>${rcKeepDates(esc(`- ${rd.text}`))}</span></div>`);
    } else {
      const start = Math.max(0, hitIdx - 4);
      const end = Math.min(rawLines.length - 1, hitIdx + 4);
      for (let i = start; i <= end; i++) {
        const text = rawLines[i];
        if (!text && i !== hitIdx) continue;
        rows.push(`<div class="rd-ln${i === hitIdx ? ' is-hit' : ''}" data-line-no="${i + 1}"><span class="mono">${i + 1}</span><span data-no-i18n>${rcKeepDates(esc(text))}</span></div>`);
      }
    }
    body = rows.join('');
  } else {
    body = typeof renderMd === 'function'
      ? `<div class="rc-rd-md" data-no-i18n>${renderMd(rd.md || '', p, { compact:true, doc:{ path:rd.path, md:rd.md || '' } })}</div>`
      : `<pre class="rc-rd-pre" data-no-i18n>${esc(rd.md || '')}</pre>`;
  }
  const footText = isMem ? L.rdMemFoot : L.rdDocFoot;
  const openFullBtn = `<button type="button" class="rc-rd-open" data-act="open-docs-doc" data-doc="${esc(isMem ? 'MEMORY.md' : rd.path)}" data-no-i18n>${esc(L.openFull)}</button>`;
  return `<div class="lpp-life-wrap rc-rd-wrap ${isMem ? 'mem' : 'doc'}">
    <div class="rc-rd-h">
      <span class="rc-rd-k">${icon}</span>
      <div class="rc-rd-t"><b data-no-i18n>${esc(title)}</b><span class="mono" data-no-i18n>${esc(subParts.join(' · '))}</span></div>
      <button type="button" class="rc-rd-x" data-act="rc-close-reader" aria-label="${esc(L.close)}" title="${esc(L.close)}">${RC_IC_X}</button>
    </div>
    <div class="rc-rd-b lpp-life-body">${body}</div>
    <div class="rc-rd-f"><span data-no-i18n>${esc(footText)}</span>${!rd.error && !rd.memMissing ? openFullBtn : ''}</div>
  </div>`;
}

async function openRecallReader(kind, rcKey, itemKey, fromEl) {
  const p = project(), l = lineById(p, S.route?.line);
  if (!p || !l) return;
  const rec = LINE_LIFE.recallItems.get(rcKey);
  const item = rec?.items?.find(i => i.key === itemKey);
  if (!item || (item.gone && kind !== 'mem')) return;
  LINE_LIFE.recallReaderFrom = fromEl || null;
  LINE_LIFE.recallReader = {
    kind,
    rcKey,
    itemKey,
    id:item.id || '',
    date:item.date || '',
    line:item.line || 0,
    resolvedLine:item.line || 0,
    text:item.text || '',
    path:kind === 'mem' ? 'MEMORY.md' : item.path,
    title:kind === 'mem' ? 'MEMORY.md' : item.title,
    md:'',
    loading:true,
    error:'',
  };
  openLifecyclePanel('recall', itemKey);
  const targetPath = kind === 'mem' ? 'MEMORY.md' : item.path;
  try {
    const doc = typeof loadDoc === 'function' ? await loadDoc(p, targetPath) : null;
    if (!LINE_LIFE.recallReader || LINE_LIFE.recallReader.itemKey !== itemKey || LINE_LIFE.mode !== 'recall') return;
    const md = String(doc?.md ?? '');
    LINE_LIFE.recallReader.md = md;
    LINE_LIFE.recallReader.loading = false;
    if (kind === 'mem') {
      const idx = rcFindMemoryLineIndex(md.replace(/\r\n/g, '\n').split('\n'), LINE_LIFE.recallReader);
      if (idx >= 0) LINE_LIFE.recallReader.resolvedLine = idx + 1;
    }
    paintLifePanel(p, l);
    const panel = $('#lpPanel');
    const hit = panel?.querySelector('.rd-ln.is-hit');
    if (hit && typeof hit.scrollIntoView === 'function') hit.scrollIntoView({ block:'center' });
    panel?.querySelector('.rc-rd-x')?.focus?.({ preventScroll:true });
  } catch (err) {
    if (!LINE_LIFE.recallReader || LINE_LIFE.recallReader.itemKey !== itemKey || LINE_LIFE.mode !== 'recall') return;
    const L = rcCopy();
    const notFound = err?.code === 'NOT_FOUND' || err?.status === 404;
    if (notFound && kind === 'doc') {
      LINE_LIFE.missingDocs.set(`${p.id}:${targetPath}`, p.rev ?? '');
      paintLineLifecycle(p, l);
    }
    LINE_LIFE.recallReader.loading = false;
    if (notFound && kind === 'mem') {
      // MEMORY.md itself is gone: show the words saved with the Run instead of an error.
      LINE_LIFE.recallReader.md = '';
      LINE_LIFE.recallReader.memMissing = true;
      LINE_LIFE.recallReader.error = '';
    } else {
      LINE_LIFE.recallReader.error = notFound && kind === 'doc' ? L.goneWhy : (err?.message || L.docLoadErr);
    }
    paintLifePanel(p, l);
  }
}

function closeRecallReader({ restoreFocus = true } = {}) {
  if (LINE_LIFE.mode !== 'recall' && !LINE_LIFE.recallReader) return false;
  const from = LINE_LIFE.recallReaderFrom;
  LINE_LIFE.recallReader = null;
  LINE_LIFE.recallReaderFrom = null;
  if (typeof ACT['life-close-panel'] === 'function') ACT['life-close-panel']();
  if (restoreFocus && from && from.isConnected) from.focus?.({ preventScroll:true });
  return true;
}

function rcFocusInitiator(rcKey, pref = null) {
  if (!rcKey || typeof document === 'undefined') return;
  const escAttr = v => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(v) : String(v).replace(/["\\]/g, '\\$&'));
  const host = document.querySelector(`.rc[data-rc-key="${escAttr(rcKey)}"]`);
  if (!host) return;
  const wanted = pref || LINE_LIFE.recallOpenFrom.get(rcKey);
  let target = null;
  if (wanted?.kind === 'seg' && wanted.itemKey) target = host.querySelector(`.rc-seg[data-key="${escAttr(wanted.itemKey)}"]`);
  else if (wanted?.kind === 'more') target = host.querySelector('.rc-more');
  else if (wanted?.kind === 'chev') target = host.querySelector('.rc-chev');
  target ||= host.querySelector('.rc-more, .rc-chev, .rc-seg');
  target?.focus?.({ preventScroll:true });
}

function handleRecallEscape() {
  if (closeRecallReader({ restoreFocus:true })) return true;
  const p = typeof project === 'function' ? project() : null;
  const l = p && typeof lineById === 'function' ? lineById(p, S.route?.line) : null;
  if (!l) return false;
  const mine = [...LINE_LIFE.recallOpen].filter(k => k.startsWith(`${l.id}:`));
  if (!mine.length) return false;
  const lastKey = mine.at(-1);
  const pref = lastKey ? LINE_LIFE.recallOpenFrom.get(lastKey) || null : null;
  for (const k of mine) {
    LINE_LIFE.recallOpen.delete(k);
    LINE_LIFE.recallLastSeg.delete(k);
    LINE_LIFE.recallOpenFrom.delete(k);
  }
  paintLineLifecycle(p, l);
  rcFocusInitiator(lastKey, pref);
  return true;
}

ACT['rc-seg'] = el => {
  const rcKey = el?.dataset?.rc, itemKey = el?.dataset?.key;
  if (!rcKey) return;
  const wasOpen = LINE_LIFE.recallOpen.has(rcKey);
  if (wasOpen && LINE_LIFE.recallLastSeg.get(rcKey) === itemKey) {
    LINE_LIFE.recallOpen.delete(rcKey);
    LINE_LIFE.recallLastSeg.delete(rcKey);
    LINE_LIFE.recallOpenFrom.delete(rcKey);
  } else {
    LINE_LIFE.recallOpen.add(rcKey);
    LINE_LIFE.recallLastSeg.set(rcKey, itemKey);
    LINE_LIFE.recallOpenFrom.set(rcKey, { kind:'seg', itemKey });
  }
  const p = project(), l = lineById(p, S.route?.line);
  if (p && l) paintLineLifecycle(p, l);
  if (!LINE_LIFE.recallOpen.has(rcKey) && !el?.isConnected) {
    rcFocusInitiator(rcKey, { kind:'seg', itemKey });
    return;
  }
  if (LINE_LIFE.recallOpen.has(rcKey) && itemKey && typeof document !== 'undefined') {
    const escAttr = v => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(v) : v);
    const it = document.querySelector(`.rc[data-rc-key="${escAttr(rcKey)}"] .rc-it[data-key="${escAttr(itemKey)}"]`);
    if (it) {
      it.classList.add('is-flash');
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(() => it.classList.remove('is-flash')));
      else it.classList.remove('is-flash');
      const act = it.querySelector('.rc-act:not([aria-disabled="true"])');
      if (act) setTimeout(() => { act.focus?.({ preventScroll:true }); }, 20);
      if (typeof it.scrollIntoView === 'function') it.scrollIntoView({ block:'nearest' });
    }
  }
};

ACT['rc-toggle'] = el => {
  const rcKey = el?.dataset?.rc;
  if (!rcKey) return;
  const kind = el?.classList?.contains('rc-more') ? 'more' : 'chev';
  if (LINE_LIFE.recallOpen.has(rcKey)) {
    LINE_LIFE.recallOpen.delete(rcKey);
    LINE_LIFE.recallLastSeg.delete(rcKey);
    LINE_LIFE.recallOpenFrom.delete(rcKey);
  } else {
    LINE_LIFE.recallOpen.add(rcKey);
    LINE_LIFE.recallOpenFrom.set(rcKey, { kind });
  }
  const p = project(), l = lineById(p, S.route?.line);
  if (p && l) paintLineLifecycle(p, l);
  if (typeof document !== 'undefined' && !el?.isConnected) {
    rcFocusInitiator(rcKey, { kind });
  }
};

ACT['rc-open-mem'] = el => openRecallReader('mem', el?.dataset?.rc || '', el?.dataset?.key || '', el);
ACT['rc-open-doc'] = el => openRecallReader('doc', el?.dataset?.rc || '', el?.dataset?.key || '', el);

// A recalled memory line can be deleted right here, through the same change the Docs page makes. Project docs are not:
// they are deleted only on the Docs page.
async function forgetRecalledMemory(p, item) {
  const mark = () => LINE_LIFE.forgotMems.add(`${p.id}\u0001${item.text}`);
  try {
    await api(`${pathFor(p.id)}/docs/forget`, { method:'POST', body:{ text:item.text } });
  } catch (error) {
    // Already gone from MEMORY.md (deleted elsewhere since the Run): show it as removed rather than fail.
    if (!/^No line contains/i.test(String(error?.message || ''))) throw error;
  }
  mark();
  if (S.docs && typeof docKey === 'function') delete S.docs[docKey(p.id, 'MEMORY.md')];
  if (S.docsInfo?.[p.id]) S.docsInfo[p.id].at = 0;
}

ACT['rc-forget-mem'] = el => {
  const rcKey = el?.dataset?.rc || '', itemKey = el?.dataset?.key || '';
  const p = project(), l = p && lineById(p, S.route?.line);
  const item = LINE_LIFE.recallItems.get(rcKey)?.items?.find(i => i.key === itemKey);
  if (!p || !l || !item || item.kind !== 'mem' || item.gone) return;
  const L = rcCopy();
  const done = () => {
    if (LINE_LIFE.recallReader?.itemKey === itemKey) closeRecallReader({ restoreFocus:false });
    const now = project(), nl = now && lineById(now, S.route?.line);
    if (now && nl) paintLineLifecycle(now, nl);
    toast(L.delMemDone);
  };
  const run = async () => { await forgetRecalledMemory(p, item); done(); };
  if (typeof docsConfirm === 'function') {
    docsConfirm({ title:L.delMemTitle, words:item.text.replace(RC_ENDING_RE, '').trim(), note:L.delMemNote, yes:L.del, anchor:el, run });
    return;
  }
  if (typeof confirm === 'function' && !confirm(`${L.delMemTitle}\n\n${item.text}`)) return;
  run().catch(error => toast(error?.message || String(error)));
};
ACT['rc-close-reader'] = () => { closeRecallReader({ restoreFocus:true }); };

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    if (S.route?.view !== 'line' || S.panelPopped) return;
    if ($('#menu') || $('#lpTitleFull') || LINE_LIFE.wfChangeMenuKey) return;
    // A modal layer on top owns Esc (main.js closes it).
    const shown = sel => { const n = $(sel); return Boolean(n && !n.hidden); };
    if ($('dialog[open]') || shown('#lightbox') || shown('#switcher') || (typeof settingsUp === 'function' && settingsUp())) return;
    if (document.body?.classList?.contains('rail-drawer')) return;
    if (handleRecallEscape()) e.preventDefault();
  });
}
