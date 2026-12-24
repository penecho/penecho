// Small changes while an agent works.
globalThis.linesAddPhrases?.({
  'Looking through files':'正在查看文件', 'Searching code':'正在搜索代码', 'Running tests':'正在运行测试', 'Checking build':'正在检查构建', 'Checking page in browser':'正在浏览器中检查页面',
  'Running a command':'正在运行命令', 'Saving result':'正在保存结果', 'Not in Git':'不在 Git 中', 'Reading files':'正在读取文件', 'Editing files':'正在修改文件',
}, [
  [/^Reading ([\w@.+-]+\.\w+)$/, '正在读取 $1'], [/^Writing ([\w@.+-]+\.\w+)$/, '正在编写 $1'], [/^Editing ([\w@.+-]+\.\w+)$/, '正在修改 $1'], [/^Running ([\w.:@+-]+)$/, '正在运行 $1'], [/^Checking git ([\w-]+)$/, '正在检查 git $1'],
  [/^Only if (?:the )?(.+) finds (P0 or P1|P0)$/, (_, name, sev) => `仅当${name === 'review' ? '复核' : (typeof linesT === 'function' && linesT(name.replace(/^“|”$/g, ''))) || name}发现 ${sev === 'P0' ? 'P0' : 'P0 或 P1'}`],
]);
// Merge a lightweight /telemetry snapshot into live Line/station fields in-place without mutating frozen files/tokens or calling adoptState.
function applyTelemetry(id, snap) {
  const p = S.data[id];
  if (!p || !snap || typeof snap !== 'object') return { changed:false, lifecycleChanged:false, slugs:[] };
  S.telemetry ||= {};
  if (snap.shelfRev != null && snap.shelfRev !== '') {
    noteShelfRev(id, snap.shelfRev, { notify:true });
  }
  if (snap.same) {
    S.telemetry[id] = S.telemetry[id] ? { ...S.telemetry[id], ...snap } : snap;
    return { changed:false, lifecycleChanged:false, slugs:[] };
  }
  const prev = S.telemetry[id] || null;
  S.telemetry[id] = snap;
  const all = allLines(p);
  const bySlug = new Map();
  for (const l of all) {
    if (l.slug) bySlug.set(l.slug, l);
    if (l.id) bySlug.set(l.id, l);
  }
  const runs = Array.isArray(snap.runs) ? snap.runs : [];
  const prevRuns = Array.isArray(prev?.runs) ? prev.runs : [];
  const prevStopping = new Map();
  for (const r of prevRuns) if (r?.slug) prevStopping.set(`${r.slug}:${r.stepId || ''}`, Boolean(r.stopping));

  let changed = false, lifecycleChanged = false;
  const touched = new Set(), activeSlugs = new Set();

  for (const run of runs) {
    if (!run || !run.slug) continue;
    activeSlugs.add(run.slug);
    const l = bySlug.get(run.slug);
    if (!l) { lifecycleChanged = true; continue; }
    if (!l.running) lifecycleChanged = true;
    const st = run.stepId ? l.stations?.find(s => s.id === run.stepId) : l.stations?.find(s => s.state === 'active');
    if (run.stepId) {
      const okState = run.asking ? (st?.state === 'wait' || st?.state === 'active') : st?.state === 'active';
      if (!st || !okState) lifecycleChanged = true;
    }
    const stateAsking = Boolean(st?.asking || st?.asked || l.asking || l.runAsking);
    if (Boolean(run.asking) !== stateAsking) lifecycleChanged = true;
    const runKey = `${run.slug}:${run.stepId || ''}`;
    const wasStopping = prevStopping.has(runKey) ? prevStopping.get(runKey) : Boolean(l.runStopping);
    if (Boolean(run.stopping) !== wasStopping) lifecycleChanged = true;

    let lineChanged = false;
    if (typeof run.now === 'string') {
      if (l.runNow !== run.now) { l.runNow = run.now; lineChanged = true; }
      if (st && st.state === 'active' && st.now !== run.now) { st.now = run.now; lineChanged = true; }
      if (st && st.state === 'active' && (st.saying || '') !== (run.saying || '')) { st.saying = run.saying || ''; lineChanged = true; }
    }
    if (typeof run.activitySeq === 'number' && Number.isFinite(run.activitySeq) && run.activitySeq !== l.activitySeq) {
      l.activitySeq = run.activitySeq;
      lineChanged = true;
    }
    if (typeof run.heardAt === 'number' && Number.isFinite(run.heardAt) && run.heardAt !== l.heardAt) {
      l.heardAt = run.heardAt;
      lineChanged = true;
    }
    if (typeof run.started === 'number' && run.started > 0) {
      if (!l.runStarted) {
        l.runStarted = run.started;
        lineChanged = true;
      }
      if (st && st.state === 'active' && !st.startedAt) {
        st.startedAt = run.started;
        lineChanged = true;
      }
    }
    if (Boolean(run.stopping) !== Boolean(l.runStopping)) l.runStopping = Boolean(run.stopping);
    if (lineChanged) { changed = true; touched.add(run.slug); if (typeof ROW_FACTS !== 'undefined') ROW_FACTS.delete(l); }
  }

  // PE-988: any Line that state considers running, which is absent from snap.runs, has stopped or finished.
  if (Array.isArray(snap.runs)) {
    for (const l of all) {
      const slug = l.slug || l.id;
      if (l.running && !activeSlugs.has(slug) && !activeSlugs.has(l.id)) lifecycleChanged = true;
    }
  }

  // PE-988: detect Orchestrator background review start/stop transitions.
  if (snap.reviews && typeof snap.reviews === 'object') {
    for (const [slug, revMap] of Object.entries(snap.reviews)) {
      const hasRev = revMap && typeof revMap === 'object' && Object.keys(revMap).length > 0;
      if (!hasRev) continue;
      const l = bySlug.get(slug);
      if (!l || !l.stations?.some(s => s.reviewing)) lifecycleChanged = true;
    }
    for (const l of all) {
      if (!l.stations?.some(s => s.reviewing)) continue;
      const revMap = snap.reviews[l.slug] || snap.reviews[l.id];
      if (!revMap || !Object.keys(revMap).length) lifecycleChanged = true;
    }
  }

  if (changed) bumpRailMeta();
  return { changed, lifecycleChanged, slugs:[...touched] };
}
// What a Work is doing, in the page's language. What its agent said stays in the agent's own words.
const nowWords = s => (typeof linesT === 'function' ? linesT(stopWords(s)) : stopWords(s));
// Lines, or parts of the state, a page is about to show: asked for once, however many places ask, and true once they are here.
const reading = new Map(), openingLine = new Map(), openedLineCache = new Map(), openedLineAccepted = new Map();
function replaceLineInLists(p, line) {
  if (!p || !line?.id) return false;
  for (const name of LINE_LISTS) {
    const list = p[name];
    if (!Array.isArray(list)) continue;
    const idx = list.findIndex(x => x && (x.id === line.id || x.slug === line.slug));
    if (idx >= 0) {
      const next = list.slice();
      next[idx] = line;
      p[name] = next;
      return true;
    }
  }
  return false;
}
function upsertLineInLists(p, line) {
  if (replaceLineInLists(p, line)) return true;
  if (!p || !line?.id) return false;
  const listName = line.archived ? 'landed' : line.queued ? 'backlog' : 'lines';
  p[listName] = [line, ...(Array.isArray(p[listName]) ? p[listName] : [])];
  return true;
}
function mergeFilesIntoProject(p, incoming) {
  if (!p || !Array.isArray(incoming) || !incoming.length || listsFiles(p)) return false;
  const byPath = new Map((p.files || []).map(f => [f.path, f]));
  let added = false;
  for (const f of incoming) {
    if (!f?.path) continue;
    const prev = byPath.get(f.path);
    if (!prev || (prev.size === 0 && f.size > 0) || prev.mtime !== f.mtime) {
      byPath.set(f.path, f);
      added = true;
    }
  }
  if (added) p.files = [...byPath.values()];
  return added;
}
function applyOpenedLine(pid, data, { request = null, startRev = '' } = {}) {
  const cur = S.data[pid], raw = data?.line;
  if (!cur || !raw?.id) return false;
  if (request != null && request < (fullStateAccepted.get(pid) || 0)) return false;
  if (startRev && data.rev && cur.rev && cur.rev !== startRev && data.rev === startRev) return false;
  const lineKey = `${pid}\0${raw.id}`;
  if (request != null) {
    if (request < (openedLineAccepted.get(lineKey) || 0)) return false;
    openedLineAccepted.set(lineKey, request);
  }
  const line = { ...raw };
  fillLight(line);
  if (cur.projectTopics !== false && Array.isArray(cur.knowledge)) {
    line.knowledgeTopic = cur.knowledge.find(t => Array.isArray(t.lines) && t.lines.includes(line.slug)) || null;
  }
  withFinishedStop(line);
  settleEnd(line);
  const rev = data.rev || cur.rev || '';
  const lineFiles = Array.isArray(data.lineFiles) ? data.lineFiles : [];
  let cache = openedLineCache.get(pid);
  if (!cache) openedLineCache.set(pid, cache = new Map());
  cache.delete(line.id);
  cache.set(line.id, { id:line.id, rev, line, lineFiles });
  while (cache.size > LINES_KEPT) cache.delete(cache.keys().next().value);
  keepWants(pid, { lines:[line.id] });
  if (typeof settleSavedLine === 'function') settleSavedLine(cur, line);
  const blockedBySave = savingLines(pid).has(line.id);
  if (!blockedBySave) upsertLineInLists(cur, line);
  if (!Array.isArray(cur.openLines)) cur.openLines = [];
  if (!cur.openLines.includes(line.id)) cur.openLines = [...cur.openLines, line.id];
  mergeFilesIntoProject(cur, lineFiles);
  if (typeof seedLineLifecycle === 'function' && 'lifecycle' in data) seedLineLifecycle(cur, line, data.lifecycle, rev);
  return !blockedBySave;
}
async function openLineFast(p, id, { fast = false, fresh = false } = {}) {
  const key = `${p.id}\0${id}`, known = !fresh ? openingLine.get(key) : null;
  if (known) return known;
  const request = ++stateRequest, startRev = p.rev || '';
  const url = `${pathFor(p.id)}/lines/${encodeURIComponent(id)}/open${fast ? '?fast=1' : ''}`;
  const run = api(url)
    .then(data => applyOpenedLine(p.id, data, { request, startRev }))
    .finally(() => { if (openingLine.get(key) === run) openingLine.delete(key); });
  openingLine.set(key, run);
  return run;
}
function readNeeds(p, needs) {
  const missing = lacks(p, needs);
  if (!missing) return Promise.resolve(true);
  const key = JSON.stringify([p.id, missing]), known = reading.get(key);
  if (known) return known;
  const canFastOpen = !(typeof HOSTED !== 'undefined' && HOSTED) && !S.noLineOpenApi && !S.noViews
    && p.partial === 'light' && !p.provisional && !p.everyLine
    && missing.lines.length === 1 && !missing.parts.length && !missing.all;
  const run = canFastOpen
    ? openLineFast(p, missing.lines[0]).then(applied => {
        if (!applied && S.data[p.id] && lacks(S.data[p.id], needs)) {
          return openLineFast(S.data[p.id], missing.lines[0]).then(() => !lacks(S.data[p.id], needs));
        }
        return !lacks(S.data[p.id], needs);
      }, error => {
        if ((error.status === 404 && error.code !== 'NOT_FOUND') || error.status === 405 || error.status === 400) S.noLineOpenApi = true;
        return loadState(p.id, { needs:missing }).then(() => !lacks(S.data[p.id], needs));
      })
    : loadState(p.id, { needs:missing }).then(() => !lacks(S.data[p.id], needs));
  const asked = run.finally(() => reading.delete(key));
  reading.set(key, asked);
  return asked;
}
const readLines = (p, lines) => readNeeds(p, { lines });
// A newly created task may already appear in the sidebar (from /projects or an optimistic save) before S.data[pid] holds it.
// Resolve it directly from the server (or wait for its in-flight save) instead of falling back to Home.
const resolvingLines = new Map(), missingLinesChecked = new Map();
function forgetMissingLine(pid, id) {
  if (!pid) return;
  if (id) missingLinesChecked.delete(`${pid}\0${id}`);
  else for (const k of [...missingLinesChecked.keys()]) if (k.startsWith(`${pid}\0`)) missingLinesChecked.delete(k);
}
function markMissingLineChecked(p, id) {
  if (!p?.id || !id) return;
  const key = `${p.id}\0${id}`;
  missingLinesChecked.set(key, { rev:p.rev || '', at:Date.now() });
  if (missingLinesChecked.size > 200) missingLinesChecked.delete(missingLinesChecked.keys().next().value);
}
function hasPendingSavingLine(pid, id) {
  return Boolean(typeof SAVING !== 'undefined' && Array.isArray(SAVING)
    && SAVING.some(e => e.project === pid && !e.saved && e.lineId === id));
}
function canResolveMissingLine(p, id) {
  if (!p?.id || !id) return false;
  if (lineById(p, id)) return false;
  if (typeof isSaving === 'function' && isSaving(id)) return hasPendingSavingLine(p.id, id);
  const key = `${p.id}\0${id}`;
  if (resolvingLines.has(key)) return true;
  const checked = missingLinesChecked.get(key);
  if (checked && checked.rev === (p.rev || '')) return false;
  return true;
}
