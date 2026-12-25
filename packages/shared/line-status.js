// Pure rules shared by the home, Find, and the server's search. No browser or file access.
const LINE_STATUS = (() => {
  const states = { notes:'notes', working:'working', waiting:'wait', ready:'ready', stopped:'error', landed:'landed', done:'landed', closed:'landed', 'not-started':'backlog' };
  const lineState = l => states[l.status] || (l.status === 'paused' ? 'error' : 'working');
  const isYours = s => ['ask', 'note', 'canvas', 'meeting'].includes(s.kind);
  const isWork = s => !isYours(s) && s.kind !== 'merge' && s.kind !== 'deliver' && s.kind !== 'orch-review';
  const isEnd = s => s.kind === 'merge' || s.kind === 'deliver';
  // A Work that finished, or one you stopped, is what the Line finished with, so both can be reviewed. Discarded or carried-on Work has nothing left to read.
  const canReview = s => isWork(s) && typeof s.reviewed === 'boolean' && (s.state === 'done' || (s.state === 'off' && s.off === 'stopped'));
  // Asks nobody typed: the Orchestrator's on a sub-Line it runs, and answers your Personal agent or the Orchestrator gave for you.
  const AGENT_VIA = new Set(['Orchestrator']);
  const AGENT_ANSWER = /^(?:Answered for you by your Personal agent|Answered by the Orchestrator)\b/;
  // An Ask you sent yourself. A Challenger's Ask, and the Asks above, are not yours.
  const ownAsk = s => Boolean(s && s.kind === 'ask' && !s.unsent && !s.finishedAsk && !s.challenge && !s.byOrch && !AGENT_VIA.has(s.via || '') && !AGENT_ANSWER.test(String(s.text || '')));
  // What you moved past (PE-1779). A Work that finished, or that you stopped, before an Ask you sent later on the Line: you saw it and
  // went on, so it no longer waits as To review or Stopped. One that finished after that Ask still waits, so two Works of one Ask
  // both wait until your next Ask. A Challenger and the fix after it count with the Work they checked, as one result: the latest
  // of them. `reviewed` stays the mark someone set, so Not checked and "done and reviewed" still go by it.
  // timeOf gives a Work's end and an Ask's sending time in ms (minute labels); 0 when not known, and then the order decides.
  function passedIds(stations, timeOf = () => 0) {
    const list = Array.isArray(stations) ? stations : [], out = new Set();
    const minute = s => Math.floor((Number(timeOf(s)) || 0) / 60000);
    const owed = s => canReview(s) && !s.reviewed;
    const asks = [];
    list.forEach((s, i) => { if (ownAsk(s)) asks.push({ i, at:minute(s) }); });
    list.forEach((s, i) => {
      if (!owed(s)) return;
      const end = minute(s);
      // Same minute: it may have finished after you sent, so it still waits.
      if (asks.some(a => a.i > i && (!end || !a.at || end < a.at))) out.add(s.id);
    });
    const at = new Map(list.map((s, i) => [s.id, i]));
    for (const s of list) {
      const ch = isWork(s) ? s.challenge : null;
      if (!ch || !ch.work) continue;
      // The Challenger's own look is part of the Work it checked.
      if (ch.role === 'brief' && owed(s)) out.add(s.id);
      // A fix under way or made: the Work it fixed, and the looks before it, are in it.
      if (ch.role === 'feedback' && s.state !== 'todo' && (!s.off || s.off === 'stopped')) {
        for (const x of list) {
          if (!owed(x) || at.get(x.id) >= at.get(s.id)) continue;
          if (x.id === ch.work || (x.challenge?.role === 'brief' && x.challenge.work === ch.work)) out.add(x.id);
        }
      }
    }
    return out;
  }
  // Waits for you as To review: finished, not marked Reviewed, and not moved past.
  const needsReview = s => canReview(s) && !s.reviewed && !s.passed;
  const nextToReview = l => (l?.stations || []).find(needsReview);
  // A Line is working only while a job is: PenEcho's own run, a conversation in another app, or a Work shown at work. A stopped Work is not working.
  const lineWorking = l => Boolean(l && (l.running || l.elsewhere || (Array.isArray(l.stations) ? l.stations.some(s => isWork(s) && s.state === 'active') : lineState(l) === 'working')));
  // A Work on an active Line is shown at work. Unlike lineWorking, a run held on a question or a permission is not one: its Work waits, so the Line waits too.
  const workRunning = l => Boolean(l && !l.archived && !l.closed && Array.isArray(l.stations) && l.stations.some(s => isWork(s) && s.state === 'active'));
  // An Orchestrator background review job is currently running on a Work in this active Line.
  const lineReviewing = l => Boolean(l && !l.archived && !l.closed && Array.isArray(l.stations) && l.stations.some(s => (isWork(s) || s.kind === 'orch-review') && s.reviewing));
  // A sub-Line the Orchestrator gave out and still runs: its latest Ask is the Orchestrator's (PE-1779). Its questions are the
  // Orchestrator's to answer and its results the Orchestrator's to accept. Your own Ask on it makes it yours again.
  const orchOwned = l => Boolean(l && l.orchOwned && !l.archived && !l.closed);
  // Needs you: the work is not done until you answer. The agent asked you something, left you prototypes or options to choose from, or stopped for you.
  // On a sub-Line the Orchestrator runs, questions never go to you directly (PE-1829): they go to the parent Orchestrator,
  // which either answers them itself or asks you on the parent Line.
  const lineNeedsYou = l => !l.archived && !orchOwned(l) && (lineState(l) === 'wait' || Boolean(l.asking) || (l.questions || []).length > 0);
  // Waiting on a question handled by the parent Orchestrator (either answered by parent or escalated on the parent Line).
  // A kind 'reply' asking is only PenEcho's guess that a finished Work left a choice: the parent Orchestrator is never given it to answer, so it does not make an idle sub-Line wait on the parent.
  const orchAnswers = l => orchOwned(l) && (lineState(l) === 'wait' || Boolean(l.asking && l.asking.kind !== 'reply') || (l.questions || []).length > 0);
  // Todo is the person's pending disposition of finished work, separate from execution and review records.
  const canTodo = l => ['ready', 'landed'].includes(lineState(l)) && !l.archived && !l.commit && !lineWorking(l) && !lineNeedsYou(l)
    && !(l.stations || []).some(s => s.unsent || (isWork(s) && !s.off && !['done', 'off'].includes(s.state))) && (l.stations || []).some(canReview);
  const isTodo = l => l.todo === true && canTodo(l);
  // Mark todo: offered alongside Mark reviewed whenever no job is working on an active Line with work to keep pending.
  const canMarkTodo = l => {
    if (!l || l.archived || l.closed || l.commit || lineWorking(l)) return false;
    if (canTodo(l)) return true;
    const state = lineState(l);
    if (state === 'notes' || state === 'backlog' || l.queued) return false;
    const stations = Array.isArray(l.stations) ? l.stations : [];
    if (stations.some(s => s.unsent)) return false;
    if (!stations.some(isWork)) return false;
    return state === 'error' || state === 'working' || lineNeedsYou(l)
      || stations.some(s => isWork(s) && (s.state === 'error' || s.state === 'wait'));
  };
  // An active Orchestrator review is a job on the Line, so a finished or working Line stays working while it runs, even when its Works were already marked reviewed. A stopped, needed or Todo Line still says that first.
  const isReviewPending = l => Boolean(l && !l.archived && !l.closed && ['ready', 'landed', 'working'].includes(lineState(l)) && !lineNeedsYou(l) && !isTodo(l) && lineReviewing(l));
  // To review: finished or stopped Works not yet marked Reviewed while no job is working or reviewing. A line that needs you says that first, so you answer it before you review.
  // A sub-Line the Orchestrator runs is never yours to review: the Orchestrator accepts its Works.
  const toReview = l => ['ready', 'landed'].includes(lineState(l)) && !l.archived && !l.closed && !lineWorking(l) && !lineReviewing(l) && Boolean(nextToReview(l)) && !lineNeedsYou(l) && !isTodo(l) && !orchOwned(l);
  const lineReviewed = l => Boolean(l && !l.archived && !l.closed && ['ready', 'landed'].includes(lineState(l)) && !lineWorking(l) && !lineReviewing(l) && !lineNeedsYou(l)
    && !isTodo(l) && !nextToReview(l) && (l.stations || []).some(s => canReview(s) || s.finishedAsk));
  // Mark reviewed: always an option unless a job is working in the Line, whenever anything still needs review, Todo, or ending (stopped, waiting on you).
  const canMarkReviewed = l => {
    if (!l || l.archived || l.closed || lineWorking(l)) return false;
    const state = lineState(l);
    if (Boolean(nextToReview(l)) || isTodo(l)) return true;
    if (state === 'error' || state === 'working') return true;
    const stations = Array.isArray(l.stations) ? l.stations : [];
    if (stations.some(s => isWork(s) && (s.state === 'error' || s.state === 'wait'))) return true;
    if (lineNeedsYou(l) && (stations.some(isWork) || (l.questions || []).length > 0)) return true;
    return false;
  };
  const canUnreviewLine = l => Boolean(l && !l.archived && !l.closed && !lineWorking(l) && !canMarkReviewed(l) && (l.stations || []).some(s => canReview(s) && s.reviewed));
  const toLookAt = l => toReview(l) || lineNeedsYou(l) || isTodo(l);
  // What a line says about itself. lineState is what it can do. A Work still at work comes first: one Work waiting on you while another runs shows working, and waiting once that run ends.
  const shownState = l => (workRunning(l) ? 'working' : lineNeedsYou(l) ? 'wait' : orchAnswers(l) ? 'working' : isTodo(l) ? 'todo' : toReview(l) ? 'review' : isReviewPending(l) ? 'working' : lineState(l));
  const RAIL_NOT_WORK = new Set(['note', 'canvas', 'meeting', 'merge', 'deliver']);
  // A finished Task leaves the sidebar. A finished subtask stays listed under its parent until it is archived (PE-1894).
  function railLineHidden(l, state, deletedIds, finishedSub = false) {
    if (!l || l.archived || l.closed || l.deleted || l.deletedAt) return true;
    if (l.status === 'closed' || state === 'closed') return true;
    if (deletedIds && (deletedIds.has(l.id) || (l.slug && deletedIds.has(l.slug)))) return true;
    if (finishedSub) return false;
    if (l.status === 'landed') return true;
    if (l.running || l.asking || (Array.isArray(l.questions) ? l.questions.length : l.questions)) return false;
    if (state !== 'ready' && state !== 'landed') return false;
    if (l.unsent || (Array.isArray(l.stations) && l.stations.some(s => s.unsent))) return false;
    return !Array.isArray(l.stations) || !l.stations.length || l.stations.some(s => !RAIL_NOT_WORK.has(s.kind));
  }
  const filters = {
    working:l => lineState(l) === 'working' || workRunning(l) || isReviewPending(l) || orchAnswers(l),
    // A stopped sub-Line the Orchestrator runs is its to retry or take over.
    stopped:l => lineState(l) === 'error' && !orchOwned(l),
    you:lineNeedsYou,
    todo:isTodo,
    review:toReview,
    send:l => l.stations.some(s => s.unsent),
  };
  const matches = (l, status) => !Object.hasOwn(filters, status) || Boolean(l && filters[status](l));
  const QUESTION_REPLY_TAG = /<send_user_message_question_reply\b[^>]*>([\s\S]*?)(?:<\/send_user_message_question_reply>|$)/gi;
  // Structured agent question replies carry the user's answer inside JSON; unwrap them before stripping XML wrappers.
  function replyAnswers(raw) {
    let items;
    try { items = JSON.parse(String(raw || '').trim()); } catch { return ''; }
    if (!Array.isArray(items)) items = items && typeof items === 'object' ? [items] : [];
    const out = [];
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      const ans = Array.isArray(item.answers) ? item.answers.map(x => String(x ?? '').trim()).filter(Boolean).join(', ') : String(item.answer ?? '').trim();
      if (ans) out.push(ans);
    }
    return out.join('\n\n');
  }
  function unwrapReplies(text) {
    return String(text ?? '').replace(QUESTION_REPLY_TAG, (_, body) => {
      const ans = replyAnswers(body);
      return ans ? `\n${ans}\n` : ' ';
    });
  }
  // What apps add around your words when a conversation is read back: their own context blocks, an interrupted marker, attachment notes. None of it is what you asked.
  // Only these named blocks go. Any other tag stays as written, so a prompt that holds <request>, <task-info> or "<workflow-id or none>" is shown whole.
  const APP_TAG = '(?:system-reminder|task-notification|agent-message|command-(?:name|message|args|stdout|stderr)|local-command-[\\w-]+|bash-(?:input|stdout|stderr)|user-memory|user-prompt-submit-hook|ide_[\\w-]+|tool_use_error|side-sessions-event|cross-session-message|ci-monitor-event|in-app-browser-context|artifact-view-context|environment_context|user_instructions|turn_aborted|penecho-context|agent-context)';
  const APP_TAG_ALONE = new RegExp(`<${APP_TAG}(?=[\\s/>])[^>]*\\/>`, 'gi');
  const APP_TAG_BLOCK = new RegExp(`<(${APP_TAG})(?=[\\s/>])[^>]*>[\\s\\S]*?(?:<\\/\\1>|$)`, 'gi');
  const isAppTag = name => new RegExp(`^${APP_TAG}$`, 'i').test(String(name || ''));
  const askOnly = text => unwrapReplies(text)
    .replace(/<\/?pasted_content\b[^>]*>/g, ' ')
    .replace(APP_TAG_ALONE, ' ')
    .replace(APP_TAG_BLOCK, ' ')
    .replace(/\[Request interrupted by user[^\]]*\]/g, ' ')
    .replace(/#+\s*My request(?: for Codex)?:\s*/gi, ' ')
    .replace(/\[Attached:[^\]]*\]/g, ' ')
    .trim();
  // An Ask with no visible text, attachments, or references (and not held/certified) has nothing to draw as a bubble.
  const askVisible = s => Boolean(s && (s.unsent || s.finishedAsk || askOnly(s.text) || (s.refers || []).length || (s.files || []).length));
  // Numbered filenames often contain parentheses. Walk the destination until the
  // matching close, including links written before PenEcho escaped literal parentheses.
  function markdownLinks(text) {
    const source = String(text || ""), opening = /(!?)\[((?:\\.|[^\]\\\n])*)\]\(/g, found = [];
    if (!source.includes("](")) return found;
    for (let match; (match = opening.exec(source));) {
      const offset = opening.lastIndex, angled = source[offset] === "<";
      let end = opening.lastIndex, depth = 1;
      for (; end < source.length && source[end] !== "\n"; end++) {
        if (source[end] === "\\" && end + 1 < source.length) { end++; continue; }
        if (angled) {
          if (source[end] === ">" && source[end + 1] === ")") { end++; depth = 0; break; }
          continue;
        }
        if (source[end] === "(") depth++;
        if (source[end] === ")" && --depth === 0) break;
      }
      if (depth !== 0) continue;
      const unescape = value => value.replace(/\\([\\()[\]])/g, "$1");
      found.push({ start:match.index, end:end + 1, image:match[1] === "!", name:unescape(match[2]), href:unescape(angled ? source.slice(offset + 1, end - 1) : source.slice(offset, end)) });
      opening.lastIndex = end + 1;
    }
    return found;
  }
  // File references in agent replies can use Markdown paths, local file URLs or a source line suffix.
  function linkedFilePath(href) {
    let value = String(href || '').trim();
    if (/^file:\/\/\//i.test(value)) value = value.slice(7).replace(/^\/([a-z]:\/)/i, '$1');
    else if (/^[a-z][a-z\d+.-]*:/i.test(value) && !/^[a-z]:[\\/]/i.test(value)) return '';
    try { value = decodeURIComponent(value.split(/[?#]/)[0]); } catch { return ''; }
    value = value.replace(/\\/g, '/').replace(/:\d+(?::\d+)?$/, '');
    return !value || /[\x00-\x1f]/.test(value) || value.startsWith('//') ? '' : value;
  }
  // New parts name their parent Work. Older ones have a minute-precision creation time.
  function workflowOwnsPart(step, part, firstStartedAt) {
    const attempts = step.attempts || [step];
    if (part.orchestratorWork) return attempts.some(attempt => attempt.workId === part.orchestratorWork);
    const minute = part.orchestratedCreatedAt;
    if (!minute) return false;
    return attempts.some(attempt => {
      const start = attempt.startedAt;
      const end = attempt.endedAt || (attempt.state === 'running' ? Infinity : 0);
      if (!start || minute >= end || minute + 60000 <= start) return false;
      if (minute >= start && minute + 60000 <= end) return true;
      // At a boundary, use the first actual launch if it happened in the creation minute.
      const launch = firstStartedAt();
      return launch > minute && launch < minute + 60000 && launch >= start && launch < end;
    });
  }
  // These Work links are served as plain text, including source normally treated as executable by browsers.
  const workSourceFile = name => /\.(?:[cm]?[jt]sx?|css|py|sh|rb|rs|go|java|kt|swift|ya?ml|toml)$/i.test(name);
  return { lineState, isYours, isWork, isEnd, canReview, ownAsk, passedIds, needsReview, orchOwned, orchAnswers, nextToReview, lineWorking, workRunning, lineReviewing, isReviewPending, canTodo, canMarkTodo, isTodo, toReview, lineReviewed, canMarkReviewed, canUnreviewLine, lineNeedsYou, toLookAt, shownState, RAIL_NOT_WORK, railLineHidden, filters, matches, markdownLinks, linkedFilePath, workSourceFile, unwrapReplies, askOnly, askVisible, isAppTag, workflowOwnsPart };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = LINE_STATUS;
