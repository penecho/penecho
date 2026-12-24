// What the person has read and visited.
// Ask the folders what has been read: when the page opens, every LIST_MS while it is on screen, and when its window comes back.
async function syncReads() {
  if (!readsShared() || Date.now() - readsAt < 1000) return false;
  readsAt = Date.now();
  let got;
  try { got = await api(`/reads?stamp=${encodeURIComponent(readsStamp)}`); } catch { return false; }
  if (!got || got.same) return false;
  readsStamp = got.stamp || '';
  const given = readsGiven();
  let changed = false;
  for (const [pid, kept] of Object.entries(got.projects || {})) {
    if (readsSending[pid]) continue;
    if (!given.includes(pid)) {
      if (Object.keys(projectReads(pid)).length) { sendReads({ id:pid }); continue; }
      giveReads(pid);
    }
    if (adoptReads(pid, kept?.marks)) changed = true;
  }
  if (changed) readsShown();
  return changed;
}
// An example comes with its story already told, so nothing in it is news until it changes on this computer.
function readExample(p) {
  if (Object.keys(lineReads).some(k => k.startsWith(`${p.id}:`))) return;
  const seed = {};
  for (const l of allLines(p)) if (l.readRevision) { lineReads[receiptKey(p, l)] = l.readRevision; seed[l.id] = l.readRevision; }
  keepReads();
  if (Object.keys(seed).length) sendReads(p, null, seed);
}
// Capture only the version deliberately opened. A refresh or an incoming reply does not read it.
function readOpenedLine() {
  const p = project(), l = p && S.route.view === 'line' && lineById(p, S.route.line);
  if (!l || document.hidden || !$('#linePage')) return;
  const key = receiptKey(p, l);
  takeKeptReads();
  if (!l.readRevision && lineReads[key] !== LINE_UNREAD_MARK) return;
  const changed = l.readRevision ? lineReads[key] !== l.readRevision : lineReads[key] === LINE_UNREAD_MARK;
  if (!changed) return;
  if (l.readRevision) lineReads[key] = l.readRevision;
  else delete lineReads[key];
  keepReads();
  sendReads(p, { [l.id]:l.readRevision || null });
  if (typeof renderRail === 'function') renderRail();
}
// Mark one or more Lines read (e.g. after bulk Mark reviewed) so unread dots clear immediately.
function markLinesRead(p, slugs) {
  if (!p || !Array.isArray(slugs) || !slugs.length) return false;
  takeKeptReads();
  const list = Array.isArray(p.landed) && Array.isArray(p.backlog) && typeof allLines === 'function' ? allLines(p) : (p.lines || []);
  const set = {};
  for (const id of slugs) {
    const l = list.find(x => x?.id === id);
    const key = `${p.id}:${id}`;
    if (l?.readRevision) {
      if (lineReads[key] !== l.readRevision) { lineReads[key] = l.readRevision; set[id] = l.readRevision; }
    } else if (lineReads[key] === LINE_UNREAD_MARK) {
      delete lineReads[key];
      set[id] = null;
    }
  }
  const changed = Object.keys(set).length > 0;
  if (changed) { keepReads(); sendReads(p, set); }
  return changed;
}
// Mark one or more Lines unread so their unread indicator shows until opened again.
function markLinesUnread(p, slugs) {
  if (!p || !Array.isArray(slugs) || !slugs.length) return false;
  takeKeptReads();
  const seed = {}, set = {};
  if (p.example && !Object.keys(lineReads).some(k => k.startsWith(`${p.id}:`))) {
    const list = Array.isArray(p.landed) && Array.isArray(p.backlog) && typeof allLines === 'function' ? allLines(p) : (p.lines || []);
    for (const x of list) if (x?.id && x.readRevision) { lineReads[`${p.id}:${x.id}`] = x.readRevision; seed[x.id] = x.readRevision; }
  }
  for (const id of slugs) {
    if (!id) continue;
    const key = `${p.id}:${id}`;
    if (lineReads[key] !== LINE_UNREAD_MARK) { lineReads[key] = LINE_UNREAD_MARK; set[id] = LINE_UNREAD_MARK; }
  }
  const changed = Object.keys(set).length > 0;
  if (changed) { keepReads(); sendReads(p, set, Object.keys(seed).length ? seed : null); }
  return changed;
}
// ---------- Lines kept to hand in the sidebar ----------
// The lines you pinned are kept with each line, in its file. Manual sidebar positions are personal to this browser.
// Pins made before the server kept them are in this browser: they are moved to the lines once, and then forgotten here.
const PIN_KEY = 'penecho-line-pins-v1';
const LINE_VISITS_KEY = 'penecho-line-visits-v1';
const LINE_VISITS_GIVEN_KEY = 'penecho-line-visits-given-v1';
const LINE_VISITS_MAX = 40;
const readLists = key => { try { const v = JSON.parse(localStorage.getItem(key) || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; } };
// Also covers project-order.js, which shares this writer and reloads the same keys on storage events.
const railMetaKey = key => key === RAIL_KEY || key === 'penecho-rail-subs-open-v1' ||
  key === 'penecho-project-order-v1' || key === 'penecho-rail-line-positions-v1';
const writeLists = (key, lists) => {
  if (railMetaKey(key) || key === PIN_KEY) bumpRailMeta();
  try { localStorage.setItem(key, JSON.stringify(lists)); } catch { /* Keep in memory if storage is unavailable. */ }
};
addEventListener('storage', e => { if (!e.key || railMetaKey(e.key) || e.key === READ_KEY || e.key === PIN_KEY) bumpRailMeta(); });
let linePinned = readLists(PIN_KEY);
let lineVisits = readLists(LINE_VISITS_KEY);
const visitsGiven = () => { try { const v = JSON.parse(localStorage.getItem(LINE_VISITS_GIVEN_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const giveVisits = pid => { try { localStorage.setItem(LINE_VISITS_GIVEN_KEY, JSON.stringify([...new Set([...visitsGiven(), pid])])); } catch { /* Handed over again: the server keeps the newer visit. */ } };
function trimProjectVisits(map) {
  if (!map || typeof map !== 'object' || Array.isArray(map)) return {};
  const entries = Object.entries(map)
    .map(([id, rawAt]) => [id, Number(rawAt)])
    .filter(([id, at]) => id && Number.isFinite(at) && at > 0)
    .sort((a, b) => b[1] - a[1]).slice(0, LINE_VISITS_MAX);
  return Object.fromEntries(entries);
}
function mergeVisitMaps(a, b) {
  const out = trimProjectVisits(a);
  if (b && typeof b === 'object' && !Array.isArray(b)) {
    for (const [id, rawAt] of Object.entries(b)) {
      const at = Number(rawAt);
      if (id && Number.isFinite(at) && at > 0) out[id] = Math.max(at, Number(out[id]) || 0);
    }
  }
  return trimProjectVisits(out);
}
function projectLineVisits(p) {
  const pid = typeof p === 'string' ? p : p?.id;
  const mine = pid && lineVisits[pid];
  return mine && typeof mine === 'object' && !Array.isArray(mine) ? { ...mine } : {};
}
function syncLineVisits(p, serverVisits) {
  const pid = typeof p === 'string' ? p : p?.id;
  if (!pid || !serverVisits || typeof serverVisits !== 'object' || Array.isArray(serverVisits)) return false;
  const stored = readLists(LINE_VISITS_KEY);
  const prev = mergeVisitMaps(lineVisits[pid], stored[pid]);
  const merged = { ...prev };
  for (const [id, rawAt] of Object.entries(serverVisits)) {
    const at = Number(rawAt);
    if (!id || !Number.isFinite(at) || at <= 0) continue;
    const localAt = Number(merged[id]) || 0;
    if (at > localAt) merged[id] = at;
  }
  const next = trimProjectVisits(merged);
  const prevKeys = Object.keys(prev), nextKeys = Object.keys(next);
  const changed = prevKeys.length !== nextKeys.length || nextKeys.some(k => prev[k] !== next[k]);
  if (!changed) return false;
  lineVisits = { ...stored, ...lineVisits, [pid]:next };
  writeLists(LINE_VISITS_KEY, lineVisits);
  return true;
}
function sendLineVisit(projectId, lineId, at) {
  const shared = typeof readsShared === 'function' ? readsShared() : (typeof HOSTED === 'undefined' || !HOSTED);
  if (!shared || !projectId || typeof api !== 'function' || typeof pathFor !== 'function') return Promise.resolve(false);
  const firstHandover = !visitsGiven().includes(projectId);
  const localMap = trimProjectVisits(lineVisits[projectId]);
  const numAt = Number(at);
  const body = {
    ...(lineId && Number.isFinite(numAt) && numAt > 0 ? { visits:{ [lineId]:numAt } } : {}),
    ...(firstHandover && Object.keys(localMap).length ? { seed:localMap } : {}),
  };
  if (!body.visits && !body.seed) return Promise.resolve(false);
  try {
    return Promise.resolve(api(`${pathFor(projectId)}/visits`, { method:'POST', body }))
      .then(res => {
        if (firstHandover) giveVisits(projectId);
        if (res?.visits && syncLineVisits(projectId, res.visits)) {
          const cur = typeof project === 'function' ? project() : null;
          if (cur && cur.id === projectId && typeof S !== 'undefined' && S.route?.view === 'home') {
            const recent = typeof $ === 'function' ? $('#hmRecent') : null;
            if (recent && typeof recentLinesHTML === 'function') {
              const html = recentLinesHTML(cur);
              if (recent.dataset?.h !== html) {
                recent.innerHTML = html;
                if (recent.dataset) recent.dataset.h = html;
                if (typeof linesTranslateTree === 'function' && typeof linesIsZh === 'function' && linesIsZh()) linesTranslateTree(recent);
              }
            } else if (typeof refreshDesk === 'function') {
              refreshDesk();
            }
          }
        }
        return true;
      })
      .catch(() => false);
  } catch {
    return Promise.resolve(false);
  }
}
function recordLineVisit(projectId, lineId, at = Date.now()) {
  const numAt = Number(at);
  if (!projectId || !lineId || !Number.isFinite(numAt) || numAt <= 0) return;
  const stored = readLists(LINE_VISITS_KEY);
  const mine = mergeVisitMaps(lineVisits[projectId], stored[projectId]);
  const nextAt = Math.max(numAt, Number(mine[lineId]) || 0);
  mine[lineId] = nextAt;
  lineVisits = { ...stored, ...lineVisits, [projectId]:trimProjectVisits(mine) };
  writeLists(LINE_VISITS_KEY, lineVisits);
  sendLineVisit(projectId, lineId, nextAt);
}
function renameLineVisit(projectId, fromId, toId) {
  if (!projectId || !fromId || !toId || fromId === toId) return;
  const stored = readLists(LINE_VISITS_KEY);
  const mine = mergeVisitMaps(lineVisits[projectId], stored[projectId]);
  if (!(fromId in mine)) return;
  const nextAt = Math.max(mine[fromId], Number(mine[toId]) || 0);
  mine[toId] = nextAt;
  delete mine[fromId];
  lineVisits = { ...stored, ...lineVisits, [projectId]:trimProjectVisits(mine) };
  writeLists(LINE_VISITS_KEY, lineVisits);
  sendLineVisit(projectId, toId, nextAt);
}
function visitAskTime(s) {
  if (!s) return 0;
  if (typeof stepTime === 'function') return stepTime(s);
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:[ T](\d\d):(\d\d))?/.exec(s.when || s.took || '');
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)).getTime() : 0;
}
function recentTaskActivityAt(l) {
  const stations = Array.isArray(l?.stations) ? l.stations : [];
  let ask = null;
  for (let i = stations.length - 1; i >= 0; i--) {
    const s = stations[i];
    if (s && s.kind === 'ask' && !s.unsent && !s.finishedAsk) { ask = s; break; }
  }
  return (ask && (Number(ask.startedAt) || visitAskTime(ask))) || Number(l?.lastActivityAt) || Number(l?.updatedAt) || Number(l?.statusAt) || 0;
}
function recentVisitedLines(p, limit = 20) {
  if (!p || !(limit > 0)) return [];
  const list = typeof allLines === 'function' ? allLines(p) : [...(p.lines || []), ...(p.landed || []), ...(p.backlog || [])];
  const active = list.filter(l => l && !l.archived && !l.closed);
  if (!active.length) return [];
  const visits = projectLineVisits(p);
  const tier1 = [];
  const seen = new Set();
  for (const l of active) {
    const at = Number(visits[l.id]) || 0;
    if (at > 0) {
      tier1.push({ l, at, visited:true });
      seen.add(l.id);
    }
  }
  tier1.sort((a, b) => b.at - a.at);
  if (tier1.length >= limit) return tier1.slice(0, limit);
  const reads = typeof projectReads === 'function' && p.id ? projectReads(p.id) : {};
  const unreadMark = typeof LINE_UNREAD_MARK !== 'undefined' ? LINE_UNREAD_MARK : '__unread__';
  const tier2 = [];
  for (const l of active) {
    if (seen.has(l.id)) continue;
    if (typeof LINE_STATUS !== 'undefined' && LINE_STATUS.orchOwned?.(l)) continue;
    const mark = reads[l.id];
    const isRead = Boolean(mark && mark !== unreadMark);
    tier2.push({ l, at:recentTaskActivityAt(l), read:isRead });
  }
  tier2.sort((a, b) => (a.read !== b.read ? (a.read ? -1 : 1) : b.at - a.at));
  return [...tier1, ...tier2.slice(0, limit - tier1.length).map(({ l, at }) => ({ l, at, visited:false }))];
}
function recordOpenedLine(p = project()) {
  if (S.newPage || S.quickStart || S.shelfPage) return;
  const id = S.route?.view === 'line' ? S.route.line : '';
  const l = p && id && (typeof lineById === 'function' ? lineById(p, id) : allLines(p).find(x => x.id === id));
  if (!l) return;
  recordLineVisit(p.id, l.id);
}
// Which projects the sidebar has open, as you chose. A project you never chose for is open when it is the one on screen or one of the three opened last.
const RAIL_KEY = 'penecho-rail-open-v1';
let railChoice = readLists(RAIL_KEY);
const linePins = p => [...(p.lines || []), ...(p.backlog || [])].filter(l => l.pinned).map(l => l.id).concat(linePinned[p.id] || []);
const isPinned = (p, l) => linePins(p).includes(l.id);
const forgetPin = (p, id) => {
  linePinned = readLists(PIN_KEY);
  const left = (linePinned[p.id] || []).filter(x => x !== id);
  if (left.length) linePinned[p.id] = left; else delete linePinned[p.id];
  writeLists(PIN_KEY, linePinned);
};
async function pinLine(p, l, on) {
  await api(`${pathFor(p.id)}/topics/${encodeURIComponent(l.slug)}/pin`, { method:'POST', body:{ pinned:on } });
  l.pinned = on;
  forgetPin(p, l.id);
  await loadState(p.id, { force:true, view:S.cur !== p.id ? 'rail' : undefined }).catch(() => {});
}
// Once for each project: what this browser pinned goes to the lines themselves. A pin whose line is gone is dropped; one the server refuses stays here.
const pinsMoving = new Set();
function movePins(p) {
  const mine = linePinned[p.id] || [];
  if (!mine.length || HOSTED || pinsMoving.has(p.id)) return;
  pinsMoving.add(p.id);
  (async () => {
    for (const id of mine) {
      const l = [...p.lines, ...p.backlog].find(l => l.id === id);
      if (!l) { if (!p.landed.some(x => x.id === id)) forgetPin(p, id); continue; }
      try { if (!l.pinned) await api(`${pathFor(p.id)}/topics/${encodeURIComponent(l.slug)}/pin`, { method:'POST', body:{ pinned:true } }); l.pinned = true; forgetPin(p, id); }
      catch { break; }
    }
  })().finally(() => pinsMoving.delete(p.id));
}
// A pin made in another window, or beside a Canvas, shows here too.
addEventListener('storage', e => {
  if (e.key !== PIN_KEY && e.key !== RAIL_KEY) return;
  linePinned = readLists(PIN_KEY); railChoice = readLists(RAIL_KEY);
  if (typeof renderRail === 'function') renderRail();
});
// Pressing Reply settles that one hint on this browser. A new question from the same line shows again.
const REPLY_KEY = 'penecho-line-replies-v1';
let lineReplies = {};
try { lineReplies = JSON.parse(localStorage.getItem(REPLY_KEY) || '{}') || {}; } catch { /* Private browsing still works for this visit. */ }
const repliedTo = (p, l, words) => lineReplies[receiptKey(p, l)] === words;
function rememberReply(p, l, words) {
  try { lineReplies = { ...lineReplies, ...JSON.parse(localStorage.getItem(REPLY_KEY) || '{}') }; } catch { /* Keep this visit's replies. */ }
  lineReplies[receiptKey(p, l)] = words;
  bumpRailMeta();
  try { localStorage.setItem(REPLY_KEY, JSON.stringify(lineReplies)); } catch { /* Keep in memory if storage is unavailable. */ }
}
// Closing a deletion warning hides that message on this browser.
const NEED_HIDE_KEY = 'penecho-need-hidden-v1';
let needHidden = {};
try { needHidden = JSON.parse(localStorage.getItem(NEED_HIDE_KEY) || '{}') || {}; } catch { /* Private browsing still works for this visit. */ }
const needMark = item => [item.kind, item.step || '', item.words || ''].join('\n');
const needIsHidden = (key, mark) => (needHidden[key] || []).includes(mark);
function setNeedHidden(key, marks) {
  try { needHidden = { ...needHidden, ...JSON.parse(localStorage.getItem(NEED_HIDE_KEY) || '{}') }; } catch { /* Keep this visit's choices. */ }
  if (marks.length) needHidden[key] = marks; else delete needHidden[key];
  try { localStorage.setItem(NEED_HIDE_KEY, JSON.stringify(needHidden)); } catch { /* Keep in memory if storage is unavailable. */ }
}
// `still` is every mark that place could show now, so a message that has gone is not remembered for ever.
const hideNeedMark = (key, mark, still) => setNeedHidden(key, [...new Set([...(needHidden[key] || []).filter(m => still.includes(m)), mark])]);
// A window coming back asks the folders what was read meanwhile in another one.
addEventListener('visibilitychange', () => { if (!document.hidden) syncReads(); });   // Fired at the document, it bubbles to the window.
addEventListener('focus', () => syncReads());
addEventListener('storage', e => {
  if (e.key !== READ_KEY && e.key !== REPLY_KEY && e.key !== NEED_HIDE_KEY && e.key !== LINE_VISITS_KEY) return;
  try {
    const value = JSON.parse(e.newValue || '{}') || {};
    if (e.key === READ_KEY) lineReads = value;
    else if (e.key === REPLY_KEY) lineReplies = value;
    else if (e.key === LINE_VISITS_KEY) lineVisits = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    else needHidden = value;
  } catch { return; }
  if (e.key === READ_KEY && typeof renderRail === 'function') renderRail();
  if (project() && S.route.view === 'home') refreshAfterChange();
});
