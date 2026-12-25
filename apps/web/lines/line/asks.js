// Asks on a Line: those sent, those waiting, and who runs them next.
function askItem(p, l, s) {
  const challengeBody = typeof challengeAskHTML === 'function' ? challengeAskHTML(l, s) : '';
  const written = challengeBody ? '' : applyPendingTasks(p, l, s, askOnly(s.text)), schedule = challengeBody ? { text:'', refs:[] } : scheduleAsksIn(written), said = schedule.text.trim(), long = !challengeBody && (said.length > LONG_WORDS || said.split('\n').length > LONG_LINES), open = S.openAsks?.has(s.id);
  const quotes = askQuotesHTML(l, s), tags = askTagsHTML(p, l, s);
  const pics = askPictures(p, l, s);
  if (!challengeBody && !said && !quotes && !schedule.refs.length && !pics && !tags && !s.unsent && !s.finishedAsk) return '';
  return `<section class="lp-ask ${s.unsent ? 'is-unsent' : ''}" id="item-${esc(s.id)}" data-step="${esc(s.id)}"${typeof fromMark === 'function' ? fromMark(l, s) : ''}>
    ${quotes}
    ${challengeBody || (said ? `<div class="lp-words words md-words ${long && !open ? 'clamped' : ''}">${wordsMd(said, p, { interactive: canToggleStepTask(l, s) })}</div>` : '')}
    ${schedule.refs.length ? scheduleAskHTML(schedule.refs) : ''}
    ${long ? `<button type="button" class="link lp-more" data-act="ask-more" data-step="${esc(s.id)}">${open ? 'Show less' : 'Show all'}</button>` : ''}
    ${tags}
    ${pics}
    ${s.finishedAsk ? finishedAskHTML(l, s) : ''}
    ${s.unsent ? unsentFoot(p, l, s) : nodeTools(l, s, [...toolCopy(s, askParts(p, l, s)), l.archived || l.closed ? '' : nodeTool('line-refer', 'refer', 'Refer to this in the box', s), deleteTool(l, s)], copiedNow(l, s))}
  </section>`;
}
// None of this is in the Markdown, which only says Not sent.
const defaultPresetAgent = () => (typeof defaultPreset === 'function' ? defaultPreset()?.agent || '' : '');
const unsentWanted = (p, l, s) => { const key = `${l.id}/${s.id}`; return S.handed?.[key]?.agent || S.askFor?.[key] || l.conversation?.agent || l.agent || defaultPresetAgent() || p.defaultAgent; };
function unsentAgent(p, l, s) {
  const list = availableAgents(), wanted = unsentWanted(p, l, s);
  return list.find(a => a.id === wanted) || list.find(a => a.app) || list[0] || null;
}
// The agent that last worked on this line itself, or in this project for pasting into an app. One that only reviewed a Work here did not work on it.
const lastWork = x => [...(x?.stations || [])].reverse().find(s => s.agent && s.agent !== 'you' && !isYours(s) && s.kind !== 'orch-review' && s.challenge?.role !== 'brief' && s.state !== 'todo') || null;
const workedOn = x => lastWork(x)?.agent || '';
const lineWorker = l => workedOn(l) || l?.conversation?.agent || '';
function lastWorker(p, l) {
  if (lineWorker(l)) return lineWorker(l);
  for (const x of [...allLines(p)].sort((a, b) => (b.statusAt || 0) - (a.statusAt || 0))) if (workedOn(x)) return workedOn(x);
  return '';
}
// Pasting may fall back on whichever agent is here, but going to an app must not. It goes to the agent this Ask was already pasted to, or to the one that last worked in this project. Before any agent has worked here, it stays a copy.
const openingAgent = (p, l, s) => { const wanted = S.handed?.[`${l.id}/${s.id}`]?.agent || lastWorker(p, l); return wanted ? availableAgents().find(a => a.id === wanted) || null : null; };
// A conversation already on this line has read its file, so your words are enough. Anywhere else, the file comes too.
const knowsLine = l => Boolean(l.conversation?.agent);
// With context also takes you to the agent's app when it can, and the arrow says so. The server has the last word when it is pressed.
const pasteOpens = (l, s) => { const a = S.thisComputer && !(l.running && !l.elsewhere) ? openingAgent(project(), l, s) : null; if (!a?.opens) return ''; if (a.opensIn === 'app') return `Copies, then opens ${appName(a)}`; const where = a.opensIn ? 'a terminal' : appName(a); return l.conversations?.[a.id] ? `Copies, then opens this conversation in ${where}` : `Copies, then starts a new conversation in ${where}`; };
const pasteButton = (l, s, context, primary) => { const opens = context ? pasteOpens(l, s) : ''; return `<button type="button" class="btn sm${primary ? ' unsent-go' : ''}" data-act="${context ? 'unsent-context' : 'unsent-plain'}" data-line="${esc(l.id)}" data-step="${esc(s.id)}"${opens ? ` title="${esc(opens)}"` : ''}>${ic('copy', 14)}Paste ${context ? 'with' : 'without'} context${opens ? ic('arrow', 13) : ''}</button>`; };
const pasteWithContext = (l, s) => S.handed?.[`${l.id}/${s.id}`]?.context !== false;
function pasteSplit(p, l, s) {
  const primary = !runAgent(p, l);
  return `<span class="paste-split">${pasteButton(l, s, pasteWithContext(l, s), primary)}<button type="button" class="btn sm paste-pick${primary ? ' unsent-go' : ''}" data-act="unsent-paste-pick" data-line="${esc(l.id)}" data-step="${esc(s.id)}" aria-haspopup="menu" aria-label="Choose paste mode" title="Choose paste mode">${ic('down', 14)}</button></span>`;
}
const unsentSecond = (done, step) => `<button type="button" class="btn sm${done.filesCopied ? '' : ' unsent-go'}" data-act="unsent-files" ${step}>${ic('clip', 14)}Copy ${esc(filesLabel(done))}</button>`;
// The agents PenEcho can run itself. An app alone, such as Kimi's without its command line, only takes a paste.
const runnableAgents = () => availableAgents().filter(a => a.runs !== false);
function draftStarter(l) {
  if (l.asking || (l.questions || []).some(q => !q.ticked) || isWaitingReplyLine(l)) return null;
  const latest = lastWork(l);
  const starter = stationById(l, l.draftStarterId || workflowForStep(l, latest?.id)?.step1WorkId) || latest;
  return starter && runnableAgents().some(a => a.id === starter.agent) ? starter : null;
}
// Prefer a manual pick, then the Step 1 executor, the last worker and finally the defaults.
function runAgent(p, l) {
  const list = runnableAgents(), pick = id => list.find(a => a.id === id);
  // A choice made for an earlier draft must not outlive the Run it started.
  if (S.runPickAt?.[l.id] !== undefined && S.runPickAt[l.id] !== (lastWork(l)?.id || '')) {
    delete S.runWith?.[l.id];
    delete S.runPresetOn?.[l.id];
    delete S.runPickAt[l.id];
  }
  if (!list.length) return null;
  return pick(S.runWith?.[l.id]) || pick(draftStarter(l)?.agent) || pick(lineWorker(l)) || pick(defaultPresetAgent()) || pick(p.defaultAgent) || pick('codex') || pick('claude') || list[0] || null;
}
// The agent working on this Task now (the latest one, when several are), so a draft can steer into it. Reviewers and briefs do not count.
const workingNow = l => (l?.running ? [...(l.stations || [])].reverse().find(s => s.state === 'active' && s.agent && s.agent !== 'you' && s.kind !== 'orch-review' && s.challenge?.role !== 'brief' && runnableAgents().some(a => a.id === s.agent)) : null) || null;
// The saved agent Run uses: the one picked on this line, else the last worker's saved agent, else PenEcho's default when Run goes to its runner, else that runner as itself.
// `from` is the Work running now, when Run goes to its agent.
function runPreset(p, l, from = null) {
  const a = from ? runnableAgents().find(x => x.id === from.agent) : runAgent(p, l); if (!a) return null;
  const picked = typeof presetById === 'function' ? presetById(S.runPresetOn?.[l.id]) : null, chosen = typeof defaultPreset === 'function' ? defaultPreset() : null;
  const presets = typeof runnablePresets === 'function' ? runnablePresets() : [];
  const prev = from || draftStarter(l) || lastWork(l);
  const selected = prev?.selected?.model;
  const model = prev?.selected && (!selected || selected.includes('/')) ? selected || '' : prev?.picked?.model || selected || '';
  const effort = prev?.picked?.effort || prev?.selected?.effort || '';
  const access = prev?.selectedAccess || '';
  const accessTag = access && typeof presetAccessTag === 'function' ? presetAccessTag(a.id, access) : '';
  const prior = prev?.agent === a.id && (model || effort || access || (prev.selected && prev.savedAgent))
    ? { id:'', inherited:true, sourceWorkId:prev.id, agent:a.id, model, effort, ...(access ? { access } : {}), name:[a.name, model, effort ? `${effort} effort` : '', accessTag].filter(Boolean).join(' · ') }
    : prev?.agent === a.id && (prev.savedAgentId || prev.savedAgent)
    ? presets.find(x => !x.auto && x.agent === a.id && prev.savedAgentId && x.id === prev.savedAgentId) || presets.find(x => !x.auto && x.agent === a.id && prev.savedAgent && x.name === prev.savedAgent) || null
    : null;
  const inherited = prior || (prev?.agent === a.id ? { id:'', inherited:true, sourceWorkId:prev.id, agent:a.id, name:a.name, auto:true } : null);
  const savedForAgent = presets.filter(x => !x.auto && x.agent === a.id && x.showInPicker !== false);
  const fallback = chosen?.agent === a.id ? chosen : presets.find(x => x.agent === a.id && x.auto) || (savedForAgent.length === 1 ? savedForAgent[0] : null);
  return picked?.agent === a.id ? picked : inherited || fallback;
}
// The runner's own settings are still a concrete choice, even when no saved agent is selected.
function runLabel(a, preset) {
  const x = preset || { agent:a.id, name:a.name, auto:true };
  const facts = typeof presetShouldShowFacts === 'function' && presetShouldShowFacts(x) ? presetFacts(x) : '';
  return [x.name, facts].filter(Boolean).join(' · ');
}
// With a Work running here, Run with either steers into it (same agent, model and effort, and it can take words mid-turn) or runs next (PE-558).
const setupOf = preset => preset && !preset.auto ? `${preset.model || ''}|${preset.effort || ''}${preset.access ? `|${preset.access}` : ''}` : '|';
// Inherited from the Work running now, it is that run's own setup, even when the agent has since reported a model the run was not started with (PE-618).
const fromRunningWork = (l, preset) => Boolean(preset?.inherited && preset.sourceWorkId && stationById(l, preset.sourceWorkId)?.state === 'active');
const draftHasRefs = s => Boolean(s && (s.hasRefs || (s.files && s.files.length) || (s.pictures && s.pictures.length) || (s.refers && s.refers.length) || s.canvas || s.make));
function runMode(l, agent, preset, step = null) {
  if (!l.running || !l.runAgent) return '';
  // An Ask for the Orchestrator gets a Work of its own.
  if (l.elsewhere || step?.orchestrate) return 'next';
  if (l.runHasQuestions && draftHasRefs(step)) return 'next';
  const canSteer = Boolean(l.runSteers || l.runSteerMode === 'interrupt-resume');
  return canSteer && agent === l.runAgent && (fromRunningWork(l, preset) || setupOf(preset) === (l.runSetup || '|')) ? 'steer' : 'next';
}
const runVerb = (mode, name) => mode === 'steer' ? `Steer into ${name}` : mode === 'next' ? `Run with ${name} next` : `Run with ${name}`;
const runWhy = (mode, l) => mode === 'steer'
  ? (l.runSteers ? `Goes into the Run ${agentInfo(l.runAgent).name} is doing now` : `Interrupts and continues ${agentInfo(l.runAgent).name}'s Run now`)
  : mode === 'next' ? `Starts when ${agentInfo(l.runAgent).name} finishes` : '';
