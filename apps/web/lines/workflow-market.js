// Workflow Market UI (Part D): Market tab in Workflows page, Detail/Install dialog,
// Update diff dialog, Publish dialog (with Sign in), and Import file helper.
const WFM_CATEGORIES = [
  ['all', 'All'],
  ['coding', 'Coding'],
  ['design', 'Design'],
  ['writing', 'Writing'],
  ['research', 'Research'],
  ['finance', 'Finance'],
  ['study', 'Study'],
  ['data', 'Data'],
  ['other', 'Other'],
];
const WFM_LICENSES = ['MIT', 'Apache-2.0', 'CC-BY-4.0', 'CC0-1.0'];
const WFM_FLAG_LABELS = {
  shell: 'Tells the agent to run commands',
  command: 'Tells the agent to run commands',
  network: 'Tells the agent to fetch or send data over the network',
  credentials: 'Mentions credentials or files outside the project',
  secrets: 'Mentions credentials or files outside the project',
  'prompt-injection': 'Tells the agent to ignore its instructions',
  override: 'Tells the agent to ignore its instructions',
  url: 'Contains a URL',
  base64: 'Contains a long base64 block',
};

const WFM = {
  loaded: false,
  loading: false,
  loadingMore: false,
  error: '',
  query: '',
  category: 'all',
  sort: 'popular',
  items: [],
  nextCursor: null,
  cloudOrigin: 'https://penecho.ai',
  searchTimer: null,
  reqGen: 0,
  dialog: null,
  modal: null,
};

function wfmTranslate(el) {
  if (el && typeof linesTranslateTree === 'function' && typeof linesIsZh === 'function' && linesIsZh()) {
    linesTranslateTree(el);
  }
}

function wfmCategoryLabel(cat) {
  const hit = WFM_CATEGORIES.find(([k]) => k === cat);
  return hit ? hit[1] : (cat || 'Other');
}

function wfmFlagLabel(kind) {
  return WFM_FLAG_LABELS[kind] || 'Flagged line';
}

function wfmGroupFlags(flags) {
  const list = Array.isArray(flags) ? flags : [];
  const groups = new Map();
  for (const f of list) {
    if (!f || typeof f !== 'object') continue;
    const label = wfmFlagLabel(f.kind);
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(f);
  }
  return [...groups.entries()].map(([label, entries]) => ({ label, entries }));
}

function wfmComputeFileDiffs(localFiles, remoteFiles) {
  const localMap = new Map((Array.isArray(localFiles) ? localFiles : []).map(f => [f.path, String(f.text || '')]));
  const remoteMap = new Map((Array.isArray(remoteFiles) ? remoteFiles : []).map(f => [f.path, String(f.text || '')]));
  const paths = [...new Set([...localMap.keys(), ...remoteMap.keys()])].sort((a, b) => (
    a === 'workflow.md' ? -1 : b === 'workflow.md' ? 1 : a.localeCompare(b)
  ));
  const diffs = [];
  let unchanged = 0;
  for (const filePath of paths) {
    const before = localMap.has(filePath) ? localMap.get(filePath) : null;
    const after = remoteMap.has(filePath) ? remoteMap.get(filePath) : null;
    if (before === after) {
      unchanged += 1;
      continue;
    }
    if (before === null) {
      const lines = after.split(/\r?\n/).slice(0, 40).map(text => ({ kind: 'add', text }));
      diffs.push({ path: filePath, status: 'added', added: after.split(/\r?\n/).length, removed: 0, lines });
      continue;
    }
    if (after === null) {
      const lines = before.split(/\r?\n/).slice(0, 40).map(text => ({ kind: 'del', text }));
      diffs.push({ path: filePath, status: 'removed', added: 0, removed: before.split(/\r?\n/).length, lines });
      continue;
    }
    const oldLines = before.split(/\r?\n/);
    const newLines = after.split(/\r?\n/);
    // Simple prefix/suffix trim + line diff so changes are concise and readable.
    let head = 0;
    while (head < oldLines.length && head < newLines.length && oldLines[head] === newLines[head]) head++;
    let tailOld = oldLines.length - 1;
    let tailNew = newLines.length - 1;
    while (tailOld >= head && tailNew >= head && oldLines[tailOld] === newLines[tailNew]) {
      tailOld--;
      tailNew--;
    }
    const removedSlice = oldLines.slice(head, tailOld + 1);
    const addedSlice = newLines.slice(head, tailNew + 1);
    const preview = [];
    if (head > 0) preview.push({ kind: 'ctx', text: oldLines[head - 1] });
    for (const line of removedSlice.slice(0, 30)) preview.push({ kind: 'del', text: line });
    for (const line of addedSlice.slice(0, 30)) preview.push({ kind: 'add', text: line });
    if (tailNew + 1 < newLines.length) preview.push({ kind: 'ctx', text: newLines[tailNew + 1] });
    diffs.push({
      path: filePath,
      status: 'changed',
      added: addedSlice.length,
      removed: removedSlice.length,
      lines: preview,
    });
  }
  return { diffs, unchanged };
}

