// A workflow's Markdown read and written.
// ---------- Workflows page & editor (workflows.js on the server) ----------
const workflowsPageUp = () => (S.route?.view === 'workflows' || S.route?.view === 'playbooks') && !S.quickStart && !S.newPage && !S.shelfPage && !(typeof window !== 'undefined' && window.PenEchoCanvasShell?.active);
function refreshWorkflowsPage() {
  if (!workflowsPageUp() || WF.promise || WF.busy || WF.draft || Date.now() - WF.at < 6000) return;
  const before = WF.sig;
  void loadWorkflows({ force:true }).then(() => { if (WF.sig !== before && typeof render === 'function') render(); });
}
function mountWorkflowsPage() {
  if (!workflowsPageUp()) return;
  if (WF.tab === 'market' && !S.route?.workflow) {
    const host = $('#wfMarketHost');
    if (host && typeof window !== 'undefined' && typeof window.wfMarketMount === 'function') {
      window.wfMarketMount(host);
    }
  }
}

// Parse flat front matter (`key: value` lines between --- delimiters).
function wfSplitFront(text) {
  const raw = String(text || '').replace(/\r\n/g, '\n');
  const m = raw.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) return { front:{}, body:raw };
  const front = {};
  for (const line of m[1].split('\n')) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const k = line.slice(0, idx).trim().toLowerCase();
    const v = line.slice(idx + 1).trim();
    if (k) front[k] = v;
  }
  return { front, body:m[2] || '' };
}
const wfSlugify = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'step';
const WF_LOOP_HEAD_RE = /^loop(?:\s+\d+)?(?:\s*[·:\-–—]\s*(.*))?$/i;
const WF_STEP_TYPES = ['normal', 'grill', 'review', 'auto'];