const autoRunPresets = () => {
  if (typeof autoPresets === 'function') return autoPresets();
  const all = typeof runnablePresets === 'function' ? runnablePresets()
    : (S.presets?.presets || []).filter(x => x.available && (typeof runnableAgents !== 'function' || runnableAgents().some(a => a.id === x.agent)));
  const hasSaved = all.some(x => !x.auto);
  return all.filter(x => x.showInPicker !== false && (!hasSaved || (!x.auto && x.allowDelegation !== false)));
};
const orchAutoChoice = (p, l, s = null) => {
  if (HOSTED || !isOrchLine(l)) return false;
  if (typeof ORCHSET === 'object' && ORCHSET.missing) return false;
  if (!autoRunPresets().length) return false;
  if (typeof orchSettings === 'function' && orchSettings(p)) return true;
  if (typeof loadOrchSettings === 'function' && typeof ORCHSET === 'object' && !ORCHSET.loading) {
    queueMicrotask(() => loadOrchSettings(p));
  }
  return s?.savedAgentId === 'auto' || S.runPresetOn?.[l.id] === 'auto' || l.draftChoice?.mode === 'auto';
};
const showRunAuto = (l, picks) => !HOSTED && !isOrchLine(l) && picks.length > 0;
// Autopilot remains the fallback when there is no eligible execution to inherit. Replies stay with the asking agent.
const autopilotAsk = (l, s) => !HOSTED && Boolean(isOrchLine(l) || s?.orchestrate) && !(l.asking || (l.questions || []).some(q => !q.ticked) || isWaitingReplyLine(l))
  && !(typeof ORCHSET === 'object' && ORCHSET.missing) && autoRunPresets().length > 0;
const autoName = (l, s = null) => isOrchLine(l) || s?.orchestrate ? 'Autopilot' : 'PenEcho Auto';
// While an agent is working on this Task, a draft goes to that agent by default, so Run can steer into its Work.
// A pick in the Run menu, or a draft saved for a chosen agent, still wins; a default for that same agent keeps its own setup.
function runChoice(p, l, s = null) {
  const base = defaultRunChoice(p, l, s);
  if (S.runWith?.[l.id] || S.runPresetOn?.[l.id] || (s?.savedAgentId && s.savedAgentId !== 'auto')) return base;
  const working = workingNow(l);
  if (!working || base?.a?.id === working.agent) return base;
  const a = runnableAgents().find(x => x.id === working.agent), preset = runPreset(p, l, working);
  const picks = typeof runPresets === 'function' ? runPresets() : [];
  const more = runnableAgents().length > 1 || picks.some(x => x.id !== preset?.id) || orchAutoChoice(p, l, s) || showRunAuto(l, autoRunPresets()) || !can('agents');
  return { a, preset, name:runLabel(a, preset), more, mode:runMode(l, a.id, preset, s) };
}
function defaultRunChoice(p, l, s = null) {
  const picks = typeof runPresets === 'function' ? runPresets() : [];
  const autoPicks = autoRunPresets();
  const allowAuto = orchAutoChoice(p, l, s);
  const offerAuto = allowAuto || showRunAuto(l, autoPicks);
  const a = runAgent(p, l);
  const explicitAuto = offerAuto && S.runPresetOn?.[l.id] === 'auto';
  const explicitPick = Boolean(S.runWith?.[l.id] || S.runPresetOn?.[l.id]);
  const makeAutoChoice = () => {
    const mode = l.running && l.runAgent ? 'next' : '';
    const name = autoName(l, s);
    return { a:{ id:'', name }, preset:{ id:'auto', name, auto:true }, name, more:runnableAgents().length > 0 || picks.length > 0 || !can('agents'), mode };
  };
  if (explicitAuto || (!explicitPick && offerAuto && s?.savedAgentId === 'auto')) {
    return makeAutoChoice();
  }
  if (!explicitPick && s?.savedAgentId && s.savedAgentId !== 'auto' && typeof presetById === 'function') {
    const savedPreset = presetById(s.savedAgentId);
    const savedRunner = savedPreset && savedPreset.available !== false ? runnableAgents().find(x => x.id === savedPreset.agent) : null;
    if (savedPreset && savedRunner) {
      const more = runnableAgents().length > 1 || picks.some(x => x.id !== savedPreset.id) || offerAuto || !can('agents');
      return { a:savedRunner, preset:savedPreset, name:runLabel(savedRunner, savedPreset), more, mode:runMode(l, savedRunner.id, savedPreset, s), manualStep1:true };
    }
    if (offerAuto) return makeAutoChoice();
  }
  const waitingReply = Boolean(l.asking || (l.questions || []).some(q => !q.ticked) || isWaitingReplyLine(l));
  // New draft Runs follow the person's last model choice on this Task (`draftChoice`), not whichever model ran Step 1.
  if (!explicitPick && !waitingReply && l.draftChoice) {
    if (l.draftChoice.mode === 'auto') {
      if (offerAuto) return makeAutoChoice();
    } else if (l.draftChoice.mode === 'preset') {
      const chosenPreset = typeof presetById === 'function' ? presetById(l.draftChoice.presetId) : null;
      const chosenRunner = chosenPreset && chosenPreset.available !== false ? runnableAgents().find(x => x.id === chosenPreset.agent) : null;
      if (chosenPreset && chosenRunner) {
        const more = runnableAgents().length > 1 || picks.some(x => x.id !== chosenPreset.id) || offerAuto || !can('agents');
        return { a:chosenRunner, preset:chosenPreset, name:runLabel(chosenRunner, chosenPreset), more, mode:runMode(l, chosenRunner.id, chosenPreset, s), manualStep1:true };
      }
      if (offerAuto) return makeAutoChoice();
    } else if (l.draftChoice.mode === 'agent') {
      const chosenRunner = runnableAgents().find(x => x.id === l.draftChoice.agent);
      if (chosenRunner) {
        const chosenPreset = picks.find(x => x.agent === chosenRunner.id && x.auto) || null;
        const more = runnableAgents().length > 1 || picks.some(x => x.id !== chosenPreset?.id) || offerAuto || !can('agents');
        return { a:chosenRunner, preset:chosenPreset, name:runLabel(chosenRunner, chosenPreset), more, mode:runMode(l, chosenRunner.id, chosenPreset, s), manualStep1:true };
      }
      if (offerAuto) return makeAutoChoice();
    }
  }
  if (!a) return null;
  const preset = runPreset(p, l);
  // Words for the Work under way still go into it.
  if (!explicitPick && !draftStarter(l) && autopilotAsk(l, s) && runMode(l, a.id, preset, s) !== 'steer') {
    return makeAutoChoice();
  }
  let name = runLabel(a, preset);
  if (typeof HOSTED !== 'undefined' && HOSTED && !HOSTED.onComputer && a.id === 'penecho' && typeof hostedModelSelection === 'function' && typeof hostedModelLabel === 'function') {
    const cloudModel = hostedModelLabel(hostedModelSelection(l.slug || l.id));
    if (cloudModel) name = `PenEcho · ${cloudModel}`;
  }
  const more = runnableAgents().length > 1 || picks.some(x => x.id !== preset?.id) || offerAuto || !can('agents');   // Hosted: one agent, and the menu says what it runs on (hosted.js)
  return { a, preset, name, more, mode:runMode(l, a.id, preset, s), ...(explicitPick ? { manualStep1:true } : {}) };
}
const runSnapAttrs = (l, mode) => mode === 'steer'
  ? ` data-run-mode="steer" data-run-agent="${esc(l.runAgent || '')}" data-run-step="${esc(l.runStep || '')}" data-run-launch="${esc(l.runLaunch || '')}"`
  : mode ? ` data-run-mode="${esc(mode)}"` : '';