async function wfmLoadList({ append = false } = {}) {
  if (append && (!WFM.nextCursor || WFM.loadingMore)) return;
  const gen = ++WFM.reqGen;
  if (append) WFM.loadingMore = true;
  else { WFM.loading = true; WFM.error = ''; }
  wfmRepaintHost();
  try {
    const qs = new URLSearchParams();
    if (WFM.query.trim()) qs.set('query', WFM.query.trim());
    if (WFM.category && WFM.category !== 'all') qs.set('category', WFM.category);
    if (WFM.sort) qs.set('sort', WFM.sort);
    if (append && WFM.nextCursor) qs.set('cursor', WFM.nextCursor);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    const res = await api(`/workflows/market${suffix}`);
    if (gen !== WFM.reqGen) return;
    const items = Array.isArray(res?.items) ? res.items : [];
    WFM.items = append ? [...WFM.items, ...items] : items;
    WFM.nextCursor = res?.nextCursor || null;
    if (res?.cloudOrigin) WFM.cloudOrigin = res.cloudOrigin;
    WFM.loaded = true;
    WFM.error = '';
  } catch (err) {
    if (gen !== WFM.reqGen) return;
    WFM.error = err?.message || 'Could not load the Workflow Market.';
  } finally {
    if (gen === WFM.reqGen) {
      WFM.loading = false;
      WFM.loadingMore = false;
      wfmRepaintHost();
    }
  }
}

function wfmInstallCountText(n) {
  const count = Number(n || 0);
  return count === 1 ? '1 install' : `${count} installs`;
}

function wfmCardHTML(item) {
  const local = typeof workflowById === 'function' ? workflowById(item.slug) : null;
  const isInstalledMarket = local && local.source === 'market';
  const hasUpdate = isInstalledMarket && local.version && item.version && local.version !== item.version;
  const chainHTML = typeof wfChainHTML === 'function' ? wfChainHTML(item.stepChain || item.chain || []) : '';
  const actionLabel = hasUpdate ? 'Update' : isInstalledMarket ? 'View' : 'View & Add';
  const actionAttr = hasUpdate ? `data-act="wfm-open-update" data-slug="${esc(item.slug)}"` : `data-act="wfm-open-detail" data-slug="${esc(item.slug)}"`;
  return `<article class="wf-card wfm-card" data-slug="${esc(item.slug)}">
    <header class="wf-card-head">
      <div class="wf-card-title">
        <h2>${esc(item.name || item.slug)}</h2>
        ${item.official ? '<span class="wf-badge is-official">Official</span>' : ''}
        <span class="wf-badge">${esc(wfmCategoryLabel(item.category))}</span>
        ${isInstalledMarket && !hasUpdate ? '<span class="wf-badge is-installed">Installed</span>' : ''}
        ${hasUpdate ? `<span class="wf-badge is-update">Update ${esc(item.version)}</span>` : ''}
      </div>
    </header>
    ${item.description ? `<p class="wf-card-desc">${esc(item.description)}</p>` : ''}
    ${chainHTML}
    <div class="wfm-card-meta">
      <span>${esc(item.authorName || 'PenEcho')}</span>
      <span aria-hidden="true">·</span>
      <span>v${esc(item.version || '1.0.0')}</span>
      <span aria-hidden="true">·</span>
      <span>${esc(wfmInstallCountText(item.installCount))}</span>
      ${item.license ? `<span aria-hidden="true">·</span><span>${esc(item.license)}</span>` : ''}
    </div>
    <div class="wf-card-acts">
      <button type="button" class="btn sm${!isInstalledMarket || hasUpdate ? ' primary' : ''}" ${actionAttr}>${esc(actionLabel)}</button>
    </div>
  </article>`;
}

