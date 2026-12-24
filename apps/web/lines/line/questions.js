// Questions an agent asked, and where they are answered.
function paintLineQuestions(p, l) {
  const host = $('#lpAsks');
  if (!host) return;
  const inTasks = Boolean($('#lpTasks') && typeof lineTasksMode === 'function' && lineTasksMode());
  const inlineSteps = inTasks
    ? new Set($$('#lpTasks .q-card[data-step], #lpTasks [data-inline-q-step]').filter(el => !el.closest('.ln-sub')).map(el => el.dataset.step || el.dataset.inlineQStep).filter(Boolean))
    : new Set();
  const cards = new Map(Array.from(host.children, card => [card.dataset.step, card]));
  for (const s of l.stations) {
    const qs = workQuestions(l, s);
    if (!isWork(s) || workAsking(l, s)?.kind === 'tool' || !(typeof orchOwned === 'function' && orchOwned(l) ? (qs.length > 0 || workWaitingReply(l, s)) : qs.some(q => q.options.length))) continue;
    if (inlineSteps.has(s.id)) continue;
    const html = topicChooserHTML(p, l, s);
    if (!html) continue;
    const card = cards.get(s.id);
    cards.delete(s.id);
    const rev = (('questionRev' in s ? s.questionRev : l.questionRev) || '');
    if (card?.dataset.h === html || (card?.contains(document.activeElement) && card.dataset.questionRev === rev)) continue;
    const template = document.createElement('template');
    template.innerHTML = html;
    const next = template.content.firstElementChild;
    next.dataset.h = html;
    if (card) card.replaceWith(next);
    else host.append(next);
    if (typeof linesIsZh === 'function' && linesIsZh()) linesTranslateTree(next);
  }
  for (const card of cards.values()) card.remove();
}
// Where you answer: local actionable Work options/prompts first, then the agent's own app when a click can open it, else the command that opens it, else the job detail chooser.
function answerAct(l, cls = 'btn sm primary', a = l.asking, explicit = false) {
  if (typeof orchOwned === 'function' && orchOwned(l)) {
    const p = typeof project === 'function' ? project() : null;
    const parents = p && typeof parentLinesOf === 'function' ? parentLinesOf(p, l) : [];
    return parents.length === 1
      ? `<button type="button" class="${cls.replace(/\bprimary\b/g, '').trim()}" data-act="open-line" data-line="${esc(parents[0].id)}">Open parent ↗</button>`
      : '';
  }
  const line = esc(l.id);
  const canChooseLocal = Boolean(l && !l.closed && !l.archived && !l.elsewhere && !(typeof HOSTED !== 'undefined' && HOSTED?.read));
  const localWork = !explicit
    ? (l.stations?.find(s => isWork(s) && ((s.asking?.kind === 'tool' && s.asking.answerable && s.asking.isBlocking !== false) || (canChooseLocal && s.questions?.length)))
      || (canChooseLocal ? l.stations?.find(s => isWork(s) && s.waitingReply) : null))
    : null;
  if (localWork) return `<button type="button" class="${cls}" data-act="need-reply" data-line="${line}" data-step="${esc(localWork.id)}">Answer</button>`;
  const chat = a?.kind === 'tool' ? l.conversations?.[a.agent] || l.conversation : null;
  const stepAttr = a?.step ? ` data-step="${esc(a.step)}"` : '';
  if (a?.kind === 'tool' && a.answerable) return `<button type="button" class="${cls}" data-act="need-reply" data-line="${line}"${stepAttr}>Answer</button>`;
  if (chat?.canOpen || chat?.opensApp) return `<button type="button" class="${cls}" data-act="open-desktop" data-line="${line}" data-agent="${esc(a.agent)}">Answer in ${esc(chat.app || agentInfo(a.agent).name)}${ic('arrow', 13)}</button>`;
  if (chat?.terminal) return `<button type="button" class="${cls}" data-act="copy-command" data-command="${esc(chat.terminalFull || chat.terminal)}" title="Copy the command">Answer in ${esc(chat.terminal)}${ic('copy', 13)}</button>`;
  return `<button type="button" class="${cls}" data-act="need-reply" data-line="${line}"${stepAttr}>Answer</button>`;
}
// Interactive question card for live answerable CLI tool prompts; read-only choices + external link for unowned followed runs.
function askedHTML(l, s = null) {
  const a = s ? workAsking(l, s) : l.asking;
  if (!a) return '';
  const ownerStep = a.step || s?.id || '';
  if (typeof orchOwned === 'function' && orchOwned(l)) {
    const p = typeof project === 'function' ? project() : null;
    return subLineQuestionNoticeHTML(p, l, {
      who:a.agent || s?.agent || l.runAgent || l.agent || 'agent',
      questions:Array.isArray(a.questions) ? a.questions : [],
      approval:Boolean(a.approval || a.requestType === 'approval'),
      toolName:a.toolName || '',
      toolInput:a.toolInput || '',
      stepId:ownerStep,
    });
  }
  if (a.kind === 'tool' && a.answerable) {
    const line = esc(l.id), req = esc(a.id || ''), step = esc(ownerStep), launch = esc(a.launchId || '');
    const qs = Array.isArray(a.questions) ? a.questions : [];
    const drafts = (S.qDrafts && S.qDrafts[qDraftKey(l.id, a.id || '', '', project()?.id, ownerStep)]) || {};
    if (a.approval || a.requestType === 'approval') {
      const rawTool = String(a.toolName || 'Tool');
      const wants = /^run\s+/i.test(rawTool) ? `wants permission to ${rawTool.charAt(0).toLowerCase()}${rawTool.slice(1)}` : `wants permission to use ${rawTool}`;
      const inputBlock = a.toolInput ? `<pre class="q-tool-input"><code>${esc(a.toolInput)}</code></pre>` : '';
      const whyBlock = a.why ? `<p class="q-why">${esc(a.why)}</p>` : '';
      const q0 = qs[0] || {}, qid = esc(q0.id || 'approve');
      const opts = Array.isArray(q0.options) && q0.options.length ? q0.options : ['Allow', 'Deny'];
      const vals = Array.isArray(q0.optionValues) ? q0.optionValues : null;
      const buttons = opts.map((o, oi) => {
        const label = typeof o === 'string' ? o : String(o?.label ?? o?.value ?? '');
        const val = vals && vals[oi] !== undefined ? String(vals[oi]) : (typeof o === 'string' ? o.toLowerCase() : String(o?.value ?? o?.label ?? ''));
        const tone = oi === 0 && /^allow\b/i.test(val) ? ' primary' : (/^(deny|reject|decline|no)\b/i.test(val) ? ' danger' : '');
        return `<button type="button" class="btn sm${tone}" data-act="answer-tool" data-line="${line}" data-req="${req}" data-step="${step}" data-launch="${launch}" data-q="${qid}" data-a="${esc(val)}">${esc(label)}</button>`;
      }).join('');
      return `<article class="q-card lpp-asked is-answerable is-approval" data-req-card="${req}" data-launch="${launch}"${step ? ` data-step="${step}"` : ''}><div class="q-from">${av(a.agent, 22)}<span>${esc(agentInfo(a.agent).name)} ${esc(wants)}</span></div>${whyBlock}${inputBlock}<div class="q-opts">${buttons}</div></article>`;
    }
    const isMultiQ = qs.length > 1;
    const blocks = qs.map((q, qi) => {
      const rawQid = q.id || q.text || `q-${qi + 1}`;
      const qid = esc(rawQid);
      const opts = Array.isArray(q.options) ? q.options : [];
      const vals = Array.isArray(q.optionValues) ? q.optionValues : null;
      const optVal = (o, oi) => (vals && vals[oi] !== undefined ? String(vals[oi]) : (typeof o === 'string' ? o : String(o?.value ?? o?.label ?? '')));
      const optLabel = o => (typeof o === 'string' ? o : String(o?.label ?? o?.value ?? ''));
      const inputType = q.isSecret ? 'password' : 'text';
      const inputAttr = q.isSecret ? ' autocomplete="off"' : '';
      const savedDraft = q.isSecret ? '' : (drafts[rawQid] || '');
      let body = '';
      if (q.multiSelect && opts.length) {
        const pickedSet = new Set(Array.isArray(savedDraft) ? savedDraft : []);
        body = `<div class="q-checks" data-q-multi="${qid}">${opts.map((o, oi) => {
          const label = optLabel(o), val = optVal(o, oi);
          return `<label class="q-check"><input type="checkbox" value="${esc(val)}"${pickedSet.has(val) ? ' checked' : ''}><span>${esc(label)}</span></label>`;
        }).join('')}${isMultiQ ? '' : `<div class="q-multi-go"><button type="button" class="btn sm primary" data-act="answer-tool-multi" data-line="${line}" data-req="${req}" data-step="${step}" data-launch="${launch}" data-q="${qid}">Submit</button></div>`}</div>`;
      } else if (opts.length) {
        const picked = typeof savedDraft === 'string' ? savedDraft : '';
        body = `<div class="q-opts">${opts.map((o, oi) => {
          const label = optLabel(o), val = optVal(o, oi);
          if (isMultiQ) {
            const on = picked === val;
            return `<button type="button" class="btn sm q-opt${on ? ' is-picked' : ''}" aria-pressed="${on}" data-act="pick-tool-opt" data-line="${line}" data-req="${req}" data-step="${step}" data-launch="${launch}" data-q="${qid}" data-a="${esc(val)}">${esc(label)}</button>`;
          }
          return `<button type="button" class="btn sm" data-act="answer-tool" data-line="${line}" data-req="${req}" data-step="${step}" data-launch="${launch}" data-q="${qid}" data-a="${esc(val)}">${esc(label)}</button>`;
        }).join('')}</div>`;
      }
      const perQInput = isMultiQ
        ? `<div class="q-custom"><input type="${inputType}"${inputAttr} class="q-input" data-q-kind="tool-multi" data-line="${line}" data-req="${req}" data-step="${step}" data-launch="${launch}" data-q="${qid}" value="${esc(typeof savedDraft === 'string' && !opts.some((o, oi) => optVal(o, oi) === savedDraft) ? savedDraft : '')}" placeholder="${q.isSecret ? 'Enter secret reply' : 'Or type a reply'}" aria-label="Reply for ${esc(q.text)}"></div>`
        : '';
      return `<div class="q-block" data-q-block="${qid}" data-q-multi-select="${q.multiSelect ? '1' : '0'}"${q.isSecret ? ' data-q-secret="1"' : ''}><p>${esc(q.text)}</p>${body}${perQInput}</div>`;
    }).join('');
    if (isMultiQ) {
      return `<article class="q-card lpp-asked is-answerable is-multi-q" data-req-card="${req}" data-launch="${launch}"${step ? ` data-step="${step}"` : ''}><div class="q-from">${av(a.agent, 22)}<span>${esc(agentInfo(a.agent).name)} is asking you</span></div>${blocks}<div class="q-multi-go"><button type="button" class="btn sm primary" data-act="answer-tool-all" data-line="${line}" data-req="${req}" data-step="${step}" data-launch="${launch}">Submit answers</button></div></article>`;
    }
    const firstQ = qs[0] || {};
    const firstQid = esc(firstQ.id || firstQ.text || '');
    const firstType = firstQ.isSecret ? 'password' : 'text';
    const firstAttr = firstQ.isSecret ? ' autocomplete="off"' : '';
    const firstDraft = firstQ.isSecret ? '' : (typeof drafts[firstQ.id || firstQ.text || ''] === 'string' ? drafts[firstQ.id || firstQ.text || ''] : '');
    return `<article class="q-card lpp-asked is-answerable" data-req-card="${req}" data-launch="${launch}"${step ? ` data-step="${step}"` : ''}><div class="q-from">${av(a.agent, 22)}<span>${esc(agentInfo(a.agent).name)} is asking you</span></div>${blocks}<div class="q-custom"><input type="${firstType}"${firstAttr} class="q-input" data-q-kind="tool" data-line="${line}" data-req="${req}" data-step="${step}" data-launch="${launch}" data-q="${firstQid}" value="${esc(firstDraft)}" placeholder="${firstQ.isSecret ? 'Enter secret reply' : firstQ.options?.length ? 'Or type a reply' : 'Type a reply'}" aria-label="Custom reply"><button type="button" class="btn sm primary" data-act="answer-tool-custom" data-line="${line}" data-req="${req}" data-step="${step}" data-launch="${launch}" data-q="${firstQid}">Steer ↵</button></div></article>`;
  }
  return `<article class="q-card lpp-asked"${ownerStep ? ` data-step="${esc(ownerStep)}"` : ''}><div class="q-from">${av(a.agent, 22)}<span>${esc(agentInfo(a.agent).name)} is asking you</span></div>${a.questions.map(q => `<p>${esc(q.text)}</p>${q.options.length ? `<ul class="q-choices">${q.options.map(o => `<li>${esc(typeof o === 'string' ? o : o?.label || '')}</li>`).join('')}</ul>` : ''}`).join('')}<div class="lp-go">${answerAct(l, 'btn sm primary', a, true)}</div></article>`;
}
function workWords(l, s) {
  if (s.asked) return s.why;
  if (s.state === 'active') return s.now || 'Working';
  if (s.state === 'error') return (s.stopWhy === 'limit' && stopWhyWords(s)) || s.why || s.out || 'Stopped';
  if (s.state === 'wait') return s.out || s.why || '';
  if (s.state === 'todo') return '';
  if (s.state === 'off') return s.stopWhy && s.off !== 'discarded' ? stopWhyWords(s) : offText(s);
  return s.out || 'Done';
}
const reviewSay = s => s.reviewed ? 'Reviewed. Click to mark as not reviewed' : 'Mark as reviewed';
function reviewMark(l, s) {
  if (!canReview(s)) return '';
  return `<button type="button" class="lp-mark" role="checkbox" aria-checked="${s.reviewed}" aria-label="${reviewSay(s)}" title="${reviewSay(s)}" data-act="work-reviewed" data-line="${esc(l.id)}" data-step="${esc(s.id)}"><span class="lp-tick">${ic('check', 11)}</span><span class="lp-word">Reviewed</span></button>`;
}
// The server takes a rating only for a Work that finished or was stopped; a failed run still on its line can be resumed.
const isReviewWork = s => s.kind === 'review' || s.isReview;
const isOrchReview = s => Boolean(s && (s.kind === 'orch-review' || s.isOrchReview));
const isManualOrchReview = s => { if (!isOrchReview(s)) return false; const info = (!s.reviewing && !s.reviewStopped && s.review) || s.reviewPending || s.reviewStopped || null; return Boolean(info && info.manual); };
const reviewStepId = id => (typeof orchReviewStepId === 'function' ? orchReviewStepId(id) : `${id}--review`);
function reviewAgentOf(info) {
  if (info?.agent) return info.agent;
  const by = String(info?.by || '').trim();
  if (!by) return '';
  if (typeof S === 'object' && Array.isArray(S?.presets?.presets)) {
    const preset = S.presets.presets.find(p => (info.presetId && p.id === info.presetId) || p.name === by);
    if (preset?.agent) return preset.agent;
  }
  if (typeof AGENTS === 'object' && AGENTS) {
    const match = Object.values(AGENTS)
      .filter(a => a && a.id && a.id !== 'you' && a.name)
      .sort((a, b) => b.name.length - a.name.length)
      .find(a => by === a.name || by.startsWith(`${a.name} ·`) || by.startsWith(`${a.name} `));
    if (match) return match.id;
  }
  return '';
}