const runFace = a => (a?.id && typeof av === 'function' ? av(a.id, 20) : ic('play', 13));
function runSplit(p, l, s, face = false) {
  if (cloudRunSending(p, l, s.id)) return sendingRunHTML(l, s);
  const choice = runChoice(p, l, s); if (!choice) return '';
  const { a, preset, name, more, mode, manualStep1 } = choice, step = `data-line="${esc(l.id)}" data-step="${esc(s.id)}"`, why = runWhy(mode, l);
  return `<span class="run-split${more ? '' : ' is-one'}"><button type="button" class="btn sm run-main" data-act="unsent-run" data-agent="${esc(a.id)}" data-preset="${esc(preset?.id || '')}"${manualStep1 ? ' data-manual-step1="1"' : ''}${runSnapAttrs(l, mode)} ${step}${why ? ` title="${esc(why)}"` : ''}>${face ? runFace(a) : ic('play', 13)}<span>${esc(runVerb(mode, name))}</span></button>${more ? `<button type="button" class="btn sm run-pick" data-act="unsent-run-pick" ${step} aria-haspopup="menu" aria-label="Run with another agent" title="Run with another agent">${ic('down', 14)}</button>` : ''}</span>`;
}
function runAutoButton(l, step) {
  if (typeof runPresets !== 'function' || !showRunAuto(l, autoRunPresets())) return '';
  const label = runVerb(l.running && l.runAgent ? 'next' : '', 'PenEcho Auto');
  return `<button type="button" class="btn sm" data-act="unsent-run-auto" ${step}>${ic('spark', 14)}${label}</button>`;
}
function unsentSendHTML(p, l, s, fallbackLabel = 'Send') {
  if (cloudRunSending(p, l, s.id)) return sendingRunHTML(l, s);
  const step = `data-line="${esc(l.id)}" data-step="${esc(s.id)}"`, choice = s.held ? null : runChoice(p, l, s);
  if (!choice) return `<button type="button" class="btn sm" data-act="open-step" ${step}>${esc(fallbackLabel)}</button>`;
  const { a, preset, name, more, mode, manualStep1 } = choice;
  return `<span class="send-two${more ? '' : ' is-one'}"><button type="button" class="btn sm" data-act="unsent-run" data-agent="${esc(a.id)}" data-preset="${esc(preset?.id || '')}"${manualStep1 ? ' data-manual-step1="1"' : ''}${runSnapAttrs(l, mode)} ${step} title="${esc(runVerb(mode, name))}">${mode === 'steer' ? 'Steer' : 'Send'}</button>${more ? `<button type="button" class="btn sm send-two-pick" data-act="unsent-run-pick" ${step} aria-haspopup="menu" aria-label="Send with another agent" title="Send with another agent">${ic('down', 14)}</button>` : ''}</span>`;
}
// Agent checks finish after the first paint. Update labels in place without disturbing a draft or keyboard focus.
function refreshRunLabels() {
  for (const el of $$('[data-act="unsent-run"]')) {
    if (el.disabled) continue;
    const p = project(), l = p && lineById(p, el.dataset.line), s = l && stationById(l, el.dataset.step), choice = l && runChoice(p, l, s);
    if (!choice) continue;
    const { a, preset, name, mode, manualStep1 } = choice;
    el.dataset.agent = a.id; el.dataset.preset = preset?.id || '';
    if (manualStep1) el.dataset.manualStep1 = '1'; else delete el.dataset.manualStep1;
    if (mode) el.dataset.runMode = mode; else delete el.dataset.runMode;
    if (mode === 'steer') { el.dataset.runAgent = l.runAgent || ''; el.dataset.runStep = l.runStep || ''; el.dataset.runLaunch = l.runLaunch || ''; }
    else { delete el.dataset.runAgent; delete el.dataset.runStep; delete el.dataset.runLaunch; }
    if (el.classList.contains('run-main')) { const label = el.lastElementChild; if (label?.tagName === 'SPAN') label.textContent = runVerb(mode, name); const face = $('.av', el); if (face && a.id) face.outerHTML = runFace(a); if (runWhy(mode, l)) el.title = runWhy(mode, l); else el.removeAttribute('title'); }
    else { el.title = runVerb(mode, name); el.textContent = mode === 'steer' ? 'Steer' : 'Send'; }
  }
}
const FINISHING_ASKS = new Map();
const askFinishFocus = (l, s) => `ask-finish:${l.id}/${s.id}`;
const finishedAskHTML = (l, s) => `<p class="lp-ask-finished" role="status" tabindex="-1" data-result-focus="${esc(askFinishFocus(l, s))}">${ic('check', 15)}<strong>Finished &amp; reviewed</strong><span>Marked by you.</span></p>`;
const canFinishAsk = (p, l, s) => s?.unsent && s.canFinishUnsent && !l.closed && !l.archived && !p.readOnly && !HOSTED?.read;
function unsentFinishParts(p, l, s) {
  if (!canFinishAsk(p, l, s)) return null;
  const state = FINISHING_ASKS.get(startKey(p, l, 'finish-unsent', s.id));
  const label = state?.pending ? 'Marking finished…' : state?.error ? 'Try again' : 'Mark finished & reviewed';
  return {
    action:`<button type="button" class="ghost unsent-finish-action" data-act="unsent-finish" data-line="${esc(l.id)}" data-step="${esc(s.id)}" data-result-focus="${esc(askFinishFocus(l, s))}"${state?.pending ? ' aria-disabled="true" aria-busy="true"' : ''}>${ic('check', 14)}<span>${esc(label)}</span></button>`,
    error:state?.error ? `<p class="unsent-finish-error" role="alert">${ic('warn', 14)}<span>${esc(state.error)}</span></p>` : '',
  };
}
function unsentFinish(p, l, s) {
  const finish = unsentFinishParts(p, l, s);
  if (!finish) return '';
  return `<div class="unsent-finish">
    <span class="unsent-finish-label">Already completed elsewhere?</span>
    ${finish.action}
    ${finish.error}
  </div>`;
}
function unsentFoot(p, l, s, notice = '', drawn = false) {
  if (l.archived || l.closed) return `${drawn ? '' : '<p class="unsent-note"><strong class="unsent-mark">Not sent yet.</strong></p>'}${HOSTED || p.readOnly ? '' : `<p class="unsent-about">Reopen this Task to mark the Ask finished.</p>${nodeTools(l, s, [nodeTool('unsent-drop', 'trash', 'Delete', s, l.id)])}`}`;
  if (s.held && typeof heldAskHTML === 'function') { const held = heldAskHTML(p, l, s, drawn); if (held) return held; }   // Cloud: an Ask held back says why (cloud.js)
  const agent = unsentAgent(p, l, s), done = S.handed?.[`${l.id}/${s.id}`], step = `data-line="${esc(l.id)}" data-step="${esc(s.id)}"`, hint = done ? esc(pasteHint(done)) : '', size = fileEntry(p, l.topicPath)?.size;
  if (drawn) {
    const finish = unsentFinishParts(p, l, s), run = agent ? `${runSplit(p, l, s, true)}${runAutoButton(l, step)}` : '';
    const paste = agent ? pasteSplit(p, l, s) : '';
    const left = run ? `<span class="unsent-run">${run}</span>` : paste;
    const right = run ? `${paste}${finish?.action || ''}` : (finish?.action || '');
    const acts = `${left}${right ? `<span class="unsent-sec">${right}</span>` : ''}`;
    return `<div class="unsent-box is-drawn" data-morph-key="unsent">
      ${notice}
      ${acts ? `<div class="unsent-acts">${acts}</div>` : ''}
      ${hint ? `<div class="unsent-hint">${ic('check', 13)}<span>${hint}</span>${done.attachments ? unsentSecond(done, step) : ''}</div>` : ''}
      ${finish?.error || ''}
    </div>`;
  }
  return `<div class="unsent-box"><p class="unsent-note">${ic('hint', 15)}<span><strong class="unsent-mark">Not sent yet.</strong>${can('paste') ? ' Run it here, or paste it into your agent and press Send there.' : ''}</span></p>
      ${agent ? `<div class="unsent-acts">${runSplit(p, l, s)}${runAutoButton(l, step)}${pasteSplit(p, l, s)}</div>
      <p class="unsent-about">With context just passes this Task's .md file as a reference: your original requests and a short note on each Run${size ? `, about ${fmtTokens(tokensForSize(size))} tokens` : ''}. Full Run details aren't passed.</p>` : ''}
      ${hint ? `<div class="unsent-hint">${ic('check', 14)}<span>${hint}</span>${done.attachments ? unsentSecond(done, step) : ''}</div>` : ''}
      ${notice}${unsentFinish(p, l, s)}</div>
    <footer class="lp-from lp-unsent"><time>${esc(s.when)}</time><div class="lp-unsent-acts"><button type="button" class="ghost tiny" data-act="unsent-edit" ${step}>${ic('pen', 13)}Edit</button><button type="button" class="ghost tiny" data-act="unsent-drop" ${step}>Delete</button></div></footer>`;
}
// ---------- Starting an agent: on the page at once, started behind it ----------
// Starting an agent can take seconds (a branch, its app, Cloud). A click that starts one changes the page at once, and every state that arrives
// keeps that change until the server answers. Then the server's own state is shown, and a run that failed says why.
const STARTING = new Map();
const startKey = (p, l, verb, step) => `${p.id}/${l.id}/${verb}/${step || ''}`;
const cloudRunSending = (p, l, step) => Boolean(p && l && STARTING.get(startKey(p, l, 'run-unsent', step))?.cloud);
const sendingRunHTML = (l, s) => `<button type="button" class="btn sm" data-act="unsent-run" data-line="${esc(l.id)}" data-step="${esc(s.id)}" disabled aria-busy="true">Sending…</button>`;
// Called for every state that arrives (state.js). A change the server's state already holds is let go.
function keepStarting(p) {
  for (const [key, e] of STARTING) {
    if (e.project !== p.id || e.cloud) continue;
    const l = lineById(p, e.line);
    if (!l || !e.apply(l)) STARTING.delete(key);
  }
}
function letStartGo(l) {
  const id = project()?.id;
  for (const [key, e] of STARTING) if (e.project === id && e.line === l?.id && !e.cloud) STARTING.delete(key);
}
async function actAtOnce(l, verb, body, apply, prepare = null, meta = null) {
  const p = project(), key = startKey(p, l, verb, body.step);
  if (verb !== 'answer' && STARTING.has(key)) return false;
  const cloud = Boolean(HOSTED && verb === 'run-unsent');
  if ((cloud ? Boolean(stationById(l, body.step)?.unsent) : apply(l)) === false) return false;
  const entry = { project:p.id, line:l.id, verb, step:body.step || '', apply, cloud, cancelled:false, suppressToast:false, networkSent:false, promise:null, ...(meta || {}) };
  STARTING.set(key, entry);
  const clear = () => { if (STARTING.get(key) === entry) STARTING.delete(key); };
  entry.promise = (async () => {
    try {
      refreshAfterChange();
      // Slow preparation belongs behind the first paint. It can fill in a saved Ask id or a Canvas snapshot before the request.
      if (prepare) {
        const extra = await prepare();
        if (extra === false || entry.cancelled) return false;
        if (extra) {
          Object.assign(body, extra);
          if (extra.step) entry.savedStep = extra.step;
        }
      }
      if (entry.cancelled) return false;
      entry.networkSent = true;
      const res = await api(topicApi(p, l, verb), { method:'POST', body });
      return entry.suppressToast && res && typeof res === 'object' ? { ...res, _suppressed:true } : res;
    }
    finally {
      if (!cloud) clear();
      try { await loadState(p.id, { force:true }); } catch { /* The next poll brings it. */ }
      clear();
      if (!entry.suppressToast) refreshAfterChange();
    }
  })();
  return entry.promise;
}
// The line working, with this agent.
const lineStarts = agent => l => {
  const at = Date.now();
  Object.assign(l, { running:true, runAgent:agent || l.runAgent || l.agent || '', runStarted:at, status:'working', statusAt:at, asking:null, queued:false });
  return true;
};
function startingWork(ask, agent, mode) {
  return { ...ask, id:`starting-${ask.id}`, kind:'work', label:KIND.work.label, state:mode === 'next' ? 'todo' : 'active', unsent:false, via:'', held:null, agent:agent || '',
    when:nowWhen(), text:'', out:'', now:mode === 'next' ? '' : 'Starting…', refers:[], make:null, pendingFiles:undefined, files:[], pictures:[], detail:'', diff:null, why:'',
    canFinishUnsent:false, finishedAsk:false, reviewed:false, toReview:false, isTodo:false, asked:false, wait:false, finished:false, took:'' };
}
// Run with: the Ask as sent and, unless its words go into the Work already running, a Work after it. False once the server's state has it (the Ask Not sent is gone).
function asksSent(step, agent, mode) {
  let work = null;
  return l => {
    const savedStep = typeof savedId === 'function' ? savedId(step) : step;
    const ask = stationById(l, savedStep);
    if (!ask?.unsent) return false;
    Object.assign(ask, { unsent:false, via:'', held:null, canFinishUnsent:false });
    if (mode === 'steer' && l.runStep) {
      ask.steerWork = l.runStep;
    } else if (mode !== 'steer') {
      work ||= startingWork(ask, agent, mode);
      if (!stationById(l, work.id)) {
        l.stations.splice(l.stations.indexOf(ask) + 1, 0, work);
        l.stations.forEach((x, i) => { x.index = i; });
      }
    }
    if (!mode) {
      lineStarts(agent)(l);
      const wfBusy = Boolean(l.workflow && ['running', 'waiting'].includes(l.workflow.state));
      const inCanvasSidebar = typeof EMBED !== 'undefined' && EMBED && !EMBED.rail;
      if (!ask.canvas && !inCanvasSidebar && !ask.workflowPick && !wfBusy && !l.parent && l.workflows !== false && wfPref('enabled')) {
        l.workflowChoosing = { workId:work.id, ...(agent ? {} : { reader:'' }) };
      }
    }
    l.updatedAt = l.lastActivityAt = Math.max(l.updatedAt || 0, Date.now());
    return true;
  };
}
const steerSnapshot = (l, mode) => mode === 'steer'
  ? { expectedMode:'steer', ...(l.runAgent ? { expectedAgent:l.runAgent } : {}), ...(l.runStep ? { expectedStep:l.runStep } : {}), ...(l.runLaunch ? { expectedLaunch:l.runLaunch } : {}) }
  : mode ? { expectedMode:mode } : null;