function wfMarketTabHTML() {
  const catButtons = WFM_CATEGORIES.map(([key, label]) => (
    `<button type="button" class="wfm-cat${WFM.category === key ? ' is-on' : ''}" role="tab" aria-selected="${WFM.category === key}" data-act="wfm-cat" data-cat="${esc(key)}">${esc(label)}</button>`
  )).join('');

  let body = '';
  if (WFM.loading && !WFM.items.length) {
    body = `<div class="sch-loading" role="status"><span class="spin"></span><span>Loading Market…</span></div>`;
  } else if (WFM.error && !WFM.items.length) {
    body = `<div class="wf-empty"><strong>Could not load Market</strong><p class="wfm-err-text">${esc(WFM.error)}</p><div class="wf-empty-acts"><button type="button" class="btn primary" data-act="wfm-reload">Try again</button></div></div>`;
  } else if (!WFM.items.length) {
    body = `<div class="wf-empty"><strong>No matching workflows</strong><div class="wf-empty-acts">${WFM.query || WFM.category !== 'all' ? '<button type="button" class="btn" data-act="wfm-reset-filters">Clear filters</button>' : '<button type="button" class="btn" data-act="wfm-reload">Refresh</button>'}</div></div>`;
  } else {
    body = `<section class="wf-grid" aria-label="Market workflows">${WFM.items.map(wfmCardHTML).join('')}</section>
      ${WFM.nextCursor ? `<div class="wfm-more"><button type="button" class="btn" data-act="wfm-more"${WFM.loadingMore ? ' disabled' : ''}>${WFM.loadingMore ? 'Loading…' : 'Load more'}</button></div>` : ''}`;
  }

  return `<div class="wfm-wrap">
    <div class="wfm-bar">
      <div class="wfm-search-wrap">
        <input type="search" id="wfmSearch" class="wfm-search" value="${esc(WFM.query)}" placeholder="Search workflows…" aria-label="Search workflows">
        ${WFM.query ? '<button type="button" class="wfm-search-clear" data-act="wfm-clear-search" aria-label="Clear search">' + ic('x', 12) + '</button>' : ''}
      </div>
      <div class="wfm-bar-right">
        <div class="seg wfm-sort" role="tablist" aria-label="Sort workflows">
          <button type="button" role="tab" aria-selected="${WFM.sort === 'popular'}" data-act="wfm-sort" data-sort="popular">Popular</button>
          <button type="button" role="tab" aria-selected="${WFM.sort === 'new'}" data-act="wfm-sort" data-sort="new">New</button>
        </div>
        <button type="button" class="btn sm" data-act="wfm-import">Import file</button>
        <input type="file" id="wfmImportFile" accept=".json,application/json" hidden aria-label="Import workflow file">
      </div>
    </div>
    <div class="wfm-cats" role="tablist" aria-label="Categories">${catButtons}</div>
    ${WFM.error && WFM.items.length ? `<div class="wf-err-banner" role="alert">${esc(WFM.error)}</div>` : ''}
    ${body}
  </div>`;
}

function wfmRepaintHost() {
  const host = typeof $ === 'function' ? $('#wfMarketHost') : document.querySelector('#wfMarketHost');
  if (!host) return;
  const active = document.activeElement;
  const keepSearchFocus = active && active.id === 'wfmSearch';
  const selStart = keepSearchFocus ? active.selectionStart : null;
  const selEnd = keepSearchFocus ? active.selectionEnd : null;
  host.innerHTML = wfMarketTabHTML();
  wfmTranslate(host);
  if (keepSearchFocus) {
    const inp = host.querySelector('#wfmSearch');
    if (inp) {
      inp.focus();
      if (typeof selStart === 'number') {
        try { inp.setSelectionRange(selStart, selEnd); } catch {}
      }
    }
  }
}

function wfMarketMount(host) {
  if (!host) return;
  wfmTranslate(host);
  if (!WFM.loaded && !WFM.loading) {
    void wfmLoadList();
  }
}

// ---------- Shared modal shell ----------
function wfmEnsureDialog() {
  if (WFM.dialog && WFM.dialog.isConnected) return WFM.dialog;
  const dlg = document.createElement('dialog');
  dlg.className = 'modal wfm-dialog';
  dlg.id = 'wfmDialog';
  dlg.addEventListener('cancel', e => {
    if (WFM.modal?.busy) { e.preventDefault(); return; }
  });
  dlg.addEventListener('close', () => {
    WFM.modal = null;
  });
  dlg.addEventListener('click', e => {
    if (e.target === dlg && !WFM.modal?.busy) dlg.close();
  });
  document.body.appendChild(dlg);
  WFM.dialog = dlg;
  return dlg;
}

function wfmCloseDialog() {
  if (WFM.dialog && WFM.dialog.open) WFM.dialog.close();
  WFM.modal = null;
}

function wfmFlagsSectionHTML(flags) {
  const groups = wfmGroupFlags(flags);
  if (!groups.length) {
    return `<div class="wfm-flags is-clean">
      <strong>No security flags found</strong>
    </div>`;
  }
  const summaryRows = groups.map(g => {
    const n = g.entries.length;
    const places = n === 1 ? '1 place' : `${n} places`;
    return `<li><strong>${esc(g.label)}:</strong> ${esc(places)}</li>`;
  }).join('');
  const detailRows = (flags || []).map(f => (
    `<li><code>${esc(f.file || 'workflow.md')}:${esc(String(f.line || 1))}</code> <span class="wfm-flag-kind">${esc(wfmFlagLabel(f.kind))}</span><pre>${esc(f.text || '')}</pre></li>`
  )).join('');
  return `<div class="wfm-flags is-warn" role="region" aria-label="Security flags">
    <strong>Review these lines before adding</strong>
    <ul class="wfm-flag-summary">${summaryRows}</ul>
    <details class="wfm-flag-details">
      <summary>Show flagged lines</summary>
      <ul class="wfm-flag-lines">${detailRows}</ul>
    </details>
  </div>`;
}

