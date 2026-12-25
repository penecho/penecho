// Archived and deleted Lines, notes, drawings and files.
// ---------- Archive ----------
// An archived line keeps showing what it holds: the pictures and files you attached or drew, and what the agent made in its folder.
const AR_PICS = 6, AR_FILES = 6;
function lineFilesOf(p, l) {
  const paths = [...l.stations.flatMap(s => [...(s.files || []), ...(s.pictures || [])].map(f => f.path)), ...topicFiles(p, l).map(f => f.path)];
  const all = [...new Set(paths)].filter(path => path !== l.arrow && fileEntry(p, path));
  return { pics:all.filter(isPicturePath), others:all.filter(path => !isPicturePath(path)) };
}
function archiveFiles(p, l) {
  const { pics, others } = lineFilesOf(p, l), more = Math.max(0, pics.length - AR_PICS) + Math.max(0, others.length - AR_FILES);
  if (!pics.length && !others.length) return '';
  return `<div class="ar-files">${pics.slice(0, AR_PICS).map(path => { const name = path.split('/').pop(); return `<button type="button" class="ar-pic" data-act="open-asset" data-path="${esc(path)}" title="${esc(name)}"><img src="${esc(assetUrl(p, path))}" alt="${esc(name)}" loading="lazy"></button>`; }).join('')}${others.slice(0, AR_FILES).map(path => fileChip({ path })).join('')}${more ? `<button type="button" class="ar-more" data-act="open-line" data-line="${esc(l.id)}">+${more}</button>` : ''}</div>`;
}
const ARCHIVE_PAGE_SIZE = 50;
ACT['archive-more'] = () => {
  const p = project(); if (!p) return;
  S.archiveLimits ||= Object.create(null);
  S.archiveLimits[p.id] = (S.archiveLimits[p.id] || ARCHIVE_PAGE_SIZE) + ARCHIVE_PAGE_SIZE;
  render();
};
function archiveHTML(p) {
  const { parents } = orchestratorLinks(p), archived = new Set(p.landed.map(line => line.id)), groups = new Map();
  for (const line of p.landed) {
    let root = line.id;
    const seen = new Set([root]);
    for (let parent = parents.get(root); parent; parent = parents.get(parent.id)) {
      if (seen.has(parent.id)) { root = line.id; break; }
      seen.add(parent.id);
      if (archived.has(parent.id)) root = parent.id;
    }
    if (root !== line.id) {
      if (!groups.has(root)) groups.set(root, []);
      groups.get(root).push(line);
    }
  }
  const grouped = new Set([...groups.values()].flatMap(lines => lines.map(line => line.id)));
  // A hosted update can append a row, and older synced views may still lack archivedAt.
  const rows = p.landed.filter(line => !grouped.has(line.id)).map(l => {
    const at = l.archivedAt || (l.status === 'landed' && Date.parse(String(l.landedAt || '').replace(' ', 'T'))) ||
      l.statusAt || l.lastActivityAt || l.createdAt || NaN;
    return { l, at:new Date(l.archivePreview ? NaN : at) };
  }).sort((a, b) => Number(Boolean(b.l.archivePreview)) - Number(Boolean(a.l.archivePreview)) || (+b.at || 0) - (+a.at || 0) || a.l.id.localeCompare(b.l.id));
  const limit = (S.archiveLimits ||= Object.create(null))[p.id] || ARCHIVE_PAGE_SIZE;
  const visible = rows.slice(0, limit);
  const remaining = Math.max(0, rows.length - visible.length);
  return `<div class="page archive-page"><div class="ar-list">${visible.map(({ l, at }) => {
    const lastAgent = [...l.stations].reverse().find(s => s.agent && s.agent !== 'you' && s.kind !== 'orch-review')?.agent || 'you';
    const done = l.mergedInto ? `Merged into ${esc(lineById(p, l.mergedInto)?.title || l.mergedInto)}` : l.commit ? `Merged into ${esc(l.base || trunkOfLine(p, l))} · <code>${esc(l.commit)}</code>` : l.closed ? 'Archived' : l.branch ? 'Combined into another Topic' : 'Finished, in the docs folder';
    // Outdated (PE-425) says so first; "Archived" would only repeat the page.
    const what = l.archiving ? 'Archiving…' : l.outdated ? `Outdated${done === 'Archived' ? '' : ` · ${done}`}` : done;
    const subSessions = groups.get(l.id) || [];
    const restored = subSessions.filter(child => child.archivedWith === l.id && child.archiveOperation === l.archiveOperation).length;
    const scope = subSessions.length ? ` · ${subSessions.length} ${subSessions.length === 1 ? 'sub-session' : 'sub-sessions'}${restored < subSessions.length ? restored ? ` · ${restored} restore with this job` : ' · Only the job restores' : ''}` : '';
    return `<article class="ar-row ${l.outdated ? 'is-outdated' : ''}">
      ${l.arrow && fileEntry(p, l.arrow) ? `<img class="ar-ink" src="${esc(assetUrl(p, l.arrow))}" alt="The arrow you drew">` : `<span class="ar-doc">${ic(l.closed ? 'archive' : 'files', 24)}</span>`}
      <div class="ar-main"><button type="button" class="row-name" data-act="open-line" data-line="${esc(l.id)}">${esc(l.title)}</button><div class="ar-meta">${what}${scope}</div>${archiveFiles(p, l)}</div>
      <div class="ar-who">${av(lastAgent, 22)}${Number.isFinite(+at) ? `<time datetime="${at.toISOString()}">${nowWhen(at)}</time>` : ''}</div>
      <button type="button" class="btn sm" data-act="reopen-line" data-line="${esc(l.id)}"${l.archiving ? ' disabled aria-busy="true"' : ''}>Back to tasks</button>
    </article>`;
  }).join('') || '<p class="empty-line">Nothing archived.</p>'}${remaining ? `<div class="ar-more-bar"><button type="button" class="btn sm" data-act="archive-more">Load more (${remaining} remaining)</button></div>` : ''}</div></div>`;
}