function wfSplitCsv(v) {
  return String(v || '').split(',').map(x => x.trim()).filter(Boolean);
}
function wfParseKvLines(lines) {
  const meta = {}, briefLines = [];
  let inMeta = true;
  for (const line of lines) {
    if (inMeta) {
      const kv = line.match(/^\s*-\s+([a-z][a-z0-9 _-]*?)\s*:\s*(.*)$/i);
      if (kv) { meta[kv[1].trim().toLowerCase()] = kv[2].trim(); continue; }
      if (!line.trim() && Object.keys(meta).length === 0) continue;
      inMeta = false;
    }
    briefLines.push(line);
  }
  return { meta, brief:briefLines.join('\n').trim() };
}
function wfBuildStepFromRaw(st, idx, loopMeta = null) {
  const m = st.meta || {};
  const type = WF_STEP_TYPES.includes(String(m.type || '').toLowerCase()) ? String(m.type).toLowerCase() : 'normal';
  const step = {
    id: m.id || wfSlugify(st.name || `step-${idx + 1}`),
    name: st.name || `Step ${idx + 1}`,
    type,
    role: wfRoleId(m.role) || (type === 'review' ? 'review' : type === 'grill' ? 'planning' : 'coding'),
    model: m.model === 'same' ? 'same' : 'role',
    when: m.when || 'always',
    checks: wfSplitCsv(m.checks),
    inputs: wfSplitCsv(m.inputs),
    verdict: m.verdict ? String(m.verdict).toLowerCase() : '',
    continues: m.continues || '',
    optional: m.optional === 'yes' || m.optional === 'true',
    then: m.then === 'ask' ? 'ask' : 'continue',
    skills: wfSplitCsv(m.skills),
    secondOpinions: wfChallengerIds({ challengers:wfSplitCsv(m.challengers), secondOpinions:wfSplitCsv(m['second opinions']) }),
    brief: st.brief || '',
  };
  if (type === 'grill') {
    step.maxQuestions = m['max questions'] ? Number(m['max questions']) || 5 : 5;
    const sw = String(m['skip when'] || '').trim().toLowerCase();
    step.skipWhen = sw === 'clear' || sw === 'never' ? sw : '';
  }
  if (loopMeta) {
    step.loopId = loopMeta.id;
    step.loopName = loopMeta.name;
    step.loopMaxRounds = loopMeta.maxRounds;
    step.loopUntil = loopMeta.until;
    step.loopOnLimit = loopMeta.onLimit;
    step.loopStepIndex = loopMeta.stepIndex;
  }
  return step;
}
function wfSyncStepsFromBlocks(meta) {
  if (!meta) return;
  const blocks = Array.isArray(meta.blocks) ? meta.blocks : [];
  const flat = [];
  let needsV2 = Number(meta.format) >= 2;
  for (const blk of blocks) {
    if (blk.kind === 'loop') {
      needsV2 = true;
      (blk.steps || []).forEach((st, ci) => {
        st.loopId = blk.id;
        st.loopName = blk.name;
        st.loopMaxRounds = Number(blk.maxRounds) || 3;
        st.loopUntil = blk.until || '';
        st.loopOnLimit = blk.onLimit || 'pause';
        st.loopStepIndex = ci;
        flat.push(st);
      });
    } else if (blk.step) {
      delete blk.step.loopId;
      delete blk.step.loopName;
      delete blk.step.loopMaxRounds;
      delete blk.step.loopUntil;
      delete blk.step.loopOnLimit;
      delete blk.step.loopStepIndex;
      if (blk.step.type === 'grill' || blk.step.verdict === 'checklist' || blk.step.inputs?.length || blk.step.continues === 'self') needsV2 = true;
      flat.push(blk.step);
    }
  }
  if (flat.length > 8) needsV2 = true;
  if (needsV2 && (Number(meta.format) || 1) < 2) meta.format = 2;
  meta.steps = flat;
}
function wfParseMarkdown(text, fallbackId = '') {
  const { front, body } = wfSplitFront(text);
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  let title = front.name || '', summaryLines = [], section = null;
  const rawSections = [], nextItems = [];
  let inFence = false, fenceChar = '', fenceLen = 0;
  for (const line of lines) {
    const fm = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (fm) {
      if (!inFence) { inFence = true; fenceChar = fm[1][0]; fenceLen = fm[1].length; }
      else if (fm[1][0] === fenceChar && fm[1].length >= fenceLen && !line.slice(line.indexOf(fm[1]) + fm[1].length).trim()) inFence = false;
    }
    if (!inFence) {
      const h1 = line.match(/^#\s+(.+)$/);
      if (h1 && !section) { if (!title) title = h1[1].trim(); continue; }
      const h2 = line.match(/^##\s+(.+)$/);
      if (h2) {
        const heading = h2[1].trim();
        if (/^next$/i.test(heading)) { section = { kind:'next' }; continue; }
        const loopM = heading.match(WF_LOOP_HEAD_RE);
        if (loopM) {
          section = { kind:'loop', name:String(loopM[1] || '').trim() || 'Loop', headerLines:[], children:[], curChild:null };
          rawSections.push(section);
          continue;
        }
        const stepName = heading.replace(/^step(?:\s+\d+)?\s*[·:.\-–—]\s*/i, '').trim() || heading;
        section = { kind:'step', name:stepName, lines:[] };
        rawSections.push(section);
        continue;
      }
      if (section?.kind === 'loop') {
        const h3 = line.match(/^###\s+(.+)$/);
        if (h3) {
          const heading = h3[1].trim();
          const childName = heading.replace(/^step(?:\s+\d+)?\s*[·:.\-–—]\s*/i, '').trim() || heading;
          section.curChild = { name:childName, lines:[] };
          section.children.push(section.curChild);
          continue;
        }
      }
    }
    if (!section) { summaryLines.push(line); continue; }
    if (section.kind === 'next') {
      const m = line.match(/^\s*-\s+([^|]+?)\s*\|\s*(.+)$/);
      if (m) nextItems.push({ label:m[1].trim(), ask:m[2].trim() });
      continue;
    }
    if (section.kind === 'loop') {
      if (section.curChild) section.curChild.lines.push(line);
      else section.headerLines.push(line);
      continue;
    }
    section.lines.push(line);
  }
  const blocks = [];
  const steps = [];
  let flatIdx = 0;
  for (const sec of rawSections) {
    if (sec.kind === 'loop') {
      const { meta:lm } = wfParseKvLines(sec.headerLines);
      const loopId = lm.id || wfSlugify(sec.name || `loop-${blocks.length + 1}`);
      const maxRounds = lm['max rounds'] ? Number(lm['max rounds']) || 3 : 3;
      const until = lm.until || '';
      const onLimit = ['pause', 'continue', 'finish'].includes(String(lm['on limit'] || '').toLowerCase())
        ? String(lm['on limit']).toLowerCase()
        : 'pause';
      const loopSteps = sec.children.map((child, ci) => {
        const parsed = wfParseKvLines(child.lines);
        const st = wfBuildStepFromRaw({ name:child.name, meta:parsed.meta, brief:parsed.brief }, flatIdx++, {
          id:loopId, name:sec.name, maxRounds, until, onLimit, stepIndex:ci,
        });
        steps.push(st);
        return st;
      });
      blocks.push({ kind:'loop', id:loopId, name:sec.name, maxRounds, until, onLimit, steps:loopSteps });
    } else {
      const parsed = wfParseKvLines(sec.lines);
      const st = wfBuildStepFromRaw({ name:sec.name, meta:parsed.meta, brief:parsed.brief }, flatIdx++, null);
      steps.push(st);
      blocks.push({ kind:'step', step:st });
    }
  }
  const formatNum = Number(front.format) || 1;
  const fallbackSteps = [{ id:'work', name:'Work', type:'normal', role:'coding', model:'role', when:'always', checks:[], inputs:[], verdict:'', continues:'', optional:false, then:'continue', skills:[], secondOpinions:[], brief:'' }];
  return {
    format: formatNum,
    needsNewer: formatNum > 2,
    id: front.id || fallbackId || 'new-workflow',
    name: front.name || title || 'New workflow',
    version: front.version || '1.0.0',
    description: front.description || '',
    notFor: front['not for'] || '',
    author: front.author || '',
    license: front.license || '',
    auto: front.auto === undefined ? true : !/^(?:no|false)$/i.test(String(front.auto).trim()),
    maxWorks: (front['max runs'] || front['max works']) ? Number(front['max runs'] || front['max works']) : 0,
    summary: summaryLines.join('\n').trim(),
    blocks: blocks.length ? blocks : [{ kind:'step', step:fallbackSteps[0] }],
    steps: steps.length ? steps : fallbackSteps,
    next: nextItems,
  };
}
function wfSerializeStepMd(st, level, num, format) {
  const hashes = level === 3 ? '###' : '##';
  const head = [`${hashes} Step ${num} · ${String(st.name || `Step ${num}`).trim()}`];
  head.push(`- id: ${String(st.id || wfSlugify(st.name || `step-${num}`)).trim()}`);
  head.push(`- type: ${st.type || 'normal'}`);
  if (st.role) head.push(`- role: ${st.role === 'second-opinion' ? 'challenger' : st.role}`);
  if (st.model === 'same') head.push('- model: same');
  if (st.checks?.length) head.push(`- checks: ${st.checks.join(', ')}`);
  if (st.type === 'review' && st.verdict && (format >= 2 && st.verdict !== 'severity')) head.push(`- verdict: ${st.verdict}`);
  if (st.inputs?.length) head.push(`- inputs: ${st.inputs.join(', ')}`);
  if (st.when && st.when !== 'always') head.push(`- when: ${st.when}`);
  if (st.continues) head.push(`- continues: ${st.continues}`);
  if (st.type === 'grill' && st.maxQuestions && Number(st.maxQuestions) !== 5) head.push(`- max questions: ${Number(st.maxQuestions)}`);
  if (st.type === 'grill' && (st.skipWhen === 'clear' || st.skipWhen === 'never')) head.push(`- skip when: ${st.skipWhen}`);
  if (st.optional) head.push('- optional: yes');
  if (st.then === 'ask') head.push('- then: ask');
  if (st.skills?.length) head.push(`- skills: ${st.skills.join(', ')}`);
  const challengers = wfChallengerIds(st);
  if (challengers.length) head.push(`- challengers: ${challengers.join(', ')}`);
  const brief = String(st.brief || '').trim();
  return brief ? `${head.join('\n')}\n\n${brief}` : head.join('\n');
}
function wfSerializeMarkdown(meta) {
  const blocks = Array.isArray(meta.blocks) && meta.blocks.length
    ? meta.blocks
    : (meta.steps || []).map(step => ({ kind:'step', step }));
  const hasV2 = Number(meta.format) >= 2
    || blocks.some(b => b.kind === 'loop' || b.step?.type === 'grill' || b.step?.verdict === 'checklist' || b.step?.inputs?.length || b.step?.continues === 'self')
    || (meta.steps || []).length > 8;
  const format = Number(meta.format) > 2 ? Number(meta.format) : (hasV2 ? 2 : 1);
  const fm = [
    '---',
    `format: ${format}`,
    `id: ${String(meta.id || 'workflow').trim()}`,
    `name: ${String(meta.name || '').trim()}`,
    `version: ${String(meta.version || '1.0.0').trim()}`,
    `description: ${String(meta.description || '').replace(/\s+/g, ' ').trim()}`,
    `not for: ${String(meta.notFor || '').replace(/\s+/g, ' ').trim()}`,
    ...(meta.author ? [`author: ${String(meta.author).trim()}`] : []),
    ...(meta.license ? [`license: ${String(meta.license).trim()}`] : []),
    ...(meta.auto === false ? ['auto: no'] : []),
    ...(meta.maxWorks > 0 ? [`${format >= 2 ? 'max runs' : 'max works'}: ${Number(meta.maxWorks)}`] : []),
    '---',
  ];
  const parts = [fm.join('\n'), `# ${String(meta.name || 'Workflow').trim()}`];
  if (String(meta.summary || '').trim()) parts.push(String(meta.summary).trim());
  let topNum = 0;
  for (const blk of blocks) {
    if (blk.kind === 'loop') {
      const head = [`## Loop · ${String(blk.name || 'Loop').trim()}`];
      if (blk.id) head.push(`- id: ${blk.id}`);
      if (blk.maxRounds) head.push(`- max rounds: ${Number(blk.maxRounds)}`);
      if (blk.until) head.push(`- until: ${blk.until}`);
      if (blk.onLimit) head.push(`- on limit: ${blk.onLimit}`);
      const kids = (blk.steps || []).map((st, ci) => wfSerializeStepMd(st, 3, ci + 1, format));
      parts.push([head.join('\n'), ...kids].join('\n\n'));
    } else if (blk.step) {
      topNum += 1;
      parts.push(wfSerializeStepMd(blk.step, 2, topNum, format));
    }
  }
  const next = (meta.next || []).filter(n => n && (n.label || '').trim() && (n.ask || '').trim()).slice(0, 3);
  if (next.length) {
    parts.push(`## Next\n${next.map(n => `- ${n.label.trim()} | ${n.ask.trim()}`).join('\n')}`);
  }
  return parts.join('\n\n') + '\n';
}
function wfParseHelperMd(path, text) {
  const { front, body } = wfSplitFront(text);
  const fileId = String(path || '').replace(/^(skills|challengers|second-opinions)\//, '').replace(/\.md$/i, '');
  return {
    path,
    id: front.id || fileId || 'helper',
    name: front.name || fileId || 'Untitled',
    version: front.version || '1.0.0',
    description: front.description || '',
    author: front.author || '',
    source: front.source || '',
    license: front.license || '',
    text: body.trim(),
  };
}
function wfSerializeHelperMd(h) {
  const fm = [
    '---',
    `id: ${String(h.id || 'helper').trim()}`,
    `name: ${String(h.name || '').trim()}`,
    `version: ${String(h.version || '1.0.0').trim()}`,
    ...(h.description ? [`description: ${String(h.description).replace(/\s+/g, ' ').trim()}`] : []),
    ...(h.source ? [`source: ${String(h.source).trim()}`] : []),
    ...(h.license ? [`license: ${String(h.license).trim()}`] : []),
    ...(h.author && !h.source ? [`author: ${String(h.author).trim()}`] : []),
    '---',
  ];
  return `${fm.join('\n')}\n\n${String(h.text || '').trim()}\n`;
}

function wfBuildDraft(detail) {
  const files = Array.isArray(detail?.files) ? detail.files.map(f => ({ path:f.path, text:f.text || '' })) : [];
  const mainFile = files.find(f => f.path === 'workflow.md');
  const rawMd = mainFile ? mainFile.text : wfSerializeMarkdown({
    format:1, id:detail?.id || 'new-workflow', name:detail?.name || 'New workflow', version:detail?.version || '1.0.0',
    description:detail?.description || '', notFor:detail?.notFor || '', author:detail?.author || '', license:detail?.license || '',
    ...(detail?.auto === false ? { auto:false } : {}),
    steps: Array.isArray(detail?.steps) && detail.steps.length ? detail.steps : (detail?.chain || []).map(c => ({ ...c, model:'role', checks:[], continues:'', skills:[], brief:'' })),
  });
  const parsed = wfParseMarkdown(rawMd, detail?.id || '');
  const bundledSkills = files.filter(f => /^skills\/[^/]+\.md$/i.test(f.path)).map(f => wfParseHelperMd(f.path, f.text));
  const bundledOpinions = files.filter(f => WF_CHALLENGER_FILE.test(f.path)).map(f => wfParseHelperMd(f.path, f.text));
  const otherFiles = files.filter(f => f.path !== 'workflow.md' && !/^skills\/[^/]+\.md$/i.test(f.path) && !WF_CHALLENGER_FILE.test(f.path));
  const stepAgents = { ...(WF.stepAgents?.[detail?.id] || {}) };
  const disabledChallengers = {};
  if (detail?.stepAgents && typeof detail.stepAgents === 'object') {
    for (const [sid, val] of Object.entries(detail.stepAgents)) {
      if (Array.isArray(val?.disabledChallengers)) disabledChallengers[sid] = val.disabledChallengers;
      if (typeof val === 'string') stepAgents[sid] = val;
      else if (val && typeof val === 'object' && val.agent) stepAgents[sid] = val.agent;
    }
  }
  if (Array.isArray(detail?.steps)) {
    for (const st of detail.steps) {
      if (st?.id && Array.isArray(st.disabledChallengers)) disabledChallengers[st.id] = st.disabledChallengers;
      if (st?.id && st?.agent) stepAgents[st.id] = st.agent;
    }
  }
  return {
    id: detail?.id || parsed.id,
    source: detail?.source || 'mine',
    customised: Boolean(detail?.customised),
    meta: parsed,
    rawMd,
    bundledSkills,
    bundledOpinions,
    otherFiles,
    stepAgents,
    disabledChallengers,
    dirty: false,
  };
}
function wfDraftFiles(d) {
  const md = WF.editRaw ? d.rawMd : wfSerializeMarkdown(d.meta);
  return [
    { path:'workflow.md', text:md },
    ...d.bundledSkills.map(h => ({ path:`skills/${h.id}.md`, text:wfSerializeHelperMd(h) })),
    ...d.bundledOpinions.map(h => ({ path:h.path, text:wfSerializeHelperMd(h) })),
    ...d.otherFiles,
  ];
}
async function wfLoadDetail(id) {
  if (!id) return null;
  WF.detailLoading = id;
  WF.fieldErrors = [];
  try {
    const res = await api(`/workflows/${encodeURIComponent(id)}`);
    const wf = res?.workflow || res;
    if (wf && wf.id) {
      WF.detail = wf;
      WF.draft = wfBuildDraft(wf);
      WF.editId = wf.id;
    }
  } catch (err) {
    const fallback = workflowById(id);
    if (fallback) {
      WF.detail = fallback;
      WF.draft = wfBuildDraft(fallback);
      WF.editId = fallback.id;
    } else if (err?.status !== 404 && typeof toast === 'function') {
      toast(err.message);
    }
  } finally {
    if (WF.detailLoading === id) WF.detailLoading = '';
    if (workflowsPageUp() && typeof render === 'function') render();
  }
  return WF.draft;
}

function wfChainHTML(chain) {
  const steps = Array.isArray(chain) ? chain : [];
  if (!steps.length) return '';
  return `<div class="wf-chain" aria-label="Steps">${steps.map((st, idx) => {
    const cond = st.when && st.when !== 'always';
    const opt = Boolean(st.optional);
    const label = cond && !/if|when/i.test(st.name || '') ? `${st.name} (if serious)` : (st.name || st.id);
    return `${idx ? '<span class="wf-chain-arr" aria-hidden="true">→</span>' : ''}<span class="wf-chain-step${opt || cond ? ' is-cond' : ''}"${cond ? ` title="${esc(st.when)}"` : ''}>${esc(label)}</span>`;
  }).join('')}</div>`;
}
function wfErrFor(key, path = 'workflow.md') {
  const hit = (WF.fieldErrors || []).find(e => e && (!path || !e.path || e.path === path) && e.key === key);
  return hit ? `<p class="wf-field-err" role="alert">${esc(hit.message)}</p>` : '';
}
function wfSavedAgents() {
  return (S.presets?.presets || []).filter(x => x && x.id && x.available !== false);
}
function wfStepWhenOptions(steps, idx) {
  const earlierChecks = steps.slice(0, idx).filter(st => st.type === 'review' || (st.checks && st.checks.length > 0));
  const opts = [['always', 'Always']];
  for (const ch of earlierChecks) {
    const suffix = earlierChecks.length > 1 ? ` (${ch.name || ch.id})` : '';
    opts.push([`${ch.id} found P0 or P1`, `Only if the review finds P0 or P1${suffix}`]);
    opts.push([`${ch.id} found P0`, `Only if it finds P0${suffix}`]);
  }
  return opts;
}
function wfAllAvailableSkillIds(d) {
  const out = [], seen = new Set();
  for (const h of d.bundledSkills || []) { if (!seen.has(h.id)) { seen.add(h.id); out.push({ id:h.id, name:h.name || h.id, bundled:true }); } }
  for (const s of SKL.list || []) { if (!seen.has(s.id)) { seen.add(s.id); out.push({ id:s.id, name:s.name || s.id, bundled:false }); } }
  return out;
}
function wfAllAvailableOpinionIds(d) {
  const out = [], seen = new Set();
  for (const h of d.bundledOpinions || []) { if (!seen.has(h.id)) { seen.add(h.id); out.push({ id:h.id, name:h.name || h.id, bundled:true }); } }
  for (const c of (typeof CHL !== 'undefined' ? CHL.list : null) || []) { if (!seen.has(c.id)) { seen.add(c.id); out.push({ id:c.id, name:c.name || c.id, bundled:false }); } }
  return out;
}

// The saved agent the person gave this step, '' for none.
const wfStepOwnAgent = (d, st) => String(d?.stepAgents?.[st?.id] || '');
// Its model cannot carry on the conversation it would have: Step 1's is the one that chose the workflow, a fix step's is the step it continues.
function wfStepStartsFresh(d, idx) {
  const st = d.meta.steps?.[idx], own = wfStepOwnAgent(d, st);
  if (idx === 0) return Boolean(own || (st?.model !== 'same' && (WF.roles?.[st?.role] || []).length));
  return Boolean(own && st.continues) && wfStepOwnAgent(d, d.meta.steps.find(x => x.id === st.continues)) !== own;
}
function wfPaintModelNotes(d) {
  (d.meta.steps || []).forEach((_, i) => { const note = $(`#wfModelNote-${i}`); if (note) note.hidden = !wfStepStartsFresh(d, i); });
}
