// Who carried which part of a request: the bar between the steps and the result, and the bars beside Subtasks.
// The colour an agent has in every bar: its own family's, whichever program ran the model.
function lnAgentFamily(agentId = '', model = '') {
  const m = `${String(agentId || '').toLowerCase()} ${String(model || '').toLowerCase()}`;
  if (/\b(?:claude|opus|sonnet|haiku|fable|anthropic)\b/.test(m)) return 'cl';
  if (/\b(?:codex|gpt|o1|o3|o4|openai|astra|sol|pico)\b/.test(m)) return 'cx';
  if (/\b(?:gemini|antigravity|neon|carbon|hydrogen)\b/.test(m)) return 'ag';
  if (/\b(?:kimi|moonshot)\b/.test(m)) return 'ki';
  if (/\b(?:deepseek|dsh)\b/.test(m)) return 'ds';
  if (/\b(?:glm|zhipu)\b/.test(m)) return 'gl';
  if (/\b(?:qwen)\b/.test(m)) return 'qw';
  return 'def';
}
function lnParseDurationSec(str) {
  const s = String(str || '').trim();
  if (!s) return 0;
  let total = 0;
  const h = /(\d+)\s*h\b/i.exec(s); if (h) total += Number(h[1]) * 3600;
  const m = /(\d+)\s*(?:m|min)\b/i.exec(s); if (m) total += Number(m[1]) * 60;
  const sec = /(\d+)\s*s\b/i.exec(s); if (sec) total += Number(sec[1]);
  return total;
}
function lnSubTimelineMeta(x) {
  const works = (Array.isArray(x?.stations) ? x.stations : []).filter(s => isWork(s) && s.state !== 'todo' && s.off !== 'discarded');
  const segs = [];
  let switched = null;
  for (let i = 0; i < works.length; i++) {
    const w = works[i];
    const agId = w.agent || x.runAgent || x.agent || '';
    const name = (agId && agId !== 'you' && typeof agentInfo === 'function' ? agentInfo(agId)?.name : '') || agId || 'Agent';
    const fam = lnAgentFamily(agId, w.model || w.picked?.model || '');
    const ms = Number.isFinite(w.durationMs) && w.durationMs > 0 ? w.durationMs
      : (w.startedAt && w.endedAt && w.endedAt > w.startedAt) ? (w.endedAt - w.startedAt)
      : (w.state === 'active' && w.startedAt) ? Math.max(1000, Date.now() - w.startedAt)
      : 0;
    const sec = ms ? Math.max(1, Math.round(ms / 1000)) : lnParseDurationSec(w.took);
    const isStopped = w.state === 'error' || (w.state === 'off' && w.off === 'stopped');
    const isLimit = isStopped && (w.stopWhy === 'limit' || /limit|quota/i.test(String(w.stopWhy || w.why || '')));
    const nextW = works[i + 1];
    const nextAg = nextW ? ((nextW.agent && typeof agentInfo === 'function' ? agentInfo(nextW.agent)?.name : '') || nextW.agent || '') : '';
    const cut = Boolean(isStopped && nextW && nextW.agent && nextW.agent !== w.agent);
    if (cut && !switched) {
      switched = { from:name, to:nextAg || 'another agent', atSec:sec, limit:isLimit };
    }
    if (sec > 0 || cut) segs.push({ fam, name, agId, sec:sec || 60, cut, live:w.state === 'active' });
  }
  const totalSec = segs.reduce((n, g) => n + g.sec, 0);
  const switchNote = switched
    ? `${switched.from} ${switched.limit ? 'reached its usage limit' : 'stopped'}${switched.atSec ? ` at ${wfFormatDuration(switched.atSec * 1000)}` : ''}. ${switched.to} carried on from there.`
    : '';
  return { segs, totalSec, switched, switchNote };
}
// PenEcho's subtle signature, the Relay Baton: one bar between the steps and the result, a segment for each part, as wide as the time it took.
// A segment has the colour of the agent that carried that part, a Challenger's too (`is-chl` marks it); hovering floats the exact handoff trail with zero layout shift and echoes the row above.
function lnRelayBatonHTML(p, l, t, { afterWf = false, subs = [], resultRun = null } = {}) {
  const wfSteps = t?.workflow?.steps || [];
  const segs = [];
  let wfWorkIds = [];
  const turnSubs = [];
  const seenSubIds = new Set();
  const addSub = x => {
    if (!x || x.archived || x.closed || seenSubIds.has(x.id)) return;
    seenSubIds.add(x.id);
    turnSubs.push(x);
  };
  for (const x of subs || []) addSub(x);
  if (wfSteps.length && typeof subLinesOf === 'function') {
    for (const st of wfSteps) {
      if (st.type !== 'auto') continue;
      for (const x of subLinesOf(p, l)) {
        if (x && !x.archived && !x.closed && LINE_STATUS.workflowOwnsPart(st, x, () => x.stations?.find(LINE_STATUS.isWork)?.startedAt)) addSub(x);
      }
    }
  }
  if (wfSteps.length >= 2) {
    for (let i = 0; i < wfSteps.length; i++) {
      const st = wfSteps[i], station = st.workId ? stationById(l, st.workId) : null;
      const k = wfStepKind(st, station);
      if (!station || k === 'skip' || station.state === 'todo') continue;
      wfWorkIds.push(station.id);
      const agId = st.agentId || station.agent || '';
      const agName = (st.agent && st.agent !== agId) ? st.agent : ((agId && typeof agentInfo === 'function' ? agentInfo(agId)?.name : '') || st.agent || '');
      const shortAg = typeof wfAgentParts === 'function' ? (wfAgentParts(agName, agId, station).name || agName) : agName;
      const durMs = Number.isFinite(st.durationMs) && st.durationMs > 0 ? st.durationMs
        : (station.startedAt && station.endedAt && station.endedAt > station.startedAt) ? (station.endedAt - station.startedAt)
        : lnParseDurationSec(station.took) * 1000;
      const fam = lnAgentFamily(agId, station.model || station.picked?.model || st.agent || '');
      const durTxt = wfStepDurationText(st, station);
      segs.push({
        kind:'wf',
        echoKey:`wf:${st.id}`,
        stepId:st.id,
        echoKind:st.isChecking ? 'check' : st.fixes ? 'fix' : 'step',
        stepNum:i + 1,
        workId:station.id,
        name:st.name || `Step ${i + 1}`,
        ag:shortAg || 'Agent',
        fam,
        weight:Math.max(15000, durMs || 60000),
        durTxt,
        live:k === 'run',
        joiner:segs.length ? ' → ' : '',
      });
    }
  } else if (turnSubs.length >= 1) {
    for (let i = 0; i < turnSubs.length; i++) {
      const sub = turnSubs[i];
      const meta = lnSubTimelineMeta(sub);
      const subTitle = sub.title || sub.code || sub.slug || `Subtask ${i + 1}`;
      const shortTitle = typeof clipClean === 'function' ? clipClean(subTitle, 28) : subTitle;
      const collapsed = [];
      for (const g of meta.segs) {
        const prev = collapsed.at(-1);
        if (prev && prev.fam === g.fam && prev.name === g.name && !prev.cut) {
          prev.sec += g.sec;
          prev.live = prev.live || g.live;
          prev.cut = g.cut;
        } else {
          collapsed.push({ ...g });
        }
      }
      if (!collapsed.length) {
        const w = Array.isArray(sub.stations) ? (latestWork(sub) || [...sub.stations].reverse().find(isWork) || null) : null;
        const agId = w?.agent || sub.runAgent || sub.agent || '';
        const agName = (agId && agId !== 'you' && typeof agentInfo === 'function' ? agentInfo(agId)?.name : '') || agId || 'Agent';
        const fam = lnAgentFamily(agId, w?.model || w?.picked?.model || '');
        collapsed.push({ fam, name:agName, agId, sec:0, cut:false, live:lnSubStatusKind(sub) === 'working' });
      }
      const fallbackTook = Array.isArray(sub.stations) ? String(latestWork(sub)?.took || '') : '';
      for (let j = 0; j < collapsed.length; j++) {
        const g = collapsed[j];
        const shortAg = typeof wfAgentParts === 'function' ? (wfAgentParts(g.name, g.agId || '', null).name || g.name) : g.name;
        const durTxt = g.sec > 0 ? wfFormatDuration(g.sec * 1000) : (collapsed.length === 1 ? fallbackTook : '');
        const echoKey = collapsed.length > 1 ? `sub:${sub.id}:${j}` : `sub:${sub.id}`;
        segs.push({
          kind:'sub',
          echoKey,
          subId:sub.id,
          echoKind:'sub',
          stepNum:i + 1,
          workId:'',
          name:subTitle,
          tipName:shortTitle,
          ag:shortAg || 'Agent',
          fam:g.fam,
          weight:Math.max(15000, g.sec > 0 ? g.sec * 1000 : 60000),
          durTxt,
          live:Boolean(g.live),
          joiner:j > 0 ? ' → ' : (segs.length ? ' · ' : ''),
        });
      }
    }
    const subCount = segs.length;
    const subTotalW = segs.reduce((n, g) => n + g.weight, 0) || 60000;
    const runs = (t?.runs || []).filter(r => r?.s && r.s.state !== 'todo' && r.s.off !== 'discarded');
    const synthRun = resultRun || t?.mainRun || runs.findLast(r => r.s.state === 'done' && !r.isOp) || null;
    if (synthRun?.s) {
      const s = synthRun.s;
      const agId = synthRun.agent || s.agent || '';
      const agName = synthRun.agentName || ((agId && typeof agentInfo === 'function' ? agentInfo(agId)?.name : '') || agId || 'Agent');
      const shortAg = typeof wfAgentParts === 'function' ? (wfAgentParts(agName, agId, s).name || agName) : agName;
      const fam = lnAgentFamily(agId, s.model || s.picked?.model || '');
      const synthWeight = Math.max(15000, Math.round((subTotalW / Math.max(1, subCount)) * 0.5));
      segs.push({
        kind:'run',
        echoKey:`run:${s.id}`,
        stepId:'',
        echoKind:'synth',
        stepNum:segs.length + 1,
        workId:s.id,
        name:'Synthesis',
        tipName:'Synthesis',
        ag:shortAg || 'Agent',
        fam,
        weight:synthWeight,
        durTxt:'',
        live:s.state === 'active',
        joiner:' → ',
      });
    }
    for (const r of runs) {
      if (!r?.isOp || !r.s || r.s.id === synthRun?.s?.id) continue;
      const s = r.s;
      const agId = r.agent || s.agent || '';
      const agName = r.agentName || ((agId && typeof agentInfo === 'function' ? agentInfo(agId)?.name : '') || agId || 'Agent');
      const shortAg = typeof wfAgentParts === 'function' ? (wfAgentParts(agName, agId, s).name || agName) : agName;
      const durMs = (s.startedAt && s.endedAt && s.endedAt > s.startedAt) ? (s.endedAt - s.startedAt) : lnParseDurationSec(s.took) * 1000;
      const durTxt = durMs > 0 ? wfFormatDuration(durMs) : String(s.took || '');
      segs.push({
        kind:'run',
        echoKey:`run:${s.id}`,
        stepId:'',
        echoKind:'check',
        stepNum:segs.length + 1,
        workId:s.id,
        name:r.roleText || 'Challenger',
        ag:shortAg || 'Agent',
        fam:lnAgentFamily(agId, s.model || s.picked?.model || ''),
        weight:Math.max(15000, durMs || 60000),
        durTxt,
        live:s.state === 'active',
        joiner:' → ',
      });
    }
  } else if (!afterWf) {
    const runs = (t?.runs || []).filter(r => r?.s && r.s.state !== 'todo' && r.s.off !== 'discarded');
    if (runs.length >= 2) {
      for (let i = 0; i < runs.length; i++) {
        const r = runs[i], s = r.s;
        const agId = r.agent || s.agent || '';
        const agName = r.agentName || ((agId && typeof agentInfo === 'function' ? agentInfo(agId)?.name : '') || agId || 'Agent');
        const shortAg = typeof wfAgentParts === 'function' ? (wfAgentParts(agName, agId, s).name || agName) : agName;
        const durMs = (s.startedAt && s.endedAt && s.endedAt > s.startedAt) ? (s.endedAt - s.startedAt) : lnParseDurationSec(s.took) * 1000;
        const fam = lnAgentFamily(agId, s.model || s.picked?.model || '');
        const durTxt = durMs > 0 ? wfFormatDuration(durMs) : String(s.took || '');
        const label = r.isOp ? (r.roleText || 'Challenger') : (r.roleText || (i === 0 ? 'Run' : 'Follow-up'));
        segs.push({
          kind:'run',
          echoKey:`run:${s.id}`,
          stepId:'',
          echoKind:r.isOp ? 'check' : 'step',
          stepNum:i + 1,
          workId:s.id,
          name:label,
          ag:shortAg || 'Agent',
          fam,
          weight:Math.max(15000, durMs || 60000),
          durTxt,
          live:s.state === 'active',
          joiner:segs.length ? ' → ' : '',
        });
      }
    }
  }
  if (segs.length < 2) return '';
  const totalW = segs.reduce((n, g) => n + g.weight, 0) || 1;
  const line = esc(l.id);
  const wfStepsAttr = wfWorkIds.length > 1 ? ` data-wf-steps="${esc(wfWorkIds.join(','))}"` : '';
  const compactSubs = segs.length > 3;
  const segLabel = g => (compactSubs && g.kind === 'sub')
    ? `${g.ag}${g.durTxt ? ` (${g.durTxt})` : ''}`
    : `${g.ag} · ${g.tipName || g.name}${g.durTxt ? ` (${g.durTxt})` : ''}`;
  const trailText = segs.map((g, idx) => `${idx ? (g.joiner || ' → ') : ''}${segLabel(g)}`).join('');
  const trailHtml = segs.map((g, idx) => `${idx ? `<span class="lt-baton-arr" aria-hidden="true">${esc(g.joiner || ' → ')}</span>` : ''}<span class="lt-baton-step" data-baton-step="${esc(g.echoKey)}">${esc(segLabel(g))}</span>`).join('');
  const bars = segs.map(g => {
    const pct = Math.max(8, (g.weight / totalW) * 100).toFixed(1);
    const prefix = g.kind === 'wf' ? `Step ${g.stepNum}` : g.kind === 'sub' ? `Subtask ${g.stepNum}` : (g.echoKind === 'synth' ? 'Parent' : `Turn ${g.stepNum}`);
    const tip = `${prefix} · ${g.name} · ${g.ag}${g.durTxt ? ` · ${g.durTxt}` : ''}`;
    if (g.kind === 'sub') {
      return `<button type="button" class="lt-baton-seg is-${g.fam}${g.live ? ' is-live' : ''}" style="flex:${pct} 1 0%" data-act="open-line" data-line="${esc(g.subId)}" data-from-parent="${line}" data-echo-sub="${esc(g.subId)}" data-echo-kind="sub" data-baton-key="${esc(g.echoKey)}" title="${esc(tip)}" aria-label="${esc(tip)}"></button>`;
    }
    const echoAttr = g.kind === 'wf'
      ? ` data-echo-step="${esc(g.stepId)}" data-echo-kind="${esc(g.echoKind)}"`
      : ` data-echo-run="${esc(g.workId)}" data-echo-kind="${esc(g.echoKind)}"`;
    return `<button type="button" class="lt-baton-seg is-${g.fam}${g.echoKind === 'check' ? ' is-chl' : ''}${g.live ? ' is-live' : ''}" style="flex:${pct} 1 0%" data-act="line-work" data-line="${line}" data-step="${esc(g.workId)}"${wfStepsAttr}${echoAttr} data-baton-key="${esc(g.echoKey)}" title="${esc(tip)}" aria-label="${esc(tip)}"></button>`;
  }).join('');
  return `<div class="lt-baton" role="group" aria-label="${esc(`Model relay: ${trailText}`)}"><div class="lt-baton-rail"><div class="lt-baton-track">${bars}</div><div class="lt-baton-tip" aria-hidden="true" data-no-i18n>${trailHtml}</div></div></div>`;
}