// ---------- Deleted: lines, notes, drawings, Canvases and files, for a week ----------
const daysLeft = goneAt => { const d = Math.max(0, Math.ceil((goneAt - Date.now()) / 86400000)); return d <= 1 ? 'Gone for good within a day' : `Gone for good in ${d} days`; };
const agoWords = ms => { const m = Math.max(0, Math.round((Date.now() - ms) / 60000)); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
const DELETED_PAGE_SIZE = 20, DELETED_TABS = [['lines', 'Tasks'], ['items', 'Items']];
const deletedViews = new Map();

function deletedPager(page, pages, bottom = false) {
  const button = (step, label, icon, disabled) => `<button type="button" class="btn sm" data-act="deleted-page" data-step="${step}" aria-label="${label} page" aria-describedby="deleted-page-status" ${disabled ? 'disabled' : ''}>${ic(icon, 16)}</button>`;
  return `<nav class="del-pager${bottom ? ' del-pager-bottom' : ''}" aria-label="Deleted pages">${button(-1, 'Previous', 'left', page === 1)}<span ${bottom ? 'aria-hidden="true"' : 'id="deleted-page-status" tabindex="-1"'}>Page ${page} of ${pages}</span>${button(1, 'Next', 'right', page === pages)}</nav>`;
}

function deletedLineHTML(l) {
  return `<article class="del-row"><span class="del-ic">${ic('doc', 20)}</span><div class="del-main"><strong>${esc(l.title)}</strong><span>Task · deleted ${esc(agoWords(l.deletedAt))} · ${esc(daysLeft(l.goneAt))}</span></div><button type="button" class="btn sm" data-act="restore-line" data-slug="${esc(l.slug)}">Restore</button></article>`;
}

function deletedItemHTML(p, { kind, item:n }) {
  if (kind !== 'nodes') return deletedFileHTML(p, n, kind);
  const label = removedWord(n.kind);
  return `<article class="del-row"><span class="del-ic">${ic(n.kind === 'canvas' ? 'canvas' : n.kind === 'note' ? 'note' : 'check', 20)}</span><div class="del-main"><strong>${esc(n.words || label)}</strong><span>${label} from ${esc(n.line || n.slug)} · removed ${esc(agoWords(Date.parse(n.removedAt)))} · ${esc(daysLeft(n.goneAt))}</span></div>${n.lineGone ? '<span class="del-wait">Restore its task first</span>' : `<button type="button" class="btn sm" data-act="restore-node" data-line="${esc(n.slug)}" data-removed="${esc(n.removed)}">Restore</button>`}</article>`;
}

function deletedHTML(p) {
  const d = p.deleted || {}, lines = d.lines || [];
  const itemGroups = [['nodes', d.nodes || []], ['canvases', d.canvases || []], ['files', d.files || []]];
  const counts = { lines:lines.length, items:itemGroups.reduce((sum, [, items]) => sum + items.length, 0) };
  let state = deletedViews.get(p.id);
  if (!state) {
    state = { tab:!counts.lines && counts.items ? 'items' : 'lines', pages:{ lines:1, items:1 } };
    deletedViews.set(p.id, state);
  }
  const { tab } = state;
  const pages = Math.max(1, Math.ceil(counts[tab] / DELETED_PAGE_SIZE));
  const page = state.pages[tab] = Math.min(state.pages[tab], pages);
  const start = (page - 1) * DELETED_PAGE_SIZE, end = start + DELETED_PAGE_SIZE;
  const rows = tab === 'lines'
    ? lines.slice(start, end).map(deletedLineHTML)
    : itemGroups.flatMap(([kind, items]) => items.map(item => ({ kind, item, at:item.deletedAt || Date.parse(item.removedAt) || 0 })))
      .sort((a, b) => b.at - a.at).slice(start, end).map(row => deletedItemHTML(p, row));
  const empty = counts.lines || counts.items ? (tab === 'lines' ? 'No deleted tasks.' : 'No deleted items.') : 'Nothing deleted in the last week.';
  return `<div class="page deleted-page"><p class="del-why">What you delete stays here for ${d.days ?? 7} days, then it is gone for good.</p>
    <div class="del-toolbar"><div class="seg del-tabs" role="tablist" aria-label="Deleted">
      ${DELETED_TABS.map(([key, label]) => `<button type="button" role="tab" id="deleted-${key}-tab" aria-controls="deleted-${key}-panel" aria-selected="${tab === key}" tabindex="${tab === key ? 0 : -1}" data-act="deleted-tab" data-tab="${key}">${label} <span class="del-count">${counts[key]}</span></button>`).join('')}
    </div>${pages > 1 ? deletedPager(page, pages) : ''}</div>
    ${DELETED_TABS.map(([key]) => `<section role="tabpanel" id="deleted-${key}-panel" aria-labelledby="deleted-${key}-tab" ${key === tab ? 'tabindex="0"' : 'hidden'}>${key === tab ? `<div class="del-group">${rows.join('') || `<p class="empty-line">${empty}</p>`}</div>${pages > 1 ? deletedPager(page, pages, true) : ''}` : ''}</section>`).join('')}</div>`;
}
ACT['deleted-tab'] = el => {
  const state = deletedViews.get(project()?.id);
  if (!state || state.tab === el.dataset.tab) return;
  state.tab = el.dataset.tab;
  render();
  $('#view .del-tabs [aria-selected="true"]')?.focus({ preventScroll:true });
};
ACT['deleted-page'] = el => {
  const state = deletedViews.get(project()?.id);
  if (!state) return;
  const { step } = el.dataset;
  state.pages[state.tab] += Number(step);
  render();
  const next = $(`#view .del-toolbar [data-step="${step}"]:enabled`) || $('#deleted-page-status');
  next?.focus({ preventScroll:true });
};
document.addEventListener('keydown', e => {
  const tab = e.target.closest?.('.del-tabs [role="tab"]');
  if (!tab || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const tabs = tab.parentElement;
  const next = e.key === 'Home' ? tabs.firstElementChild : e.key === 'End' ? tabs.lastElementChild
    : e.key === 'ArrowLeft' || e.key === 'ArrowRight' ? tab.nextElementSibling || tab.previousElementSibling : null;
  if (next) { e.preventDefault(); ACT['deleted-tab'](next); }
});
async function restoreLine(slug, p = project()) {
  try { await api(`${pathFor(p.id)}/restore-line`, { method:'POST', body:{ slug } }); await loadState(p.id, { force:true, view:S.cur !== p.id ? 'rail' : undefined }); await loadProjects(); refreshChrome(); render(); toast('Task restored', { label:'Open', fn:() => ACT['open-line']({ dataset:{ p:p.id, line:slug } }) }); }
  catch (error) { toast(error.message); }
}
ACT['restore-line'] = el => restoreLine(el.dataset.slug);
ACT['restore-node'] = el => { const l = lineById(project(), el.dataset.line); if (!l) { toast('Restore its task first.'); return; } act(l, 'restore-yours', { removed:el.dataset.removed }).then(() => { refreshChrome(); render(); toast('Restored', { label:'Open', fn:() => go({ view:'line', line:l.id }) }); }).catch(error => toast(error.message)); };
