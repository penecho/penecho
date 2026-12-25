// The words of a task: its headline, result and what was not checked.
function lineShortDate(when, fallbackMs = 0) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(String(when || '').trim());
  const now = new Date();
  const todayY = now.getFullYear(), todayM = now.getMonth() + 1, todayD = now.getDate();
  if (m) {
    const y = +m[1], mo = +m[2], d = +m[3];
    if (y === todayY && mo === todayM && d === todayD && m[4] && m[5]) return `${m[4]}:${m[5]}`;
    return `${KL_MONTHS[mo - 1] || ''} ${d}`.trim();
  }
  if (fallbackMs && Number.isFinite(Number(fallbackMs))) {
    const dt = new Date(Number(fallbackMs));
    if (!Number.isNaN(dt.getTime())) {
      if (dt.getFullYear() === todayY && dt.getMonth() + 1 === todayM && dt.getDate() === todayD) {
        return `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
      }
      return `${KL_MONTHS[dt.getMonth()] || ''} ${dt.getDate()}`.trim();
    }
  }
  return String(when || '').trim();
}
function lineSinceDate(l) {
  if (!l) return '';
  const firstWhen = (l.stations || []).find(s => s.when)?.when || '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(firstWhen);
  if (m) return `${KL_MONTHS[+m[2] - 1] || ''} ${+m[3]}`.trim();
  if (l.createdAt && Number.isFinite(Number(l.createdAt))) {
    const dt = new Date(Number(l.createdAt));
    if (!Number.isNaN(dt.getTime())) return `${KL_MONTHS[dt.getMonth()] || ''} ${dt.getDate()}`.trim();
  }
  return '';
}
// The hint in the reply box, in the page's language.
function setHint(box, words) {
  const said = typeof linesT === 'function' ? linesT(words) : words;
  if (!box || box.placeholder === said) return;
  box.placeholder = said; box.setAttribute('aria-label', said);
}
// An Ask PenEcho wrote itself, for a workflow's next step or a Challenger. The person asked once.
const askedBySelf = s => s.kind === 'ask' && Boolean(s.challenge || s.workflow || s.via === 'Workflow');
function lineTaskMeta(l) {
  if (!l || !Array.isArray(l.stations)) return { count:0, since:'' };
  let count = 0;
  let hasAsk = false;
  let openAskGroup = false;
  for (const s of l.stations) {
    if (s.kind === 'ask' && !askedBySelf(s)) {
      hasAsk = true;
      if (!s.unsent && openAskGroup) continue;
      count++;
      openAskGroup = !s.unsent;
    } else if (isWork(s) || isEnd(s) || ['note', 'canvas', 'meeting'].includes(s.kind)) {
      openAskGroup = false;
    }
  }
  if (!hasAsk) {
    count = l.stations.filter(s => isWork(s) && !s.off && !s.challenge).length;
  }
  return { count, since:lineSinceDate(l) };
}
// The words of a Work's own Asks: the ones between the Work before it and this one.
function stepAskWords(l, s) {
  const st = l?.stations || [], at = st.indexOf(s), out = [];
  for (let i = at - 1; i >= 0 && !isWork(st[i]); i--) if (st[i].kind === 'ask') out.push(st[i].text || '');
  return out.join(' ');
}
const stepAsksOf = (l, s) => { const st = l?.stations || [], at = st.indexOf(s), out = []; for (let i = at - 1; i >= 0 && !isWork(st[i]); i--) if (st[i].kind === 'ask') out.push(st[i]); return out; };
const challengeNames = ch => (Array.isArray(ch?.names) && ch.names.length ? ch.names.join(', ') : 'A Challenger');
const WAITING_SUMMARY_RE = /^waiting\s+(?:for|on)\b[^.!?。！？\n]{0,120}(?:[.!?。！？]|$)/i;
// Plain words from Markdown, stopping at a sentence boundary once past a short lead-in ("No code was changed."), never cut mid-word.
function stepPlain(text, max = 150) {
  let t = String(text || '').replace(/```[\s\S]*?```/g, ' ').replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*`#>|]+/g, '').replace(/(^|[^\w])(_+)([^\s_\n](?:[^\n]*?[^\s_\n])?)\2(?=$|[^\w])/g, '$1$3').replace(/\s+/g, ' ').trim();
  const afterWait = t.replace(/^waiting\s+(?:for|on)\b[^.!?。！？\n]{0,120}[.!?。！？]\s+/i, '').trim();
  if (afterWait) t = afterWait;
  const minLead = /[\u4e00-\u9fff]/.test(t.slice(0, 32)) ? Math.min(24, Math.floor(max * 0.4)) : Math.min(50, Math.floor(max * 0.4));
  const re = /(?:[.!?](?=\s|$)|[。！？])/g;
  let m;
  while ((m = re.exec(t))) {
    const end = m.index + 1;
    if (end > max) break;
    if (end >= minLead) return t.slice(0, end);
  }
  if (t.length <= max) return t;
  return clipClean(t, max) || t.slice(0, max).trim();
}
function cleanAskBody(text) {
  return (typeof askOnly === 'function' ? askOnly(text || '') : String(text || ''))
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
function splitLongHeadline(line) {
  const s = String(line || '').replace(/\s+/g, ' ').trim();
  if (!s || s.length <= 140) return null;

  // 1. Sentence boundary (. ! ? 。 ！ ？) within 16..160 chars, skipping common abbreviations.
  const sentRe = /(?:([。！？])|([.!?])(?=\s+(?:[A-Z\u4e00-\u9fff("'`\[]|\d+\.)|\s*$))/g;
  let m;
  while ((m = sentRe.exec(s)) !== null) {
    const end = m.index + m[0].length;
    if (end < 16) continue;
    if (end > 160) break;
    const head = s.slice(0, end).trim();
    const tail = s.slice(end).trim();
    if (!tail) return null;
    if (!/\b(?:e\.g|i\.e|vs|etc|Mr|Mrs|Ms|Dr|Prof|Jr|Sr|St|No|Fig|Ref)\.$/i.test(head)) {
      return { head, tail, kind: 'sentence' };
    }
  }

  // 2. Semicolon boundary (; + space, or ；) within 16..160 chars (e.g. multi-question replies).
  const semiRe = /;\s+|；\s*/g;
  while ((m = semiRe.exec(s)) !== null) {
    const end = m.index;
    if (end < 16) continue;
    if (end > 160) break;
    const head = s.slice(0, end).trim();
    const tail = s.slice(m.index + m[0].length).trim();
    if (head && tail) return { head, tail, kind: 'semicolon' };
  }

  // 3. Dash boundary ( — , – , -- ) within 16..160 chars.
  const dashRe = /\s+(?:—|–|--)\s+/g;
  while ((m = dashRe.exec(s)) !== null) {
    const end = m.index;
    if (end < 16) continue;
    if (end > 160) break;
    const head = s.slice(0, end).trim();
    const tail = s.slice(m.index + m[0].length).trim();
    if (head && tail) return { head, tail, kind: 'dash' };
  }

  // 4. Colon boundary (: + space, or ：) within 24..140 chars when a substantial body follows.
  const colonRe = /:\s+|：\s*/g;
  while ((m = colonRe.exec(s)) !== null) {
    const end = m.index;
    if (end < 24) continue;
    if (end > 140) break;
    const head = s.slice(0, end).trim();
    if (/(?:https?|file)$/i.test(head)) continue;
    const tail = s.slice(m.index + m[0].length).trim();
    if (head && tail.length >= 24) return { head, tail, kind: 'colon' };
  }

  // 5. For very long single-clause prompts (> 180 chars), fall back to the last comma in 40..140 chars.
  if (s.length > 180) {
    const slice = s.slice(0, 141);
    let best = -1, sepLen = 0;
    const commaRe = /,\s+|，\s*/g;
    while ((m = commaRe.exec(slice)) !== null) {
      if (m.index >= 40) { best = m.index; sepLen = m[0].length; }
    }
    if (best >= 40) {
      const head = s.slice(0, best).trim();
      const tail = s.slice(best + sepLen).trim();
      if (head && tail) return { head, tail, kind: 'comma' };
    }
  }

  return null;
}
function taskHeadline(text, fallback = 'Task') {
  const cleaned = cleanAskBody(text)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^[#>*\-\s]+/gm, '')
    .trim();
  const firstLine = cleaned.split('\n').map(x => x.trim()).find(Boolean) || '';
  const line = firstLine.replace(/\s+/g, ' ').trim();
  if (!line) return fallback;
  if (line.length <= 140) return line;
  const split = splitLongHeadline(line);
  if (split) return split.head;
  const cut = line.slice(0, 128), sp = cut.lastIndexOf(' ');
  return `${(sp > 70 ? cut.slice(0, sp) : cut).replace(/[,;:—–-]+$/, '')}…`;
}
function stepOfWork(l, s) {
  const ch = s.challenge, target = ch?.work ? lineStation(l, ch.work) : null;
  if (isOrchReview(s)) return { id:'check', why:'Orchestrator review' };
  if (ch?.role === 'brief') return { id:'check', why:`${challengeNames(ch)} checked ${target ? displayRunLabel(target) : 'a Run'}${ch.verdict ? ` · ${ch.verdict}` : ''}` };
  if (ch?.role === 'feedback') return { id:'check', why:`Fixed what ${challengeNames(ch)} found in ${target ? displayRunLabel(target) : 'a Run'}` };
  const d = s.diff;
  const outs = (s.outputs || []).filter(o => o && o.path);
  const realPages = outs.filter(o => ['page', 'slides', 'artifact'].includes(o.kind) || /\.(?:html?|pptx?|key|pdf)$/i.test(o.path));
  const picOuts = outs.filter(o => !realPages.includes(o) && (o.kind === 'picture' || /\.(?:png|jpe?g|gif|webp|svg)$/i.test(o.path)));
  const docs = outs.filter(o => !realPages.includes(o) && !picOuts.includes(o));
  const words = stepAskWords(l, s);
  const outText = String(s.fullOut || s.out || '');
  const explicitNoCode = /\bno (?:app(?:lication)? )?code(?: or [^\n;]{1,40})? (?:was |has )?changed\b/i.test(outText);
  if (d && (d.add || d.del || d.files) && !(explicitNoCode && realPages.length)) return { id:'build', why:`Changed ${stepCount(d.files || 1, 'code file')}` };
  if (docs.length && STEP_PLAN_RE.test(`${words} ${docs.map(o => o.path).join(' ')}`) && !realPages.length) return { id:'plan', why:`Wrote ${stepCount(docs.length, 'plan document')}` };
  if (realPages.length) return { id:'design', why:`Made ${stepCount(realPages.length, 'page')}` };
  if (picOuts.length && (STEP_DESIGN_RE.test(words) || /\b(?:draw|drawing|diagram|sketch|illustrat|poster|cover|logo|icon|banner|art|chart|graph)\b|画|图|海报|图标/i.test(words) || (s.pictures || []).length > 0)) {
    return { id:'design', why:`Made ${stepCount(picOuts.length, 'picture')}` };
  }
  if (docs.length) return { id:'idea', why:`Wrote ${stepCount(docs.length, 'note')}` };
  if (s.state === 'done' || s.state === 'off') return { id:'idea', why:'Answered without changing files', weak:true };
  // Not finished: its Ask decides until it makes something.
  const make = stepAsksOf(l, s).find(a => a.make)?.make?.kind || '';
  if (STEP_BUILD_RE.test(words) || make === 'code') return { id:'build', why:'Asked to build or fix', weak:true };
  if (STEP_DESIGN_RE.test(words) || make === 'ui') return { id:'design', why:'Asked to design', weak:true };
  if (STEP_PLAN_RE.test(words)) return { id:'plan', why:'Asked to plan', weak:true };
  return { id:'idea', why:'Asked to think it through', weak:true };
}
// A sub-Line counts where its latest finished Work counts. When that Work made nothing to go by, or there is none yet, its title decides.
function stepOfSubLine(x) {
  const works = (x.stations || []).filter(s => isWork(s) && !s.off && s.state === 'done');
  const last = works[works.length - 1], st = last ? stepOfWork(x, last) : null;
  if (st && !st.weak) return { id:st.id, why:`Subtask · ${st.why}` };
  const t = x.title || '';
  const id = STEP_BUILD_RE.test(t) ? 'build' : STEP_PLAN_RE.test(t) ? 'plan' : STEP_DESIGN_RE.test(t) ? 'design' : '';
  if (id) return { id, why:'Subtask · from its title' };
  return st ? { id:st.id, why:`Subtask · ${st.why}` } : { id:'idea', why:'Subtask · from its title' };
}
function workItemState(s, l = null) {
  const orch = Boolean(l && typeof orchOwned === 'function' && orchOwned(l));
  if (s.state === 'active') return !orch && (s.asked || s.questions?.length || s.waitingReply) ? 'ask' : 'run';
  if (s.state === 'wait' || s.asked || s.waitingReply) return orch ? 'run' : 'ask';
  if (s.state === 'error' || (s.state === 'off' && s.off === 'stopped')) return s.reviewed || s.passed ? 'done' : 'stopped';
  if (s.state === 'todo') return 'queued';
  return !orch && needsReview(s) ? 'review' : 'done';
}
const SUB_STATE = { wait:'ask', working:'run', error:'stopped', todo:'done', queued:'queued', done:'done' };
const STEP_RANK = ['ask', 'run', 'stopped', 'fix', 'unchecked', 'review', 'queued', 'done'];
const STEP_WORDS = {
  ask:n => n === 1 ? 'Needs you' : `${n} need you`,
  run:() => 'Running',
  stopped:n => `${n} stopped`,
  fix:n => `${n} to fix`,
  unchecked:n => `${n} not checked`,
  review:n => `${n} to review`,
  queued:() => 'Queued',
  done:() => 'Done',
};
const workIsChecked = (l, s) => Boolean(s.reviewed || s.orchScore != null || s.review || s.reviewing
  || l.stations.some(x => isWork(x) && !x.off && x.challenge?.role === 'brief' && x.challenge.work === s.id && x.state === 'done'));

const VERIFY_FENCE_RE = /^\s*(```+|~~~+)/;
const NOT_CHECKED_LINE_RE = /^\s*(?:(?:[-*•+]|\d+[.)])\s+|>\s*)*(?:[*_]{1,2})?\s*not checked(?:\s+(?:live|here|yet|by the agent))?\s*(?:[*_]{1,2})?\s*:\s*(?:[*_]{1,2})?\s*(.*)$/i;
const NOT_CHECKED_HEAD_RE = /^\s*#{1,6}\s*(?:[*_]{1,2})?\s*not checked(?:\s+(?:live|here|yet|by the agent))?\s*(?:[*_]{1,2})?\s*:?\s*$/i;
const VERIFY_BULLET_RE = /^\s*(?:[-*•+]|\d+[.)])\s+(.+)$/;
const DONE_WHEN_LINE_RE = /^\s*(?:(?:[-*•+]|\d+[.)])\s+|>\s*)*(?:[*_]{1,2})?\s*done when\s*(?:[*_]{1,2})?\s*:\s*(?:[*_]{1,2})?\s*(.+)$/i;
const BRIEF_STOP_HEADING_RE = /^\s*#{1,6}\s+(?:verification|checks?|brief|assumed|how it was done|files?|left|not checked)\b/i;
const BRIEF_SKIP_LINE_RE = /^\s*(?:(?:[-*•+]\s+)?(?:[✓✔✗✘]|\[[x ]\])|(?:[-*•+]\s+)?(?:[*_]{1,2})?(?:not checked|done when|assumed|where|challenge|verdict)\b)/i;
const TEST_ONLY_SENTENCE_RE = /^(?:all\s+)?\d+(?:\s*(?:\/|of)\s*\d+)?\s+(?:existing\s+|new\s+|targeted\s+|unit\s+|automated\s+)?tests?\s+(?:pass(?:ed|ing)?|added|run|verified)\b.*$/i;
const TEST_PASS_RE = /\b(\d[\d,]*\s*(?:\/\s*\d[\d,]*\s+|of\s+\d[\d,]*\s+)?(?:[a-z][a-z0-9-]*\s+){0,2}tests?\s+pass(?:ed|ing)?|\d[\d,]*\s*\/\s*\d[\d,]*\s+passed|\d[\d,]*\s+passed(?:\s+\(\d[\d,]*\s+tests?\))?)/i;
const EXPLICIT_NOW_LINE_RE = /^\s*(?:(?:[-*•+]\s+)|>\s*)?(?:[*_]{1,2})?now(?:[*_]{1,2})?\s*:\s*(?:[*_]{1,2})?(.+)$/i;

const BRIEF_STOP_WORDS = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'had', 'her', 'was', 'one', 'our', 'out',
  'has', 'have', 'been', 'that', 'this', 'with', 'from', 'your', 'into', 'onto', 'also', 'then', 'than',
  'now', 'still', 'just', 'only', 'both', 'each', 'some', 'more', 'most', 'very', 'here', 'there', 'when',
]);

function clipClean(text, max = 240) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (!s || s.length <= max) return s;
  const cut = s.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  let out = '';
  if (sp > 0) {
    out = cut.slice(0, sp);
  } else if (/[\u3040-\u30ff\u4e00-\u9fff]/.test(cut) && !/[\/\\]/.test(cut)) {
    out = cut;
  } else {
    return '';
  }
  const openParen = out.lastIndexOf('(');
  if (openParen >= 0 && out.indexOf(')', openParen) === -1) out = out.slice(0, openParen);
  const openBrack = out.lastIndexOf('[');
  if (openBrack >= 0 && out.indexOf(']', openBrack) === -1) out = out.slice(0, openBrack);
  return out.replace(/[,;:—–(\[-]+$/, '').trim();
}
function briefSentenceTokens(s) {
  return String(s || '')
    .toLowerCase()
    .split(/\s+/)
    .map(w => w.replace(/^[^a-z0-9/\u4e00-\u9fff]+|[^a-z0-9\u4e00-\u9fff]+$/gi, ''))
    .filter(w => w.length >= 3 && !BRIEF_STOP_WORDS.has(w));
}
function isSimilarSentence(a, b) {
  const la = String(a || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const lb = String(b || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!la || !lb) return false;
  if (la === lb || la.includes(lb) || lb.includes(la)) return true;
  const ta = new Set(briefSentenceTokens(la));
  const tb = new Set(briefSentenceTokens(lb));
  const minSize = Math.min(ta.size, tb.size);
  if (minSize < 3) return false;
  let shared = 0;
  for (const w of ta) if (tb.has(w)) shared++;
  return shared >= 3 && (shared / minSize) >= 0.55;
}
function stripInlineMd(raw) {
  const code = [];
  return String(raw || '')
    .replace(/`([^`\n]+)`/g, (_, c) => `\u0000${code.push(c) - 1}\u0000`)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[`*]+/g, '')
    .replace(/(^|[^\w])(_+)([^\s_\n](?:[^\n]*?[^\s_\n])?)\2(?=$|[^\w])/g, '$1$3')
    .replace(/\u0000(\d+)\u0000/g, (_, n) => code[+n]);
}
function cleanVerificationText(raw) {
  return stripInlineMd(raw)
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\s*[-*•:]\s*/, '')
    .replace(/[.;:]+$/, '')
    .trim();
}
function trimNonVerificationTail(text) {
  return String(text || '').replace(/\.\s+(?:Note(?:\s+also|\s+that)?\b|Please\b|Remember\b|When committing\b)[\s\S]*$/i, '');
}
function docResultText(doc) {
  if (!doc) return '';
  if (doc.workResult) return String(doc.workResult);
  const raw = String(doc.md || '');
  if (!raw) return '';
  const md = raw.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '').trim();
  if (!md) return '';
  const sec = typeof mdSection === 'function' ? mdSection(md, 'Result') : '';
  if (sec) return sec;
  const marked = /<!--\s*result\s*-->([\s\S]*?)<!--\s*\/result\s*-->/i.exec(md);
  if (marked) return marked[1].trim();
  if (/^##\s+(?:Asked|Result|Changes|How it was done|Stopped)\b/m.test(md)) return '';
  return md;
}
function workDocEntryMtime(p, detail) {
  return p && detail && typeof fileEntry === 'function' ? (fileEntry(p, detail)?.mtime || 0) : 0;
}
function workDocSig(p, s) {
  if (!s) return '';
  return `${workDocEntryMtime(p, s.detail)}|${s.state || ''}|${s.endedAt || 0}|${s.out || ''}`;
}
function workDocIsStale(p, s, doc) {
  if (!doc) return true;
  const entryMtime = workDocEntryMtime(p, s?.detail);
  if (entryMtime && Number.isFinite(doc.mtime) && doc.mtime > 0 && doc.mtime < entryMtime) return true;
  if (Number.isFinite(s?.endedAt) && s.endedAt > 0 && Number.isFinite(doc.mtime) && doc.mtime > 0 && doc.mtime + 1000 < s.endedAt) return true;
  return false;
}
function workDocCacheFresh(p, s) {
  if (!p || !s?.detail) return false;
  const k = `${p.id}:${s.detail}`;
  if (!LINE_LIFE.docs.has(k)) return false;
  const meta = LINE_LIFE.docMeta?.get(k);
  if (!meta) return false;
  const sig = workDocSig(p, s);
  if (meta.failed) return meta.sig === sig && (Date.now() - (meta.at || 0) < 15000);
  return meta.sig === sig;
}
function setWorkDocCache(p, s, text, opts = {}) {
  if (!p || !s?.detail) return;
  const k = `${p.id}:${s.detail}`;
  const metaMap = (LINE_LIFE.docMeta ||= new Map());
  LINE_LIFE.docs.set(k, text);
  metaMap.set(k, {
    sig:opts.sig ?? workDocSig(p, s),
    mtime:Number.isFinite(opts.mtime) ? opts.mtime : workDocEntryMtime(p, s.detail),
    pending:Boolean(opts.pending),
    failed:Boolean(opts.failed),
    at:Date.now(),
  });
}
function workResultText(p, s) {
  if (!s) return '';
  if (p && s.detail) {
    const entryMtime = workDocEntryMtime(p, s.detail);
    const doc = typeof docById === 'function' ? docById(s.detail, p) : null;
    if (doc && !workDocIsStale(p, s, doc)) {
      if (doc.workResult) return String(doc.workResult);
      const d = docResultText(doc);
      if (d && (!s.fullOut || (entryMtime && Number.isFinite(doc.mtime) && doc.mtime > entryMtime))) return d;
    }
    if (s.fullOut) return String(s.fullOut);
    if (workDocCacheFresh(p, s)) {
      const cached = LINE_LIFE.docs.get(`${p.id}:${s.detail}`);
      if (typeof cached === 'string' && cached) return cached;
    }
  }
  return String(s.fullOut || s.out || '');
}
function extractNotCheckedEntries(text, max = 260) {
  const out = [], seen = new Set();
  const pushValue = raw => {
    const trimmed = trimNonVerificationTail(cleanVerificationText(raw));
    if (!trimmed) return;
    for (const part of trimmed.split(/\s*(?:;|\|)\s*/)) {
      const clean = clipClean(cleanVerificationText(part).replace(/^(?:and|or)\s+/i, ''), max);
      if (!clean || clean.length < 4 || /^(?:none|nothing|n\/a|no gaps?|无|没有|暂无)(?:\b|$)/i.test(clean)) continue;
      const k = clean.toLowerCase();
      if (seen.has(k) || out.some(prev => isSimilarSentence(prev, clean))) continue;
      seen.add(k);
      out.push(clean);
    }
  };
  const lines = String(text || '').split(/\r?\n/);
  let fence = null, inComment = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (inComment) { if (line.includes('-->')) inComment = false; continue; }
    if (/^\s*<!--/.test(line)) { if (!line.includes('-->')) inComment = true; continue; }
    const fm = VERIFY_FENCE_RE.exec(line);
    if (fm) {
      if (!fence) fence = { ch:fm[1][0], len:fm[1].length };
      else if (fm[1][0] === fence.ch && fm[1].length >= fence.len) fence = null;
      continue;
    }
    if (fence) continue;

    const lm = NOT_CHECKED_LINE_RE.exec(line);
    if (lm) {
      const rest = lm[1].trim();
      if (rest) { pushValue(rest); continue; }
      let started = false;
      for (let j = i + 1; j < lines.length; j++) {
        if (!lines[j].trim()) { if (started) break; continue; }
        const bm = VERIFY_BULLET_RE.exec(lines[j]);
        if (!bm) break;
        started = true;
        pushValue(bm[1]);
        i = j;
      }
      continue;
    }
    if (NOT_CHECKED_HEAD_RE.test(line)) {
      let started = false;
      for (let j = i + 1; j < lines.length; j++) {
        if (!lines[j].trim()) { if (started) break; continue; }
        if (/^\s*#/.test(lines[j])) break;
        const bm = VERIFY_BULLET_RE.exec(lines[j]);
        if (bm) { started = true; pushValue(bm[1]); i = j; continue; }
        if (!started) { pushValue(lines[j]); i = j; }
        break;
      }
    }
  }
  return out;
}
function hasExplicitNotCheckedStatement(text) {
  const lines = String(text || '').split(/\r?\n/);
  let fence = null, inComment = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (inComment) { if (line.includes('-->')) inComment = false; continue; }
    if (/^\s*<!--/.test(line)) { if (!line.includes('-->')) inComment = true; continue; }
    const fm = VERIFY_FENCE_RE.exec(line);
    if (fm) {
      if (!fence) fence = { ch:fm[1][0], len:fm[1].length };
      else if (fm[1][0] === fence.ch && fm[1].length >= fence.len) fence = null;
      continue;
    }
    if (fence) continue;
    const lm = NOT_CHECKED_LINE_RE.exec(line);
    if (lm) {
      if (cleanVerificationText(lm[1])) return true;
      for (let j = i + 1; j < lines.length; j++) {
        if (!lines[j].trim()) continue;
        if (VERIFY_BULLET_RE.test(lines[j])) return true;
        break;
      }
      continue;
    }
    if (NOT_CHECKED_HEAD_RE.test(line)) {
      for (let j = i + 1; j < lines.length; j++) {
        if (!lines[j].trim()) continue;
        if (/^\s*#/.test(lines[j])) break;
        return true;
      }
    }
  }
  return false;
}
function extractExplicitNow(text) {
  const lines = String(text || '').split(/\r?\n/);
  let fence = null, inComment = false;
  for (const line of lines) {
    if (inComment) { if (line.includes('-->')) inComment = false; continue; }
    if (/^\s*<!--/.test(line)) { if (!line.includes('-->')) inComment = true; continue; }
    const fm = VERIFY_FENCE_RE.exec(line);
    if (fm) {
      if (!fence) fence = { ch:fm[1][0], len:fm[1].length };
      else if (fm[1][0] === fence.ch && fm[1].length >= fence.len) fence = null;
      continue;
    }
    if (fence) continue;
    const m = EXPLICIT_NOW_LINE_RE.exec(line);
    if (m) {
      const cleaned = clipClean(cleanVerificationText(m[1]), 340);
      if (cleaned) return cleaned;
    }
  }
  return '';
}
function extractBriefSentences(text, { plain = false } = {}) {
  let joined = '';
  if (plain) {
    joined = String(text || '').replace(/^\s*>\s+/, '').replace(/\s+/g, ' ').trim();
  } else {
    const lines = String(text || '').split(/\r?\n/);
    const kept = [];
    let fence = null, inComment = false;
    for (const line of lines) {
      if (inComment) { if (line.includes('-->')) inComment = false; continue; }
      if (/^\s*<!--/.test(line)) { if (!line.includes('-->')) inComment = true; continue; }
      const fm = VERIFY_FENCE_RE.exec(line);
      if (fm) {
        if (!fence) fence = { ch:fm[1][0], len:fm[1].length };
        else if (fm[1][0] === fence.ch && fm[1].length >= fence.len) fence = null;
        continue;
      }
      if (fence) continue;
      if (BRIEF_STOP_HEADING_RE.test(line)) break;
      if (/^\s*#{1,6}\s+/.test(line)) continue;
      if (BRIEF_SKIP_LINE_RE.test(line)) continue;
      const t = stripInlineMd(line.replace(/^\s*(?:[-*•+>]|\d+[.)])\s+/, ''))
        .replace(/\s+/g, ' ')
        .trim();
      if (t) kept.push(t);
    }
    joined = kept.join(' ').replace(/\s+/g, ' ').trim();
  }
  if (!joined) return [];
  const rawSentences = joined.split(/(?<=[.!?。！？])\s+/).map(s => s.trim()).filter(Boolean);
  const informative = rawSentences.filter(s => !TEST_ONLY_SENTENCE_RE.test(s));
  return informative.length ? informative : rawSentences;
}
function briefExcerpt(text, max = 220) {
  const sentences = extractBriefSentences(text);
  if (!sentences.length) return '';
  let out = '';
  for (const s of sentences) {
    const next = out ? `${out} ${s}` : s;
    if (next.length <= max) { out = next; continue; }
    if (!out) out = clipClean(s, max);
    break;
  }
  return out;
}
function endSentence(s) {
  const t = String(s || '').trim();
  if (!t) return '';
  return /[.!?。！？…]$/.test(t) ? t : `${t}.`;
}

function extractTaskChecks(p, l, runs, life = null, opts = null) {
  const checks = [], seen = new Set();
  const addCheck = text => {
    const clean = clipClean(cleanVerificationText(String(text || '').replace(/^[\s✓✔\-*•]+/, '')), 120);
    if (!clean || clean.length < 4) return;
    const k = clean.toLowerCase();
    if (seen.has(k) || checks.length >= 4) return;
    seen.add(k);
    checks.push(clean);
  };
  const notCheckedList = [], seenNc = new Set();
  const addNotChecked = entry => {
    const clean = cleanVerificationText(entry);
    if (!clean || clean.length < 4) return;
    const k = clean.toLowerCase();
    if (seenNc.has(k)) return;
    seenNc.add(k);
    notCheckedList.push(clean);
  };
  const serverNcByWork = new Map();
  for (const item of life?.brief?.footnotes?.notChecked || []) {
    if (item?.workId && item.text) {
      const arr = serverNcByWork.get(item.workId) || [];
      arr.push(item.text);
      serverNcByWork.set(item.workId, arr);
    }
  }
  for (const item of life?.brief?.left || []) {
    if (item?.kind === 'not-checked' && item.workId && item.title) {
      const arr = serverNcByWork.get(item.workId) || [];
      arr.push(item.title);
      serverNcByWork.set(item.workId, arr);
    }
  }

  const scanRun = r => {
    const s = r.s;
    const text = workResultText(p, s);
    const parsedNc = extractNotCheckedEntries(text, Infinity);
    const hasExplicitNc = parsedNc.length > 0 || hasExplicitNotCheckedStatement(text);
    const serverNc = s?.id && serverNcByWork.has(s.id) ? serverNcByWork.get(s.id) : [];
    const lines = text.split(/\r?\n/);
    let fence = null, inComment = false;
    const proseLines = [];
    const items = [];
    for (const line of lines) {
      if (inComment) { if (line.includes('-->')) inComment = false; continue; }
      if (/^\s*<!--/.test(line)) { if (!line.includes('-->')) inComment = true; continue; }
      const fm = VERIFY_FENCE_RE.exec(line);
      if (fm) {
        if (!fence) fence = { ch:fm[1][0], len:fm[1].length };
        else if (fm[1][0] === fence.ch && fm[1].length >= fence.len) fence = null;
        continue;
      }
      if (fence) continue;
      proseLines.push(line);
      const tm = /^\s*(?:[-*•+]\s+)?(?:[✓✔]|\[x\])\s+(.+)/i.exec(line);
      if (tm) { items.push(tm[1]); continue; }
      const dw = DONE_WHEN_LINE_RE.exec(line);
      if (dw && /[✓✔]/.test(dw[1])) {
        for (const seg of dw[1].split(/\s*·\s*/)) {
          const sm = /^\s*[✓✔]\s+(.+)/.exec(seg);
          if (sm) items.push(sm[1]);
        }
      }
    }
    const testHit = TEST_PASS_RE.exec(proseLines.join('\n'));
    return { parsedNc, hasExplicitNc, serverNc, items, testPass:testHit ? testHit[1] : '' };
  };

  const addBadgeChecks = list => {
    for (const r of list) {
      const s = r.s;
      if (r.kind === 'second' && s.state === 'done') {
        const v = String(s.challenge?.verdict || '').trim();
        const who = challengeNames(s.challenge);
        if (/^(?:nothing|clear|passed)/i.test(v)) addCheck(`${who}: nothing to fix`);
        else if (runs.some(x => x.kind === 'fix' && x.s.state === 'done' && x.s.index > s.index && (!s.challenge?.work || !x.s.challenge?.work || x.s.challenge.work === s.challenge.work))) addCheck(`${who} findings fixed`);
      }
      if (r.kind === 'review' && s.review && !s.reviewing) {
        const hl = typeof reviewHeadlineOf === 'function' ? reviewHeadlineOf(s.review) : null;
        if (hl?.text && hl.verdict !== 'fix' && hl.verdict !== 'unverified') addCheck(`Auto review: ${hl.text}`);
      }
    }
  };

  const substantiveRuns = Array.isArray(opts?.resultRuns) ? opts.resultRuns.map(x => x?.run).filter(Boolean) : [];
  if (substantiveRuns.length >= 2) {
    const scans = substantiveRuns.map(scanRun);
    let newerHasTestPass = false;
    for (let i = scans.length - 1; i >= 0; i--) {
      const sc = scans[i];
      const hasTestPass = Boolean(sc.testPass) || sc.items.some(item => TEST_PASS_RE.test(item));
      for (const item of sc.items) {
        if (newerHasTestPass && TEST_PASS_RE.test(item)) continue;
        addCheck(item);
      }
      if (!newerHasTestPass && sc.testPass) addCheck(sc.testPass);
      if (i === scans.length - 1) addBadgeChecks(runs);
      if (hasTestPass) newerHasTestPass = true;
    }
    let authoritativeNcIdx = -1;
    for (let i = scans.length - 1; i >= 0; i--) {
      if (scans[i].parsedNc.length || scans[i].hasExplicitNc || scans[i].serverNc.length) {
        authoritativeNcIdx = i;
        break;
      }
    }
    if (authoritativeNcIdx >= 0) {
      const ncScan = scans[authoritativeNcIdx];
      if (ncScan.parsedNc.length) {
        for (const entry of ncScan.parsedNc) addNotChecked(entry);
      } else if (!ncScan.hasExplicitNc) {
        for (const entry of ncScan.serverNc) addNotChecked(entry);
      }
    }
    return { checks, notChecked:notCheckedList.join('; '), notCheckedItems:notCheckedList };
  }

  if (substantiveRuns.length === 1) {
    const sc = scanRun(substantiveRuns[0]);
    for (const entry of (sc.parsedNc.length ? sc.parsedNc : sc.serverNc)) addNotChecked(entry);
    for (const item of sc.items) addCheck(item);
    addBadgeChecks(runs);
    if (sc.testPass) addCheck(sc.testPass);
    return { checks, notChecked:notCheckedList.join('; '), notCheckedItems:notCheckedList };
  }

  for (const r of runs) {
    const sc = scanRun(r);
    for (const entry of (sc.parsedNc.length ? sc.parsedNc : sc.serverNc)) addNotChecked(entry);
    for (const item of sc.items) addCheck(item);
    addBadgeChecks([r]);
    if (sc.testPass) addCheck(sc.testPass);
  }
  const notChecked = notCheckedList.join('; ');
  return { checks, notChecked, notCheckedItems:notCheckedList };
}