const wfmSteps = wf => Array.isArray(wf?.manifest?.steps) ? wf.manifest.steps
  : Array.isArray(wf?.steps) ? wf.steps : [];

function wfmWhenText(when) {
  const text = String(when || '').trim();
  if (!text || text === 'always') return '';
  return /found P0 or P1$/i.test(text) ? 'Only if the review finds P0 or P1' : /found P0$/i.test(text) ? 'Only if it finds P0' : text;
}

// Who acts when, before the person adds it: the agent reads and works, PenEcho starts the steps and the subtasks.
function wfmHowItRunsHTML(wf) {
  const steps = wfmSteps(wf);
  if (!steps.length) return '';
  const lines = ['When you send a task, your agent picks a workflow, reads its instructions and does step 1.'];
  if (steps.length > 1) lines.push('When a step ends, PenEcho starts the next one by itself.');
  if (steps.some(st => wfmWhenText(st.when))) lines.push('A step marked “Only if” is left out when the review finds nothing that serious.');
  if (steps.some(st => st.type === 'auto')) lines.push('A step marked “Subtasks” is split into subtasks, worked on by several agents.');
  if (steps.slice(0, -1).some(st => st.then === 'ask')) lines.push('After a step marked “Then asks you”, it stops until you continue.');
  return `<section class="wfm-section">
    <h3>How it runs</h3>
    <ul class="wfm-runs">${lines.map(line => `<li>${esc(line)}</li>`).join('')}</ul>
  </section>`;
}

function wfmStepsListHTML(wf) {
  const steps = wfmSteps(wf);
  if (!steps.length) return '';
  return `<section class="wfm-section">
    <h3>Steps</h3>
    <ol class="wfm-steps">${steps.map((st, idx) => {
      const skills = Array.isArray(st.skills) ? st.skills : [];
      const ops = wfChallengerIds(st);
      const cond = wfmWhenText(st.when);
      const when = cond ? `<span class="wf-badge">${esc(cond)}</span>` : '';
      return `<li class="wfm-step">
        <div class="wfm-step-head">
          <span class="wf-step-num">${idx + 1}</span>
          <strong>${esc(st.name || st.id)}</strong>
          ${st.role ? `<span class="wf-badge">${esc(wfRoleLabel(st.role))}</span>` : ''}
          ${st.type === 'auto' ? '<span class="wf-badge">Subtasks</span>' : ''}
          ${st.type === 'review' && st.role !== 'review' ? '<span class="wf-badge">Review</span>' : ''}
          ${when}
          ${st.optional ? '<span class="wf-badge">Optional</span>' : ''}
          ${st.then === 'ask' && idx < steps.length - 1 ? '<span class="wf-badge">Then asks you</span>' : ''}
        </div>
        ${(skills.length || ops.length) ? `<div class="wfm-step-helpers">
          ${skills.map(s => `<span class="wf-pill is-skill">${esc(s)}</span>`).join('')}
          ${ops.map(o => `<span class="wf-pill is-op">${esc(o)}</span>`).join('')}
        </div>` : ''}
      </li>`;
    }).join('')}</ol>
  </section>`;
}

function wfmDiffsHTML(diffResult) {
  const diffs = diffResult?.diffs || [];
  const unchanged = Number(diffResult?.unchanged || 0);
  if (!diffs.length) {
    return `<p class="wfm-muted">No file differences found.</p>`;
  }
  return `<section class="wfm-section">
    <h3>What changed</h3>
    ${unchanged > 0 ? `<p class="wfm-muted">${esc(unchanged === 1 ? '1 file unchanged' : `${unchanged} files unchanged`)}</p>` : ''}
    <div class="wfm-diff-list">${diffs.map(d => {
      const tag = d.status === 'added' ? 'Added' : d.status === 'removed' ? 'Removed' : `+${d.added} / -${d.removed}`;
      const codeLines = d.lines.map(l => {
        const prefix = l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ' ';
        return `<div class="wfm-diff-line is-${l.kind}"><span>${prefix}</span>${esc(l.text)}</div>`;
      }).join('');
      return `<div class="wfm-diff-file">
        <div class="wfm-diff-head"><code>${esc(d.path)}</code><span class="wf-badge">${esc(tag)}</span></div>
        <div class="wfm-diff-code">${codeLines}</div>
      </div>`;
    }).join('')}</div>
  </section>`;
}

