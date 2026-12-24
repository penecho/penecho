// The Workflows page.
function wfCardHTML(w) {
  const invalid = w.valid === false;
  const source = wfSourceLabel(w);
  const canRemove = w.source === 'mine' || w.source === 'market';
  return `<article class="wf-card${w.enabled === false ? ' is-off' : ''}${invalid ? ' is-invalid' : ''}">
    <header class="wf-card-head">
      <div class="wf-card-title">
        <h2>${esc(w.name || w.id)}</h2>
        <span class="wf-badge">${esc(source)}</span>
        ${w.customised ? '<span class="wf-badge is-custom">Customised</span>' : ''}
        ${w.update?.version ? `<span class="wf-badge is-update">Update ${esc(w.update.version)}</span>` : ''}
      </div>
      <button type="button" class="sch-switch" role="switch" aria-checked="${w.enabled !== false && !invalid}" data-act="wf-toggle" data-wf="${esc(w.id)}" aria-label="${esc(`Enable ${w.name || w.id}`)}"${invalid ? ' disabled' : ''}></button>
    </header>
    ${invalid ? `<p class="wf-card-err" role="alert">${esc(w.error || 'Invalid workflow')}</p>` : ''}
    ${w.description ? `<p class="wf-card-desc">${esc(helperLine('workflows', w) || w.description)}</p>` : ''}
    ${wfChainHTML(w.chain)}
    <div class="wf-card-acts">
      <button type="button" class="btn sm" data-act="wf-edit" data-wf="${esc(w.id)}">Edit</button>
      <button type="button" class="btn sm" data-act="wf-duplicate" data-wf="${esc(w.id)}">Duplicate</button>
      <button type="button" class="btn sm" data-act="wf-publish" data-wf="${esc(w.id)}">Publish</button>
      ${w.customised ? `<button type="button" class="btn sm" data-act="wf-restore" data-wf="${esc(w.id)}">Restore original</button>` : ''}
      ${w.update?.version ? `<button type="button" class="btn sm primary" data-act="wf-update" data-wf="${esc(w.id)}">Update</button>` : ''}
      ${canRemove ? `<button type="button" class="btn sm sch-danger-text" data-act="wf-remove" data-wf="${esc(w.id)}">Remove</button>` : ''}
    </div>
  </article>`;
}
function workflowsPageHTML(p, r) {
  const empty = (title, words, button = '') => `<div class="sch-page"><div class="sch-empty"><span class="sch-empty-ic">${ic('workflow', 20)}</span><h1>${title}</h1><p>${esc(words)}</p>${button}</div></div>`;
  if (!workflowsHere()) return empty('Workflows', WF.error || 'Workflows run in PenEcho on a computer.');
  if (!WF.loaded && !WF.promise && !WF.error) void loadWorkflows().then(() => { if (workflowsPageUp()) render(); });
  if (!SKL.loaded && !SKL.promise) void loadSkills().then(() => { if (workflowsPageUp()) render(); });
  if (typeof CHL !== 'undefined' && !CHL.loaded && !CHL.promise) void loadChallengers().then(() => { if (workflowsPageUp()) render(); });
  if (WF.loaded && !WF.unavailable) wfCheckUpdates();
  if (!WF.loaded && WF.error) return empty('Workflows', WF.error, '<button type="button" class="btn primary" data-act="wf-reload">Try again</button>');
  if (!WF.loaded) return `<div class="sch-page"><div class="sch-loading" role="status"><span class="spin"></span><span>Loading workflows…</span></div></div>`;
  const editId = r?.workflow || '';
  if (editId) return wfEditorHTML(editId);
  WF.editId = '';
  const tab = WF.tab === 'market' ? 'market' : 'yours';
  const list = WF.list || [];
  const marketHTML = typeof window !== 'undefined' && typeof window.wfMarketTabHTML === 'function' ? window.wfMarketTabHTML() : '';
  const startBlank = '<button type="button" class="btn sm" data-act="wf-new-blank">Start blank</button>';
  const yoursBody = list.length
    ? `<section class="wf-grid" aria-label="Your workflows">${list.map(wfCardHTML).join('')}</section>`
    : `<div class="wf-empty"><strong>No workflows yet</strong><div class="wf-empty-acts"><button type="button" class="btn sm primary" data-act="wf-new">${ic('plus', 14)}<span>New workflow</span></button>${startBlank}<button type="button" class="btn sm" data-act="wf-import">Import file</button></div></div>`;
  return `<div class="wf-page">
    <div class="wf-inner">
      <header class="wf-head">
        <div class="wf-head-left">
          <h1>Workflows</h1>
          <div class="seg wf-tabs" role="tablist" aria-label="Workflows">
            <button type="button" role="tab" aria-selected="${tab === 'yours'}" data-act="wf-tab" data-tab="yours">Yours</button>
            <button type="button" role="tab" aria-selected="${tab === 'market'}" data-act="wf-tab" data-tab="market">Market</button>
          </div>
        </div>
        ${tab === 'yours' ? `<div class="wf-head-acts">
          <button type="button" class="btn sm primary" data-act="wf-new">${ic('plus', 14)}<span>New workflow</span></button>
          ${startBlank}
          <button type="button" class="btn sm" data-act="wf-import">Import file</button>
          <input type="file" id="wfImportFile" accept=".json,application/json" hidden aria-label="Import workflow file">
        </div>` : ''}
      </header>
      ${tab === 'market' ? `<div id="wfMarketHost" class="wf-market-host">${marketHTML}</div>` : yoursBody}
    </div>
  </div>`;
}
function openWorkflows(id = '', { tab = '' } = {}) {
  if (typeof closeMenu === 'function') closeMenu();
  if (typeof settingsUp === 'function' && settingsUp() && typeof closeSettings === 'function') closeSettings();
  if (tab === 'market' || tab === 'yours') WF.tab = tab;
  if (!id) { WF.draft = null; WF.editId = ''; WF.editRaw = false; WF.fieldErrors = []; }
  const route = { view:'workflows', ...(id ? { workflow:id } : {}) };
  void loadWorkflows({ force:true }).then(() => { if (workflowsPageUp()) render(); });
  if (workflowsPageUp()) { S.route = route; if (typeof syncHash === 'function') syncHash(true); render(); return; }
  go(route);
}
async function wfCreateNew(from = 'blank', name = '') {
  if (WF.busy) return;
  const label = name || (from === 'blank' ? 'New workflow' : `${workflowById(from)?.name || from} copy`);
  WF.busy = true;
  try {
    const res = await api('/workflows', { method:'POST', body:{ from, name:label } });
    if (res?.workflows) takeWorkflows(res);
    else await loadWorkflows({ force:true });
    const created = res?.workflow;
    WF.busy = false;
    if (created?.id) {
      WF.detail = created;
      WF.draft = wfBuildDraft(created);
      WF.editId = created.id;
      WF.editTab = 'steps';
      WF.editRaw = false;
      WF.fieldErrors = [];
      openWorkflows(created.id, { tab:'yours' });
    } else if (workflowsPageUp()) {
      render();
    }
  } catch (err) {
    if (typeof toast === 'function') toast(err.message);
  } finally {
    WF.busy = false;
  }
}
async function wfSaveDraft() {
  const d = WF.draft;
  if (!d || WF.busy) return;
  while (d.savingToggle) await d.savingToggle;
  if (WF.draft !== d || WF.busy) return;
  // A local switch is already persisted. Saving it alone must not fork a shipped workflow.
  if (d.source === 'shipped' && !d.dirty && !WF.editRaw) return;
  if (WF.editRaw) {
    d.meta = wfParseMarkdown(d.rawMd, d.id);
  } else {
    d.rawMd = wfSerializeMarkdown(d.meta);
  }
  const files = wfDraftFiles(d);
  WF.busy = true;
  WF.fieldErrors = [];
  if (workflowsPageUp() && typeof render === 'function') render();
  try {
    const res = await api(`/workflows/${encodeURIComponent(d.id)}`, { method:'PUT', body:{ files } });
    // Local settings stay out of the portable workflow definition.
    const stepsPatch = {};
    for (const st of d.meta.steps || []) {
      stepsPatch[st.id] = {
        agent: d.stepAgents[st.id] || '',
        disabledChallengers:(d.disabledChallengers[st.id] || []).filter(id => wfChallengerIds(st).includes(id)),
      };
    }
    const patched = await api(`/workflows/${encodeURIComponent(d.id)}`, { method:'PATCH', body:{ steps:stepsPatch } });
    if (patched?.workflows) takeWorkflows(patched);
    else if (res?.workflows) takeWorkflows(res);
    else await loadWorkflows({ force:true });
    d.dirty = false;
    d.source = 'mine';
    if (res?.workflow) {
      WF.detail = res.workflow;
      WF.draft = wfBuildDraft(res.workflow);
      WF.draft.stepAgents = { ...d.stepAgents };
      WF.draft.disabledChallengers = Object.fromEntries(Object.entries(stepsPatch).map(([id, cfg]) => [id, cfg.disabledChallengers]));
    }
  } catch (err) {
    const errs = Array.isArray(err?.data?.errors) ? err.data.errors : Array.isArray(err?.body?.errors) ? err.body.errors : Array.isArray(err?.errors) ? err.errors : [];
    if (errs.length) {
      WF.fieldErrors = errs;
      const first = errs[0];
      if (!WF.editRaw && first) {
        if (first.path && /^skills\//.test(first.path)) WF.editTab = 'skills';
        else if (first.path && WF_CHALLENGER_FILE.test(first.path)) WF.editTab = 'challengers';
        else if (['name', 'description', 'not for', 'notFor', 'author', 'license', 'version'].includes(first.key)) WF.editTab = 'about';
        else WF.editTab = 'steps';
      }
    } else {
      WF.fieldErrors = [{ path:'workflow.md', key:'', message:err?.message || 'Could not save workflow.' }];
    }
  } finally {
    WF.busy = false;
    if (workflowsPageUp() && typeof render === 'function') render();
  }
}

ACT['open-workflows'] = () => openWorkflows();
ACT['open-playbooks'] = () => openWorkflows();
ACT['wf-reload'] = () => { WF.error = ''; void loadWorkflows({ force:true }).then(() => { if (workflowsPageUp()) render(); }); render(); };
ACT['wf-tab'] = el => { WF.tab = el.dataset.tab === 'market' ? 'market' : 'yours'; if (workflowsPageUp()) render(); };
ACT['wf-back'] = () => openWorkflows('', { tab:'yours' });
ACT['wf-new'] = () => kitAsk('workflows', '');
ACT['wf-new-blank'] = () => wfCreateNew('blank');
ACT['wf-ai'] = el => {
  const id = el.dataset.wf || WF.draft?.id || '';
  if (!id) return;
  if (WF.draft?.id === id && WF.draft.dirty) { if (typeof toast === 'function') toast('Save your changes first.'); return; }
  kitAsk('workflows', id);
};
ACT['wf-edit'] = el => {
  const id = el.dataset.wf; if (!id) return;
  WF.draft = null; WF.editTab = 'steps'; WF.editRaw = false; WF.fieldErrors = [];
  openWorkflows(id, { tab:'yours' });
};
ACT['wf-duplicate'] = el => {
  const id = el.dataset.wf; if (!id) return;
  void wfCreateNew(id);
};
