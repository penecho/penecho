// Works grouped into tasks, and what each needs from the person.
function runRoleText(taskStep, r, orch = false) {
  const s = r.s;
  if (r.kind === 'second') {
    const names = challengeNames(s.challenge);
    return s.state === 'active' ? `Challenger · ${names} · checking…` : `Challenger · ${names}`;
  }
  if (r.kind === 'fix') {
    return s.state === 'active' ? 'Fixing findings…' : 'Fixed it';
  }
  if (r.kind === 'review') {
    if (s.reviewing) return 'Auto review · reviewing…';
    if (s.reviewStopped) return 'Auto review · stopped';
    const hl = s.review && typeof reviewHeadlineOf === 'function' ? reviewHeadlineOf(s.review) : null;
    return hl?.text ? `Auto review · ${hl.text}` : 'Auto review';
  }
  if (s.state === 'active') return 'Working…';
  if (s.state === 'wait' || s.asked || s.waitingReply) return orch ? 'Waiting on parent' : 'Waiting on you';
  if (s.state === 'error' || (s.state === 'off' && s.off === 'stopped')) return 'Stopped';
  if (s.state === 'todo') return 'Queued';
  if (taskStep === 'changes') return 'Changed it';
  if (taskStep === 'build') return 'Built it';
  if (taskStep === 'design') return 'Designed it';
  if (taskStep === 'plan') return 'Planned it';
  return 'Answered';
}

const JUDGEABLE_DOC_RE = /\.(?:html?|png|jpe?g|webp|svg|gif|pptx?|key|pdf|docx?|md|markdown|xlsx?)$/i;
const CODE_OR_DATA_EXT_RE = /\.(?:js|mjs|cjs|ts|tsx|jsx|css|scss|less|json|ya?ml|toml|xml|sh|bash|zsh|py|rb|go|rs|java|c|cc|cpp|h|hpp|sql|log|txt|lock|env|ini|conf|csv|tsv)$/i;
const TEST_OR_META_PATH_RE = /(?:^|\/)(?:test|tests|__tests__|spec)\/|\.(?:test|spec)\.[a-z0-9]+$|(?:^|\/)(?:package(?:-lock)?\.json|tsconfig\.json|(?:MEMORY|AGENTS|CLAUDE|README)\.md)$|(?:^|\/)\.penecho\/|(?:^|\/)(?:lines|works)\/[^/]+\.md$/i;

function isJudgeableOutput(o) {
  if (!o) return false;
  if (o.isPage || o.isPicture) return true;
  const p = String(o.path || '').trim();
  if (!p) return false;
  if (TEST_OR_META_PATH_RE.test(p)) return false;
  if (o.kind === 'page' || o.kind === 'picture' || o.kind === 'slides' || o.kind === 'pdf') return true;
  if (CODE_OR_DATA_EXT_RE.test(p)) return false;
  if (o.kind === 'document') return !CODE_OR_DATA_EXT_RE.test(p);
  return JUDGEABLE_DOC_RE.test(p);
}

const STAGE_DECIDE_RE = /\b(?:decision[- ]?memo|recommend(?:ation)?|final verdict|go\/no-go|decide)\b|决策备忘录|决策|建议方案|最终结论/i;
const STAGE_OUTLINE_RE = /\b(?:outline|storyline|story[- ]?outline|narrative|storyboard|table of contents|toc|structure|skeleton|agenda)\b|大纲|提纲|目录|框架/i;
const STAGE_CHECK_RE = /\b(?:release check|acceptance (?:check|review)|final check|ready to ship|regression(?: review| test| check)?|proofread|audit (?:all )?formulas?|double[- ]?check)\b|上线检查|最终检查|验收|回归|校对|审计/i;
const STAGE_LEARN_MAP_RE = /\b(?:course[- ]?map|syllabus|curriculum|prerequisites?|learning path|study plan|roadmap)\b|课程地图|大纲|路径/i;
const STAGE_LEARN_PRACTICE_RE = /\b(?:quiz|quizzes|flashcards?|practice|exercises?|drills?|mock exam)\b|测验|闪卡|练习|刷题/i;
const STAGE_LEARN_REVIEW_RE = /\b(?:review[- ]?plan|spaced[- ]?repetition|retention|review schedule)\b|复习计划|间隔重复/i;

function taskPlaybookStage(pbId, l, t, prevStages = []) {
  const pb = String(pbId || '');
  const askAll = [t.ask?.text || '', ...(t.steers || []).map(x => x.text || '')].join(' ');
  const askPlain = typeof askOnly === 'function' ? askOnly(askAll) : askAll;
  const skills = (t.skills || []).join(' ').toLowerCase();
  const runs = t.runs || [];
  const mainRun = t.mainRun || runs[0] || null;
  const outs = t.outputs || [];
  const outPaths = outs.map(o => `${o.path || ''} ${o.title || ''}`).join(' ');
  const combined = `${askPlain} ${outPaths} ${skills}`;

  const hasDiff = runs.some(r => r.s?.diff && (r.s.diff.add || r.s.diff.del || r.s.diff.files));
  const hasSlide = outs.some(o => o.kind === 'slides' || /\.(?:pptx?|key)$/i.test(o.path || ''));
  const hasSheet = outs.some(o => o.kind === 'data' || /\.(?:xlsx?|csv|tsv)$/i.test(o.path || ''));
  const hasPage = outs.some(o => o.isPage || o.kind === 'page' || /\.html?$/i.test(o.path || ''));
  const hasPic = outs.some(o => o.isPicture || o.kind === 'picture' || /\.(?:png|jpe?g|webp|svg|gif)$/i.test(o.path || ''));
  const hasDoc = outs.some(o => !o.isPage && !o.isPicture && (o.kind === 'document' || /\.(?:md|markdown|docx?|pdf)$/i.test(o.path || '')));
  const isCheckWork = Boolean((mainRun?.s && (isOrchReview(mainRun.s) || mainRun.s.challenge?.role === 'brief')) || (!hasDiff && STAGE_CHECK_RE.test(askPlain)));
  const prev = new Set(prevStages || []);

  if (pb === 'fix') {
    if (isCheckWork) return 'check';
    if (hasDiff) return 'fix';
    return prev.has('find') ? 'fix' : 'find';
  }
  if (pb === 'design') {
    if (hasDiff) return 'build';
    if (hasPage || hasPic || t.ask?.make?.kind === 'ui') return prev.has('design') ? 'changes' : 'design';
    return 'idea';
  }
  if (pb === 'slides') {
    if (prev.has('slides') && (isCheckWork || /\b(?:notes|check)\b/i.test(askPlain))) return 'notes';
    if (hasSlide || t.ask?.make?.kind === 'slides' || /make-a-presentation/.test(skills)) return 'slides';
    if (STAGE_OUTLINE_RE.test(combined) || /outline-first/.test(skills) || hasDoc) return 'outline';
    return 'brief';
  }
  if (pb === 'document') {
    if (isCheckWork) return 'check';
    if (STAGE_OUTLINE_RE.test(combined) && !/\b(?:draft|write (?:the |a )?full)\b/i.test(askPlain)) return 'outline';
    if (hasDoc || hasPage || prev.has('outline')) return 'draft';
    return 'outline';
  }
  if (pb === 'research') {
    if (STAGE_DECIDE_RE.test(combined) || /decision-memo/.test(skills)) return 'decide';
    return prev.has('question') || hasDoc || hasPage ? 'findings' : 'question';
  }
  if (pb === 'data') {
    if (isCheckWork) return 'check';
    return (hasSheet || hasPage || hasPic || hasDoc || hasDiff || prev.has('profile')) ? 'build' : 'profile';
  }
  if (pb === 'learning') {
    if (STAGE_LEARN_REVIEW_RE.test(combined)) return 'review';
    if (STAGE_LEARN_PRACTICE_RE.test(combined)) return 'practice';
    if (STAGE_LEARN_MAP_RE.test(combined) && !prev.has('map')) return 'map';
    return (hasDoc || hasPage || prev.has('map')) ? 'lessons' : 'map';
  }
  if (pb === 'general') return isCheckWork ? 'check' : 'do';
  if (isCheckWork) return 'check';
  if (hasDiff || (t.step === 'build' && !hasPage && !hasPic)) return 'build';
  if (hasPage || hasPic || t.ask?.make?.kind === 'ui' || t.step === 'design') return 'design';
  if (t.step === 'plan' || (hasDoc && STEP_PLAN_RE.test(combined))) return 'plan';
  return 'idea';
}