async function runUnsent(p, l, step, agent, presetId = '', expected = null, manualStep1 = false) {
  if (!p || !l || STARTING.has(startKey(p, l, 'run-unsent', step)) || !stationById(l, step)?.unsent) return;
  const isAuto = presetId === 'auto';
  if (isAuto && HOSTED) return;
  const a = isAuto ? null : (agent ? runnableAgents().find(x => x.id === agent) : runAgent(p, l));
  const preset = isAuto ? { id:'auto', name:autoName(l, stationById(l, step)), auto:true } : presetById(presetId);
  // The main button carries no id for an inherited setup; the page's guess of steer or next uses the same one its label did.
  const shown = !isAuto && !presetId && a ? runPreset(p, l) : null, guess = !isAuto ? (preset || (shown?.agent === a?.id ? shown : null)) : null;
  // Remember the person's choice on this Task for future new drafts (Auto or a specific model).
  const draft = stationById(l, step);
  const snap = expected || steerSnapshot(l, isAuto ? (l.running && l.runAgent ? 'next' : '') : (a ? runMode(l, a.id, guess, draft) : ''));
  const mode = snap?.expectedMode || '';
  const waitingReply = Boolean(l.asking || (l.questions || []).some(q => !q.ticked) || isWaitingReplyLine(l));
  if (!waitingReply && mode !== 'steer') {
    if (mode === 'next' && !(l.id in (S.queuedDraftChoice ||= {}))) S.queuedDraftChoice[l.id] = l.draftChoice;
    if (isAuto) l.draftChoice = { mode:'auto' };
    else if (preset?.id) l.draftChoice = { mode:'preset', presetId:preset.id };
    else if (manualStep1 && a?.id) l.draftChoice = { mode:'agent', agent:a.id };
  }
  if (isOrchLine(l)) {
    delete S.runWith?.[l.id];
    delete S.runPresetOn?.[l.id];
  } else if (isAuto) {
    (S.runPickAt ||= {})[l.id] = lastWork(l)?.id || '';
    delete S.runWith?.[l.id];
    (S.runPresetOn ||= {})[l.id] = 'auto';
  } else {
    (S.runPickAt ||= {})[l.id] = lastWork(l)?.id || '';
    if (a) (S.runWith ||= {})[l.id] = a.id;
    if (preset) (S.runPresetOn ||= {})[l.id] = preset.id;
    else if (a) delete S.runPresetOn?.[l.id];
  }
  try {
    const waitForSave = typeof isSaving === 'function' && (isSaving(l.id) || isSaving(step));
    const withCanvas = typeof EMBED !== 'undefined' && EMBED?.canvas && !EMBED.rail && typeof embedCanvasReady === 'function';
    const prepare = waitForSave || withCanvas ? async () => {
      const extra = {};
      if (waitForSave) {
        const saved = await waitForAskSaved(p.id, l.id, step);
        if (!saved) return false;
        extra.step = saved.step;
      }
      if (withCanvas) {
        const view = await embedCanvasReady().catch(() => null);
        Object.assign(extra, { canvas:EMBED.canvas, ...(view ? { canvasView:view } : {}) });
      }
      return extra;
    } : null;
    const priorWorkIds = new Set((l.stations || []).filter(s => isWork(s) && !String(s.id || '').startsWith('starting-')).map(s => s.id));
    await actAtOnce(l, 'run-unsent', { step, manualStep1:!isAuto && manualStep1, agent:isAuto ? '' : (a?.id || ''), ...(preset ? { preset:preset.id } : {}), ...(snap || {}) }, asksSent(step, isAuto ? '' : (a?.id || ''), mode), prepare, { priorWorkIds });
  } catch (error) { toast(HOSTED && error.offline ? 'Could not confirm the run. Check the Task before trying again.' : error.message); }
}
ACT['unsent-run'] = el => {
  const p = project();
  const snap = el.dataset.runMode
    ? { expectedMode:el.dataset.runMode, ...(el.dataset.runMode === 'steer' ? { ...(el.dataset.runAgent ? { expectedAgent:el.dataset.runAgent } : {}), ...(el.dataset.runStep ? { expectedStep:el.dataset.runStep } : {}), ...(el.dataset.runLaunch ? { expectedLaunch:el.dataset.runLaunch } : {}) } : {}) }
    : null;
  runUnsent(p, lineById(p, el.dataset.line), el.dataset.step, el.dataset.agent, el.dataset.preset, snap, el.dataset.manualStep1 === '1');
};
// Follow this logical Ask through its first save, but never across navigation.
// The save renames IDs and replaces the hash in place; normal navigation changes the route or transition.
function unsentTarget(el) {
  const view = $('#view'), projectId = S.cur, route = S.route, snapshot = { ...route }, hash = typeof location === 'object' && location ? location.hash : '';
  const transition = typeof navigationTransition === 'undefined' ? 0 : navigationTransition;
  const { line, step } = el.dataset, saved = id => typeof savedId === 'function' ? savedId(id) : id;
  return () => {
    if (!view?.isConnected || $('#view') !== view || S.cur !== projectId || S.route !== route || S.newPage || S.shelfPage) return null;
    if (typeof navigationTransition !== 'undefined' && navigationTransition !== transition) return null;
    const mapped = { ...snapshot };
    for (const key of ['line', 'step']) if (mapped[key]) mapped[key] = saved(mapped[key]);
    if (Object.keys({ ...mapped, ...route }).some(key => mapped[key] !== route[key])) return null;
    const renamed = mapped.line !== snapshot.line || mapped.step !== snapshot.step;
    const expectedHash = renamed && typeof routeToHash === 'function' ? '#' + routeToHash(mapped) : hash;
    if (typeof location === 'object' && location && location.hash !== expectedHash) return null;
    const p = project(), l = p && lineById(p, saved(line)), s = l && stationById(l, saved(step));
    return s?.unsent && s.kind === 'ask' ? { p, l, s } : null;
  };
}
// An open menu follows only the unique visible, enabled control for that Ask.
function unsentMenuAnchor(el, target = unsentTarget(el)) {
  const act = el.dataset.act;
  return () => {
    const at = target(); if (!at) return null;
    const matches = $$('[data-act="unsent-run-pick"], [data-act="unsent-paste-pick"]', $('#view')).filter(a => a.dataset.act === act && a.dataset.line === at.l.id && a.dataset.step === at.s.id && !a.disabled && menuAnchorRect(a));
    return matches.length === 1 ? matches[0] : null;
  };
}
// After selection, scrolling is harmless; saving or navigation still must not run a stale Ask.
function chooseUnsent(target, run) {
  const at = target(); if (!at) return;
  const ready = () => { const now = target(); if (now) run(now); };
  if (typeof whenAskSaved === 'function') whenAskSaved(at.p.id, at.l.id, at.s.id, ready);
  else ready();
}
ACT['unsent-run-auto'] = el => chooseUnsent(unsentTarget(el), ({ p, l, s }) => runUnsent(p, l, s.id, '', 'auto'));
const compareRunMenuRow = (a, b) =>
  String(a.label || '').localeCompare(String(b.label || ''), undefined, { sensitivity:'base', numeric:true })
  || String(a.label || '').localeCompare(String(b.label || ''))
  || String(a.note || '').localeCompare(String(b.note || ''), undefined, { sensitivity:'base', numeric:true });
