// The workflow editor.
function wfStepCardHTML(d, st, idx, steps, { inLoop = false, loopBlkIdx = -1, loopChildIdx = -1, blockIdx = -1, blockCount = 1 } = {}) {
  const roles = wfAllRoles();
  const presets = wfSavedAgents();
  const availSkills = wfAllAvailableSkillIds(d);
  const availOpinions = wfAllAvailableOpinionIds(d);
  const skillLabel = id => availSkills.find(x => x.id === id)?.name || id;
  const opLabel = id => availOpinions.find(x => x.id === id)?.name || id;
  const own = wfStepOwnAgent(d, st);
  const modelVal = own ? `agent:${own}` : (st.model === 'same' ? 'same' : 'role');
  const whenOpts = wfStepWhenOptions(steps, idx);
  const curWhen = whenOpts.some(([v]) => v === st.when) ? st.when : 'always';
  const earlierSteps = steps.slice(0, idx);
  const isCheck = st.type === 'review';
  const isGrill = st.type === 'grill';
  const roleOptions = roles.map(([id, label]) => {
    const text = id === 'second-opinion' && typeof linesT === 'function' ? linesT(label) : label;
    return `<option value="${esc(id)}"${st.role === id ? ' selected' : ''}>${esc(text)}</option>`;
  }).join('');
  const modelOptions = `<option value="role"${modelVal === 'role' ? ' selected' : ''}>By role</option>
    <option value="same"${modelVal === 'same' ? ' selected' : ''}>The Task’s own agent</option>
    ${presets.map(p => `<option value="agent:${esc(p.id)}"${modelVal === `agent:${p.id}` ? ' selected' : ''}>${esc(p.name || p.id)}</option>`).join('')}`;
  const whenOptions = whenOpts.map(([v, label]) => `<option value="${esc(v)}"${curWhen === v ? ' selected' : ''}>${esc(label)}</option>`).join('');
  const checksHTML = (isCheck || (st.type === 'auto' && earlierSteps.length)) && earlierSteps.length
    ? `<div class="wf-field"><label>Checks</label><div class="wf-chips-row">${earlierSteps.map(prev => {
        const on = (st.checks || []).includes(prev.id);
        return `<button type="button" class="wf-pick-chip${on ? ' is-on' : ''}" data-act="wf-step-check" data-idx="${idx}" data-ref="${esc(prev.id)}" aria-pressed="${on}">${esc(prev.name || prev.id)}</button>`;
      }).join('')}</div>${wfErrFor(`steps.${st.id}.checks`) || wfErrFor(`steps.${idx}.checks`) || wfErrFor(`step:${st.id}:checks`)}</div>`
    : '';
  const inputsHTML = (d.meta.format >= 2 || (st.inputs && st.inputs.length > 0)) && !isCheck && earlierSteps.length
    ? `<div class="wf-field"><label>Inputs</label><div class="wf-chips-row">${earlierSteps.map(prev => {
        const on = (st.inputs || []).includes(prev.id);
        return `<button type="button" class="wf-pick-chip${on ? ' is-on' : ''}" data-act="wf-step-input" data-idx="${idx}" data-ref="${esc(prev.id)}" aria-pressed="${on}">${esc(prev.name || prev.id)}</button>`;
      }).join('')}</div>${wfErrFor(`steps.${st.id}.inputs`)}</div>`
    : '';
  const reviewVerdictHTML = isCheck && (d.meta.format >= 2 || inLoop)
    ? `<div class="wf-field"><label for="wfVerdict-${idx}">Verdict</label><select id="wfVerdict-${idx}" data-wf-step="${idx}" data-wf-field="verdict"><option value="severity"${(st.verdict || 'severity') === 'severity' ? ' selected' : ''}>Severity (P0–P3)</option><option value="checklist"${st.verdict === 'checklist' ? ' selected' : ''}>Checklist (PASS / FAIL)</option></select></div>`
    : '';
  const grillOptsHTML = isGrill
    ? `<div class="wf-field"><label for="wfMaxQ-${idx}">Max questions</label><input id="wfMaxQ-${idx}" type="number" min="1" max="8" data-wf-step="${idx}" data-wf-field="maxQuestions" value="${esc(st.maxQuestions || 5)}"></div>
       <div class="wf-field"><label for="wfSkipWhen-${idx}">Fast-pass</label><select id="wfSkipWhen-${idx}" data-wf-step="${idx}" data-wf-field="skipWhen"><option value=""${!st.skipWhen ? ' selected' : ''}>Auto (checklist or "just run")</option><option value="clear"${st.skipWhen === 'clear' ? ' selected' : ''}>Skip when request is clear</option><option value="never"${st.skipWhen === 'never' ? ' selected' : ''}>Never skip</option></select></div>`
    : '';
  const continuesHTML = !isCheck && (inLoop || earlierSteps.length)
    ? `<div class="wf-field"><label for="wfCont-${idx}">Continues</label><select id="wfCont-${idx}" data-wf-step="${idx}" data-wf-field="continues"><option value=""${!st.continues ? ' selected' : ''}>Fresh conversation</option>${inLoop ? `<option value="self"${st.continues === 'self' ? ' selected' : ''}>Self (previous loop round)</option>` : ''}${earlierSteps.map(prev => `<option value="${esc(prev.id)}"${st.continues === prev.id ? ' selected' : ''}>${esc(prev.name || prev.id)}</option>`).join('')}</select></div>`
    : '';
  const skillsChips = (st.skills || []).map(sid => `<span class="wf-tag is-skill"><span>${esc(skillLabel(sid))}</span><button type="button" data-act="wf-step-rm-skill" data-idx="${idx}" data-id="${esc(sid)}" aria-label="Remove ${esc(skillLabel(sid))}">${ic('x', 11)}</button></span>`).join('');
  const opError = wfErrFor(`steps.${st.id}.secondOpinions`) || wfErrFor(`steps.${idx}.secondOpinions`) || wfErrFor(`steps.${idx}.second opinions`);
  const opChips = (st.secondOpinions || []).map(oid => {
    const on = !d.disabledChallengers[st.id]?.includes(oid);
    const name = esc(opLabel(oid));
    return `<span class="wf-tag is-second">
      <button type="button" class="wf-op-toggle" data-act="wf-step-toggle-op" data-idx="${idx}" data-id="${esc(oid)}" aria-pressed="${on}">
        <span>${name}</span><span aria-hidden="true" class="wf-op-on">On</span><span aria-hidden="true" class="wf-op-off">Off</span>
      </button>
      <button type="button" data-act="wf-step-rm-op" data-idx="${idx}" data-id="${esc(oid)}" aria-label="Remove ${name}">${ic('x', 11)}</button>
    </span>`;
  }).join('');
  const canUp = inLoop ? loopChildIdx > 0 : blockIdx > 0;
  const canDown = inLoop ? loopChildIdx < ((d.meta.blocks[loopBlkIdx]?.steps?.length || 1) - 1) : blockIdx < blockCount - 1;
  const canRm = inLoop ? (d.meta.blocks[loopBlkIdx]?.steps?.length || 0) > 1 : steps.length > 1;
  return `<article class="wf-step-card${inLoop ? ' is-in-loop' : ''}" data-step-idx="${idx}" draggable="${inLoop ? 'false' : 'true'}">
    <header class="wf-step-head">
      <span class="wf-step-num" title="${inLoop ? 'Loop step' : 'Drag to reorder'}">${inLoop ? `${loopChildIdx + 1}` : `${idx + 1}`}</span>
      <input type="text" class="wf-step-name" data-wf-step="${idx}" data-wf-field="name" value="${esc(st.name)}" placeholder="Step name" aria-label="Step ${idx + 1} name" maxlength="60">
      <div class="wf-step-acts">
        <button type="button" class="btn sm" data-act="wf-step-up" data-idx="${idx}"${!canUp ? ' disabled' : ''}>Move up</button>
        <button type="button" class="btn sm" data-act="wf-step-down" data-idx="${idx}"${!canDown ? ' disabled' : ''}>Move down</button>
        ${canRm ? `<button type="button" class="btn sm sch-danger-text" data-act="wf-step-rm" data-idx="${idx}">Remove</button>` : ''}
      </div>
    </header>
    ${wfErrFor(`steps.${st.id}.id`) || wfErrFor(`steps.${idx}.name`) || wfErrFor(`step:${st.id}:id`) || wfErrFor(`steps.${idx}.id`)}
    <div class="wf-step-grid">
      <div class="wf-field"><label for="wfKind-${idx}">Kind</label><select id="wfKind-${idx}" data-wf-step="${idx}" data-wf-field="type"><option value="normal"${st.type === 'normal' ? ' selected' : ''}>Run</option><option value="grill"${st.type === 'grill' ? ' selected' : ''}>Grill (clarify)</option><option value="review"${st.type === 'review' ? ' selected' : ''}>Review</option><option value="auto"${st.type === 'auto' ? ' selected' : ''}>Split into subtasks</option></select>${wfErrFor(`steps.${st.id}.type`) || wfErrFor(`steps.${idx}.type`)}</div>
      <div class="wf-field"><label for="wfRole-${idx}">Role</label><select id="wfRole-${idx}" data-wf-step="${idx}" data-wf-field="role">${roleOptions}</select>${wfErrFor(`steps.${st.id}.role`) || wfErrFor(`steps.${idx}.role`)}</div>
      <div class="wf-field"><label for="wfModel-${idx}">Model</label><select id="wfModel-${idx}" data-wf-step="${idx}" data-wf-field="model">${modelOptions}</select><p class="wf-model-note" id="wfModelNote-${idx}"${wfStepStartsFresh(d, idx) ? '' : ' hidden'}>A different model starts a new conversation</p></div>
      <div class="wf-field"><label for="wfWhen-${idx}">Runs</label><select id="wfWhen-${idx}" data-wf-step="${idx}" data-wf-field="when"${idx === 0 ? ' disabled' : ''}>${whenOptions}</select>${wfErrFor(`steps.${st.id}.when`) || wfErrFor(`steps.${idx}.when`)}</div>
      ${reviewVerdictHTML}
      ${grillOptsHTML}
      ${continuesHTML}
    </div>
    ${checksHTML}
    ${inputsHTML}
    <div class="wf-step-helpers">
      <div class="wf-field"><label>Skills</label><div class="wf-chips-row">${skillsChips}<button type="button" class="btn sm" data-act="wf-step-add-skill" data-idx="${idx}">${ic('plus', 12)}<span>Add skill</span></button></div>${wfErrFor(`steps.${st.id}.skills`) || wfErrFor(`steps.${idx}.skills`)}</div>
      ${isCheck || (st.checks || []).length || opChips ? `<div class="wf-field"><label>Challengers</label><div class="wf-chips-row">${opChips}<button type="button" class="btn sm" data-act="wf-step-add-op" data-idx="${idx}">${ic('plus', 12)}<span>Add challenger</span></button></div>${opError}</div>` : ''}
    </div>
    ${!isCheck || st.brief ? `<div class="wf-field"><label for="wfBrief-${idx}">Brief</label><textarea id="wfBrief-${idx}" class="wf-brief" rows="3" data-wf-step="${idx}" data-wf-field="brief" placeholder="What the agent should do in this step">${esc(st.brief || '')}</textarea>${wfErrFor(`steps.${st.id}.brief`) || wfErrFor(`steps.${idx}.brief`)}</div>` : ''}
    <div class="wf-step-flags">
      <label class="wf-check"><input type="checkbox" data-wf-step="${idx}" data-wf-field="optional"${st.optional ? ' checked' : ''}><span>Optional</span></label>
      <label class="wf-check"><input type="checkbox" data-wf-step="${idx}" data-wf-field="thenAsk"${st.then === 'ask' ? ' checked' : ''}><span>Stop and ask after this step</span></label>
    </div>
  </article>`;
}
function wfEditorStepsHTML(d) {
  wfSyncStepsFromBlocks(d.meta);
  const steps = d.meta.steps || [];
  const blocks = d.meta.blocks || [];
  const maxSteps = d.meta.format >= 2 ? 16 : 16;
  let flatIdx = 0;
  const items = blocks.map((blk, bIdx) => {
    if (blk.kind === 'loop') {
      const reviewCandidates = (blk.steps || []).filter(s => s.type === 'review');
      const untilOpts = [];
      for (const rs of reviewCandidates) {
        untilOpts.push(`${rs.id} checks pass`, `${rs.id} clean`, `${rs.id} no P0`);
      }
      if (blk.until && !untilOpts.includes(blk.until)) untilOpts.unshift(blk.until);
      const childCards = (blk.steps || []).map((st, ci) => {
        const myIdx = flatIdx++;
        return wfStepCardHTML(d, st, myIdx, steps, { inLoop:true, loopBlkIdx:bIdx, loopChildIdx:ci, blockIdx:bIdx, blockCount:blocks.length });
      }).join('');
      return `<section class="wf-loop-card" data-loop-idx="${bIdx}">
        <header class="wf-loop-head">
          <span class="wf-badge">Loop</span>
          <input type="text" class="wf-step-name" data-wf-loop="${bIdx}" data-wf-lfield="name" value="${esc(blk.name || 'Loop')}" placeholder="Loop name" maxlength="60">
          <div class="wf-step-acts">
            <button type="button" class="btn sm" data-act="wf-block-up" data-bidx="${bIdx}"${bIdx === 0 ? ' disabled' : ''}>Move up</button>
            <button type="button" class="btn sm" data-act="wf-block-down" data-bidx="${bIdx}"${bIdx === blocks.length - 1 ? ' disabled' : ''}>Move down</button>
            ${blocks.length > 1 ? `<button type="button" class="btn sm sch-danger-text" data-act="wf-loop-rm" data-bidx="${bIdx}">Remove loop</button>` : ''}
          </div>
        </header>
        ${wfErrFor(`loops.${blk.id}`) || wfErrFor(`loops.${blk.id}.until`)}
        <div class="wf-step-grid wf-loop-grid">
          <div class="wf-field"><label for="wfLoopMax-${bIdx}">Max rounds (1–12)</label><input id="wfLoopMax-${bIdx}" type="number" min="1" max="12" data-wf-loop="${bIdx}" data-wf-lfield="maxRounds" value="${esc(blk.maxRounds || 3)}"></div>
          <div class="wf-field"><label for="wfLoopUntil-${bIdx}">Until</label>${untilOpts.length ? `<select id="wfLoopUntil-${bIdx}" data-wf-loop="${bIdx}" data-wf-lfield="until">${untilOpts.map(u => `<option value="${esc(u)}"${blk.until === u ? ' selected' : ''}>${esc(u)}</option>`).join('')}</select>` : `<input id="wfLoopUntil-${bIdx}" type="text" data-wf-loop="${bIdx}" data-wf-lfield="until" value="${esc(blk.until || '')}" placeholder="verify checks pass">`}</div>
          <div class="wf-field"><label for="wfLoopLimit-${bIdx}">On limit</label><select id="wfLoopLimit-${bIdx}" data-wf-loop="${bIdx}" data-wf-lfield="onLimit"><option value="pause"${(blk.onLimit || 'pause') === 'pause' ? ' selected' : ''}>Pause for review</option><option value="continue"${blk.onLimit === 'continue' ? ' selected' : ''}>Continue to next step</option><option value="finish"${blk.onLimit === 'finish' ? ' selected' : ''}>Finish as-is</option></select></div>
        </div>
        <div class="wf-loop-body">${childCards}</div>
        ${(blk.steps || []).length < 6 && steps.length < maxSteps ? `<div class="wf-loop-foot"><button type="button" class="btn sm" data-act="wf-loop-step-add" data-bidx="${bIdx}">${ic('plus', 12)}<span>Add step in loop</span></button></div>` : ''}
      </section>`;
    }
    const myIdx = flatIdx++;
    return wfStepCardHTML(d, blk.step, myIdx, steps, { inLoop:false, blockIdx:bIdx, blockCount:blocks.length });
  }).join('');
  return `<div class="wf-steps-list" id="wfStepsList">${items}</div>
    <div class="wf-steps-foot">${steps.length < maxSteps ? `<button type="button" class="btn" data-act="wf-step-add">${ic('plus', 14)}<span>Add step</span></button>` : ''}${steps.length + 2 <= maxSteps ? `<button type="button" class="btn" data-act="wf-loop-add">${ic('plus', 14)}<span>Add loop</span></button>` : ''}</div>`;
}
function wfEditorHelpersHTML(d, kind) {
  const isSkill = kind === 'skills';
  const list = isSkill ? d.bundledSkills : d.bundledOpinions;
  const label = isSkill ? 'Skill' : 'Challenger';
  const addFromLabel = isSkill ? 'Add from your Skills' : 'Add from your Challengers';
  const newLabel = isSkill ? 'New skill' : 'New challenger';
  const rows = list.length
    ? list.map((h, idx) => `<article class="wf-helper-card">
        <header class="wf-helper-head">
          <input type="text" class="wf-helper-name" data-wf-helper="${kind}" data-wf-hidx="${idx}" data-wf-hfield="name" value="${esc(h.name)}" placeholder="Name" aria-label="${esc(label)} name" maxlength="60">
          <button type="button" class="btn sm sch-danger-text" data-act="wf-helper-rm" data-kind="${kind}" data-idx="${idx}">Remove</button>
        </header>
        ${wfErrFor('name', h.path)}
        <div class="wf-field"><label for="wfHDesc-${kind}-${idx}">Description</label><input id="wfHDesc-${kind}-${idx}" type="text" data-wf-helper="${kind}" data-wf-hidx="${idx}" data-wf-hfield="description" value="${esc(h.description || '')}" maxlength="200"></div>
        <div class="wf-field"><label for="wfHText-${kind}-${idx}">${isSkill ? 'What the agent is told' : 'What to check'}</label><textarea id="wfHText-${kind}-${idx}" class="wf-brief" rows="5" maxlength="8000" data-wf-helper="${kind}" data-wf-hidx="${idx}" data-wf-hfield="text">${esc(h.text || '')}</textarea>${wfErrFor('text', h.path)}</div>
      </article>`).join('')
    : `<p class="wf-empty-note">${isSkill ? 'No Skills bundled in this workflow yet.' : 'No Challengers bundled in this workflow yet.'}</p>`;
  return `<div class="wf-helper-bar">
      <button type="button" class="btn sm" data-act="wf-helper-new" data-kind="${kind}">${ic('plus', 13)}<span>${esc(newLabel)}</span></button>
      <button type="button" class="btn sm" data-act="wf-helper-copy" data-kind="${kind}">${ic(isSkill ? 'skill' : 'challenger', 13)}<span>${esc(addFromLabel)}</span></button>
    </div>
    <div class="wf-helper-list">${rows}</div>`;
}
function wfEditorAboutHTML(d) {
  const m = d.meta;
  const descLen = String(m.description || '').length;
  const notForLen = String(m.notFor || '').length;
  const nextRows = (m.next || []).map((n, idx) => `<div class="wf-next-row">
    <input type="text" data-wf-next="${idx}" data-wf-nfield="label" value="${esc(n.label || '')}" placeholder="Button label" aria-label="Next button ${idx + 1} label" maxlength="60">
    <input type="text" data-wf-next="${idx}" data-wf-nfield="ask" value="${esc(n.ask || '')}" placeholder="The Ask to send" aria-label="Next button ${idx + 1} Ask" maxlength="400">
    <button type="button" class="btn sm" data-act="wf-next-rm" data-idx="${idx}">Remove</button>
  </div>`).join('');
  return `<div class="wf-about-form">
    <div class="wf-field">
      <label for="wfAboutName">Name</label>
      <input id="wfAboutName" type="text" maxlength="40" data-wf-about="name" value="${esc(m.name || '')}">
      ${wfErrFor('name')}
    </div>
    <div class="wf-field">
      <div class="wf-field-head"><label for="wfAboutDesc">Description for the agent</label><span class="wf-char-cnt${descLen > 200 ? ' is-over' : ''}" id="wfDescCount">${descLen} / 200</span></div>
      <textarea id="wfAboutDesc" rows="3" maxlength="240" data-wf-about="description">${esc(m.description || '')}</textarea>
      ${wfErrFor('description')}
    </div>
    <div class="wf-field">
      <div class="wf-field-head"><label for="wfAboutNotFor">Not for</label><span class="wf-char-cnt${notForLen > 160 ? ' is-over' : ''}" id="wfNotForCount">${notForLen} / 160</span></div>
      <textarea id="wfAboutNotFor" rows="2" maxlength="200" data-wf-about="notFor">${esc(m.notFor || '')}</textarea>
      ${wfErrFor('not for') || wfErrFor('notFor')}
    </div>
    <div class="wf-about-grid">
      <div class="wf-field">
        <label for="wfAboutAuthor">Author</label>
        <input id="wfAboutAuthor" type="text" maxlength="60" data-wf-about="author" value="${esc(m.author || '')}">
        ${wfErrFor('author')}
      </div>
      <div class="wf-field">
        <label for="wfAboutLicense">Licence</label>
        <select id="wfAboutLicense" data-wf-about="license">${WF_LICENSES.map(l => `<option value="${esc(l)}"${(m.license || '') === l ? ' selected' : ''}>${l || 'None'}</option>`).join('')}</select>
        ${wfErrFor('license')}
      </div>
      <div class="wf-field">
        <label for="wfAboutVersion">Version</label>
        <input id="wfAboutVersion" type="text" maxlength="24" data-wf-about="version" value="${esc(m.version || '1.0.0')}" placeholder="1.0.0">
        ${wfErrFor('version')}
      </div>
    </div>
    <div class="wf-field">
      <label for="wfAboutSummary">Summary</label>
      <textarea id="wfAboutSummary" rows="2" maxlength="400" data-wf-about="summary">${esc(m.summary || '')}</textarea>
    </div>
    <div class="wf-field">
      <div class="wf-field-head"><label>Next buttons</label>${(m.next || []).length < 3 ? `<button type="button" class="btn sm" data-act="wf-next-add">${ic('plus', 12)}<span>Add next button</span></button>` : ''}</div>
      <div class="wf-next-list">${nextRows}</div>
    </div>
  </div>`;
}
function wfEditorHTML(id) {
  if (WF.detailLoading === id && !WF.draft) {
    return `<div class="sch-page"><div class="sch-loading" role="status"><span class="spin"></span><span>Loading workflow…</span></div></div>`;
  }
  if (!WF.draft || WF.draft.id !== id) {
    if (WF.detailLoading !== id) void wfLoadDetail(id);
    return `<div class="sch-page"><div class="sch-loading" role="status"><span class="spin"></span><span>Loading workflow…</span></div></div>`;
  }
  const d = WF.draft;
  const tab = WF.editTab || 'steps';
  const readOnlyFuture = Boolean(d.meta?.needsNewer || (Number(d.meta?.format) || 1) > 2);
  const errBanner = readOnlyFuture
    ? `<div class="wf-err-banner" role="alert">Needs a newer PenEcho — this workflow uses format ${esc(d.meta.format)} and is read-only in this version.</div>`
    : (WF.fieldErrors.length ? `<div class="wf-err-banner" role="alert">${esc(WF.fieldErrors[0].message)}</div>` : '');
  const body = (WF.editRaw || readOnlyFuture)
    ? `<div class="wf-raw-wrap"><textarea id="wfRawMd" class="wf-raw-md" aria-label="workflow.md" spellcheck="false"${readOnlyFuture ? ' readonly' : ''}>${esc(d.rawMd)}</textarea></div>`
    : `<div class="seg wf-ed-tabs" role="tablist" aria-label="Workflow sections">${[
        ['steps', 'Steps'],
        ['skills', 'Skills'],
        ['challengers', 'Challengers'],
        ['about', 'About'],
      ].map(([k, lbl]) => `<button type="button" role="tab" aria-selected="${tab === k}" data-act="wf-ed-tab" data-tab="${k}">${esc(lbl)}</button>`).join('')}</div>
      <div class="wf-ed-panel" role="tabpanel">${tab === 'steps' ? wfEditorStepsHTML(d) : tab === 'skills' ? wfEditorHelpersHTML(d, 'skills') : tab === 'challengers' ? wfEditorHelpersHTML(d, 'challengers') : wfEditorAboutHTML(d)}</div>`;
  return `<div class="wf-page" id="wfEditor" data-wf="${esc(d.id)}">
    <div class="wf-inner">
      <header class="wf-ed-head">
        <div class="wf-ed-left">
          <button type="button" class="btn sm" data-act="wf-back">${ic('left', 14)}<span>Workflows</span></button>
          <h1>${esc(d.meta.name || d.id)}</h1>
          ${d.source !== 'mine' ? `<span class="wf-badge">${esc(wfSourceLabel(d))}</span>` : ''}
          ${d.customised ? '<span class="wf-badge is-custom">Customised</span>' : ''}
        </div>
        <div class="wf-ed-acts">
          ${!readOnlyFuture ? `<button type="button" class="btn sm" data-act="wf-ai" data-wf="${esc(d.id)}">${ic('spark', 14)}<span>Change with AI</span></button>` : ''}
          ${!readOnlyFuture ? `<button type="button" class="btn sm" data-act="wf-toggle-raw">${WF.editRaw ? 'Form editor' : 'Edit as text'}</button>` : ''}
          <button type="button" class="btn sm primary" id="wfSaveBtn" data-act="wf-save"${WF.busy || readOnlyFuture ? ' disabled' : ''}>Save</button>
        </div>
      </header>
      ${errBanner}
      ${body}
    </div>
  </div>`;
}