function wfmRenderDialog() {
  const m = WFM.modal;
  const dlg = wfmEnsureDialog();
  if (!m) {
    if (dlg.open) dlg.close();
    return;
  }

  let html = '';
  if (m.kind === 'detail') {
    if (m.loading) {
      html = `<div class="wfm-dlg-head"><h2>Loading workflow…</h2><button type="button" class="btn sm" data-act="wfm-close" aria-label="Close">${ic('x', 14)}</button></div>
        <div class="wfm-dlg-body"><div class="sch-loading" role="status"><span class="spin"></span><span>Loading workflow details…</span></div></div>`;
    } else if (m.error && !m.workflow) {
      html = `<div class="wfm-dlg-head"><h2>Workflow</h2><button type="button" class="btn sm" data-act="wfm-close" aria-label="Close">${ic('x', 14)}</button></div>
        <div class="wfm-dlg-body"><div class="wf-err-banner" role="alert">${esc(m.error)}</div></div>
        <div class="wfm-dlg-foot"><button type="button" class="btn" data-act="wfm-close">Close</button></div>`;
    } else {
      const wf = m.workflow;
      const local = typeof workflowById === 'function' ? workflowById(wf.slug) : null;
      const alreadyMarket = local && local.source === 'market';
      const btnLabel = m.busy ? 'Adding…' : (alreadyMarket && local.version === wf.version ? 'Re-add' : 'Add');
      html = `<div class="wfm-dlg-head">
          <div class="wfm-dlg-title">
            <h2>${esc(wf.name || wf.slug)}</h2>
            ${wf.official ? '<span class="wf-badge is-official">Official</span>' : ''}
            <span class="wf-badge">v${esc(wf.version || '1.0.0')}</span>
            ${wf.license ? `<span class="wf-badge">${esc(wf.license)}</span>` : ''}
          </div>
          <button type="button" class="btn sm" data-act="wfm-close" aria-label="Close"${m.busy ? ' disabled' : ''}>${ic('x', 14)}</button>
        </div>
        <div class="wfm-dlg-body">
          ${m.error ? `<div class="wf-err-banner" role="alert">${esc(m.error)}</div>` : ''}
          <p class="wfm-dlg-meta">${esc(wf.authorName || 'PenEcho')} · ${esc(wfmCategoryLabel(wf.category))} · ${esc(wfmInstallCountText(wf.installCount))}</p>
          ${wf.description ? `<p class="wfm-dlg-desc">${esc(wf.description)}</p>` : ''}
          ${wf.notFor ? `<p class="wfm-dlg-notfor"><strong>Not for:</strong> ${esc(wf.notFor)}</p>` : ''}
          ${wfmFlagsSectionHTML(wf.flags)}
          ${wfmHowItRunsHTML(wf)}
          ${wfmStepsListHTML(wf)}
          ${wf.readme ? `<section class="wfm-section"><h3>README</h3><pre class="wfm-readme">${esc(wf.readme)}</pre></section>` : ''}
        </div>
        <div class="wfm-dlg-foot">
          <button type="button" class="btn" data-act="wfm-close"${m.busy ? ' disabled' : ''}>Cancel</button>
          <button type="button" class="btn primary" id="wfmAddBtn" data-act="wfm-confirm-install"${m.busy ? ' disabled' : ''}>${esc(btnLabel)}</button>
        </div>`;
    }
  } else if (m.kind === 'update') {
    if (m.loading) {
      html = `<div class="wfm-dlg-head"><h2>Checking update…</h2><button type="button" class="btn sm" data-act="wfm-close" aria-label="Close">${ic('x', 14)}</button></div>
        <div class="wfm-dlg-body"><div class="sch-loading" role="status"><span class="spin"></span><span>Loading changes…</span></div></div>`;
    } else if (m.error && !m.remote) {
      html = `<div class="wfm-dlg-head"><h2>Update workflow</h2><button type="button" class="btn sm" data-act="wfm-close" aria-label="Close">${ic('x', 14)}</button></div>
        <div class="wfm-dlg-body"><div class="wf-err-banner" role="alert">${esc(m.error)}</div></div>
        <div class="wfm-dlg-foot"><button type="button" class="btn" data-act="wfm-close">Close</button></div>`;
    } else {
      const wf = m.remote;
      html = `<div class="wfm-dlg-head">
          <div class="wfm-dlg-title">
            <h2>Update ${esc(wf.name || wf.slug)}</h2>
            <span class="wf-badge">${esc(`v${m.currentVersion || '?'} → v${wf.version}`)}</span>
          </div>
          <button type="button" class="btn sm" data-act="wfm-close" aria-label="Close"${m.busy ? ' disabled' : ''}>${ic('x', 14)}</button>
        </div>
        <div class="wfm-dlg-body">
          ${m.error ? `<div class="wf-err-banner" role="alert">${esc(m.error)}</div>` : ''}
          ${wfmFlagsSectionHTML(wf.flags)}
          ${wfmDiffsHTML(m.diff)}
        </div>
        <div class="wfm-dlg-foot">
          <button type="button" class="btn" data-act="wfm-close"${m.busy ? ' disabled' : ''}>Cancel</button>
          <button type="button" class="btn primary" id="wfmUpdateBtn" data-act="wfm-confirm-update"${m.busy ? ' disabled' : ''}>${m.busy ? 'Updating…' : 'Update'}</button>
        </div>`;
    }
  } else if (m.kind === 'publish') {
    const wf = m.workflow;
    const signedIn = !m.needSignIn && Boolean(S?.cloudAccount?.signedIn);
    if (m.done) {
      const myUploadsUrl = `${String(m.cloudOrigin || WFM.cloudOrigin || 'https://penecho.ai').replace(/\/$/, '')}/workflows`;
      html = `<div class="wfm-dlg-head">
          <div class="wfm-dlg-title">
            <h2>${esc(wf.name || wf.id)}</h2>
            <span class="wf-badge is-pending">Waiting for review</span>
          </div>
          <button type="button" class="btn sm" data-act="wfm-close" aria-label="Close">${ic('x', 14)}</button>
        </div>
        <div class="wfm-dlg-body">
          <p class="wfm-dlg-desc">Submitted version <strong>v${esc(m.submittedVersion || wf.version || '1.0.0')}</strong>. It is waiting for review and appears under My uploads on penecho.ai.</p>
        </div>
        <div class="wfm-dlg-foot">
          <a class="btn" href="${esc(myUploadsUrl)}" target="_blank" rel="noopener noreferrer">Open My uploads</a>
          <button type="button" class="btn primary" data-act="wfm-close">Done</button>
        </div>`;
    } else if (!signedIn) {
      const exportUrl = typeof apiUrl === 'function' ? apiUrl(`/workflows/${encodeURIComponent(wf.id)}/export`) : `/api/lines/workflows/${encodeURIComponent(wf.id)}/export`;
      html = `<div class="wfm-dlg-head">
          <div class="wfm-dlg-title"><h2>Publish ${esc(wf.name || wf.id)}</h2></div>
          <button type="button" class="btn sm" data-act="wfm-close" aria-label="Close">${ic('x', 14)}</button>
        </div>
        <div class="wfm-dlg-body">
          ${m.error ? `<div class="wf-err-banner" role="alert">${esc(m.error)}</div>` : ''}
          <p class="wfm-dlg-desc">Sign in to PenEcho Cloud to publish this workflow to the Market.</p>
        </div>
        <div class="wfm-dlg-foot">
          <a class="btn" href="${esc(exportUrl)}" download>Download file</a>
          <button type="button" class="btn" data-act="wfm-close">Cancel</button>
          <button type="button" class="btn primary" id="wfmSignInBtn" data-act="wfm-sign-in">Sign in</button>
        </div>`;
    } else {
      const exportUrl = typeof apiUrl === 'function' ? apiUrl(`/workflows/${encodeURIComponent(wf.id)}/export`) : `/api/lines/workflows/${encodeURIComponent(wf.id)}/export`;
      const catOpts = WFM_CATEGORIES.filter(([k]) => k !== 'all').map(([k, lbl]) => (
        `<option value="${esc(k)}"${m.category === k ? ' selected' : ''}>${esc(lbl)}</option>`
      )).join('');
      const licOpts = WFM_LICENSES.map(l => (
        `<option value="${esc(l)}"${m.license === l ? ' selected' : ''}>${esc(l)}</option>`
      )).join('');
      html = `<div class="wfm-dlg-head">
          <div class="wfm-dlg-title">
            <h2>Publish ${esc(wf.name || wf.id)}</h2>
            <span class="wf-badge">v${esc(wf.version || '1.0.0')}</span>
          </div>
          <button type="button" class="btn sm" data-act="wfm-close" aria-label="Close"${m.busy ? ' disabled' : ''}>${ic('x', 14)}</button>
        </div>
        <div class="wfm-dlg-body">
          ${m.error ? `<div class="wf-err-banner" role="alert">${esc(m.error)}</div>` : ''}
          <p class="wfm-dlg-meta">Slug: <code>${esc(wf.id)}</code></p>
          <div class="wfm-pub-grid">
            <div class="wf-field">
              <label for="wfmPubCat">Category</label>
              <select id="wfmPubCat" data-wfm-pub="category"${m.busy ? ' disabled' : ''}>${catOpts}</select>
            </div>
            <div class="wf-field">
              <label for="wfmPubLic">Licence</label>
              <select id="wfmPubLic" data-wfm-pub="license"${m.busy ? ' disabled' : ''}>${licOpts}</select>
            </div>
          </div>
        </div>
        <div class="wfm-dlg-foot">
          <a class="btn" href="${esc(exportUrl)}" download>Download file</a>
          <button type="button" class="btn" data-act="wfm-close"${m.busy ? ' disabled' : ''}>Cancel</button>
          <button type="button" class="btn primary" id="wfmPublishBtn" data-act="wfm-confirm-publish"${m.busy ? ' disabled' : ''}>${m.busy ? 'Publishing…' : 'Publish'}</button>
        </div>`;
    }
  }

  dlg.innerHTML = html;
  wfmTranslate(dlg);
  if (!dlg.open) dlg.showModal();
}

