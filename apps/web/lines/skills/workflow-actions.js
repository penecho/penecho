// What can be done in the workflow editor.
ACT['wf-toggle'] = async el => {
  const id = el.dataset.wf; if (!id || WF.busy) return;
  const cur = workflowById(id); if (!cur || cur.valid === false) return;
  const next = cur.enabled === false;
  cur.enabled = next;
  el.setAttribute('aria-checked', String(next));
  WF.busy = true;
  try {
    const res = await api(`/workflows/${encodeURIComponent(id)}`, { method:'PATCH', body:{ enabled:next } });
    if (res?.workflows) takeWorkflows(res);
    else await loadWorkflows({ force:true });
    if (workflowsPageUp()) render();
  } catch (err) {
    cur.enabled = !next;
    el.setAttribute('aria-checked', String(!next));
    if (typeof toast === 'function') toast(err.message);
  } finally { WF.busy = false; }
};
ACT['wf-restore'] = el => {
  const w = workflowById(el.dataset.wf); if (!w) return;
  challengerConfirm({ title:'Restore original workflow?', name:w.name, words:'Your customised copy will be removed and PenEcho’s original will come back.', go:'Restore original', danger:false, run:async () => {
    const res = await api(`/workflows/${encodeURIComponent(w.id)}/restore`, { method:'POST', body:{} });
    if (res?.workflows) takeWorkflows(res);
    else await loadWorkflows({ force:true });
    if (workflowsPageUp()) render();
  } });
};
ACT['wf-remove'] = el => {
  const w = workflowById(el.dataset.wf); if (!w) return;
  challengerConfirm({ title:'Remove this workflow?', name:w.name, words:'This workflow and its bundled files will be removed.', go:'Remove', run:async () => {
    const res = await api(`/workflows/${encodeURIComponent(w.id)}`, { method:'DELETE' });
    if (res?.workflows) takeWorkflows(res);
    else await loadWorkflows({ force:true });
    if (workflowsPageUp()) render();
  } });
};
ACT['wf-publish'] = el => {
  const w = workflowById(el.dataset.wf); if (!w) return;
  if (typeof window !== 'undefined' && typeof window.wfMarketPublish === 'function') {
    window.wfMarketPublish(w);
    return;
  }
  if (typeof toast === 'function') toast('Market publishing is not ready yet.');
};
ACT['wf-update'] = el => {
  const w = workflowById(el.dataset.wf); if (!w) return;
  if (typeof window !== 'undefined' && typeof window.wfMarketUpdate === 'function') {
    window.wfMarketUpdate(w);
    return;
  }
  if (typeof toast === 'function') toast('Market updates are not ready yet.');
};
ACT['wf-import'] = () => { $('#wfImportFile')?.click(); };
ACT['wf-ed-tab'] = el => { WF.editTab = el.dataset.tab || 'steps'; if (workflowsPageUp()) render(); };
ACT['wf-toggle-raw'] = () => {
  const d = WF.draft; if (!d) return;
  if (WF.editRaw) {
    d.meta = wfParseMarkdown(d.rawMd, d.id);
    WF.editRaw = false;
  } else {
    d.rawMd = wfSerializeMarkdown(d.meta);
    WF.editRaw = true;
  }
  if (workflowsPageUp()) render();
};
ACT['wf-save'] = () => { void wfSaveDraft(); };
function wfLocateFlatStep(meta, idx) {
  let cursor = 0;
  const blocks = meta?.blocks || [];
  for (let bi = 0; bi < blocks.length; bi++) {
    const blk = blocks[bi];
    if (blk.kind === 'loop') {
      for (let ci = 0; ci < (blk.steps || []).length; ci++) {
        if (cursor === idx) return { blkIdx:bi, childIdx:ci, inLoop:true, step:blk.steps[ci] };
        cursor++;
      }
    } else if (blk.step) {
      if (cursor === idx) return { blkIdx:bi, childIdx:-1, inLoop:false, step:blk.step };
      cursor++;
    }
  }
  return null;
}
ACT['wf-step-add'] = () => {
  const d = WF.draft; if (!d) return;
  wfSyncStepsFromBlocks(d.meta);
  if ((d.meta.steps || []).length >= 16) return;
  const n = d.meta.steps.length + 1;
  const step = { id:`step-${n}`, name:`Step ${n}`, type:'normal', role:'coding', model:'role', when:'always', checks:[], inputs:[], verdict:'', continues:'', optional:false, then:'continue', skills:[], secondOpinions:[], brief:'' };
  d.meta.blocks.push({ kind:'step', step });
  wfSyncStepsFromBlocks(d.meta);
  d.dirty = true;
  if (workflowsPageUp()) render();
};
ACT['wf-loop-add'] = () => {
  const d = WF.draft; if (!d) return;
  wfSyncStepsFromBlocks(d.meta);
  if ((d.meta.steps || []).length + 2 > 16) return;
  const n = (d.meta.blocks || []).filter(b => b.kind === 'loop').length + 1;
  const suffix = n > 1 ? `-${n}` : '';
  const workId = `work${suffix}`, verifyId = `verify${suffix}`;
  const loop = {
    kind:'loop',
    id:`loop-${n}`,
    name:`Work and verify${n > 1 ? ` ${n}` : ''}`,
    maxRounds:3,
    until:`${verifyId} checks pass`,
    onLimit:'pause',
    steps:[
      { id:workId, name:'Do the work', type:'normal', role:'coding', model:'role', when:'always', checks:[], inputs:[], verdict:'', continues:'self', optional:false, then:'continue', skills:[], secondOpinions:[], brief:'Complete the work and verify every requirement.' },
      { id:verifyId, name:'Check evidence', type:'review', role:'review', model:'role', when:'always', checks:[workId], inputs:[], verdict:'checklist', continues:'', optional:false, then:'continue', skills:[], secondOpinions:['memory'], brief:'' },
    ],
  };
  d.meta.blocks.push(loop);
  d.meta.format = 2;
  wfSyncStepsFromBlocks(d.meta);
  d.dirty = true;
  if (workflowsPageUp()) render();
};
ACT['wf-loop-rm'] = el => {
  const d = WF.draft, bIdx = Number(el.dataset.bidx);
  if (!d || !Number.isInteger(bIdx) || d.meta.blocks.length <= 1) return;
  d.meta.blocks.splice(bIdx, 1);
  wfSyncStepsFromBlocks(d.meta);
  d.dirty = true;
  if (workflowsPageUp()) render();
};
ACT['wf-loop-step-add'] = el => {
  const d = WF.draft, bIdx = Number(el.dataset.bidx);
  const blk = d?.meta?.blocks?.[bIdx];
  if (!blk || blk.kind !== 'loop' || (blk.steps || []).length >= 6 || (d.meta.steps || []).length >= 16) return;
  const n = d.meta.steps.length + 1;
  blk.steps.push({ id:`step-${n}`, name:`Step ${n}`, type:'normal', role:'coding', model:'role', when:'always', checks:[], inputs:[], verdict:'', continues:'', optional:false, then:'continue', skills:[], secondOpinions:[], brief:'' });
  wfSyncStepsFromBlocks(d.meta);
  d.dirty = true;
  if (workflowsPageUp()) render();
};
ACT['wf-block-up'] = el => {
  const d = WF.draft, bIdx = Number(el.dataset.bidx);
  if (!d || !Number.isInteger(bIdx) || bIdx <= 0) return;
  const [item] = d.meta.blocks.splice(bIdx, 1);
  d.meta.blocks.splice(bIdx - 1, 0, item);
  wfSyncStepsFromBlocks(d.meta);
  d.dirty = true;
  if (workflowsPageUp()) render();
};
ACT['wf-block-down'] = el => {
  const d = WF.draft, bIdx = Number(el.dataset.bidx);
  if (!d || !Number.isInteger(bIdx) || bIdx >= d.meta.blocks.length - 1) return;
  const [item] = d.meta.blocks.splice(bIdx, 1);
  d.meta.blocks.splice(bIdx + 1, 0, item);
  wfSyncStepsFromBlocks(d.meta);
  d.dirty = true;
  if (workflowsPageUp()) render();
};
ACT['wf-step-rm'] = el => {
  const d = WF.draft, idx = Number(el.dataset.idx);
  if (!d || !Number.isInteger(idx) || d.meta.steps.length <= 1) return;
  const loc = wfLocateFlatStep(d.meta, idx);
  if (!loc) return;
  if (loc.inLoop) {
    if (d.meta.blocks[loc.blkIdx].steps.length <= 1) return;
    d.meta.blocks[loc.blkIdx].steps.splice(loc.childIdx, 1);
  } else {
    d.meta.blocks.splice(loc.blkIdx, 1);
  }
  wfSyncStepsFromBlocks(d.meta);
  d.dirty = true;
  if (workflowsPageUp()) render();
};
ACT['wf-step-up'] = el => {
  const d = WF.draft, idx = Number(el.dataset.idx);
  const loc = d && Number.isInteger(idx) ? wfLocateFlatStep(d.meta, idx) : null;
  if (!loc) return;
  if (loc.inLoop) {
    if (loc.childIdx <= 0) return;
    const arr = d.meta.blocks[loc.blkIdx].steps;
    const [item] = arr.splice(loc.childIdx, 1);
    arr.splice(loc.childIdx - 1, 0, item);
  } else {
    if (loc.blkIdx <= 0) return;
    const [item] = d.meta.blocks.splice(loc.blkIdx, 1);
    d.meta.blocks.splice(loc.blkIdx - 1, 0, item);
  }
  wfSyncStepsFromBlocks(d.meta);
  d.dirty = true;
  if (workflowsPageUp()) render();
};
ACT['wf-step-down'] = el => {
  const d = WF.draft, idx = Number(el.dataset.idx);
  const loc = d && Number.isInteger(idx) ? wfLocateFlatStep(d.meta, idx) : null;
  if (!loc) return;
  if (loc.inLoop) {
    const arr = d.meta.blocks[loc.blkIdx].steps;
    if (loc.childIdx >= arr.length - 1) return;
    const [item] = arr.splice(loc.childIdx, 1);
    arr.splice(loc.childIdx + 1, 0, item);
  } else {
    if (loc.blkIdx >= d.meta.blocks.length - 1) return;
    const [item] = d.meta.blocks.splice(loc.blkIdx, 1);
    d.meta.blocks.splice(loc.blkIdx + 1, 0, item);
  }
  wfSyncStepsFromBlocks(d.meta);
  d.dirty = true;
  if (workflowsPageUp()) render();
};
ACT['wf-step-check'] = el => {
  const d = WF.draft, idx = Number(el.dataset.idx), ref = el.dataset.ref;
  const st = d?.meta?.steps?.[idx]; if (!st || !ref) return;
  st.checks ||= [];
  st.checks = st.checks.includes(ref) ? st.checks.filter(x => x !== ref) : [...st.checks, ref];
  d.dirty = true;
  if (workflowsPageUp()) render();
};
ACT['wf-step-input'] = el => {
  const d = WF.draft, idx = Number(el.dataset.idx), ref = el.dataset.ref;
  const st = d?.meta?.steps?.[idx]; if (!st || !ref) return;
  st.inputs ||= [];
  st.inputs = st.inputs.includes(ref) ? st.inputs.filter(x => x !== ref) : [...st.inputs, ref];
  wfSyncStepsFromBlocks(d.meta);
  d.dirty = true;
  if (workflowsPageUp()) render();
};
ACT['wf-step-add-skill'] = el => {
  const d = WF.draft, idx = Number(el.dataset.idx), st = d?.meta?.steps?.[idx];
  if (!st || typeof openMenu !== 'function') return;
  const avail = wfAllAvailableSkillIds(d).filter(x => !(st.skills || []).includes(x.id));
  openMenu(el, avail.length ? avail.map(x => ({ label:x.name, fn:() => { st.skills = [...(st.skills || []), x.id]; d.dirty = true; render(); } })) : [{ label:'No more skills', disabled:true }]);
};
ACT['wf-step-rm-skill'] = el => {
  const d = WF.draft, idx = Number(el.dataset.idx), id = el.dataset.id, st = d?.meta?.steps?.[idx];
  if (!st) return;
  st.skills = (st.skills || []).filter(x => x !== id);
  d.dirty = true;
  if (workflowsPageUp()) render();
};
ACT['wf-step-add-op'] = el => {
  const d = WF.draft, idx = Number(el.dataset.idx), st = d?.meta?.steps?.[idx];
  if (!st || typeof openMenu !== 'function') return;
  const avail = wfAllAvailableOpinionIds(d).filter(x => !(st.secondOpinions || []).includes(x.id));
  openMenu(el, avail.length ? avail.map(x => ({ label:x.name, fn:() => { st.secondOpinions = [...(st.secondOpinions || []), x.id]; d.dirty = true; render(); } })) : [{ label:'No more challengers', disabled:true }]);
};
ACT['wf-step-toggle-op'] = async el => {
  const d = WF.draft, { idx, id } = el.dataset, st = d?.meta.steps[idx];
  if (!st || WF.busy) return;
  // Each PATCH replaces a step's disabled list. Apply quick successive clicks in order.
  while (d.savingToggle) await d.savingToggle;
  if (WF.draft !== d || WF.busy) return;
  const previous = d.disabledChallengers[st.id] || [];
  const disabled = previous.includes(id) ? previous.filter(x => x !== id) : [...previous, id];
  d.disabledChallengers[st.id] = disabled;
  el.setAttribute('aria-pressed', String(!disabled.includes(id)));
  // Unsaved steps may not exist on disk yet. Save their settings with the draft.
  if (d.dirty) return;
  d.savingToggle = api(`/workflows/${encodeURIComponent(d.id)}`, {
    method:'PATCH', body:{ steps:{ [st.id]:{ disabledChallengers:disabled } } },
  }).then(takeWorkflows).catch(err => {
    d.disabledChallengers[st.id] = previous;
    if (WF.draft === d && workflowsPageUp()) render();
    toast(err.message || 'Could not save challenger settings.');
  }).finally(() => { d.savingToggle = null; });
  await d.savingToggle;
};
ACT['wf-step-rm-op'] = el => {
  const d = WF.draft, idx = Number(el.dataset.idx), id = el.dataset.id, st = d?.meta?.steps?.[idx];
  if (!st) return;
  st.secondOpinions = (st.secondOpinions || []).filter(x => x !== id);
  d.disabledChallengers[st.id] = (d.disabledChallengers[st.id] || []).filter(x => x !== id);
  d.dirty = true;
  if (workflowsPageUp()) render();
};
ACT['wf-helper-new'] = el => {
  const d = WF.draft, kind = el.dataset.kind; if (!d) return;
  const list = kind === 'skills' ? d.bundledSkills : d.bundledOpinions;
  const base = kind === 'skills' ? 'custom-skill' : 'custom-review';
  let id = base, n = 2;
  while (list.some(x => x.id === id)) id = `${base}-${n++}`;
  list.push({ path:`${kind}/${id}.md`, id, name:kind === 'skills' ? 'New skill' : 'New challenger', version:'1.0.0', description:'', author:'', text:'' });
  d.dirty = true;
  if (workflowsPageUp()) render();
};
ACT['wf-helper-copy'] = el => {
  const d = WF.draft, kind = el.dataset.kind; if (!d || typeof openMenu !== 'function') return;
  const list = kind === 'skills' ? d.bundledSkills : d.bundledOpinions;
  const source = kind === 'skills' ? (SKL.list || []) : ((typeof CHL !== 'undefined' ? CHL.list : null) || []);
  const avail = source.filter(x => x && x.id && !list.some(y => y.id === x.id));
  openMenu(el, avail.length ? avail.map(x => ({ label:x.name, fn:() => {
    list.push({ path:`${kind}/${x.id}.md`, id:x.id, name:x.name, version:'1.0.0', description:x.applies || '', author:'', text:kind === 'skills' ? (x.text || '') : (x.brief || '') });
    d.dirty = true;
    if (workflowsPageUp()) render();
  } })) : [{ label:'Nothing to add', disabled:true }]);
};
ACT['wf-helper-rm'] = el => {
  const d = WF.draft, kind = el.dataset.kind, idx = Number(el.dataset.idx);
  if (!d || !Number.isInteger(idx)) return;
  const list = kind === 'skills' ? d.bundledSkills : d.bundledOpinions;
  list.splice(idx, 1);
  d.dirty = true;
  if (workflowsPageUp()) render();
};
ACT['wf-next-add'] = () => {
  const d = WF.draft; if (!d) return;
  d.meta.next ||= [];
  if (d.meta.next.length < 3) d.meta.next.push({ label:'', ask:'' });
  d.dirty = true;
  if (workflowsPageUp()) render();
};
ACT['wf-next-rm'] = el => {
  const d = WF.draft, idx = Number(el.dataset.idx);
  if (!d || !Number.isInteger(idx)) return;
  d.meta.next.splice(idx, 1);
  d.dirty = true;
  if (workflowsPageUp()) render();
};

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  let wfDragIdx = -1;
  document.addEventListener('dragstart', e => {
    const card = e.target?.closest?.('.wf-step-card[data-step-idx]');
    if (!card) return;
    wfDragIdx = Number(card.dataset.stepIdx);
    card.classList.add('is-dragging');
    e.dataTransfer?.setData('text/plain', String(wfDragIdx));
  });
  document.addEventListener('dragover', e => {
    if (wfDragIdx < 0) return;
    const card = e.target?.closest?.('.wf-step-card[data-step-idx]');
    if (!card) return;
    e.preventDefault();
    card.classList.add('is-drop-over');
  });
  document.addEventListener('dragleave', e => {
    e.target?.closest?.('.wf-step-card')?.classList.remove('is-drop-over');
  });
  document.addEventListener('dragend', () => {
    wfDragIdx = -1;
    $$('.wf-step-card.is-dragging, .wf-step-card.is-drop-over').forEach(el => el.classList.remove('is-dragging', 'is-drop-over'));
  });
  document.addEventListener('drop', e => {
    if (wfDragIdx < 0) return;
    const card = e.target?.closest?.('.wf-step-card[data-step-idx]');
    if (!card || !WF.draft) return;
    e.preventDefault();
    const to = Number(card.dataset.stepIdx), from = wfDragIdx;
    wfDragIdx = -1;
    if (!Number.isInteger(to) || from === to) return;
    const src = wfLocateFlatStep(WF.draft.meta, from);
    const dst = wfLocateFlatStep(WF.draft.meta, to);
    if (!src || !dst) return;
    if (src.inLoop && dst.inLoop && src.blkIdx === dst.blkIdx) {
      const arr = WF.draft.meta.blocks[src.blkIdx].steps;
      const [moved] = arr.splice(src.childIdx, 1);
      arr.splice(dst.childIdx, 0, moved);
    } else if (!src.inLoop && !dst.inLoop) {
      const [moved] = WF.draft.meta.blocks.splice(src.blkIdx, 1);
      WF.draft.meta.blocks.splice(dst.blkIdx, 0, moved);
    } else {
      return;
    }
    wfSyncStepsFromBlocks(WF.draft.meta);
    WF.draft.dirty = true;
    if (workflowsPageUp()) render();
  });
  const onWfInput = e => {
    const t = e.target;
    if (!t) return;
    if (t.id === 'wfImportFile' && t.files?.[0]) {
      const file = t.files[0];
      t.value = '';
      file.text().then(async raw => {
        try {
          const bundle = JSON.parse(raw);
          const res = await api('/workflows/import', { method:'POST', body:{ bundle } });
          if (res?.workflows) takeWorkflows(res);
          else await loadWorkflows({ force:true });
          if (workflowsPageUp()) render();
        } catch (err) {
          const msg = err?.data?.errors?.[0]?.message || err?.message || 'Could not import workflow file.';
          if (typeof toast === 'function') toast(msg);
        }
      });
      return;
    }
    const d = WF.draft;
    if (!d || !t.closest?.('#wfEditor')) return;
    if (t.id === 'wfRawMd') {
      d.rawMd = t.value;
      d.dirty = true;
      return;
    }
    if ('wfLoop' in t.dataset) {
      const bIdx = Number(t.dataset.wfLoop), field = t.dataset.wfLfield, blk = d.meta.blocks?.[bIdx];
      if (!blk || blk.kind !== 'loop') return;
      if (field === 'maxRounds') blk.maxRounds = Math.max(1, Math.min(12, Number(t.value) || 3));
      else blk[field] = t.value;
      wfSyncStepsFromBlocks(d.meta);
      d.dirty = true;
      return;
    }
    if ('wfStep' in t.dataset) {
      const idx = Number(t.dataset.wfStep), field = t.dataset.wfField, st = d.meta.steps?.[idx];
      if (!st) return;
      if (field === 'optional') st.optional = Boolean(t.checked);
      else if (field === 'thenAsk') st.then = t.checked ? 'ask' : 'continue';
      else if (field === 'maxQuestions') {
        st[field] = Number(t.value) || 0;
      } else if (field === 'model') {
        if (t.value.startsWith('agent:')) { st.model = 'role'; d.stepAgents[st.id] = t.value.slice(6); }
        else { st.model = t.value === 'same' ? 'same' : 'role'; delete d.stepAgents[st.id]; }
        wfPaintModelNotes(d);
      } else if (field === 'type') {
        if (t.value === 'review' && st.type !== 'review' && !st.secondOpinions?.length) st.secondOpinions = ['memory'];
        st.type = t.value;
        if (st.type === 'review' && idx > 0 && !st.checks?.length) st.checks = [d.meta.steps[idx - 1].id];
        if (st.type === 'grill') { st.maxQuestions ||= 5; st.role ||= 'planning'; }
        wfSyncStepsFromBlocks(d.meta);
        d.dirty = true;
        if (workflowsPageUp()) render();
        return;
      } else {
        st[field] = t.value;
        if (field === 'role') wfPaintModelNotes(d);
        if (field === 'verdict' || field === 'continues' || field === 'skipWhen') wfSyncStepsFromBlocks(d.meta);
      }
      d.dirty = true;
      return;
    }
    if ('wfHelper' in t.dataset) {
      const list = t.dataset.wfHelper === 'skills' ? d.bundledSkills : d.bundledOpinions;
      const h = list?.[Number(t.dataset.wfHidx)];
      if (h) { h[t.dataset.wfHfield] = t.value; d.dirty = true; }
      return;
    }
    if ('wfAbout' in t.dataset) {
      d.meta[t.dataset.wfAbout] = t.value;
      d.dirty = true;
      if (t.dataset.wfAbout === 'description') {
        const el = $('#wfDescCount');
        if (el) { el.textContent = `${t.value.length} / 200`; el.classList.toggle('is-over', t.value.length > 200); }
      } else if (t.dataset.wfAbout === 'notFor') {
        const el = $('#wfNotForCount');
        if (el) { el.textContent = `${t.value.length} / 160`; el.classList.toggle('is-over', t.value.length > 160); }
      }
      return;
    }
    if ('wfNext' in t.dataset) {
      const n = d.meta.next?.[Number(t.dataset.wfNext)];
      if (n) { n[t.dataset.wfNfield] = t.value; d.dirty = true; }
    }
  };
  document.addEventListener('input', onWfInput);
  document.addEventListener('change', onWfInput);
}