function evaluateTaskDecision(t, life) {
  const deliverables = (t.outputs || []).filter(isJudgeableOutput);
  const visualDeliverables = deliverables.filter(o => o.isPage || o.isPicture);
  const pbId = life?.playbook?.id || '';
  const rules = life?.decisionRules?.stages || null;
  let worthy = false;
  if (deliverables.length > 0) {
    if (pbId === 'fix') {
      worthy = false;
    } else if (rules) {
      const mode = rules[t.stage] || '';
      if (mode === 'fork') worthy = true;
      else if (mode === 'multi') worthy = deliverables.length >= 2;
      else if (visualDeliverables.length > 0 && (t.step === 'design' || t.stage === 'design' || t.stage === 'idea')) worthy = true;
    } else {
      // Before server lifecycle loads, only clearly judgeable visual pages/pictures trigger a deliverable fork.
      worthy = visualDeliverables.length > 0;
    }
  }
  return {
    worthy,
    deliverables,
    visualDeliverables,
    multi:deliverables.length >= 2,
    single:deliverables.length === 1,
  };
}

function groupLineTasks(p, l, life = null) {
  const stations = threadStations(l);
  const rawEntries = [];
  const taskByWorkId = new Map();
  const wfObj = l?.workflow && Array.isArray(l.workflow.steps) && l.workflow.steps.length ? l.workflow : null;
  const wfRuns = allWorkflowRuns(l);
  const wfByWorkId = new Map();
  const wfStep1ByWorkId = new Map();
  for (const wf of wfRuns) {
    // Answering a question moves step1WorkId to the latest attempt. Keep the original request as the group owner.
    const firstStep = wf.steps.find(st => st?.workId && (!wf.step1WorkId || st.workId === wf.step1WorkId));
    const step1Id = firstStep?.attempts?.[0]?.workId || wf.step1WorkId || firstStep?.workId || '';
    for (const st of wf.steps) {
      if (st?.workId) {
        wfByWorkId.set(st.workId, wf);
        if (step1Id) wfStep1ByWorkId.set(st.workId, step1Id);
      }
      for (const att of st?.attempts || []) {
        if (att?.workId) {
          wfByWorkId.set(att.workId, wf);
          if (step1Id) wfStep1ByWorkId.set(att.workId, step1Id);
        }
      }
    }
  }
  let curTask = null;
  let endStation = null;

  const pushTask = t => {
    rawEntries.push({ type:'task', task:t });
    return t;
  };

  // Where each thing last moved on the Line, so the page can read oldest first by what happened last.
  let at = 0;
  const touch = t => { t.at = t.ask?.unsent ? Infinity : at; return t; };
  for (const s of stations) {
    at += 1;
    if (isEnd(s)) {
      curTask = null;
      endStation = s;
      continue;
    }
    if (s.kind === 'note' || s.kind === 'canvas' || s.kind === 'meeting') {
      curTask = null;
      rawEntries.push({ type:'standalone', s, at });
      continue;
    }
    if (s.kind === 'ask') {
      if (askedBySelf(s)) {
        // Auto-generated Challenger or Workflow step ask belongs to the owning Task card, never a new user task.
        continue;
      }
      const targetSteerWork = s.workId || s.steerWork || '';
      if (targetSteerWork && taskByWorkId.has(targetSteerWork)) {
        const owner = taskByWorkId.get(targetSteerWork);
        owner.asks.push(s);
        owner.steers.push(s);
        touch(owner);
        continue;
      }
      if (!s.unsent && !s.finishedAsk && curTask && curTask.runs.length === 0 && !curTask.ask?.unsent && !curTask.ask?.finishedAsk) {
        // Steering / follow-up asks sent into the same Work stay in the same Task group.
        curTask.asks.push(s);
        curTask.steers.push(s);
        touch(curTask);
        continue;
      }
      curTask = touch(pushTask({ id:s.id, ask:s, asks:[s], steers:[], runs:[] }));
      continue;
    }
    if (isManualOrchReview(s)) {
      // A review the person asked for is a Run of its own, right after the Work it reviewed; auto reviews stay a step of that Work.
      if (!s.review && !s.reviewing && !s.reviewStopped) continue;
      const reviewedId = s.workId || (/^(.+)--review$/.exec(String(s.id || ''))?.[1] || '');
      rawEntries.push({ type:'standalone', s, at, after:taskByWorkId.get(reviewedId) || null });
      continue;
    }
    if (isWork(s) || isOrchReview(s)) {
      if (s.state === 'off' && s.off !== 'stopped') {
        if (curTask && isWork(s) && s.id) taskByWorkId.set(s.id, curTask);
        continue;
      }
      if (isOrchReview(s) && !s.review && !s.reviewing && !s.reviewStopped) continue;
      const kind = isOrchReview(s) ? 'review' : s.challenge?.role === 'brief' ? 'second' : s.challenge?.role === 'feedback' ? 'fix' : 'work';
      const isWfWork = wfByWorkId.has(s.id);
      const wfStep1 = wfStep1ByWorkId.get(s.id) || '';
      const targetWorkId = isOrchReview(s)
        ? (s.workId || (/^(.+)--review$/.exec(String(s.id || ''))?.[1] || ''))
        : (s.challenge?.work || (isWfWork && wfStep1 && wfStep1 !== s.id ? wfStep1 : ''));
      let ownerTask = null;
      if (targetWorkId && taskByWorkId.has(targetWorkId)) {
        ownerTask = taskByWorkId.get(targetWorkId);
        // Words sent just before a workflow step started went into that step: they are said with its request, not as a request of their own.
        if (isWfWork && curTask && curTask !== ownerTask && !curTask.runs.length && curTask.ask && !curTask.ask.unsent && !curTask.ask.finishedAsk) {
          ownerTask.asks.push(...curTask.asks);
          ownerTask.steers.push(...curTask.asks);
          rawEntries.splice(rawEntries.findIndex(e => e.task === curTask), 1);
          curTask = null;
        }
      } else if (targetWorkId && !isWfWork) {
        ownerTask = pushTask({ id:s.id, ask:null, asks:[], steers:[], runs:[] });
      } else {
        if (!curTask) curTask = pushTask({ id:s.id, ask:null, asks:[], steers:[], runs:[] });
        ownerTask = curTask;
      }
      const info = isOrchReview(s) ? ((!s.reviewing && !s.reviewStopped && s.review) || s.reviewPending || s.reviewStopped || {}) : null;
      const choosingReader = Boolean(l?.workflowChoosing && l.workflowChoosing.workId === s.id && 'reader' in l.workflowChoosing);
      const agent = isOrchReview(s) ? (s.agent || (typeof reviewAgentOf === 'function' ? reviewAgentOf(info) : '') || '') : (choosingReader ? (l.workflowChoosing.reader || '') : (s.agent || l.agent || ''));
      const agentName = agent && agent !== 'you' ? ((typeof agentInfo === 'function' ? agentInfo(agent)?.name : '') || agent) : (info?.by ? String(info.by).split(' · ')[0] : 'PenEcho');
      const rawOut = isOrchReview(s)
        ? (s.reviewing ? 'Reviewing the work…' : s.reviewStopped ? (typeof reviewStopHeadline === 'function' ? reviewStopHeadline(s, s.reviewStopped) : 'Stopped') : (typeof reviewNoteOf === 'function' && s.review ? reviewNoteOf(s.review) : ''))
        : ((typeof workWords === 'function' ? workWords(l, s) : '') || s.out || s.now || (s.state === 'active' ? 'Working…' : s.state === 'todo' ? 'Queued to run' : ''));
      ownerTask.runs.push({
        s, kind, agent, agentName,
        isOp:kind === 'second' || kind === 'review',
        summary:stepPlain(rawOut, 220),
        roleText:'',
      });
      touch(ownerTask);
      if (isWork(s) && s.id) taskByWorkId.set(s.id, ownerTask);
    }
  }

  let sawBuild = false;
  const priorTaskOutputPaths = new Set();
  const entries = [];
  // A request whose workflow or check carried on after a later request moves below it: the newest work is always at the bottom.
  const entryAt = e => (e.type === 'task' ? e.task.at : e.after && Number.isFinite(e.after.at) ? Math.max(e.at, e.after.at + 0.5) : e.at);
  const inOrder = rawEntries.map((e, i) => ({ e, i, at:entryAt(e) })).sort((a, b) => (a.at - b.at) || (a.i - b.i)).map(x => x.e);
  for (const entry of inOrder) {
    if (entry.type !== 'task') { entries.push(entry); continue; }
    const t = entry.task;
    const askText = t.ask?.text || '';
    const askPlain = typeof askOnly === 'function' ? askOnly(askText) : askText;
    const mainRun = t.runs.find(r => r.kind === 'work') || t.runs[0] || null;
    const inferredFromAsk = () => {
      const make = t.ask?.make?.kind || '';
      const askSkills = (t.ask?.skills || []).join(' ');
      if (/\b(?:implement|build)\s+(?:it\s+from\s+the\s+plan|(?:the\s+)?chosen\s+design)\b/i.test(askPlain)) return 'build';
      if (make === 'ui' || make === 'slides' || /design a web page/i.test(askSkills)) return 'design';
      if (STEP_DESIGN_RE.test(askPlain) && (/\bno\s+codes?\b|\bdesign\s+first\b|\bslides?\b|\bdeck\b|\bppt\b/i.test(askPlain) || /^\s*(?:pls\s+|please\s+)?(?:re)?design\b/i.test(askPlain))) return 'design';
      if (STEP_PLAN_RE.test(askPlain) || /plan an implementation/i.test(askSkills)) return 'plan';
      if (make === 'code' || STEP_BUILD_RE.test(askPlain) || STEP_FIX_RE.test(askPlain)) return 'build';
      if (STEP_DESIGN_RE.test(askPlain)) return 'design';
      return 'idea';
    };
    const workStepInfo = mainRun && !isOrchReview(mainRun.s) ? stepOfWork(l, mainRun.s) : null;
    const rawStep = workStepInfo && !workStepInfo.weak ? workStepInfo.id : inferredFromAsk();
    let step = rawStep === 'check' ? (sawBuild ? 'changes' : 'build') : rawStep;
    const hasAnyDiff = t.runs.some(r => r.s?.diff && (r.s.diff.add || r.s.diff.del || r.s.diff.files));
    const isPureQuestion = !hasAnyDiff && step === 'idea'
      && (/\?\s*$/.test(askPlain.trim()) || /^\s*(?:how|what|why|where|when|which|who|does|do|is|are|can|could)\b/i.test(askPlain))
      && !/\b(?:install|deploy|update|change|add|remove|delete|wire|enable|disable)\b/i.test(askPlain)
      && !STEP_BUILD_RE.test(askPlain) && !STEP_FIX_RE.test(askPlain);
    if (sawBuild && (step === 'build' || (step === 'idea' && !isPureQuestion))) step = 'changes';
    if (step === 'build' && mainRun?.s?.state === 'done') sawBuild = true;
    t.step = step;

    const fixSearchPlain = askPlain.replace(/\b(?:do\s+not|don't)\s+use\b[^.\n]*|\b[\w-]+\s+fix\s+(?:do\s+not|don't)\s+use\b/gi, ' ');
    const looksFix = (step === 'build' || step === 'changes') && STEP_FIX_RE.test(fixSearchPlain);
    const distinctAgents = new Set(t.runs.filter(r => r.agent && r.agent !== 'you').map(r => r.agent));
    t.kindLabel = t.ask?.unsent ? 'Draft'
      : looksFix ? 'Fix'
      : step === 'changes' ? 'Change'
      : step === 'build' ? 'Build'
      : step === 'design' ? 'Design'
      : step === 'plan' ? 'Plan'
      : (STEP_ROUNDTABLE_RE.test(askPlain) || distinctAgents.size >= 3) ? 'Roundtable'
      : 'Idea';

    // The heading is the person's own words; with no Ask of theirs it is the Work's name, never what an agent wrote (PE-1851).
    t.title = t.ask ? taskHeadline(askText, mainRun?.s ? displayRunLabel(mainRun.s) : 'Task') : (mainRun?.s ? displayRunLabel(mainRun.s) : 'Task');
    const cleanFull = cleanAskBody(askText);
    if (cleanFull) {
      const fullLines = cleanFull.split('\n');
      const firstClean = fullLines[0].replace(/^[#>*\-\s]+/, '').replace(/\s+/g, ' ').trim();
      const restBody = fullLines.slice(1).join('\n').trim();
      const split = splitLongHeadline(firstClean);
      t.titleFull = '';
      if (!t.title.endsWith('…') && firstClean === t.title) {
        t.askExtra = restBody;
      } else if (!t.title.endsWith('…') && split && !t.title.includes(split.tail.slice(0, 20))) {
        // Long first line separated at a good boundary: keep the clean headline in the title and move the rest to the body.
        const tailBody = split.kind === 'semicolon' && !split.tail.includes('`')
          ? split.tail.split(/;\s+|；\s*/).map(x => x.trim()).filter(Boolean).join('\n')
          : split.tail;
        t.askExtra = [tailBody, restBody].filter(Boolean).join('\n\n');
      } else if (!t.title.endsWith('…') && firstClean.startsWith(t.title)) {
        const tail = firstClean.slice(t.title.length).replace(/^[\s;:—–-]+/, '').trim();
        t.askExtra = [tail, restBody].filter(Boolean).join('\n\n');
      } else if (t.title.endsWith('…')) {
        const prefix = t.title.slice(0, -1).trim();
        if (prefix.length >= 20 && firstClean.startsWith(prefix)) {
          t.titleFull = firstClean;
          t.askExtra = restBody;
        } else {
          t.askExtra = cleanFull;
        }
      } else if (cleanFull.replace(/\s+/g, ' ').trim().length > t.title.length + 4 || fullLines.length > 1) {
        t.askExtra = cleanFull;
      } else {
        t.askExtra = '';
      }
    } else {
      t.askExtra = '';
    }
    const rawWhen = t.ask?.when || t.runs.at(-1)?.s?.when || '';
    t.when = lineShortDate(rawWhen, t.ask ? 0 : l.lastActivityAt);
    t.day = dayOf(rawWhen) || '';

    const orch = typeof orchOwned === 'function' && orchOwned(l);
    for (const r of t.runs) {
      r.roleText = runRoleText(step, r, orch);
      if (r.kind === 'work' && step === 'changes' && looksFix && r.s.state === 'done') r.roleText = 'Fixed it';
    }

    const workRuns = t.runs.filter(r => isWork(r.s) && !r.s.off);
    const reviewableRuns = t.runs.filter(r => typeof canReview === 'function' ? canReview(r.s) : (isWork(r.s) && !r.s.off && r.s.state === 'done'));
    const unreviewed = orch ? [] : workRuns.filter(r => canReview(r.s) && !r.s.reviewed && !r.s.passed);
    const reviewed = reviewableRuns.filter(r => r.s.reviewed);
    const allUnreviewedReviewable = reviewableRuns.filter(r => !r.s.reviewed);
    const hasUnfixed = t.runs.some(r => {
      if (r.kind !== 'second' || r.s.state !== 'done') return false;
      const v = String(r.s.challenge?.verdict || '').trim();
      const n = /^(?:nothing|clear|passed|no issues?|not applicable)/i.test(v) ? 0 : (parseInt(v, 10) || (/to fix|blocker|\[fix\]/i.test(v) ? 1 : 0));
      if (!n) return false;
      return !t.runs.some(x => x.kind === 'fix' && x.s.state === 'done' && x.s.index > r.s.index
        && (!r.s.challenge?.work || !x.s.challenge?.work || x.s.challenge.work === r.s.challenge.work));
    });
    const asking = workRuns.some(r => {
      const s = r.s;
      const ask = typeof workAsking === 'function' ? workAsking(l, s) : null;
      return Boolean(s.asked || (ask && ask.isBlocking !== false) || (typeof workQuestions === 'function' && workQuestions(l, s).length) || (typeof workWaitingReply === 'function' && workWaitingReply(l, s)) || s.state === 'wait');
    });
    t.waiting = !orch && asking;
    t.parentWaiting = Boolean(orch && asking);
    t.running = t.runs.some(r => r.s.state === 'active' || r.s.reviewing);
    // A Work that stopped and that the next model carried on and finished is not a failed request.
    const carriedOn = i => workRuns.slice(i + 1).some(x => x.s.insteadOf && x.s.state === 'done');
    t.errored = !t.running && workRuns.some((r, i) => (r.s.state === 'error' || (r.s.state === 'off' && r.s.off === 'stopped')) && !r.s.reviewed && !r.s.passed && !carriedOn(i));
    t.queued = !t.running && workRuns.length > 0 && workRuns.every(r => isQueued(l, r.s));
    t.unsent = Boolean(t.ask?.unsent);
    t.unreviewedIds = unreviewed.map(r => r.s.id);
    t.reviewedIds = reviewed.map(r => r.s.id);
    t.acceptIds = allUnreviewedReviewable.map(r => r.s.id);
    const declinedRun = [...workRuns].reverse().find(r => r.s.declined) || null;
    t.declined = declinedRun ? {
      stepId:declinedRun.s.id,
      at:declinedRun.s.declinedAt || declinedRun.s.when || '',
      outputs:Array.isArray(declinedRun.s.declinedOutputs) ? declinedRun.s.declinedOutputs : [],
      note:declinedRun.s.declinedNote || '',
    } : null;
    t.accepted = Boolean(!t.declined && t.reviewedIds.length > 0 && !t.unreviewedIds.length && !t.running && !t.waiting && !t.parentWaiting && !t.errored && !t.unsent);
    t.need = Boolean(t.waiting || t.unreviewedIds.length > 0 || (!orch && hasUnfixed));
    t.hasUnfixed = Boolean(!orch && hasUnfixed);
    t.primaryWork = [...workRuns].reverse().find(r => r.s.state !== 'off')?.s || t.runs.at(-1)?.s || null;
    const isWfReview = s => Boolean(s && s.review && Number.isFinite(Number(s.review.p0)));
    t.mainRun = workRuns.findLast(r => r.s.state === 'done' && !r.isOp && !isReviewWork(r.s) && !isWfReview(r.s)
      && r.summary && !WAITING_SUMMARY_RE.test(r.summary))
      || t.runs.find((r, i) => !r.isOp && !isWfReview(r.s) && r.summary && !(r.s.state === 'off' && t.runs.slice(i + 1).some(x => x.s.insteadOf && x.s.state === 'done')) && !WAITING_SUMMARY_RE.test(r.summary))
      || t.runs.find(r => !r.isOp && r.summary)
      || t.runs.find(r => !r.isOp)
      || t.runs[0] || null;
    t.liveRun = [...t.runs].reverse().find(r => r.s.state === 'active' || r.s.reviewing) || null;
    const isCanvasTask = Boolean(t.ask?.canvas || t.runs?.some(r => r.s?.canvas) || (typeof EMBED !== 'undefined' && EMBED && !EMBED.rail));
    const matchedWf = t.runs.map(r => wfByWorkId.get(r.s.id)).find(Boolean) || null;
    if (matchedWf) {
      const isCurWf = isCurrentWorkflowRun(l, matchedWf);
      t.workflow = matchedWf;
      t.wfWaiting = isCurWf && matchedWf.state === 'waiting';
      t.wfStopped = matchedWf.state === 'stopped';
      if (t.wfStopped && isCurWf && !t.running && !t.accepted) t.errored = true;
      t.resultRuns = resolveWorkflowResultRuns(l, t);
      if (matchedWf.resultStepId && (matchedWf.state === 'done' || (!isCurWf && matchedWf.state === 'stopped'))) {
        const resRun = t.runs.find(r => r.s.id === matchedWf.resultStepId);
        if (resRun) {
          t.mainRun = resRun;
          t.primaryWork = resRun.s;
        }
      }
    } else if (!isCanvasTask && !wfObj && l?.workflowChoosing && (l.workflowChoosing.askId ? (t.ask?.id === l.workflowChoosing.askId) : (!l.workflowChoosing.workId || t.runs.some(r => r.s.id === l.workflowChoosing.workId)))) {
      t.workflowChoosing = l.workflowChoosing;
    } else if (!isCanvasTask && !wfObj && l?.workflowNone && (!l.workflowNone.workId || t.runs.some(r => r.s.id === l.workflowNone.workId))) {
      t.workflowNone = l.workflowNone;
    }
    t.changeRounds = (t.steers?.length || 0) + t.runs.filter(r => r.kind === 'fix').length;
    // Chosen output (stored as a list of paths as well as primary path/title, future-proofing multi-pick/mix).
    const chosenRun = !t.declined ? ([...workRuns].reverse().find(r => r.s.chosenOutput || (Array.isArray(r.s.chosenOutputs) && r.s.chosenOutputs.length)) || null) : null;
    const chosenPaths = chosenRun
      ? (Array.isArray(chosenRun.s.chosenOutputs) && chosenRun.s.chosenOutputs.length ? chosenRun.s.chosenOutputs : (chosenRun.s.chosenOutput ? [chosenRun.s.chosenOutput] : []))
      : [];
    t.chosen = chosenRun && chosenPaths.length ? {
      path:chosenRun.s.chosenOutput || chosenPaths[0],
      paths:chosenPaths,
      title:chosenRun.s.chosenOutputTitle || (typeof pageTitleFor === 'function' ? pageTitleFor(p, chosenRun.s.chosenOutput || chosenPaths[0]) : String(chosenRun.s.chosenOutput || chosenPaths[0]).split('/').pop()),
      stepId:chosenRun.s.id,
      agent:chosenRun.agent,
      agentName:chosenRun.agentName,
    } : null;
    // Rating of the producing agent (chosen run first, then primary/main work).
    const ratedRun = (chosenRun && (chosenRun.s.rating || chosenRun.s.userScore != null) ? chosenRun : null)
      || [...workRuns].reverse().find(r => !r.isOp && (r.s.rating || r.s.userScore != null))
      || [...workRuns].reverse().find(r => r.s.rating || r.s.userScore != null)
      || null;
    t.rating = ratedRun ? {
      stepId:ratedRun.s.id,
      agent:ratedRun.agent,
      agentName:ratedRun.agentName,
      rating:ratedRun.s.rating || '',
      score:ratedRun.s.userScore != null ? Number(ratedRun.s.userScore) : (ratedRun.s.rating === 'good' ? 4.5 : 2.0),
      note:ratedRun.s.ratingNote || '',
    } : null;
    // Ignore unmodified earlier-task deliverables merely referenced alongside new work on this Line.
    const taskStart = t.runs.reduce((min, r) => {
      const st = Number(r.s?.startedAt) || 0;
      return st > 0 && (!min || st < min) ? st : min;
    }, 0);
    if (priorTaskOutputPaths.size && taskStart > 0 && typeof fileEntry === 'function') {
      let inheritedPaths = null;
      for (const prevPath of priorTaskOutputPaths) {
        const fe = fileEntry(p, prevPath);
        const mt = Number(fe?.mtime) || 0;
        if (mt > 0 && mt < taskStart - 60000) {
          if (!inheritedPaths) inheritedPaths = new Set();
          inheritedPaths.add(prevPath);
        }
      }
      if (inheritedPaths) {
        for (const r of t.runs) r.inheritedPaths = inheritedPaths;
      }
    }
    // Collect task outputs (pages first, then pictures, then files/docs/artifacts) for single-line folded chips & preview boxes.
    t.outputs = collectTaskOutputs(p, l, t);
    for (const o of t.outputs) {
      if (o?.path) priorTaskOutputPaths.add(o.path);
    }
    const { checks, notChecked, notCheckedItems } = extractTaskChecks(p, l, t.runs, life, { resultRuns:t.resultRuns, workflow:t.workflow });
    t.checks = checks;
    t.notChecked = notChecked;
    t.notCheckedItems = notCheckedItems || [];
    const allAsks = Array.isArray(t.asks) ? t.asks : (t.ask ? [t.ask] : []);
    t.skills = [...new Set(allAsks.flatMap(a => Array.isArray(a?.skills) ? a.skills : []))];
    t.challengers = [...new Set(allAsks.flatMap(a => Array.isArray(a?.challengers) ? a.challengers : []))];
    entries.push({ type:'task', task:t });
  }

  // Chronological top-down order: earliest task at top, latest task at bottom right above the composer.
  const ordered = entries.slice();
  const tasks = ordered.filter(e => e.type === 'task').map(e => e.task);
  if (wfObj && tasks.length && !tasks.some(tk => tk.workflow === wfObj)) {
    const lastTask = tasks[tasks.length - 1];
    if (!lastTask.workflow && !(isOrphanedTerminalWorkflow(wfObj) && !lastTask.runs?.length)) {
      lastTask.workflow = wfObj;
      lastTask.wfWaiting = wfObj.state === 'waiting';
      lastTask.wfStopped = wfObj.state === 'stopped';
    }
  }
  const pbId = life?.playbook?.id || '';
  const prevStages = [];
  for (const t of tasks) {
    t.stage = taskPlaybookStage(pbId, l, t, prevStages);
    prevStages.push(t.stage);
    const dec = evaluateTaskDecision(t, life);
    t.decisionWorthy = dec.worthy;
    t.deliverables = dec.deliverables;
    t.visualDeliverables = dec.visualDeliverables;
    t.multiDeliverables = dec.multi;
    t.singleDeliverable = dec.single;
    t.needsDecision = Boolean(
      t.waiting
      || t.hasUnfixed
      || (!t.running && !t.waiting && !t.wfWaiting && !t.errored && !t.unsent && !t.queued && !t.accepted && !t.declined
          && t.unreviewedIds.length > 0 && t.decisionWorthy)
    );
    t.need = t.needsDecision;
    t.stateKey = t.waiting ? 'ask'
      : t.parentWaiting ? 'parent'
      : t.running ? 'run'
      : t.wfWaiting ? 'need'
      : t.errored ? 'err'
      : t.unsent ? 'unsent'
      : t.queued ? 'queued'
      : t.declined ? 'declined'
      : t.needsDecision ? 'need'
      : t.accepted ? 'ok'
      : 'done';
  }
  return { entries:ordered, tasks, endStation };
}

// Single source of truth for what needs the user, the one-click Next step, real Decisions history,
// and quiet footnotes (unchecked caveats + planned open tasks). Thread, right panel, and top pill all read this.
function lineNeeds(p, l, m, life) {
  const tasks = m?.tasks || [];
  const readOnly = typeof HOSTED !== 'undefined' && HOSTED?.read;
  const decisions = [];
  const seenDec = new Set();
  const addDecision = item => {
    const k = `${item.kind}:${item.taskId || item.step || item.line || item.text}`;
    if (!item.text || seenDec.has(k)) return;
    seenDec.add(k);
    decisions.push(item);
  };

  // Priority 1: blocking question on this Line (never on an orchestrator-owned sub-Line, PE-1829).
  const askHere = !(typeof orchOwned === 'function' && orchOwned(l)) && ((l.questions || []).length || l.asking || (l.stations || []).some(s => isWork(s) && (s.asked || s.questions?.length || s.waitingReply)));
  if (askHere) {
    const qText = l.questions?.[0]?.text || l.asking?.questions?.[0]?.text || 'Answer the open question on this Task';
    addDecision({ kind:'answer', tag:'Needs you', text:stepPlain(qText, 100), actLabel:'Answer', act:'life-goto-asks' });
  }
  // Blocking question on a sub-Line: sub-Line questions never go directly to the user (PE-1829).
  for (const i of m?.items || []) {
    if (i.type === 'sub' && i.state === 'ask') {
      const sub = i.x;
      if (sub && typeof LINE_STATUS !== 'undefined' && LINE_STATUS?.orchOwned?.(sub)) continue;
      addDecision({ kind:'answer', tag:'Needs you', text:`${i.label}: ${stepPlain(i.text, 90)}`, actLabel:'Answer', act:'open-line', line:i.id });
    }
  }
  // Priority 2: Challenger findings the builder could not self-fix.
  for (const i of m?.items || []) {
    if (i.state === 'fix') {
      const targetStation = lineStation(l, i.s?.challenge?.work);
      const target = targetStation ? displayRunLabel(targetStation) : 'a Run';
      const ownerTask = tasks.find(t => t.runs.some(r => r.s.id === i.id || r.s.id === i.s?.challenge?.work));
      addDecision({
        kind:'fix',
        tag:`${i.fixN || 1} to fix`,
        text:`${challengeNames(i.s?.challenge)} found issues in ${target}`,
        actLabel:'Show',
        act:ownerTask ? 'lt-goto' : 'line-work',
        taskId:ownerTask?.id || '',
        line:l.id,
        step:i.id,
      });
    }
  }
  // Priority 3: decision-worthy deliverables waiting for Pick / Accept / None of these.
  for (const t of tasks) {
    if (t.running || t.waiting || t.errored || t.unsent || t.queued || t.accepted || t.declined) continue;
    if (!t.unreviewedIds.length || !t.decisionWorthy) continue;
    const count = t.visualDeliverables?.length || t.deliverables?.length || 0;
    const label = t.step === 'design' || t.stage === 'design' || t.visualDeliverables?.length
      ? (count > 1 ? `Pick a design (${count} options)` : `Review design: ${stepPlain(t.deliverables[0]?.title || t.title, 64)}`)
      : count > 1 ? `Pick ${t.kindLabel.toLowerCase()} (${count} options)` : `Review ${t.kindLabel.toLowerCase()}: ${stepPlain(t.deliverables[0]?.title || t.title, 64)}`;
    addDecision({
      kind:'deliverable',
      tag:'Decision',
      text:label,
      actLabel:'Show',
      act:'lt-goto',
      taskId:t.id,
      line:l.id,
    });
  }
  // Priority 4: stopped / errored Work on this Line.
  for (const i of m?.items || []) {
    if (i.type === 'work' && i.state === 'stopped') {
      const ownerTask = tasks.find(t => t.runs.some(r => r.s.id === i.id));
      addDecision({
        kind:'stopped',
        tag:'Stopped',
        text:`${i.label}: ${stepPlain(i.text || 'Stopped before finishing', 80)}`,
        actLabel:'Show',
        act:ownerTask ? 'lt-goto' : 'line-work',
        taskId:ownerTask?.id || '',
        line:l.id,
        step:i.id,
      });
    }
  }

  // Unified Next step (shared by thread #lpNext and right panel compact Next step).
  let next = null;
  const blocked = Boolean(
    !l || l.archived || l.closed || readOnly || !tasks.length || askHere
    || tasks.some(t => t.running || t.waiting || t.unsent || t.queued)
  );
  if (!blocked) {
    const last = tasks[tasks.length - 1];
    const lastWork = last?.primaryWork;
    let lastDecisionIdx = -1;
    for (let i = tasks.length - 1; i >= 0; i--) {
      const tk = tasks[i];
      if (tk.decisionWorthy || tk.chosen || tk.declined) { lastDecisionIdx = i; break; }
    }
    const lastDecisionTask = lastDecisionIdx >= 0 ? tasks[lastDecisionIdx] : null;
    const laterTasks = lastDecisionIdx >= 0 ? tasks.slice(lastDecisionIdx + 1) : [];
    const hasLaterBuild = laterTasks.some(tk => !tk.errored && !tk.unsent && (
      tk.stage === 'build' || tk.step === 'build' || tk.stage === 'changes'
      || tk.runs.some(r => r.s?.diff && (r.s.diff.add || r.s.diff.del || r.s.diff.files))
    ));
    let handledDecisionNext = false;

    // 1. Declined deliverable batch -> 1-click recovery (or 2nd consecutive decline guardrail).
    if (lastDecisionTask?.declined && !hasLaterBuild) {
      handledDecisionNext = true;
      let consecutiveDeclines = 0;
      for (let i = tasks.length - 1; i >= 0; i--) {
        const tk = tasks[i];
        if (!tk.decisionWorthy && !tk.chosen && !tk.declined) continue;
        if (tk.declined) consecutiveDeclines++;
        else break;
      }
      const key = `${consecutiveDeclines >= 2 ? 'decline-repeat' : 'decline'}:${lastDecisionTask.id}:${lastDecisionTask.declined.stepId || ''}`;
      if (!isNextDismissed(l.id, key)) {
        const declRule = life?.decisionRules?.decline || {
          title:'Try another direction',
          why:'Share what missed, or click once to explore fresh options.',
          chips:['Simpler', 'Bolder', 'Closer to what’s there'],
          ask:'None of the previous options ({declined}) worked. Explore a fresh direction instead.',
        };
        const declinedPaths = lastDecisionTask.declined.outputs?.length
          ? lastDecisionTask.declined.outputs
          : (lastDecisionTask.deliverables || []).map(o => o.path).filter(Boolean);
        const declinedStr = declinedPaths.length ? declinedPaths.join(', ') : 'the previous options';
        const baseAsk = String(declRule.ask || 'Explore a fresh direction instead of {declined}.').replace(/\{declined\}/g, declinedStr);
        if (consecutiveDeclines >= 2) {
          next = {
            kind:'decline-repeat',
            key,
            work:lastDecisionTask.primaryWork,
            task:lastDecisionTask,
            title:'Describe what you want',
            why:'Two rounds missed the mark — describe what you want or step back to the plan instead of another blind try.',
            steps:[
              { label:'Describe what you want', compose:true, placeholder:'Describe the direction, layout, or look you want…' },
              { label:'Go back to the plan', ask:`Pause visual directions and revisit the plan for “${l.title || 'this Task'}” based on what missed in ${declinedStr}.` },
            ],
          };
        } else {
          next = {
            kind:'decline',
            key,
            work:lastDecisionTask.primaryWork,
            task:lastDecisionTask,
            title:declRule.title || 'Try another direction',
            why:declRule.why || 'Share what missed, or click once to explore fresh options.',
            chips:Array.isArray(declRule.chips) ? declRule.chips : ['Simpler', 'Bolder', 'Closer to what’s there'],
            declinedPaths,
            baseAsk,
            steps:[{ label:declRule.title || 'Try another direction', ask:baseAsk }],
          };
        }
      }
    }

    // 2. Chosen intermediate output -> primary 1-click next step carrying exact file path (stays primary even over agent work.next or later side Q&A until the next stage actually runs).
    if (!handledDecisionNext && !next && lastDecisionTask?.chosen) {
      const chosen = lastDecisionTask.chosen;
      let spec = life?.nextSteps?.[lastDecisionTask.stage] || life?.nextSteps?.[lastDecisionTask.step] || null;
      const stages = Array.isArray(life?.stages) ? life.stages.filter(st => st && st.id && st.id !== 'left') : [];
      if (life?.playbook?.id === 'feature' && spec?.step === 'design' && !stages.some(st => st.id === 'design') && spec.alt?.step === 'build') {
        spec = {
          step:'build',
          kind:spec.alt.kind || 'Build',
          title:spec.alt.title || 'Build it',
          why:'Builds the accepted output into the app, with tests and verification.',
          ask:spec.alt.ask || 'Build from {chosen}',
          alt:{ label:'Ask for a change', change:true },
        };
      }
      if (!spec || spec.step === lastDecisionTask.stage) {
        if (lastDecisionTask.stage === 'design' || lastDecisionTask.step === 'design' || lastDecisionTask.visualDeliverables?.length) {
          spec = {
            step:'build',
            kind:'Build',
            title:'Build the chosen design',
            why:'Builds {chosen} into the app, with tests and verification.',
            ask:'Build the chosen design {chosen} into the app',
            alt:{ label:'Change the design first', change:true },
          };
        } else {
          spec = {
            step:'next',
            kind:'Next',
            title:'Continue from {chosen}',
            why:'Moves forward using {chosen}.',
            ask:'Continue from {chosen}',
            alt:{ label:'Ask for a change', change:true },
          };
        }
      }
      const isFulfilled = laterTasks.some(tk => {
        if (tk.errored || tk.unsent) return false;
        if (spec.step && spec.step !== 'next' && (tk.stage === spec.step || tk.step === spec.step)) return true;
        if (spec.step === 'build' && (tk.stage === 'changes' || tk.runs.some(r => r.s?.diff && (r.s.diff.add || r.s.diff.del || r.s.diff.files)))) return true;
        return false;
      });
      if (!isFulfilled) {
        handledDecisionNext = true;
        const key = `chosen:${lastDecisionTask.id}:${chosen.path}`;
        if (!isNextDismissed(l.id, key)) {
          const chosenLabel = `“${chosen.title}”`;
          const chosenWithPath = chosen.path ? `“${chosen.title}” (${chosen.path})` : chosenLabel;
          const title = String(spec.title || 'Continue').replace(/\{chosen\}/g, chosenLabel);
          const why = String(spec.why || '').replace(/\{chosen\}/g, chosenLabel);
          const rawAsk = String(spec.ask || `Continue from {chosen}`);
          const ask = /\{chosen\}/.test(rawAsk)
            ? rawAsk.replace(/\{chosen\}/g, chosenWithPath)
            : `${rawAsk} — using ${chosenWithPath}`;
          next = {
            kind:'chosen',
            key,
            work:lastDecisionTask.primaryWork,
            task:lastDecisionTask,
            title,
            why,
            chosen,
            alt:spec.alt || null,
            steps:[{ label:title, ask, path:chosen.path }],
          };
        }
      }
    }

    // 3. Workflow Next buttons or agent's own tailored next steps on the latest finished Work.
    if (!handledDecisionNext && !next && lastWork && !last.errored && lastWork.state === 'done') {
      const wfNext = Array.isArray(l.workflow?.next) ? l.workflow.next.filter(x => x?.label && x?.ask).slice(0, 3) : [];
      const agentSteps = wfNext.length ? wfNext : (Array.isArray(lastWork.next) ? lastWork.next.filter(x => x?.label && x?.ask).slice(0, 3) : []);
      if (agentSteps.length && !isNextDismissed(l.id, lastWork.id)) {
        next = { kind:'agent', key:lastWork.id, work:lastWork, task:last, steps:agentSteps };
      }
    }
  }

  // Quiet footnotes: deduplicated "Not checked" caveats & collapsed open planned tasks (zero Start buttons).
  const notChecked = [];
  const pushNc = (text, workId = '', workLabel = '') => {
    const clean = clipClean(cleanVerificationText(text).replace(/^(?:and|or)\s+/i, ''), 260);
    if (!clean || clean.length < 4) return;
    if (notChecked.some(prev => prev.text.toLowerCase() === clean.toLowerCase() || isSimilarSentence(prev.text, clean))) return;
    if (notChecked.length < 12) notChecked.push({ text:clean, workId, workLabel });
  };
  for (const item of life?.brief?.footnotes?.notChecked || []) pushNc(item.text, item.workId, item.workLabel);
  if (!notChecked.length) {
    for (const s of [...(l.stations || [])].reverse()) {
      if (!isWork(s) || s.off || s.state !== 'done') continue;
      for (const entry of extractNotCheckedEntries(workResultText(p, s))) pushNc(entry, s.id, displayRunLabel(s));
    }
  }
  const openTasks = [];
  const seenOpen = new Set();
  const pushOpen = (text, workId = '', workLabel = '') => {
    const clean = clipClean(cleanVerificationText(text), 260);
    if (!clean || clean.length < 4) return;
    const k = clean.toLowerCase();
    if (seenOpen.has(k) || openTasks.length >= 12) return;
    seenOpen.add(k);
    openTasks.push({ text:clean, workId, workLabel });
  };
  for (const item of life?.brief?.footnotes?.openTasks || []) pushOpen(item.text, item.workId, item.workLabel);
  if (!openTasks.length) {
    for (const s of [...(l.stations || [])].reverse()) {
      if (!isWork(s) || s.off || s.state !== 'done') continue;
      for (const tk of Array.isArray(s.tasks) ? s.tasks : []) {
        if (tk && tk.state === 'open' && tk.text) pushOpen(tk.text, s.id, displayRunLabel(s));
      }
    }
  }

  // Real Decisions history: only recorded user choices and declines (hidden when empty).
  const realDecisions = [];
  for (const t of tasks) {
    if (t.chosen) {
      const extra = (t.chosen.paths?.length || 0) > 1 ? ` (+${t.chosen.paths.length - 1})` : '';
      realDecisions.push({
        kind:'chosen',
        when:t.when || 'Done',
        what:`Chose “${t.chosen.title}”${extra}`,
        taskId:t.id,
      });
    } else if (t.declined) {
      const n = t.declined.outputs?.length || t.deliverables?.length || 0;
      const note = t.declined.note ? ` — ${t.declined.note}` : '';
      realDecisions.push({
        kind:'declined',
        when:t.when || 'Done',
        what:`${n > 1 ? `Declined all ${n} options` : 'None chosen'}${note}`,
        taskId:t.id,
      });
    }
  }
  if (!realDecisions.length && Array.isArray(life?.brief?.decisions)) {
    for (const d of life.brief.decisions) {
      if (d && (d.kind === 'chosen' || d.kind === 'declined') && d.what) realDecisions.push(d);
    }
  }

  return {
    decisions,
    next,
    footnotes:{ notChecked, openTasks },
    realDecisions:realDecisions.slice(-6),
  };
}

function lineStepsModel(p, l) {
  if (!l || !Array.isArray(l.stations)) return null;
  const items = [];
  for (const s of l.stations) {
    if (!(isWork(s) || isOrchReview(s))) continue;
    if (s.state === 'off' && s.off !== 'stopped') continue;
    if (isOrchReview(s) && !s.review && !s.reviewing) continue;
    const st = stepOfWork(l, s);
    items.push({ type:'work', id:s.id, step:st.id, why:st.why, label:displayRunLabel(s), text:stepPlain(s.out || s.now || '', 200), state:isOrchReview(s) ? (s.reviewing ? 'run' : 'done') : workItemState(s, l), s });
  }
  const subs = p && typeof subLinesOf === 'function' ? subLinesOf(p, l).filter(x => !x.archived && !x.closed) : [];
  for (const x of subs) {
    const st = stepOfSubLine(x), info = subLineInParent(x);
    items.push({ type:'sub', id:x.id, step:st.id, why:st.why, label:x.code || 'Subtask', text:x.title || '', state:SUB_STATE[info.key] || 'done', x });
  }
  // What was made and never checked: the latest finished Work in Plan, Design and Build.
  const unchecked = [];
  for (const id of ['plan', 'design', 'build']) {
    const last = items.filter(i => i.type === 'work' && i.step === id && i.s.state === 'done').pop();
    if (last && !workIsChecked(l, last.s)) unchecked.push({ type:'unchecked', id:`${last.id}--unchecked`, work:last.id, step:'check', why:'No Challenger or review has looked at it yet', label:last.label, text:'Not checked yet', state:'unchecked', s:last.s });
  }
  // A Challenger that found something nobody has fixed yet.
  let toFix = 0;
  for (const i of items) {
    const ch = i.s?.challenge;
    if (i.type !== 'work' || ch?.role !== 'brief' || i.s.state !== 'done') continue;
    const v = String(ch.verdict || '').trim();
    const n = /^(?:nothing|clear|passed|no issues?|not applicable)/i.test(v) ? 0 : (parseInt(v, 10) || (/to fix|blocker|\[fix\]/i.test(v) ? 1 : 0));
    const fixed = l.stations.some(x => isWork(x) && !x.off && x.challenge?.role === 'feedback' && x.challenge.work === ch.work && x.index > i.s.index && x.state === 'done');
    if (n && !fixed) { toFix += n; i.state = 'fix'; i.fixN = n; }
  }
  items.push(...unchecked);
  const steps = STEP_DEFS.map(def => {
    const mine = items.filter(i => i.step === def.id);
    const counts = {};
    for (const i of mine) counts[i.state] = (counts[i.state] || 0) + (i.state === 'fix' ? i.fixN || 1 : 1);
    const top = STEP_RANK.find(k => counts[k]) || 'empty';
    const all = STEP_RANK.filter(k => counts[k] && k !== 'done').map(k => STEP_WORDS[k](counts[k]));
    const sub = top === 'empty' ? 'Not started' : STEP_WORDS[top](counts[top]);
    return { ...def, items:mine, state:top, sub, all, made:mine.filter(i => i.type !== 'unchecked').length };
  });
  const shown = steps.filter(st => st.made || (st.id === 'check' && st.items.length));
  const life = LINE_LIFE.cache.get(lineLifecycleKey(p, l))?.data;
  const grouped = groupLineTasks(p, l, life);
  const needs = lineNeeds(p, l, { items, unchecked, tasks:grouped.tasks }, life);
  return {
    steps, shown, items, toFix, unchecked,
    tasks:grouped.tasks, entries:grouped.entries, endStation:grouped.endStation,
    needs,
  };
}
// The one thing the person can do next, most pressing first. Running work never needs you, so it only shows when nothing else does.
function nextForYou(p, l, m) {
  if (!m) return null;
  const askHere = !(typeof orchOwned === 'function' && orchOwned(l)) && ((l.questions || []).length || l.asking || l.stations.some(s => isWork(s) && (s.asked || s.questions?.length || s.waitingReply)));
  if (askHere) return { kind:'ask', verb:'Answer', sub:'Question on this Task', act:'life-goto-asks' };
  const subAsk = m.items.find(i => i.type === 'sub' && i.state === 'ask');
  if (subAsk) return { kind:'ask', verb:'Answer', sub:subAsk.label, act:'open-line', line:subAsk.id, title:subAsk.text };
  const fix = m.items.find(i => i.state === 'fix');
  if (fix) { const fixTarget = lineStation(l, fix.s.challenge.work); return { kind:'fix', verb:`${fix.fixN || 1} to fix`, sub:`Found in ${fixTarget ? displayRunLabel(fixTarget) : 'a Run'}`, act:'life-open', mode:'steps', arg:'check' }; }
  const run = m.items.find(i => i.type === 'work' && i.state === 'run');
  if (run) return { kind:'run', verb:'Working', sub:run.label, act:'line-work', line:l.id, step:run.id };
  if (m.unchecked.length) return { kind:'check', verb:'Check', sub:m.unchecked.map(u => u.label).join(', '), act:'life-open', mode:'steps', arg:'check' };
  const stopped = m.items.filter(i => i.state === 'stopped');
  if (stopped.length) return { kind:'stopped', verb:`${stopped.length} stopped`, sub:'Retry or drop', act:'life-open', mode:'steps', arg:'next' };
  const rv = typeof nextToReview === 'function' ? nextToReview(l) : null;
  if (rv) { const n = l.stations.filter(needsReview).length, rvLabel = displayRunLabel(rv); return { kind:'review', verb:'Review', sub:n > 1 ? `${rvLabel} · ${n} left` : rvLabel, act:'line-work', line:l.id, step:rv.id }; }
  return { kind:'done', verb:'All done', sub:'Nothing needs you', act:'' };
}
const STEP_IC = {
  done:() => `<span class="lp-step-ic is-done">${ic('check', 11)}</span>`,
  review:() => `<span class="lp-step-ic is-review">${ic('eye', 12)}</span>`,
  stopped:() => `<span class="lp-step-ic is-stopped">${ic('x', 11)}</span>`,
  run:() => '<span class="lp-step-ic is-run"><i class="spin"></i></span>',
  ask:() => '<span class="lp-step-ic is-ask"><b>!</b></span>',
  fix:() => '<span class="lp-step-ic is-fix"><b>!</b></span>',
  unchecked:() => '<span class="lp-step-ic is-unchecked"></span>',
  queued:() => '<span class="lp-step-ic is-empty"></span>',
  empty:() => '<span class="lp-step-ic is-empty"></span>',
};

function codePagePreviewUrl(p, l, stepId, absPath) {
  if (!p || !l || !stepId || !absPath || !S.thisComputer || (typeof HOSTED !== 'undefined' && HOSTED)) return '';
  const rel = `${topicApi(p, l, 'preview-output')}?step=${encodeURIComponent(stepId)}&path=${encodeURIComponent(absPath)}`;
  return typeof apiUrl === 'function' ? apiUrl(rel) : `/api/lines${rel}`;
}

function canvasForExplorerPath(p, rel) {
  if (!rel || !/\.explorer\.html$/i.test(rel)) return null;
  const src = rel.replace(/\.explorer\.html$/i, '.penecho.json');
  return (p?.pictures || []).find(c => c.source === src) || null;
}

const CANVAS_SOURCE_RE = /\.(diagram\.json|explorer\.html|note\.json|slide-\d{1,2}\.html)$/i;
function canvasForFilePath(p, rel) {
  if (!rel || typeof canvasByPath !== 'function') return null;
  const direct = canvasByPath(p, rel);
  if (direct) return direct;
  const base = rel.replace(CANVAS_SOURCE_RE, '');
  return base !== rel ? (canvasByPath(p, `${base}.penecho.json`) || null) : null;
}