async function wfmOpenDetail(slug) {
  if (!slug) return;
  WFM.modal = { kind: 'detail', slug, loading: true, busy: false, error: '', workflow: null };
  wfmRenderDialog();
  try {
    const res = await api(`/workflows/market/${encodeURIComponent(slug)}`);
    if (!WFM.modal || WFM.modal.kind !== 'detail' || WFM.modal.slug !== slug) return;
    WFM.modal.workflow = res?.workflow || res;
    if (res?.cloudOrigin) WFM.cloudOrigin = res.cloudOrigin;
    WFM.modal.loading = false;
    wfmRenderDialog();
  } catch (err) {
    if (!WFM.modal || WFM.modal.kind !== 'detail' || WFM.modal.slug !== slug) return;
    WFM.modal.loading = false;
    WFM.modal.error = err?.message || 'Could not load workflow details.';
    wfmRenderDialog();
  }
}

async function wfMarketUpdate(w) {
  const slug = typeof w === 'string' ? w : (w?.id || w?.slug || '');
  if (!slug) return;
  const localItem = typeof w === 'object' && w ? w : (typeof workflowById === 'function' ? workflowById(slug) : null);
  WFM.modal = {
    kind: 'update',
    slug,
    currentVersion: localItem?.version || '',
    loading: true,
    busy: false,
    error: '',
    remote: null,
    diff: null,
  };
  wfmRenderDialog();
  try {
    const [remoteRes, localRes] = await Promise.all([
      api(`/workflows/market/${encodeURIComponent(slug)}`),
      api(`/workflows/${encodeURIComponent(slug)}`).catch(() => null),
    ]);
    if (!WFM.modal || WFM.modal.kind !== 'update' || WFM.modal.slug !== slug) return;
    const remote = remoteRes?.workflow || remoteRes;
    const localWf = localRes?.workflow || localRes || {};
    WFM.modal.remote = remote;
    WFM.modal.currentVersion = localWf.version || WFM.modal.currentVersion;
    WFM.modal.diff = wfmComputeFileDiffs(localWf.files || [], remote?.files || []);
    WFM.modal.loading = false;
    wfmRenderDialog();
  } catch (err) {
    if (!WFM.modal || WFM.modal.kind !== 'update' || WFM.modal.slug !== slug) return;
    WFM.modal.loading = false;
    WFM.modal.error = err?.message || 'Could not load workflow update.';
    wfmRenderDialog();
  }
}

