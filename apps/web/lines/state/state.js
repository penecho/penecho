// What the pages know, and how a new state is taken in.
// What the page knows. Everything comes from the project's files through the local server, so this stays small.
const S = { railMetaVer:0, switchSeq:0, projects:[], data:{}, docs:{}, telemetry:{}, shelfRev:{}, tabs:[], cur:null, route:{ view:'home' }, comp:{}, plan:[], next:null, agents:[], agentQuotas:null, marks:{}, vaultSel:{}, vaultDirs:{}, sideHidden:false, panelPopped:false, examplesOffer:null };
const KIND = {
  ask:{ label:'Ask', icon:'spark' }, note:{ label:'Note', icon:'note' }, canvas:{ label:'Canvas', icon:'canvas' }, work:{ label:'Run', icon:'code' }, grill:{ label:'Grill me', icon:'hint' }, discuss:{ label:'Discuss', icon:'canvas' }, spec:{ label:'Spec', icon:'doc' }, prototype:{ label:'Prototype', icon:'image' },
  build:{ label:'Build', icon:'code' }, check:{ label:'Self-review', icon:'check' }, review:{ label:'Review', icon:'read' }, merge:{ label:'Merge', icon:'merge' },
  read:{ label:'Read files', icon:'files' }, outline:{ label:'Outline', icon:'doc' }, slides:{ label:'Slides', icon:'slides' }, draft:{ label:'Draft', icon:'doc' },
  sketch:{ label:'Sketch', icon:'canvas' }, deploy:{ label:'Deploy', icon:'send' }, deliver:{ label:'Done', icon:'check' }, custom:{ label:'Step', icon:'check' },
};
const displayStepLabel = raw => String(raw || '').replace(/^Work(?=$|\s+\d+$)/, 'Run');
const stepLabel = s => s.isTodo ? STATE_TEXT.todo : s.toReview ? STATE_TEXT.review : s.isReviewed ? STATE_TEXT.reviewed : s.kind === 'merge' || s.kind === 'deliver' ? STATE_TEXT.ready : displayStepLabel(s.label) || KIND[s.kind]?.label || 'Step';
const stepIcon = s => KIND[s.kind]?.icon || 'check';
const STATE_TEXT = { notes:'Notes', working:'Working', wait:'Needs you', ready:'Finished', todo:'Todo', review:'To review', reviewed:'Reviewed', error:'Stopped', landed:'Finished', archived:'Archived', backlog:'Not started' };
// A command that picks what to make (PE-404) chooses a chip in the box; its words never go into the box.
const COMMANDS = [
  { cmd:'/diagram', title:'Diagram', icon:'diagram', make:{ kind:'diagram', sub:'auto' } },
  { cmd:'/architecture', title:'Architecture diagram', icon:'diagram', make:{ kind:'diagram', sub:'architecture' } },
  { cmd:'/workflow', title:'Workflow diagram', icon:'diagram', make:{ kind:'diagram', sub:'workflow' } },
  { cmd:'/sequence', title:'Sequence diagram', icon:'diagram', make:{ kind:'diagram', sub:'sequence' } },
  { cmd:'/explorer', title:'Visual Explorer', icon:'explorer', make:{ kind:'explorer', sub:'explain' } },
  { cmd:'/slides', title:'Slides', icon:'slides', make:{ kind:'slides', sub:'auto' } },
  { cmd:'/card', title:'Knowledge card', icon:'card', make:{ kind:'card', sub:'knowledge' } },
  { cmd:'/flashcards', title:'Flashcards', icon:'card', make:{ kind:'card', sub:'flashcards' } },
  { cmd:'/ui', title:'UI Design', icon:'ui', make:{ kind:'ui', sub:'auto' } },
  { cmd:'/goal', title:'Goal Loop', icon:'workflow', workflow:'goal-loop' },
  { cmd:'/meeting', title:'A meeting from MeetCue', icon:'meetcue', meetcue:true },
  { cmd:'/brief', title:'Write a one-page brief', text:'Write a one-page brief: what this project is, where it stands, what comes next.', icon:'doc', art:'doc' },
  { cmd:'/grill-me', title:'Grill me before you start', text:'Grill me about this: ', icon:'hint', art:'doc' },
  { cmd:'/fix', title:'Fix something directly', text:'Fix this: ', icon:'code', art:'code' },
  { cmd:'/canvas', title:'Start a blank Canvas', text:'', icon:'pen', art:'blank', instant:'canvas' },
  { cmd:'/topic', title:'Write a new Topic', text:'', icon:'note', art:'note', instant:'topic' },
];
// Typed commands that pick a workflow by hand (the server's SLASH_WORKFLOWS in workflows.js says the same).
const SLASH_WORKFLOWS = [
  { cmd:'goal', workflow:'goal-loop', empty:'Say what Goal Loop should achieve after /goal.' },
];
function parseSlashWorkflow(text) {
  const trimmed = String(text ?? '').trim();
  const m = trimmed.match(/^\/(goal)(?:[\s\u00a0]+([\s\S]*))?$/i);
  if (!m) return { matched:false, workflow:'', text:trimmed };
  const slash = SLASH_WORKFLOWS.find(s => s.cmd === m[1].toLowerCase());
  return { matched:true, workflow:slash.workflow, text:String(m[2] || '').trim() };
}
const slashWorkflowHint = workflow => (SLASH_WORKFLOWS.find(s => s.workflow === workflow) || SLASH_WORKFLOWS[0]).empty;
const TOPIC_TEMPLATES = [
  { id:'blank', label:'Blank', icon:'doc', sections:[] },
  { id:'development', label:'Development', icon:'code', sections:['What I asked for', 'Pictures', 'Feedback'] },
  { id:'meeting', label:'Meeting', icon:'agents', sections:['Agenda', 'Notes', 'Decisions', 'Action items'] },
  { id:'study', label:'Study or research', icon:'read', sections:['Goal', 'Notes', 'Sources', 'Questions'] },
];