// The arrow picks who runs it. Picking runs it, as the menu says.
ACT['unsent-run-pick'] = el => {
  const p = project(), l = lineById(p, el.dataset.line);
  if ($('#menu.run-menu')) { closeMenu(); return; }
  // Saved agents, alphabetically by name, with what they run on in small type. A server without them lists the runners.
  const draft = stationById(l, el.dataset.step);
  const current = runChoice(p, l, draft);
  const saved = runPresets(), on = current?.preset?.id || '', now = current?.a?.id || '', target = unsentTarget(el);
  const hasPresets = saved.length || S.presets?.presets?.some(x => x.showInPicker === false);
  const run = (agent, preset = '', shownMode = '') => {
    const snap = steerSnapshot(l, shownMode);
    return () => chooseUnsent(target, ({p, l, s}) => runUnsent(p, l, s.id, agent, preset, snap, true));
  };
  const when = mode => ({ steer:'Steers in', next:'Runs next' })[mode] || '';
  const autoMode = l.running && l.runAgent ? 'next' : '';
  const autoEntries = showRunAuto(l, autoRunPresets()) || orchAutoChoice(p, l, draft) || autopilotAsk(l, draft)
    ? [{ row:{ label:autoName(l, draft), icon:'spark', note:['Model and effort chosen automatically', when(autoMode)].filter(Boolean).join(' · '), on:on === 'auto', fn:run('', 'auto', autoMode) }, credit:{ id:'' }, quota:{ isAuto:true } }]
    : [];
  const entries = (hasPresets
    ? saved.map(x => { const mode = runMode(l, x.agent, x, draft); return { row:{ label:x.auto ? runLabel(agentInfo(x.agent), x) : presetTitle(x), av:x.agent, note:[!x.auto && presetShouldShowFacts(x) ? presetFacts(x) : '', when(mode)].filter(Boolean).join(' · '), on:x.id === on, fn:run(x.agent, x.id, mode) }, credit:{ id:x.auto ? x.agent : '' }, quota:{ agent:x.agent, model:x.model || '', effectiveModel:x.effectiveModel || '', isPenecho:x.agent === 'penecho' } }; })
    : runnableAgents().map(a => { const mode = runMode(l, a.id, null, draft); return { row:{ label:runLabel(a, null), av:a.id, note:when(mode), on:a.id === now, fn:run(a.id, '', mode) }, credit:a, quota:{ agent:a.id, model:'', effectiveModel:'', isPenecho:a.id === 'penecho' } }; })
  ).sort((a, b) => compareRunMenuRow(a.row, b.row));
  const allEntries = [...autoEntries, ...entries];
  openMenu(el, [{ head:'Run with' }, ...allEntries.map(x => x.row), ...(S.thisComputer && hasPresets ? [{ sep:true }, { label:'Manage agents…', icon:'gear', fn:() => { if (typeof openAgents === 'function') openAgents(); else location.hash = 'agents'; } }] : [])], { align:'left', className:'run-menu', resolveAnchor:unsentMenuAnchor(el, target) });
  if (typeof runMenuCredits === 'function') runMenuCredits($('#menu'), allEntries.map(x => x.credit));
  if (typeof runMenuQuotas === 'function') runMenuQuotas($('#menu'), allEntries.map(x => x.quota), { startIndex:1, headLabel:'Run with' });
};
ACT['unsent-plain'] = el => { const p = project(), l = lineById(p, el.dataset.line), s = stationById(l, el.dataset.step); pasteToAgent(l, s.id, unsentAgent(p, l, s)).catch(error => toast(error.message)); };
ACT['unsent-context'] = el => { const l = lineById(project(), el.dataset.line); pasteToAgent(l, el.dataset.step, null, true).catch(error => toast(error.message)); };
// Like Run with, choosing a menu item performs it; the main button repeats the last paste for this Ask.
ACT['unsent-paste-pick'] = el => {
  const l = lineById(project(), el.dataset.line), s = stationById(l, el.dataset.step), context = pasteWithContext(l, s);
  if ($('#menu.paste-menu')) { closeMenu(); return; }
  const target = unsentTarget(el);
  openMenu(el, [{ head:'Paste' }, ...[true, false].map(withContext => ({ label:`Paste ${withContext ? 'with' : 'without'} context`, icon:'copy', on:withContext === context, fn:() => chooseUnsent(target, ({l, s}) => pasteToAgent(l, s.id, withContext ? null : unsentAgent(project(), l, s), withContext).catch(error => toast(error.message))) }))], { align:'right', resolveAnchor:unsentMenuAnchor(el, target) });
  $('#menu')?.classList.add('paste-menu');
};
ACT['unsent-files'] = el => { const l = lineById(project(), el.dataset.line); copyAskFiles(l, el.dataset.step).catch(error => toast(error.message)); };
// Edit moves the Ask and its attachments into its Line's composer.
ACT['unsent-edit'] = async el => {
  const p = project(), l = lineById(p, el.dataset.line), s = l && stationById(l, el.dataset.step), form = $('.lp-dock .composer'); if (!s) return;
  // No Orchestrator page on a computer: an Orchestrator job that was not sent is a draft of New line, so Edit takes it back there, even from its own Line's page (its box would send it as a plain Ask).
  const toNewLine = isOrchLine(l) && !HOSTED && typeof orchPageHidden === 'function' && orchPageHidden() && typeof qsEditUnsent === 'function';
  try {
    const taken = await act(l, 'take-unsent', { step:s.id, keepLine:!toNewLine && form?.dataset.on === 'step' }, p);
    delete S.handed?.[`${l.id}/${s.id}`];
    if (taken.alone || !form) {
      // The Ask is edited in New line, with Autopilot on (quick-line.js).
      if (toNewLine) { qsEditUnsent(p, l, s, taken); return; }
      if (isOrchLine(l) && !HOSTED && typeof orchBoxKey === 'function') {
        const key = orchBoxKey(p);
        askIntoBox(project(), key, l, s, taken);
        if (typeof rememberBoxes === 'function') rememberBoxes();
        go({ view:'orchestrator' });
        requestAnimationFrame(() => $('#orchGoal')?.focus());
        return;
      }
      askIntoBox(project(), `home-${p.id}`, l, s, taken);
      rememberBoxes();
      go({ view:'home' });
      requestAnimationFrame(() => focusBox($$('.composer').find(x => x.dataset.comp === `home-${p.id}`)));
      return;
    }
    askIntoBox(project(p.id) || p, form.dataset.comp, l, s, taken);
    if (s.orchestrate && lineCanOrchestrate(l.id)) {
      const c = comp(form.dataset.comp);
      c.flags.orch = true;
      c.flags.orchLater = true;
    }
    rememberBoxes();
    if (S.cur === p.id && S.route.view === 'line' && S.route.line === l.id) {
      refreshAfterChange();
      focusBox($('.lp-dock .composer'));
    }
  } catch (error) { toast(error.message); }
};
const dropDraftStation = (stepId, seen) => l => {
  const idx = l.stations.findIndex(x => x.id === stepId && x.unsent && (x.when || '') === seen.when && String(x.text || '').length === seen.chars);
  if (idx < 0) return false;
  l.stations.splice(idx, 1);
  l.stations.forEach((x, i) => { x.index = i; });
  return true;
};
ACT['unsent-drop'] = el => {
  const p = project(), l = lineById(p, el.dataset.line), s = l && stationById(l, el.dataset.step); if (!s) return;
  const archived = l.archived, alone = l.stations.filter(x => !x.finished).length === 1;
  confirmDeleteNode(l, s, el, async seen => {
    if (!alone) {
      // Remove the draft from the page right away instead of blocking the dialog on a full project state reload.
      delete S.handed?.[`${l.id}/${s.id}`];
      const pending = actAtOnce(l, 'drop-unsent', { step:s.id, seen }, dropDraftStation(s.id, seen));
      pending.catch(error => toast(error.message));
      return;
    }
    const res = await api(topicApi(p, l, 'drop-unsent'), { method:'POST', body:{ step:s.id, seen } });
    delete S.handed?.[`${l.id}/${s.id}`];
    if (typeof res?.lineDeleted === 'boolean') {
      const refreshBg = () => loadState(p.id, { force:true, view:S.cur !== p.id ? 'rail' : undefined }).then(() => { if (S.cur === p.id) refreshAfterChange(); }).catch(() => {});
      if (S.cur !== p.id) { void refreshBg(); return; }
      if (!res.lineDeleted && (archived || !l.closed)) {
        dropDraftStation(s.id, seen)(l);
        refreshAfterChange();
        void refreshBg();
        return;
      }
      if (res.lineDeleted) {
        p.lines = (p.lines || []).filter(x => x.id !== l.id);
        p.backlog = (p.backlog || []).filter(x => x.id !== l.id);
      }
      go({ view:archived ? 'archive' : orchLineLanding(l) });
      if (res.lineDeleted) toast('Task deleted', can('restore-line') ? { label:'Undo', fn:() => restoreLine(l.id, p) } : null);
      void refreshBg();
      return;
    }
    await loadState(p.id, { force:true, view:S.cur !== p.id ? 'rail' : undefined });
    if (S.cur !== p.id) return;
    const left = lineById(project(), l.id);
    if (left && (archived || !left.closed)) { refreshAfterChange(); return; }
    go({ view:archived ? 'archive' : orchLineLanding(l) });
    if (!left) toast('Task deleted', can('restore-line') ? { label:'Undo', fn:() => restoreLine(l.id, p) } : null);
  });
};
ACT['unsent-finish'] = async el => {
  const p = project(), l = p && lineById(p, el.dataset.line), s = l && stationById(l, el.dataset.step);
  if (!canFinishAsk(p, l, s) || el.disabled) return;
  const key = startKey(p, l, 'finish-unsent', s.id);
  if (FINISHING_ASKS.get(key)?.pending) return;
  FINISHING_ASKS.set(key, { pending:true });
  // Keep this Task open when a draft that was automatically open becomes completed.
  if (el.closest('#lpTasks')) LINE_LIFE.openTasks.set(`${l.id}:${s.id}`, true);
  refreshAfterChange();
  try {
    await act(l, 'finish-unsent', { step:s.id }, p);
    FINISHING_ASKS.delete(key);
    delete S.handed?.[`${l.id}/${s.id}`];
  } catch (error) {
    // A competing action or a previous request may already have changed the Ask.
    if (error.status === 409) await loadState(p.id, { force:true, view:S.cur !== p.id ? 'rail' : undefined }).catch(() => {});
    const currentLine = lineById(project(p.id) || p, l.id);
    if (canFinishAsk(p, currentLine, currentLine && stationById(currentLine, s.id))) {
      FINISHING_ASKS.set(key, { error:error.message || 'Could not mark this Ask finished.' });
    } else FINISHING_ASKS.delete(key);
  } finally { refreshAfterChange(); }
};
// Every picture has two clear actions: click it to preview, or use the labelled button to edit. On an Ask not sent yet, what you draw becomes that picture. Once it has gone to an agent, what you draw waits in the box.
function picturePreview(p, path, name, { url = assetUrl(p, path), pending = false } = {}) {
  // penecho.ai draws no page into a picture (no browser there): a Canvas made from a page shows the page itself, sandboxed (hosted.js).
  const live = typeof hostedLivePage === 'function' ? hostedLivePage(p, path) : '';
  if (live) return `<div class="pic-preview pic-live" role="img" aria-label="${esc(name)}"><iframe sandbox="allow-scripts" tabindex="-1" aria-hidden="true" data-live-page="${esc(live)}" title="${esc(name)}"></iframe></div>`;
  return `<button type="button" class="pic-preview" ${pending ? 'disabled title="Saving attachment"' : `data-act="preview-asset" data-path="${esc(path)}"`} aria-label="Preview ${esc(name)}">${url ? `<img src="${esc(url)}" alt="${esc(name)}">` : ''}</button>`;
}
function resolvedAttachmentUrl(p, f, isPending) {
  if (isPending) return f.url || '';
  const serverUrl = assetUrl(p, f.path);
  return (typeof sentImagePreviewUrl === 'function' && sentImagePreviewUrl(p, f.path, serverUrl)) || serverUrl;
}
function askPictures(p, l, s, { draftTile = false } = {}) {
  const files = s.pendingFiles || s.files || [], pics = files.filter(f => f.image), others = files.filter(f => !f.image);
  return `${pics.length ? `<div class="t-pics${draftTile ? ' is-draft-tiles' : ''}" data-morph-key="pics">${pics.map(f => {
    const isPending = Boolean(s.pendingFiles), pending = isPending || !fileEntry(p, f.path), url = resolvedAttachmentUrl(p, f, isPending);
    if (draftTile) {
      const label = f.name || String(f.path || '').split('/').pop() || 'Image';
      return `<div class="t-pic">${picturePreview(p, f.path, label, { url, pending })}<div class="t-pic-foot"><span class="t-pic-name" title="${esc(label)}">${esc(label)}</span>${l.archived || l.closed ? '' : `<button type="button" class="t-pic-edit" ${pending ? 'disabled title="Saving attachment"' : `data-act="draw-picture" data-path="${esc(f.path)}" title="Edit on canvas"`}>${ic('pen', 12)}<span>Canvas</span></button>`}</div></div>`;
    }
    return `<div class="t-pic">${picturePreview(p, f.path, f.name, { url, pending })}${l.archived || l.closed ? '' : `<button type="button" class="t-pic-edit" ${pending ? 'disabled title="Saving attachment"' : `data-act="draw-picture" data-path="${esc(f.path)}" title="Edit on canvas"`}>${ic('pen', 14)}<span>Edit on canvas</span></button>`}</div>`;
  }).join('')}</div>` : ''}${others.length ? askFiles({ files:others }, p, Boolean(s.pendingFiles)) : ''}`;
}
function drawPicture(el, beforeOpen = null) {
  const form = $('.lp-dock .composer'), waiting = el.closest('.lp-ask.is-unsent, .ln-you.is-unsent'), from = $('.pic-preview', el.closest('.t-pic, .lp-big-pic') || el) || el;
  if (form) return openDrawing(project(), form, { seed:el.dataset.path, from, ask:waiting ? { line:S.route.line, step:waiting.dataset.step, path:el.dataset.path } : null, beforeOpen });
}
ACT['draw-picture'] = el => drawPicture(el)?.catch(error => toast(error.message));
function bigPic(p, path, name, edit, preview) {
  return `<div class="lp-pic lp-big-pic"><div class="lp-draw-view">${picturePreview(p, path, name, preview)}</div><div class="lp-draw-foot"><strong title="${esc(name)}">${esc(name)}</strong>${edit}</div></div>`;
}
// A note's pictures, large and first, then its other files after its words.
function notePictures(p, l, s) {
  const files = s.pendingFiles || s.files || [], pics = files.filter(f => f.image);
  return pics.map(f => {
    const isPending = Boolean(s.pendingFiles), pending = isPending || !fileEntry(p, f.path), url = resolvedAttachmentUrl(p, f, isPending);
    return bigPic(p, f.path, f.name, l.archived || l.closed ? '' : `<button type="button" class="btn sm line-pic-edit" ${pending ? 'disabled title="Saving attachment"' : `data-act="draw-picture" data-path="${esc(f.path)}" title="Edit on canvas"`}>${ic('pen', 14)}<span>Edit on canvas</span></button>`, { url, pending });
  }).join('');
}
function fvScopeKeys(p, buttons) {
  const keys = [], seen = new Set();
  for (const btn of buttons) {
    const k = btn.dataset.kind, path = btn.dataset.path;
    if (!path || k === 'artifact' || k === 'line' || btn.dataset.code) continue;
    const it = typeof fvItem === 'function' ? fvItem(p, path) : null;
    if (!it || it.kind === 'artifact' || seen.has(it.key)) continue;
    seen.add(it.key);
    keys.push(it.key);
  }
  return keys;
}
function fvOpenScoped(p, path, scope) {
  const it = typeof fvItem === 'function' ? fvItem(p, path) : null;
  if (!it || it.kind === 'artifact') return false;
  if (!scope.keys.includes(it.key)) scope.keys.push(it.key);
  scope.origin = it.key;
  fvOpen(p, it.key, { scope });
  return true;
}
function pageScope(p, el) {
  const panelPages = el.closest?.('#lppResult .result-pages, #lppResult .result-pics');
  const timeline = el.closest?.('.lt-page-strip');
  const workPages = el.closest?.('.lp-page-cards');
  const group = panelPages || timeline || workPages || el.closest?.('.lp-drawing') || el.parentElement;
  const panel = el.closest?.('#lpPanel[data-step]'), work = el.closest?.('[data-step]');
  return { kind:'pages', container:panelPages ? 'panel' : timeline ? 'timeline' : workPages ? 'work' : 'drawing', grid:timeline?.dataset.outputGrid, line:S.route.line || '', step:panel?.dataset?.step || work?.dataset?.step || '', keys:fvScopeKeys(p, group ? $$('[data-act="open-page"]', group) : [el]) };
}
// A page an agent drew is a picture on its Canvas and stays a page, one you can use. Canvases & files lists it; so does the line it came from.
const canvasPage = (p, c) => (c && p.files?.find(f => f.kind === 'page' && f.path === c.source.replace(/\.penecho\.json$/, '.explorer.html'))) || null;
const pageButton = (p, c, cls = 'btn sm line-pic-edit') => { const f = canvasPage(p, c); return f ? `<button type="button" class="${cls} line-page-open" data-act="open-page" data-path="${esc(f.path)}" title="Open the page and use it">${ic('page', 14)}<span>Open page</span></button>` : ''; };
// Standalone designed HTML pages (not slides and not .explorer.html already wrapped by a Canvas picture) show directly
// as live visual preview cards on the Line detail page and open in the interactive popup viewer on click.
function isStandalonePagePath(p, rel) {
  if (!rel || !/\.html?$/i.test(rel) || /\.slide-\d{1,2}\.html$/i.test(rel)) return false;
  if (/\.explorer\.html$/i.test(rel)) {
    const src = rel.replace(/\.explorer\.html$/i, '.penecho.json');
    if ((p.pictures || []).some(c => c.source === src)) return false;
  }
  return true;
}
function pagePreviewUrl(p, rel) {
  const it = typeof fvItem === 'function' ? fvItem(p, rel) : null;
  const entry = fileEntry(p, rel);
  const base = it && typeof flPageUrl === 'function' ? flPageUrl(p, it) : fileUrl(p, rel);
  const v = Math.round(it?.mtime || entry?.mtime || 0);
  return v ? `${base}${base.includes('?') ? '&' : '?'}v=${v}` : base;
}
function pageTitleFor(p, rel, given = '') {
  if (given && !given.includes('/') && given !== rel.split('/').pop()) return given;
  const it = typeof fvItem === 'function' ? fvItem(p, rel) : null;
  if (it?.title) return it.title;
  const entry = fileEntry(p, rel);
  if (entry?.title) return entry.title;
  return rel.split('/').pop();
}
function pagePreviewCardHTML(p, l, page, { inPanel = false } = {}) {
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const title = pageTitleFor(p, page.path, page.title || '');
  const url = pagePreviewUrl(p, page.path);
  const openPage = `${tr('Open page')}: ${title}`;
  const askAbout = inPanel && !l.archived && !l.closed
    ? `<button type="button" class="link" data-act="conv-about" data-path="${esc(page.path)}">${esc(tr('Ask about this'))}</button>`
    : '';
  return `<figure class="lp-page-card${inPanel ? ' is-panel' : ''}">
    <button type="button" class="lp-page-preview-btn" data-act="open-page" data-path="${esc(page.path)}" title="${esc(openPage)}" aria-label="${esc(openPage)}">
      <span class="lp-page-stage">
        <span class="fl-mark lp-page-fallback" aria-hidden="true">${ic('page', 24)}</span>
        <div class="fl-page-preview" data-page-url="${esc(url)}" aria-hidden="true" inert></div>
      </span>
    </button>
    <figcaption class="lp-page-foot">
      <span class="lp-page-meta"><strong title="${esc(title)}">${esc(title)}</strong><span class="lp-page-tag">${esc(tr('Live HTML'))}</span></span>
      ${askAbout}
    </figcaption>
  </figure>`;
}
function workResultPages(p, l, s, links = []) {
  const seen = new Set(), out = [];
  const add = (rel, title = '') => {
    if (!rel || seen.has(rel) || !isStandalonePagePath(p, rel) || !fileEntry(p, rel)) return;
    seen.add(rel);
    out.push({ path:rel, title:pageTitleFor(p, rel, title) });
  };
  for (const o of s?.outputs || []) if (o.kind === 'page' && !o.code) add(o.path, o.title);
  for (const f of links || []) add(f.path, f.name);
  for (const f of madeByWork(p, l, s)) add(f.path, f.title);
  return out;
}
ACT['open-page'] = el => {
  const p = project(), path = el.dataset.path;
  if (!fvOpenScoped(p, path, pageScope(p, el))) {
    if (typeof fvItem === 'function' && fvItem(p, path)) fvOpen(p, path);
    else if (typeof openLightbox === 'function') openLightbox(p, path, { from:el });
  }
};
function picButton(p, l, pic, cls) {
  const c = canvasByPath(p, pic.path);
  if (!c) return `<div class="${cls}">${picturePreview(p, pic.path, pic.title)}</div>`;
  const edit = `<button type="button" class="line-pic-edit" data-act="open-canvas" data-canvas="${esc(c.source)}" data-doc="${esc(l.topicPath)}" title="Edit on canvas">${ic('pen', 14)}<span>Edit on canvas</span></button>`;
  const ppt = typeof pptDownloadButton === 'function' ? pptDownloadButton(c, 'line-pic-edit line-ppt-download') : '';
  const page = pageButton(p, c, 'line-pic-edit line-page-open');
  const acts = ppt || page ? `<div class="result-pic-acts">${edit}${ppt}${page}</div>` : edit;
  return `<div class="${cls}">${picturePreview(p, pic.path, pic.title)}${acts}</div>`;
}
function workAsking(l, s) {
  if (!s) return null;
  if (s.asking) return s.asking;
  const a = l?.asking;
  if (a?.kind === 'tool' && (a.step ? a.step === s.id : s.asked)) return a;
  return null;
}
function workQuestions(l, s) {
  if (!s) return openQuestions(l);
  if (Array.isArray(s.questions)) return s.questions;
  const all = openQuestions(l);
  if (!all.length) return [];
  const tagged = all.filter(q => q.workId);
  if (tagged.length) return tagged.filter(q => q.workId === s.id);
  const waitWork = l.stations?.find(x => isWork(x) && x.state === 'wait');
  const target = waitWork || latestWork(l);
  return target === s ? all : [];
}
function workWaitingReply(l, s) {
  if (!s) return isWaitingReplyLine(l);
  if (typeof s.waitingReply === 'boolean') return s.waitingReply;
  const waitWork = l?.stations?.find(x => isWork(x) && x.state === 'wait');
  return Boolean(isWaitingReplyLine(l) && !openQuestions(l).length && waitWork === s);
}
// Read-only notice for sub-Line questions: the user inspects process on a sub-Line and never answers there directly (PE-1829).
// Every sub-Line question is either answered by its parent Orchestrator or asked by the parent on the parent Line.
function subLineQuestionNoticeHTML(p, l, { who = 'agent', workLabel = '', questions = [], prompt = '', inPanel = false, stepId = '', rev = '', approval = false, toolName = '', toolInput = '' } = {}) {
  const parents = p && typeof parentLinesOf === 'function' ? parentLinesOf(p, l) : [];
  const parent = parents.length === 1 ? parents[0] : null;
  const name = agentInfo(who).name;
  let heading;
  if (approval) {
    const rawTool = String(toolName || 'Tool');
    const wants = /^run\s+/i.test(rawTool) ? `asked parent for permission to ${rawTool.charAt(0).toLowerCase()}${rawTool.slice(1)}` : `asked parent to use ${rawTool}`;
    heading = `${name} ${wants}`;
  } else if (questions.length) {
    heading = `${name} asked parent`;
  } else {
    heading = `${name} is waiting on parent`;
  }
  const inputBlock = toolInput ? `<pre class="q-tool-input"><code>${esc(toolInput)}</code></pre>` : '';
  const body = questions.length
    ? questions.map(q => {
      const opts = Array.isArray(q.options) ? q.options.map(o => (typeof o === 'string' ? o : String(o?.label ?? o?.value ?? ''))).filter(Boolean) : [];
      return `<div class="q-block"><p>${inlineSay(q.text || '')}</p>${opts.length ? `<ul class="q-choices is-readonly">${opts.map(o => `<li>${inlineSay(o)}</li>`).join('')}</ul>` : ''}</div>`;
    }).join('')
    : (prompt ? `<p>${inlineSay(prompt)}</p>` : '');
  const parentBtn = parent
    ? `<button type="button" class="btn sm" data-act="open-line" data-line="${esc(parent.id)}" title="${esc(parent.title)}">Open parent ↗</button>`
    : '';
  return `<article class="q-card is-parent-handled${inPanel ? ' is-panel-q' : ''}" data-project="${esc(p?.id || '')}"${stepId ? ` data-step="${esc(stepId)}"` : ''}${rev ? ` data-question-rev="${esc(rev)}"` : ''}>
    <div class="q-from">${av(who, 22)}<span>${esc(heading)}</span>${workLabel}</div>${inputBlock}${body}
    <div class="q-parent-note"><span>Handled by parent — Subtask questions are answered or asked on the parent Task.</span>${parentBtn}</div>
  </article>`;
}
function topicChooserHTML(p, l, s, { inPanel = false } = {}) {
  if (!l || l.closed || l.archived || l.elsewhere || (typeof HOSTED !== 'undefined' && HOSTED?.read)) return '';
  const toolAsk = s ? workAsking(l, s) : l.asking;
  if (toolAsk?.kind === 'tool' && toolAsk.answerable) return '';
  const stepId = s?.id || '';
  const stepAttr = stepId ? ` data-step="${esc(stepId)}"` : '';
  const rev = (s && 'questionRev' in s ? s.questionRev : l.questionRev) || '';
  const openQs = s ? workQuestions(l, s) : openQuestions(l);
  const waitReply = s ? workWaitingReply(l, s) : isWaitingReplyLine(l);
  const workLabel = !inPanel && s ? `<span class="q-work-label">${esc(stepLabel(s))}</span>` : '';
  if (typeof orchOwned === 'function' && orchOwned(l)) {
    if (openQs.length) {
      const who = openQs[0].from || s?.agent || l.runAgent || l.agent || 'agent';
      return subLineQuestionNoticeHTML(p, l, { who, workLabel, questions:openQs, inPanel, stepId, rev });
    }
    if (waitReply) {
      const waitWork = s || l.stations?.find(x => isWork(x) && x.state === 'wait');
      const who = s?.agent || l.asking?.agent || waitWork?.agent || l.runAgent || l.agent || 'agent';
      const prompt = s?.why || waitingWhyOf(l) || s?.out || l.asking?.questions?.[0]?.text || 'Waiting on parent to continue.';
      return subLineQuestionNoticeHTML(p, l, { who, workLabel, prompt, inPanel, stepId, rev });
    }
    return '';
  }
  const drafts = (S.qDrafts && S.qDrafts[qDraftKey(l.id, '__topic__', rev, p.id, stepId)]) || {};
  const draftNote = typeof drafts.__note === 'string' ? drafts.__note : '';
  const dismiss = `<button type="button" class="q-dismiss is-end" data-act="dismiss-q" data-line="${esc(l.id)}"${stepAttr} title="Dismiss" aria-label="Dismiss">${ic('x', 14)}</button>`;
  if (openQs.length) {
    const line = esc(l.id);
    const who = openQs[0].from || s?.agent || l.runAgent || l.agent || 'agent';
    let hasChoices = false;
    const blocks = openQs.map(q => {
      const qid = esc(q.id);
      const sug = typeof paSeedSuggestion === 'function' ? paSeedSuggestion(p, l, q, rev, stepId) : null;
      const seen = sug ? (S.qDrafts?.[qDraftKey(l.id, '__topic__', rev, p.id, stepId)] || drafts) : drafts;
      const picked = typeof seen[q.id] === 'string' ? seen[q.id] : '';
      if (picked && q.options.includes(picked)) hasChoices = true;
      return `<div class="q-block q-qblock" data-q-block="${qid}"><p>${inlineSay(q.text)}</p>${sug && typeof paSuggestMarkHTML === 'function' ? paSuggestMarkHTML(sug) : ''}${q.options.length ? `<div class="q-opts is-choice-list" role="group" aria-label="${esc(q.text)}">${q.options.map(o => {
        const on = picked === o;
        return `<button type="button" class="btn sm q-opt q-choice${on ? ' is-picked' : ''}" aria-pressed="${on ? 'true' : 'false'}" data-act="pick-q-opt" data-line="${line}"${stepAttr} data-q="${qid}" data-a="${esc(o)}"><span class="q-opt-dot" aria-hidden="true">${on ? ic('check', 12) : ''}</span><span class="q-opt-label">${inlineSay(o)}</span></button>`;
      }).join('')}</div>` : ''}</div>`;
    }).join('');
    const targetQ = esc(openQs.length === 1 ? openQs[0].id : '__topic__');
    const goWord = hasChoices && !draftNote.trim() ? 'Send choices ↵' : 'Send reply ↵';
    const send = `data-act="submit-q-topic" data-line="${line}"${stepAttr} data-q="${targetQ}"`;
    return `<article class="q-card is-topic-q${openQs.length > 1 ? ' is-multi-q' : ''}${inPanel ? ' is-panel-q' : ''}" data-project="${esc(p.id)}"${stepAttr} data-question-rev="${esc(rev)}" data-q-card="${openQs.length === 1 ? esc(openQs[0].id) : 'topic'}">
      <div class="q-from">${av(who, 22)}<span>${esc(agentInfo(who).name)} is asking you</span>${workLabel}${dismiss}</div>${blocks}
      <div class="q-custom"><input type="text" class="q-input" data-q-kind="topic" data-line="${line}"${stepAttr} data-q="${targetQ}" value="${esc(draftNote)}" placeholder="${openQs.some(q => q.options.length) ? 'Or type a reply' : 'Type a reply'}" aria-label="Your reply"><button type="button" class="btn sm primary q-go-btn" ${send}>${goWord}</button></div>
    </article>`;
  }
  if (!waitReply) return '';
  const waitWork = s || l.stations?.find(x => isWork(x) && x.state === 'wait');
  const who = s?.agent || l.asking?.agent || waitWork?.agent || l.runAgent || l.agent || 'agent';
  const prompt = s?.why || waitingWhyOf(l) || s?.out || l.asking?.questions?.[0]?.text || 'Needs your reply to continue.';
  const line = esc(l.id);
  return `<article class="q-card is-waiting-reply${inPanel ? ' is-panel-q' : ''}" data-project="${esc(p.id)}"${stepAttr} data-question-rev="${esc(rev)}" data-q-card="__waiting__"><div class="q-from">${av(who, 22)}<span>${esc(agentInfo(who).name)} is waiting for you</span>${dismiss}</div><p>${inlineSay(prompt)}</p><div class="q-custom"><input type="text" class="q-input" data-q-kind="waiting" data-line="${line}"${stepAttr} data-q="__waiting__" value="${esc(draftNote)}" placeholder="Type a reply" aria-label="Reply to continue"><button type="button" class="btn sm primary q-go-btn" data-act="submit-q-topic" data-line="${line}"${stepAttr} data-q="__waiting__">Continue ↵</button></div></article>`;
}