async function wfMarketPublish(w) {
  const wf = typeof w === 'object' && w ? w : (typeof workflowById === 'function' ? workflowById(w) : null);
  if (!wf) return;
  const initialLicense = WFM_LICENSES.includes(wf.license) ? wf.license : 'MIT';
  WFM.modal = {
    kind: 'publish',
    workflow: wf,
    category: 'coding',
    license: initialLicense,
    busy: false,
    needSignIn: false,
    done: false,
    error: '',
    submittedVersion: '',
    cloudOrigin: WFM.cloudOrigin,
  };
  if (S && !S.cloudAccount) {
    try { S.cloudAccount = await api('/cloud/account'); } catch { /* Fall back to signed out. */ }
  }
  wfmRenderDialog();
}

async function wfmInstallSelected(slug, version, successText) {
  if (!WFM.modal || WFM.modal.busy) return;
  WFM.modal.busy = true;
  WFM.modal.error = '';
  wfmRenderDialog();
  try {
    const res = await api('/workflows/market/install', {
      method: 'POST',
      body: { slug, ...(version ? { version } : {}) },
    });
    if (res?.workflows && typeof takeWorkflows === 'function') takeWorkflows(res);
    else if (typeof loadWorkflows === 'function') await loadWorkflows({ force: true });
    wfmCloseDialog();
    if (typeof workflowsPageUp === 'function' && workflowsPageUp() && typeof render === 'function') render();
    else wfmRepaintHost();
  } catch (err) {
    if (!WFM.modal) return;
    WFM.modal.busy = false;
    WFM.modal.error = err?.data?.errors?.[0]?.message || err?.message || 'Could not install workflow.';
    wfmRenderDialog();
  }
}