async function api(path, { method = 'GET', body, raw, signal } = {}) {
  const init = { method, credentials:'same-origin', headers:{ accept:'application/json' }, ...(signal ? { signal } : {}) };
  if (raw !== undefined) init.body = raw;
  else if (body !== undefined) { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(body); }
  let response;
  // Only a request that never reached PenEcho means PenEcho is not answering.
  try { response = await (HOSTED ? hostedFetch(path, init) : fetch(`/api/lines${path}`, init)); }   // Hosted: on penecho.ai requests go to Cloud's own routes (hosted.js)
  catch (error) { if (error?.name === 'AbortError') throw error; if (signal?.aborted) throw Object.assign(new Error('Stopped.'), { aborted:true }); throw Object.assign(new Error('PenEcho is not answering. Your files are safe. Trying again.'), { offline:true }); }
  let data = null;
  try { data = await response.json(); } catch (error) { if (error?.name === 'AbortError') throw error; /* A failure may have no body. */ }
  if (response.status === 402 && typeof cloudHeld === 'function') { const held = await cloudHeld(path, body, data); if (held) return held; }   // Cloud: an Ask kept for want of credits was saved, not failed (cloud.js)
  if (!response.ok) throw Object.assign(new Error(data?.error || `PenEcho could not do that (${response.status}).`), { status:response.status, code:data?.code, data });
  return data;
}
const pathFor = id => `/projects/${encodeURIComponent(id)}`;
// The address of something read straight by the browser: a picture, a file to download.
const apiUrl = path => (HOSTED ? `${HOSTED.base}${path.replace(/^\/projects\/[^/]+/, '')}` : `/api/lines${path}`);
const project = (id = S.cur) => S.data[id] || null;
function adoptState(state) {
  if (state.format !== 2) { S.needsRestart = true; throw new Error('Restart PenEcho to finish this update.'); }
  // A light state leaves out what no page has asked for yet (?for=light, ?for=rail). What it leaves out is given its empty form here, so every page can read it.
  const p = { ...state.project, readOnly:Boolean(state.readOnly), partial:statePartial(state), everyLine:!state.view || state.full === '*', openLines:Array.isArray(state.full) ? state.full : [], parts:state.parts || [], deletionWarnings:state.deletionWarnings || [], deleted:state.deleted || { lines:[], nodes:[], days:7 }, rev:state.rev, shelfRev:state.shelfRev || S.shelfRev?.[state.project?.id] || '', lines:state.lines, landed:state.landed, backlog:state.backlog, branches:state.branches || {}, notes:state.notes || [], pictures:state.pictures || [], files:state.files || [], artifacts:state.artifacts || [], filesShown:state.filesShown, latestFiles:state.latestFiles };
  const all = [...p.lines, ...p.landed, ...p.backlog];
  p.tokens = state.tokens || null;
  // The knowledge Topics agents keep in topics/; a line is in the Topic whose Lines table names it.
  p.knowledge = state.knowledge || [];
  p.areas = state.areas || [];
  p.areaDetails = state.areaDetails || {};
  p.understanding = Boolean(state.understanding);
  const topicOfLine = new Map();
  if (p.projectTopics !== false) for (const t of p.knowledge) for (const slug of t.lines) if (!topicOfLine.has(slug)) topicOfLine.set(slug, t);
  for (const l of all) l.knowledgeTopic = topicOfLine.get(l.slug) || null;
  if (p.partial) {
    for (const l of all) fillLight(l);
    // Preserve fast-opened lines (/lines/:slug/open) and batch-looked-up files across same-rev in-flight /state polls.
    if (p.partial === 'light' && !p.everyLine) {
      const cached = openedLineCache.get(p.id);
      if (cached?.size) {
        const saving = savingLines(p.id);
        for (const [lid, entry] of [...cached.entries()]) {
          if (p.openLines.includes(lid)) { cached.delete(lid); continue; }
          if (entry.rev && state.rev && entry.rev !== state.rev) { cached.delete(lid); continue; }
          if (!saving.has(lid)) upsertLineInLists(p, entry.line);
          p.openLines = [...p.openLines, lid];
        }
      }
    }
    // Without the folder's list of files, the open line's own files and the pictures the state names stand in for it, so they still show.
    if (!state.files) {
      const named = new Map((state.lineFiles || []).map(f => [f.path, f])), name = (path, mtime) => { if (path && !named.has(path)) named.set(path, { path, mtime, size:0 }); };
      const cached = openedLineCache.get(p.id);
      if (cached?.size) for (const entry of cached.values()) for (const f of entry.lineFiles || []) if (f?.path) named.set(f.path, f);
      const looked = lookedUpFiles.get(p.id);
      if (looked && looked.rev === (state.rev || '')) for (const f of looked.files.values()) if (f?.path) named.set(f.path, f);
      else if (looked && state.rev && looked.rev !== state.rev) lookedUpFiles.delete(p.id);
      for (const c of p.pictures) { name(c.source, c.mtime || 0); if (c.hasPicture) name(c.path, c.mtime || 0); }
      for (const l of [...p.lines, ...p.landed, ...p.backlog]) { for (const f of l.pictures) name(f.path, l.updatedAt || 0); for (const s of l.stations) { for (const f of s.pictures || []) name(f.path, l.updatedAt || 0); for (const f of s.files || []) name(f.path, l.updatedAt || 0); } for (const f of l.ask.files) name(f.path, l.updatedAt || 0); }
      p.files = [...named.values()];
    }
  }
  [...p.lines, ...p.landed, ...p.backlog].forEach(l => { withFinishedStop(l); settleEnd(l); });
  // What you just added and the server has not written yet stays on the page (composer.js).
  if (typeof keepSaving === 'function') keepSaving(p);
  if (typeof keepStarting === 'function') keepStarting(p);   // An Ask just run with an agent shows its Work starting (line.js)
  if (typeof keepLineMarks === 'function') keepLineMarks(p);
  movePins(p);
  if (typeof cloudAdopt === 'function') cloudAdopt(p, state);   // Cloud: files that have two versions (cloud.js)
  S.data[p.id] = p;
  if ((typeof HOSTED === 'undefined' || !HOSTED) && Array.isArray(S.projects)) {
    const summary = S.projects.find(x => x.id === p.id);
    const compact = l => ({
      id:l.id, code:l.code, codeFolder:l.codeFolder || '', title:l.title, landed:l.landed, status:l.status, closed:l.closed, archived:l.archived,
      stations:l.stations.map(s => ({ kind:s.kind, state:s.state, ...(s.off ? { off:s.off } : {}), ...(s.reviewing ? { reviewing:true } : {}), unsent:Boolean(s.unsent) })),
      questions:(l.questions || []).length, createdAt:l.createdAt, at:l.lastActivityAt || l.statusAt || 0,
      shown:shownState(l), canReviewLine:canMarkReviewed(l), canUnreviewLine:canMarkUnreviewed(l), asking:Boolean(l.asking), unsent:l.stations.some(s => s.unsent),
      running:Boolean(l.running), pinned:Boolean(l.pinned), readRevision:l.readRevision || '', ...(l.readAlso ? { readAlso:l.readAlso } : {}),
      ...(l.schedule ? { schedule:l.schedule } : {}),
    });
    if (summary) Object.assign(summary, { lines:p.lines.map(compact), backlog:p.backlog.map(compact) });
  }
  showLineArchives(p, { read:true });
  if (p.example) readExample(p);
  return p;
}
// A light line (light-state.js on the server) with what it leaves out in its empty form. Once for each: a line that did not change is the same object.
function fillLight(l) {
  if (l.filled) return;
  l.filled = true;
  l.slug ||= l.id; l.topicPath ||= `lines/${l.slug}.md`; l.branch ||= ''; l.code ||= ''; l.parent ||= ''; l.mergedInto ||= '';
  l.ask ||= { text:'', when:'', files:[], later:[] }; l.ask.files ||= []; l.ask.later ||= []; l.result ||= { text:'', files:[] };
  for (const key of ['pictures', 'labels', 'questions', 'parts', 'partList', 'mergedFrom', 'decided', 'handoffs', 'removed']) l[key] ||= [];
  l.conversation ??= null; l.conversations ||= {}; l.asking ??= null; l.diff ??= null;
  l.stations.forEach((s, i) => {
    s.index ??= i;
    const mine = LINE_STATUS.isYours(s);
    s.agent ||= mine ? 'you' : '';
    for (const key of ['took', 'text', 'out', 'off', 'why', 'now', 'via']) s[key] ||= '';
    s.when ||= s.took; s.detail ||= l.light && !mine && s.kind !== 'orch-review' && s.kind !== 'merge' && s.kind !== 'deliver' ? `works/${l.slug}/${s.id}.md` : '';
    for (const key of ['pictures', 'files', 'refers', 'questions']) s[key] ||= [];
    s.unsent = Boolean(s.unsent); s.diff ??= null; s.held ??= null;
  });
}
// A request reads Ask, Work, Finished. Finished is nobody's step: it is where the work stands, and merging from there stays your choice.
function withFinishedStop(l) {
  for (const s of l.stations) if (LINE_STATUS.isEnd(s)) s.label = STATE_TEXT.ready;
  const last = l.stations[l.stations.length - 1];
  // An archived line ends where it did: a merge deleted from it (PE-1144) leaves no stop behind.
  if (l.archived || l.closed || last?.kind === 'merge' || last?.kind === 'deliver') return;
  // A line holding only your own notes and drawings has nothing to finish.
  if (lineState(l) === 'notes' || !l.stations.some(s => s.kind === 'ask' || LINE_STATUS.isWork(s))) return;
  const ready = l.status === 'ready';
  l.stations.push({ id:'finished', index:l.stations.length, kind:l.branch ? 'merge' : 'deliver', label:'Finished', state:ready ? 'wait' : l.landed ? 'done' : 'todo', agent:'', took:l.landedAt || '', when:l.landedAt || '', out:'', wait:false, now:'', why:ready ? 'Not merged' : '', finished:true });
}
// Finished means you have been through it. Until every finished Work is marked Reviewed the line says To review, and it can still be merged or archived.
const nextToReview = LINE_STATUS.nextToReview;
const lineWorking = LINE_STATUS.lineWorking;
const workRunning = LINE_STATUS.workRunning;
const lineReviewing = LINE_STATUS.lineReviewing;
const isReviewPending = LINE_STATUS.isReviewPending;
const toReview = LINE_STATUS.toReview;
const lineReviewed = LINE_STATUS.lineReviewed;
const canMarkReviewed = LINE_STATUS.canMarkReviewed;
const canMarkUnreviewed = LINE_STATUS.canUnreviewLine;
const canTodo = LINE_STATUS.canTodo;
const canMarkTodo = LINE_STATUS.canMarkTodo || LINE_STATUS.canTodo;
const isTodo = LINE_STATUS.isTodo;
// Needs you comes before To review: a Work waiting on you, a question for you, or prototypes to choose from.
const lineNeedsYou = LINE_STATUS.lineNeedsYou;
const toLookAt = LINE_STATUS.toLookAt;
function settleEnd(l) {
  const waiting = toReview(l), todo = isTodo(l), reviewed = lineReviewed(l);
  const lastEnd = [...(l.stations || [])].reverse().find(LINE_STATUS.isEnd) || null;
  for (const s of l.stations) if (LINE_STATUS.isEnd(s)) {
    const active = s === lastEnd && s.state !== 'todo';
    s.toReview = waiting && active;
    s.isTodo = todo && active;
    s.isReviewed = reviewed && active;
  }
}
const shownState = LINE_STATUS.shownState;
// A project opens with its light state (PE-1132): every line by its name and where it stands, and whole the lines that are going, wait
// for you or are still to review. What a page shows besides, it asks for before it is drawn (routeNeeds, main.js), so nothing on it
// changes under the hand while more of it comes (PE-594).
// The standalone rail beside a Canvas still needs only names and marks.
const stateView = id => (S.noViews ? '' : EMBED?.rail ? 'rail' : 'light');
const statePartial = state => (!state.view || (state.view === 'light' && state.full === '*' && ['files', 'tokens'].every(part => state.parts?.includes(part))) ? '' : state.view);
// Whether a project's state lists the folder's files.
const listsFiles = p => !p.partial || Boolean(p.parts?.includes('files'));
// What a page shows besides the light state: lines read whole, and parts (light-state.js PARTS).
const PAGE_PARTS = { files:['files'], canvases:['files'], topics:['files'], vault:['files'], memory:['files'], docs:[], doc:['files'], markup:['files'], stats:['stats'], archive:['archive', 'files'] };
function routeNeeds(route) {
  if (!route) return {};
  if (route.view === 'line') return { lines:[route.line] };
  const owner = route.view === 'doc' || route.view === 'markup' ? /^(?:lines\/([^/]+)\.md$|works\/([^/]+)\/)/.exec(route.doc || '') : null;
  const hosted = typeof HOSTED !== 'undefined' && Boolean(HOSTED);
  // Local servers serve Canvases & Files via /shelf and Statistics via /statistics; fall back to state parts on HOSTED or after 404.
  let parts;
  if (route.view === 'orchestrator' && !hosted) parts = ['stats'];
  else if ((route.view === 'files' || route.view === 'canvases') && !hosted && !S.noShelfApi) parts = [];
  else if (route.view === 'stats' && !hosted && !S.noStatsApi) parts = [];
  else parts = PAGE_PARTS[route.view] || [];
  return { parts, lines:owner ? [owner[1] || owner[2]] : [] };
}
// A line is ready to open only once its full state (including Work fullOut and lineFiles) has been loaded,
// even when Home's light state already sent non-quiet lines without l.light.
function lineNeedsFull(p, id) {
  const l = lineById(p, id);
  if (!l || (typeof isSaving === 'function' && isSaving(l.id))) return false;
  return Boolean(l.light || (p.partial === 'light' && !p.provisional && !p.everyLine && !p.openLines?.includes(l.id)));
}
// What of these a project's state does not hold yet, or null.
function lacks(p, { lines = [], parts = [], all = false } = {}) {
  if (!p?.partial || EMBED?.rail) return null;
  const missing = { lines:p.partial === 'rail' ? lines : lines.filter(id => lineNeedsFull(p, id)), parts:parts.filter(part => !p.parts?.includes(part)), all:all && !p.everyLine };
  return p.partial === 'rail' || missing.lines.length || missing.parts.length || missing.all ? missing : null;
}
// What the pages of each project have asked for this visit: the last 12 lines opened (LRU), while heavy parts ('files', 'stats', 'tokens', etc.)
// are route-scoped from the current route + explicit one-shot needs instead of permanently accumulating across unrelated routes.
const LINES_KEPT = 12, lightWants = new Map();
function keepWants(id, { lines = [], parts = [], all = false } = {}) {
  let had = lightWants.get(id);
  if (!had) lightWants.set(id, had = { lines:[], parts:[], all:false });
  for (const line of lines) if (line) had.lines = [...had.lines.filter(x => x !== line), line].slice(-LINES_KEPT);
  if (all) had.all = true;
  const activeParts = [];
  for (const part of parts) if (part && !activeParts.includes(part)) activeParts.push(part);
  return { lines:had.lines, parts:activeParts, all:had.all };
}
const wantsQuery = wants => [wants.all ? 'full=*' : wants.lines.length ? `full=${wants.lines.map(encodeURIComponent).join(',')}` : '', wants.parts.length ? `parts=${wants.parts.join(',')}` : ''].filter(Boolean);
let stateRequest = 0;
const fullStateAccepted = new Map();
// A completed write supersedes reads started before it, including polls that
// arrive after its optimistic marks have been removed.
function invalidateStateReads(id) {
  fullStateAccepted.set(id, ++stateRequest);
  openedLineCache.delete(id);
}
// The state as the server last sent it, kept as text part by part (PE-595). A poll names it (?base=) and is sent only what changed:
// the lines, files and token records that differ, and any other part that differs. The page still adopts a whole fresh state each time,
// as if all of it had been sent again; before, every poll that found anything changed took all of it, 13 MB on a big folder.
const sentStates = new Map(), SENT_LISTS = { lines:'id', landed:'id', backlog:'id', files:'path', 'tokens.records':'workId', 'tokens.starts':'workId' }, SENT_KEPT = 8;
const TOKEN_LISTS = ['records', 'starts'];
function keepList(kept, name, items) {
  const key = SENT_LISTS[name], keys = items.map(x => x?.[key]);
  kept.lists.set(name, keys.every(k => typeof k === 'string') && new Set(keys).size === keys.length
    ? { keys, items:new Map(items.map((x, i) => [keys[i], JSON.stringify(x)])) } : { text:JSON.stringify(items) });
}
// The token counts are kept without their records and starts, which are lists. Counts sent without them leave the kept lists as they are;
// the server says when one is gone.
function keepPart(kept, part, value) {
  if (part === 'tokens' && value && typeof value === 'object' && !Array.isArray(value)) {
    const rest = { ...value };
    for (const name of TOKEN_LISTS) if (Array.isArray(rest[name])) { keepList(kept, `tokens.${name}`, rest[name]); delete rest[name]; }
    kept.parts.set(part, JSON.stringify(rest)); return;
  }
  if (part === 'tokens') for (const name of TOKEN_LISTS) kept.lists.delete(`tokens.${name}`);
  kept.parts.set(part, JSON.stringify(value ?? null));
}
function keepSent(id, state) {
  const kept = { tag:state.tag, parts:new Map(), lists:new Map() };
  for (const [part, value] of Object.entries(state)) {
    if (part === 'tag') continue;
    if (SENT_LISTS[part] && Array.isArray(value)) keepList(kept, part, value); else keepPart(kept, part, value);
  }
  setSent(id, kept);
  markParsed(kept, state);
}
function setSent(id, kept) {
  // The one before stays a while: an answer to a question asked just before this one was taken still applies to it.
  kept.before = sentStates.get(id) || null;
  if (kept.before?.before) kept.before.before = null;
  sentStates.delete(id); sentStates.set(id, kept);
  for (const other of sentStates.keys()) if (sentStates.size > SENT_KEPT && other !== id) { sentStates.delete(other); lightWants.delete(other); }
}
// What changed, on the state kept for it. Null when it was not sent for that state or leaves something out: the whole state is asked for then.
function sentWith(id, change) {
  const last = sentStates.get(id), had = last?.tag === change.base ? last : last?.before?.tag === change.base ? last.before : null;
  if (!had) return null;
  const kept = { tag:change.tag, parts:new Map(had.parts), lists:new Map(had.lists) };
  kept.parts.set('rev', JSON.stringify(change.rev));
  if (change.shelfRev != null && change.shelfRev !== '') kept.parts.set('shelfRev', JSON.stringify(String(change.shelfRev)));
  // A part the state no longer has (the files of a line no longer open) is sent as null.
  for (const [part, value] of Object.entries(change.set || {})) if (value === null && part === 'lineFiles') kept.parts.delete(part); else keepPart(kept, part, value);
  for (const [name, list] of Object.entries(change.lists || {})) {
    if (!SENT_LISTS[name]) return null;
    if (list.gone) { kept.lists.delete(name); if (!name.includes('.')) kept.parts.delete(name); continue; }
    if (list.all) { keepList(kept, name, list.all); continue; }
    const was = kept.lists.get(name), key = SENT_LISTS[name];
    if (!was?.keys) return null;
    const put = new Map(list.put.map(x => [x[key], JSON.stringify(x)]));
    if (!list.keys && !list.drop && !list.insert) {
      const items = new Map(was.items);
      for (const [key, text] of put) {
        if (!was.items.has(key)) return null;
        items.set(key, text);
      }
      const nextList = { keys:was.keys, items };
      if (DATA_LISTS.includes(name)) previousList.set(nextList, was);
      kept.lists.set(name, nextList);
      continue;
    }
    const items = new Map();
    // The keys now: all of them, or the ones gone and the new ones with where they go (keysChange on the server).
    let keys = list.keys || was.keys;
    if (!list.keys && (list.drop || list.insert)) {
      const gone = new Set(list.drop || []);
      keys = was.keys.filter(k => !gone.has(k));
      for (const [i, k] of list.insert || []) keys.splice(i, 0, k);
    }
    for (const k of keys) { const text = put.get(k) ?? was.items.get(k); if (text === undefined) return null; items.set(k, text); }
    const nextList = { keys, items };
    if (DATA_LISTS.includes(name)) previousList.set(nextList, was);
    kept.lists.set(name, nextList);
  }
  return kept;
}
// The kept state as fresh objects: one JSON.parse of it all, as when it is sent whole. Given the state the page has (`had`), a line
// that did not change and that the page is not still saving something on is given as the page has it, not read again: the lines
// are most of a big project, and reading them all again on every change took longer than the whole state used to.
const LINE_LISTS = ['lines', 'landed', 'backlog'], parsedFrom = new WeakMap();
const DATA_LISTS = ['files', ...TOKEN_LISTS.map(name => `tokens.${name}`)], parsedListItems = new WeakMap(), previousList = new WeakMap();
const listParent = (state, name) => name.startsWith('tokens.') ? state.tokens : state;
const listField = name => name.startsWith('tokens.') ? name.slice('tokens.'.length) : name;
function freezeEntry(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.freeze(value);
  if (Array.isArray(value)) { for (const item of value) freezeEntry(item); }
  else { for (const key of Object.keys(value)) freezeEntry(value[key]); }
  return value;
}
const savingLines = id => new Set([
  ...(typeof SAVING !== 'undefined' ? SAVING.filter(e => e.project === id).map(e => e.lineId) : []),
  ...(typeof STARTING !== 'undefined' ? [...STARTING.values()].filter(e => e.project === id).map(e => e.line) : []),
  ...(typeof lineMarks !== 'undefined' ? [...lineMarks.values()].filter(e => e.project === id).map(e => e.line) : []),
  ...(typeof treeMarks !== 'undefined' ? [...treeMarks.values()].filter(b => b.project === id).flatMap(b => [...b.ops.keys()]) : []),
]);
function markParsed(kept, state) {
  for (const name of [...LINE_LISTS, ...DATA_LISTS]) {
    const parent = listParent(state, name), field = listField(name);
    const list = kept.lists.get(name), items = parent?.[field];
    if (!list || !Array.isArray(items)) continue;
    let stored = items;
    if (DATA_LISTS.includes(name)) {
      previousList.delete(list);
      stored = Object.freeze(items.map(freezeEntry));
      parsedListItems.set(list, stored);
      parent[field] = [...stored];
    }
    if (list.keys) stored.forEach((item, index) => parsedFrom.set(item, list.items.get(list.keys[index])));
  }
}
function sentState(kept, had = null) {
  const listText = list => list.text ?? `[${list.keys.map(k => list.items.get(k)).join(',')}]`, out = [];
  const reuse = had && had.partial !== 'rail' ? new Map([...had.lines, ...had.landed, ...had.backlog].map(l => [l.id, l])) : null;
  for (const [part, text] of kept.parts) {
    const lists = !reuse && part === 'tokens' && text.startsWith('{') ? TOKEN_LISTS.filter(name => kept.lists.has(`tokens.${name}`)).map(name => `"${name}":${listText(kept.lists.get(`tokens.${name}`))}`) : [];
    if (lists.length) out.push(`"tokens":${text === '{}' ? `{${lists.join(',')}}` : `${text.slice(0, -1)},${lists.join(',')}}`}`);
    else out.push(`${JSON.stringify(part)}:${text}`);
  }
  for (const [name, list] of kept.lists) if (!name.startsWith('tokens.') && !(reuse && (name === 'files' || LINE_LISTS.includes(name) && list.keys))) out.push(`${JSON.stringify(name)}:${listText(list)}`);
  const state = JSON.parse(`{${out.join(',')}}`);
  if (!reuse) { markParsed(kept, state); return state; }
  const saving = savingLines(had.id);
  for (const name of LINE_LISTS) {
    const list = kept.lists.get(name);
    if (!list?.keys) continue;
    state[name] = list.keys.map(k => {
      const text = list.items.get(k), old = reuse.get(k);
      if (old && !saving.has(k) && parsedFrom.get(old) === text) return old;
      const line = JSON.parse(text);
      parsedFrom.set(line, text);
      return line;
    });
  }
  for (const name of DATA_LISTS) {
    const list = kept.lists.get(name), parent = listParent(state, name), field = listField(name);
    if (!list || !parent || typeof parent !== 'object' || Array.isArray(parent)) continue;
    const cached = parsedListItems.get(list);
    if (cached) {
      parent[field] = [...cached];
      continue;
    }
    const prior = previousList.get(list);
    previousList.delete(list);
    const previous = prior ? parsedListItems.get(prior) : null;
    let items;
    if (!list.keys) items = JSON.parse(listText(list)).map(freezeEntry);
    else {
      const key = SENT_LISTS[name], oldItems = new Map((Array.isArray(previous) ? previous : []).map(item => [item?.[key], item]));
      items = list.keys.map(key => {
        const text = list.items.get(key), old = oldItems.get(key);
        if (old && parsedFrom.get(old) === text) return old;
        const item = freezeEntry(JSON.parse(text));
        parsedFrom.set(item, text);
        return item;
      });
    }
    const authoritative = Object.freeze([...items]);
    parsedListItems.set(list, authoritative);
    parent[field] = [...authoritative];
  }
  return state;
}
// needs: what this look needs besides the light state (lacks). route: the page it is for; this project's open page unless said otherwise.
// The address of this look, and what of the state it names is already held.
function stateAsk(id, { force = false, view = stateView(id), route = id === S.cur ? S.route : null, needs = null } = {}) {
  const known = S.data[id], light = view === 'light';
  const rn = light ? routeNeeds(route) : null;
  const wants = light ? keepWants(id, {
    lines:[...(rn.lines || []), ...(needs?.lines || [])],
    parts:[...(rn.parts || []), ...(needs?.parts || [])],
    all:Boolean(rn.all || needs?.all),
  }) : null;
  // "Nothing changed" is only asked of a state that holds at least as much as the one wanted.
  const missingRouteLine = Boolean(known && route?.view === 'line' && route.line && !lineById(known, route.line));
  const opened = line => known.everyLine || known.openLines.includes(line) || !lineById(known, line);
  const holds = known && !known.provisional && !force && !missingRouteLine && (light ? known.partial !== 'rail' && !lacks(known, wants) && wants.lines.every(opened) : !known.partial || known.partial === view);
  // penecho.ai's own routes send a whole state as before: only a light one names the state it changes.
  const base = light || (!view && !HOSTED) ? sentStates.get(id)?.tag || '' : null;
  const query = [view ? `for=${view}` : '', holds ? `rev=${encodeURIComponent(known.rev)}` : '', ...(light ? wantsQuery(wants) : []), base !== null ? `base=${encodeURIComponent(base)}` : ''].filter(Boolean).join('&');
  return { view, base, wants, path:`${pathFor(id)}/state${query ? `?${query}` : ''}` };
}
const shelfRevOf = p => (p && S.shelfRev?.[p.id]) || p?.shelfRev || p?.rev || '';
function noteShelfRev(id, nextShelfRev, { notify = true } = {}) {
  const next = nextShelfRev == null || nextShelfRev === '' ? '' : String(nextShelfRev);
  if (!id || !next) return false;
  S.shelfRev ||= {};
  const prev = S.shelfRev[id] || '';
  if (prev === next) return false;
  S.shelfRev[id] = next;
  if (S.data[id]) S.data[id].shelfRev = next;
  if (notify && S.cur === id && !S.newPage && !S.quickStart && !S.shelfPage
    && (S.route?.view === 'files' || S.route?.view === 'canvases')
    && typeof flOnShelfRevChange === 'function') {
    const curP = project(id);
    if (curP) flOnShelfRevChange(curP, next);
  }
  return true;
}