async function wfmSubmitPublish() {
  const m = WFM.modal;
  if (!m || m.kind !== 'publish' || m.busy) return;
  m.busy = true;
  m.error = '';
  wfmRenderDialog();
  try {
    const res = await api(`/workflows/${encodeURIComponent(m.workflow.id)}/publish`, {
      method: 'POST',
      body: { category: m.category, license: m.license },
    });
    m.busy = false;
    m.done = true;
    m.submittedVersion = res?.version?.version || m.workflow.version || '1.0.0';
    if (res?.cloudOrigin) m.cloudOrigin = res.cloudOrigin;
    wfmRenderDialog();
  } catch (err) {
    m.busy = false;
    if (err?.status === 401 || err?.code === 'SIGN_IN') {
      m.needSignIn = true;
      m.error = '';
    } else {
      m.error = err?.data?.errors?.[0]?.message || err?.message || 'Could not publish workflow.';
    }
    wfmRenderDialog();
  }
}

// ---------- Actions & DOM listeners ----------
ACT['wfm-cat'] = el => {
  const cat = el.dataset.cat || 'all';
  if (WFM.category === cat) return;
  WFM.category = cat;
  WFM.nextCursor = null;
  void wfmLoadList();
};
ACT['wfm-sort'] = el => {
  const sort = el.dataset.sort === 'new' ? 'new' : 'popular';
  if (WFM.sort === sort) return;
  WFM.sort = sort;
  WFM.nextCursor = null;
  void wfmLoadList();
};
ACT['wfm-clear-search'] = () => {
  WFM.query = '';
  WFM.nextCursor = null;
  void wfmLoadList();
};
ACT['wfm-reset-filters'] = () => {
  WFM.query = '';
  WFM.category = 'all';
  WFM.nextCursor = null;
  void wfmLoadList();
};
ACT['wfm-reload'] = () => {
  WFM.nextCursor = null;
  void wfmLoadList();
};
ACT['wfm-more'] = () => {
  void wfmLoadList({ append: true });
};
ACT['wfm-import'] = () => {
  (typeof $ === 'function' ? $('#wfmImportFile') : document.querySelector('#wfmImportFile'))?.click();
};
ACT['wfm-open-detail'] = el => {
  void wfmOpenDetail(el.dataset.slug || '');
};
ACT['wfm-open-update'] = el => {
  void wfMarketUpdate(el.dataset.slug || '');
};
ACT['wfm-close'] = () => {
  if (!WFM.modal?.busy) wfmCloseDialog();
};
ACT['wfm-confirm-install'] = () => {
  const wf = WFM.modal?.workflow;
  if (wf?.slug) void wfmInstallSelected(wf.slug, wf.version || '', 'Workflow added');
};
ACT['wfm-confirm-update'] = () => {
  const wf = WFM.modal?.remote;
  if (wf?.slug) void wfmInstallSelected(wf.slug, wf.version || '', 'Workflow updated');
};
ACT['wfm-confirm-publish'] = () => {
  void wfmSubmitPublish();
};
ACT['wfm-sign-in'] = () => {
  if (typeof cloudSignIn === 'function') {
    cloudSignIn(ok => {
      if (ok && WFM.modal?.kind === 'publish') {
        WFM.modal.needSignIn = false;
        WFM.modal.error = '';
        wfmRenderDialog();
      }
    }).catch(err => {
      if (WFM.modal) {
        WFM.modal.error = err?.message || 'Could not start sign in.';
        wfmRenderDialog();
      }
    });
  } else if (typeof toast === 'function') {
    toast('Sign in to PenEcho Cloud first.');
  }
};

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('input', e => {
    const t = e.target;
    if (!t) return;
    if (t.id === 'wfmSearch') {
      WFM.query = t.value;
      clearTimeout(WFM.searchTimer);
      WFM.searchTimer = setTimeout(() => {
        WFM.nextCursor = null;
        void wfmLoadList();
      }, 260);
    }
  });
  document.addEventListener('change', e => {
    const t = e.target;
    if (!t) return;
    if (t.id === 'wfmImportFile' && t.files?.[0]) {
      const file = t.files[0];
      t.value = '';
      file.text().then(async raw => {
        try {
          const bundle = JSON.parse(raw);
          const res = await api('/workflows/import', { method: 'POST', body: { bundle } });
          if (res?.workflows && typeof takeWorkflows === 'function') takeWorkflows(res);
          else if (typeof loadWorkflows === 'function') await loadWorkflows({ force: true });
          if (typeof WF !== 'undefined') WF.tab = 'yours';
          if (typeof workflowsPageUp === 'function' && workflowsPageUp() && typeof render === 'function') render();
        } catch (err) {
          const msg = err?.data?.errors?.[0]?.message || err?.message || 'Could not import workflow file.';
          if (typeof toast === 'function') toast(msg);
        }
      });
      return;
    }
    if (t.dataset && t.dataset.wfmPub && WFM.modal?.kind === 'publish') {
      WFM.modal[t.dataset.wfmPub] = t.value;
    }
  });
}

if (typeof window !== 'undefined') {
  window.wfMarketTabHTML = wfMarketTabHTML;
  window.wfMarketMount = wfMarketMount;
  window.wfMarketPublish = wfMarketPublish;
  window.wfMarketUpdate = wfMarketUpdate;
}
