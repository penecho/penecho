// Everything the pages read and change: local projects (plain folders, fs.js) and Cloud projects (penecho.ai, cloud.js).
// A project is known by its ref: local:<folder>, icloud:<folder>, cloud:<key>. Mac projects are Cloud projects kept in
// step with a Mac (not cloudMade); their Asks run on that Mac.
import { fs } from '../shared/fs.js';
import { native, isNative } from '../shared/native.js';
import { cloudFetch, cloudJson, signedIn, currentAccount, refreshAccount, cloudBase } from '../shared/cloud.js';
import { safeName, slugify } from './util.js';
import { listLocalLines, readLocalLine, appendLocalStation, renameLocalLine, archiveLocalLine, findLocalLineForCanvas } from '../shared/local-lines.js';

export const LOCAL_ROOTS = ['local', 'icloud'];
const CANVAS = /\.penecho\.json$/i;
const PREFS = 'penecho.ipad.prefs';

// ---------- preferences kept on this iPad ----------
export const prefs = (() => {
  let value = {};
  try { value = JSON.parse(localStorage.getItem(PREFS) || '{}'); } catch { value = {}; }
  return {
    get: (k, d) => (k in value ? value[k] : d),
    set(k, v) { value[k] = v; try { localStorage.setItem(PREFS, JSON.stringify(value)); } catch { /* Kept for this visit. */ } },
  };
})();

// ---------- the list of projects ----------
export const store = { projects:[], loadedAt:0, cloudError:'', computers:[], states:new Map(), loading:null };

export const refKind = ref => String(ref || '').split(':')[0];
export const refName = ref => String(ref || '').slice(refKind(ref).length + 1);
export const isLocal = ref => LOCAL_ROOTS.includes(refKind(ref));
export const projectByRef = ref => store.projects.find(p => p.ref === ref) || null;

async function localProjects(root) {
  if (!fs.available(root)) return [];
  let entries = [];
  try { entries = await fs.list(root, ''); } catch { return []; }
  const out = [];
  for (const e of entries.filter(x => x.dir && !x.name.startsWith('.'))) {
    const meta = await fs.readJson(root, `${e.name}/.penecho/project.json`, null);
    if (!meta) continue;
    out.push({ ref:`${root}:${e.name}`, kind:root === 'icloud' ? 'icloud' : 'local', group:'ipad', root, folder:e.name, name:meta.name || e.name,
      updatedAt:Math.max(e.mtime || 0, meta.updatedAt || 0), createdAt:meta.createdAt || 0, keptIn:meta.keptIn || null, color:meta.color || '' });
  }
  return out;
}

function cloudProject(c) {
  const mac = !c.cloudMade && !c.system;
  return { ref:`cloud:${c.key}`, kind:mac ? 'mac' : 'cloud', group:mac ? 'mac' : 'cloud', key:c.key, name:c.system === 'my-canvases' ? 'My Canvases' : c.name,
    system:c.system || '', updatedAt:c.updatedAt || 0, rail:c.rail || [], archived:Boolean(c.archived), sizeBytes:c.sizeBytes || 0, maxBytes:c.maxBytes || 0,
    share:c.share || null, computerSyncedAt:c.computerSyncedAt || 0, lines:c.lines ?? null, example:c.example || '' };
}

export async function loadProjects({ force = false } = {}) {
  if (store.loading && !force) return store.loading;
  store.loading = (async () => {
    const [local, icloud] = await Promise.all(LOCAL_ROOTS.map(localProjects));
    let cloud = [];
    store.cloudError = '';
    if (await signedIn()) {
      try {
        const said = await cloudJson('/api/v1/line-projects');
        cloud = (said.projects || []).filter(c => !c.archived).map(cloudProject);
      } catch (error) {
        store.cloudError = error.message;
        cloud = store.projects.filter(p => !isLocal(p.ref));   // what it had: offline keeps the list
      }
    }
    const byTime = (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0);
    store.projects = [...local.sort(byTime), ...icloud.sort(byTime), ...cloud.sort(byTime)];
    store.loadedAt = Date.now();
    // The Share extension offers these as places to send things.
    if (isNative) native.shareProjects({ projects:store.projects.map(p => ({ ref:p.ref, name:p.name, kind:p.group })) }).catch(() => {});
    return store.projects;
  })().finally(() => { store.loading = null; });
  return store.loading;
}

export async function loadComputers() {
  if (!(await signedIn())) return [];
  try { store.computers = (await cloudJson('/api/v1/computers')).computers || []; } catch { /* Keeps the last list. */ }
  return store.computers;
}

// ---------- one project: lines, canvases, docs, files, memory ----------
// The shape every page reads, whatever the project's kind:
// { ref, kind, name, lines:[line], canvases:[{path,name,mtime,size}], docs:[…], files:[…], memory:{ path, exists }, raw }
export async function loadProject(ref, { force = false } = {}) {
  const kept = store.states.get(ref);
  if (kept && !force && Date.now() - kept.at < 4000) return kept.value;
  const p = projectByRef(ref) || (await loadProjects(), projectByRef(ref));
  if (!p) throw Object.assign(new Error('This project is no longer here.'), { code:'gone' });
  const value = isLocal(ref) ? await localState(p) : await cloudState(p);
  store.states.set(ref, { at:Date.now(), value });
  return value;
}
export function cachedProject(ref) { return store.states.get(ref)?.value || null; }
export function forgetProject(ref) { store.states.delete(ref); }

function sortFiles(list) { return list.sort((a, b) => (b.mtime || 0) - (a.mtime || 0)); }

async function localState(p) {
  const all = await fs.walk(p.root, p.folder, { skip:name => name.startsWith('.') });
  const rel = f => f.path.slice(p.folder.length + 1);
  const files = all.map(f => ({ ...f, path:rel(f) }));
  const lines = (await listLocalLines(p.root, p.folder)).map(localLineView);
  return {
    ref:p.ref, kind:p.kind, name:p.name, project:p, lines,
    canvases:sortFiles(files.filter(f => CANVAS.test(f.path)).map(f => ({ ...f, name:canvasName(f.path) }))),
    docs:sortFiles(files.filter(f => DOC.test(f.path)).map(f => ({ ...f, name:docName(f.path), html:/\.html?$/i.test(f.path) }))),
    files:sortFiles(files.filter(f => f.path.startsWith('files/') && !CANVAS.test(f.path) && !/\.penecho\.png$/i.test(f.path))),
    memory:{ path:'MEMORY.md', exists:files.some(f => f.path === 'MEMORY.md') },
  };
}

// Docs and pages: Markdown notes in docs/ (and docs/notes/), HTML pages in docs/ or files/pages/.
const DOC = /^(docs\/(notes\/)?[^/]+\.(md|html?)|files\/pages\/[^/]+\.html?)$/i;
export const canvasName = path => path.split('/').pop().replace(CANVAS, '').replace(/[-_]+/g, ' ').replace(/^\w/, c => c.toUpperCase()) || 'Canvas';
export const docName = path => path.split('/').pop().replace(/\.(md|html?)$/i, '').replace(/[-_]+/g, ' ').replace(/^\w/, c => c.toUpperCase());

async function cloudState(p) {
  const state = await cloudJson(`/api/v1/line-projects/${encodeURIComponent(p.key)}/state`);
  const files = (state.files || []).map(f => ({ path:f.path, size:f.size || 0, mtime:f.mtime || 0, name:f.path.split('/').pop() }));
  const lines = (state.lines || []).filter(l => l && Array.isArray(l.stations) && !l.archived && !l.closed).map(lineView);
  return {
    ref:p.ref, kind:p.kind, name:state.project?.name || p.name, project:p, raw:state, lines,
    archivedCount:(state.landed || []).length,
    canvases:sortFiles(files.filter(f => CANVAS.test(f.path)).map(f => ({ ...f, name:canvasName(f.path) }))),
    docs:sortFiles(files.filter(f => DOC.test(f.path)).map(f => ({ ...f, name:docName(f.path), html:/\.html?$/i.test(f.path) }))),
    files:sortFiles(files.filter(f => f.path.startsWith('files/') && !CANVAS.test(f.path) && !/\.png$/.test(f.path) || /^files\/.*\.(png|jpe?g|webp|gif|pdf)$/i.test(f.path) && !(state.pictures || []).some(x => x.path === f.path && x.source))),
    memory:{ path:'MEMORY.md', exists:files.some(f => f.path === 'MEMORY.md') },
    readOnly:Boolean(state.readOnly),
  };
}

// A line as the pages show it.
export function lineView(l) {
  const works = l.stations.filter(s => s.kind === 'work');
  const last = works[works.length - 1] || null;
  const questions = (l.questions || []).length;
  const toReview = works.some(w => w.state === 'done' && !w.reviewed) && !l.running;
  const state = l.running ? 'run' : questions || l.waitingForReply || l.asking ? 'wait' : toReview ? 'review' : l.status === 'stopped' ? 'stopped' : 'done';
  return { id:l.id || l.slug, slug:l.slug || l.id, title:l.title || 'Untitled line', code:l.code || '', state, running:Boolean(l.running), questions,
    updatedAt:l.lastActivityAt || l.updatedAt || l.statusAt || 0, createdAt:l.createdAt || 0, pinned:Boolean(l.pinned), readRevision:l.readRevision || '',
    agent:l.runAgent || last?.agent || l.agent || '', lastText:(last?.text || l.ask?.text || ''), works:works.length, raw:l };
}

// A local Line (shared/local-lines.js) in the same shape: written by the person, so never "working" or unread.
export function localLineView(l) {
  const at = Date.parse(l.updatedAt) || 0;
  return { id:l.slug, slug:l.slug, title:l.title || 'Untitled line', code:'', state:'done', running:false, questions:0, local:true,
    updatedAt:at, createdAt:Date.parse(l.createdAt) || at, pinned:false, readRevision:'', agent:'', lastText:l.lastText || '',
    works:0, notes:l.notes || 0, count:l.count || 0, canvas:l.canvas || '', raw:null };
}

// The lines a project shows before its state is read (Home's rail summary from the project list).
export function railView(p) {
  return (p.rail || []).map(r => ({ id:r.id, slug:r.id, title:r.title || 'Untitled line', code:'', updatedAt:r.at || 0, questions:r.questions || 0,
    state:r.shown === 'working' ? 'run' : r.shown === 'wait' || r.questions ? 'wait' : r.shown === 'review' ? 'review' : r.shown === 'error' ? 'stopped' : 'done',
    running:r.shown === 'working', pinned:Boolean(r.pinned), lastText:'', raw:null }));
}

// ---------- unread (violet dot) ----------
const SEEN = 'penecho.ipad.seen';
let seen = {};
try { seen = JSON.parse(localStorage.getItem(SEEN) || '{}'); } catch { seen = {}; }
const saveSeen = () => { try { localStorage.setItem(SEEN, JSON.stringify(seen)); } catch { /* This visit. */ } };
export function isUnread(ref, line) {
  if (line.local) return false;
  const known = seen[ref];
  if (!known) return false;                       // a project seen for the first time starts read
  const at = known[line.id];
  return line.updatedAt > (at ?? known.__base ?? 0) + 1000 && !line.running;
}
export function markProjectSeen(ref, lines) {
  if (!seen[ref]) { seen[ref] = { __base:Math.max(0, ...lines.map(l => l.updatedAt || 0)) }; saveSeen(); }
}
export function markLineRead(ref, line) {
  (seen[ref] ||= { __base:0 })[line.id] = Math.max(Date.now(), line.updatedAt || 0);
  saveSeen();
}

// ---------- a line's full record (Cloud and Mac projects) ----------
export async function lineDetail(ref, slug, { force = false } = {}) {
  if (isLocal(ref)) {
    const p = projectByRef(ref);
    const full = p ? await readLocalLine(p.root, p.folder, slug) : null;
    if (!full) return { state:null, line:null };
    const view = localLineView({ ...full, count:full.stations.length, lastText:full.stations[full.stations.length - 1]?.text || '' });
    const stations = full.stations.map(s => ({ ...s, state:s.kind === 'work' ? 'done' : undefined, reviewed:true, startedAt:Date.parse(s.at) || 0,
      endedAt:s.kind === 'work' ? Date.parse(s.at) || 0 : 0, agent:s.kind === 'work' ? s.agent : 'you', out:s.text }));
    return { state:null, line:{ ...view, archived:Boolean(full.archived), raw:{ stations, canvas:full.canvas, local:true } } };
  }
  const state = await loadProject(ref, { force });
  const line = state.lines.find(l => l.id === slug || l.slug === slug)
    || (state.raw?.landed || []).filter(l => Array.isArray(l?.stations)).map(lineView).find(l => l.id === slug);
  return { state, line };
}

// The text of a Work's result, from its works/…/work-N.md file (between the result marks), else the summary in the state.
const resultCache = new Map();
export async function workResult(ref, station) {
  const path = station.detail;
  if (!path || isLocal(ref)) return station.out || station.text || '';
  const key = `${ref}|${path}|${station.endedAt || station.state}`;
  if (resultCache.has(key)) return resultCache.get(key);
  let text = station.out || station.text || '';
  try {
    const file = await readProjectFile(ref, path);
    const m = /<!-- result[^>]*-->([\s\S]*?)<!-- \/result -->/.exec(file);
    if (m) text = m[1].trim();
  } catch { /* The summary is enough. */ }
  resultCache.set(key, text);
  return text;
}

// ---------- files of any project ----------
export async function readProjectFile(ref, path) {
  const p = projectByRef(ref);
  if (isLocal(ref)) return fs.read(p.root, `${p.folder}/${path}`);
  const r = await cloudFetch(`/api/v1/line-projects/${encodeURIComponent(p.key)}/file?path=${encodeURIComponent(path)}`, { headers:{ accept:'*/*' } });
  if (!r.ok) throw new Error(r.status === 404 ? 'That file is no longer in the project.' : `Could not read ${path}.`);
  return r.text();
}
export async function projectFileUrl(ref, path) {
  const p = projectByRef(ref);
  if (isLocal(ref)) return fs.url(p.root, `${p.folder}/${path}`);
  const r = await cloudFetch(`/api/v1/line-projects/${encodeURIComponent(p.key)}/file?path=${encodeURIComponent(path)}`, { headers:{ accept:'*/*' } });
  if (!r.ok) throw new Error(`Could not open ${path}.`);
  return URL.createObjectURL(await r.blob());
}
export async function writeProjectText(ref, path, text) {
  const p = projectByRef(ref);
  if (isLocal(ref)) { await fs.write(p.root, `${p.folder}/${path}`, text); await touch(p); forgetProject(ref); return; }
  await cloudJson(`/api/v1/line-projects/${encodeURIComponent(p.key)}/doc`, { method:'PUT', body:{ path, md:text, text } });
  forgetProject(ref);
}
async function touch(p) {
  const meta = await fs.readJson(p.root, `${p.folder}/.penecho/project.json`, {});
  await fs.writeJson(p.root, `${p.folder}/.penecho/project.json`, { ...meta, updatedAt:Date.now() });
}

// ---------- local projects: make, rename, delete, add files and canvases ----------
const MEMORY_START = '# Memory\n\nWhat this project should always remember. PenEcho reads it before every Ask.\n';

export async function createLocalProject(name, root = 'local') {
  const clean = safeName(name, 'New project');
  let folder = clean, n = 2;
  while (await fs.exists(root, folder)) folder = `${clean} ${n++}`;
  const now = Date.now();
  await fs.writeJson(root, `${folder}/.penecho/project.json`, { name:folder === clean ? clean : folder, createdAt:now, updatedAt:now, kind:'ipad', format:1 });
  await fs.write(root, `${folder}/MEMORY.md`, MEMORY_START);
  await fs.mkdir(root, `${folder}/docs`);
  await fs.mkdir(root, `${folder}/files`);
  await fs.mkdir(root, `${folder}/lines`);
  await loadProjects({ force:true });
  return `${root}:${folder}`;
}

export async function renameProject(ref, name) {
  const p = projectByRef(ref), clean = safeName(name, p.name);
  if (isLocal(ref)) {
    const meta = await fs.readJson(p.root, `${p.folder}/.penecho/project.json`, {});
    await fs.writeJson(p.root, `${p.folder}/.penecho/project.json`, { ...meta, name:clean, updatedAt:Date.now() });
  } else {
    await cloudJson(`/api/v1/line-projects/${encodeURIComponent(p.key)}`, { method:'PATCH', body:{ name:clean } });
  }
  await loadProjects({ force:true });
}

export async function deleteLocalProject(ref) {
  const p = projectByRef(ref);
  if (!isLocal(ref)) throw new Error('A Cloud project is deleted on penecho.ai.');
  await fs.remove(p.root, p.folder);
  forgetProject(ref);
  await loadProjects({ force:true });
}

// A blank canvas file in the format the Canvas page reads (it fills the rest on first save).
export async function newCanvasPath(ref, title = 'Canvas') {
  const p = projectByRef(ref), base = slugify(title, 'canvas');
  const state = await loadProject(ref, { force:true });
  const taken = new Set(state.canvases.map(c => c.path));
  let path = `files/canvases/${base}.penecho.json`, n = 2;
  while (taken.has(path)) path = `files/canvases/${base}-${n++}.penecho.json`;
  return { path, project:p };
}

export async function importIntoProject(ref, picked, dir = 'files/imports') {
  const p = projectByRef(ref);
  const saved = [];
  for (const file of picked) {
    const name = safeName(file.name, 'file');
    const data = await fs.read('cache', file.path, { as:'base64' });
    if (isLocal(ref)) {
      let target = `${dir}/${name}`, n = 2;
      while (await fs.exists(p.root, `${p.folder}/${target}`)) target = `${dir}/${name.replace(/(\.[^.]*)?$/, ` ${n++}$1`)}`;
      await fs.write(p.root, `${p.folder}/${target}`, data, { as:'base64' });
      saved.push({ path:target, name, type:file.type });
    } else {
      const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
      const said = await cloudJson(`/api/v1/line-projects/${encodeURIComponent(p.key)}/upload?dir=${encodeURIComponent(dir.replace(/^files\/?/, ''))}&name=${encodeURIComponent(name)}`,
        { method:'POST', body:bytes, headers:{ 'content-type':file.type || 'application/octet-stream' } });
      saved.push({ path:said.path || `${dir}/${name}`, name:said.name || name, type:file.type });
    }
    await fs.remove('cache', file.path).catch(() => {});
  }
  if (isLocal(ref)) await touch(p);
  forgetProject(ref);
  return saved;
}

export async function removeProjectFile(ref, path) {
  const p = projectByRef(ref);
  if (isLocal(ref)) { await fs.remove(p.root, `${p.folder}/${path}`); await touch(p); }
  else await cloudJson(`/api/v1/line-projects/${encodeURIComponent(p.key)}/files/delete`, { method:'POST', body:{ path, paths:[path] } });
  forgetProject(ref);
}

// ---------- Cloud projects ----------
export async function createCloudProject(name) {
  const said = await cloudJson('/api/v1/line-projects', { method:'POST', body:{ name:safeName(name, 'New project'), operationId:crypto.randomUUID() } });
  await loadProjects({ force:true });
  return `cloud:${said.project.key}`;
}

// Keep in Cloud: one explicit upload of a local project into a new Cloud project. The local folder stays in Files.
export async function keepInCloud(ref, onProgress = () => {}) {
  const p = projectByRef(ref);
  const all = (await fs.walk(p.root, p.folder, { skip:name => name.startsWith('.') })).map(f => ({ ...f, rel:f.path.slice(p.folder.length + 1) }));
  const made = await cloudJson('/api/v1/line-projects', { method:'POST', body:{ name:p.name, operationId:(await keepOperation(p)) } });
  const key = made.project.key, base = `/api/v1/line-projects/${encodeURIComponent(key)}`;
  let done = 0;
  for (const f of all) {
    onProgress({ done, total:all.length, path:f.rel });
    if (/\.md$/i.test(f.rel) && (f.rel === 'MEMORY.md' || f.rel.startsWith('docs/'))) {
      await cloudJson(`${base}/doc`, { method:'PUT', body:{ path:f.rel, md:await fs.read(p.root, f.path), text:await fs.read(p.root, f.path) } });
    } else if (/^lines\/[^/]+\.md$/i.test(f.rel)) {
      // Local Lines go up as they are; a Cloud that does not take them at lines/ keeps them under files/lines/.
      const text = await fs.read(p.root, f.path);
      try { await cloudJson(`${base}/doc`, { method:'PUT', body:{ path:f.rel, md:text, text } }); }
      catch {
        const bytes = new TextEncoder().encode(text);
        await cloudJson(`${base}/upload?dir=lines&name=${encodeURIComponent(f.rel.split('/').pop())}`, { method:'POST', body:bytes, headers:{ 'content-type':'text/markdown' } });
      }
    } else if (f.rel.startsWith('files/')) {
      const dir = f.rel.split('/').slice(1, -1).join('/'), name = f.rel.split('/').pop();
      const bytes = Uint8Array.from(atob(await fs.read(p.root, f.path, { as:'base64' })), c => c.charCodeAt(0));
      await cloudJson(`${base}/upload?dir=${encodeURIComponent(dir)}&name=${encodeURIComponent(name)}`, { method:'POST', body:bytes, headers:{ 'content-type':'application/octet-stream' } });
    }
    done += 1;
  }
  onProgress({ done, total:all.length, path:'' });
  const meta = await fs.readJson(p.root, `${p.folder}/.penecho/project.json`, {});
  await fs.writeJson(p.root, `${p.folder}/.penecho/project.json`, { ...meta, keptIn:{ key, at:Date.now() } });
  await loadProjects({ force:true });
  return `cloud:${key}`;
}
async function keepOperation(p) {
  const meta = await fs.readJson(p.root, `${p.folder}/.penecho/project.json`, {});
  if (meta.keepOperation) return meta.keepOperation;
  const id = crypto.randomUUID();
  await fs.writeJson(p.root, `${p.folder}/.penecho/project.json`, { ...meta, keepOperation:id });
  return id;
}

// A read-only link to a Cloud project: 7 days on the free plan, kept on a paid one. Answers the full URL.
export async function shareCloudProject(ref) {
  const p = projectByRef(ref);
  const said = await cloudJson(`/api/v1/line-projects/${encodeURIComponent(p.key)}/share`, { method:'POST', body:{} });
  const share = said.project?.share || said.share;
  if (!share?.url) throw new Error('Sharing is not available for this project.');
  return { url:new URL(share.url, cloudBaseUrl()).toString(), expiresAt:share.expiresAt || null };
}
const cloudBaseUrl = () => cloudBase;

// ---------- Asks and the moves on a line (Cloud and Mac projects) ----------
const base = ref => `/api/v1/line-projects/${encodeURIComponent(projectByRef(ref).key)}`;

// Which agent runs an Ask on a Mac project: the line's own last one when its Mac has it, else that Mac's first saved agent.
async function macRunner(ref, line) {
  const key = projectByRef(ref).key;
  const computers = store.computers.length ? store.computers : await loadComputers();
  const owning = computers.filter(c => !Array.isArray(c.projects) || !c.projects.length || c.projects.includes(key));
  const pool = (owning.length ? owning : computers);
  const presets = pool.flatMap(c => (c.presets || []).map(x => ({ ...x, computer:c.id })));
  const want = line?.agent;
  const preset = presets.find(x => x.agent === want) || presets[0];
  if (preset) return { agent:preset.agent, preset:preset.id, computer:preset.computer };
  const agents = pool.flatMap(c => (c.agents || []).map(a => ({ agent:a.id || a, computer:c.id })));
  return agents.find(a => a.agent === want) || agents[0] || null;
}

export function cloudModelChoice() { return prefs.get('cloudModel', ''); }

// Send an Ask: a new line (slug 'new') or one more on a line. On a running line it steers or queues, as Cloud decides.
export async function sendAsk(ref, { slug = 'new', text, attachments = [] }) {
  const p = projectByRef(ref);
  const saved = await cloudJson(`${base(ref)}/unsent`, { method:'POST', body:{ text, attachments, refers:[], topic:slug } });
  const line = saved.slug || slug;
  const body = { step:saved.step };
  if (p.kind === 'mac') {
    const state = cachedProject(ref);
    const runner = await macRunner(ref, state?.lines.find(l => l.id === line));
    if (!runner) throw Object.assign(new Error('No Mac with an agent is linked to this project yet. Open PenEcho on your Mac.'), { code:'no_mac' });
    Object.assign(body, runner);
  } else {
    const model = cloudModelChoice();
    if (model) body.modelId = model;
  }
  const response = await cloudFetch(`${base(ref)}/topics/${encodeURIComponent(line)}/run-unsent`, { method:'POST', body });
  const said = await response.json().catch(() => ({}));
  forgetProject(ref);
  if (response.status === 402) return { slug:line, held:'credits', balance:said.balance, required:said.required };
  if (response.status === 409 && (said.error === 'line_busy' || said.code === 'line_busy')) return { slug:line, held:'busy' };
  if (!response.ok) throw Object.assign(new Error(said.message || 'The Ask was saved but did not start.'), { status:response.status, slug:line });
  return { slug:line, ...said };
}

export async function lineAct(ref, slug, verb, body = {}) {
  const said = await cloudJson(`${base(ref)}/topics/${encodeURIComponent(slug)}/${verb}`, { method:'POST', body });
  forgetProject(ref);
  return said;
}
export const stopLine = (ref, slug, step) => lineAct(ref, slug, 'stop', step ? { step } : {});
export const reviewWork = (ref, slug, step, reviewed = true) => lineAct(ref, slug, 'review', { step, reviewed });
export const archiveLine = (ref, slug) => lineAct(ref, slug, 'close', {});
export const answerQuestion = (ref, line, question, answer) => lineAct(ref, line.slug, 'answer', { question:question.id, questionRev:line.raw?.questionRev, answer });
export const renameLine = (ref, line, title) => lineAct(ref, line.slug, 'rename', { title, baseHash:line.raw?.topicHash });

export async function activity(ref, slug) {
  try { return await cloudJson(`${base(ref)}/topics/${encodeURIComponent(slug)}/activity`); } catch { return null; }
}

// ---------- notes on a line: free and offline on a local project, a Note station on a Cloud or Mac project ----------
export async function saveNote(ref, { slug = '', text, title = '', canvas = '' }) {
  const p = projectByRef(ref);
  if (!p) throw Object.assign(new Error('This project is no longer here.'), { code:'gone' });
  if (isLocal(ref)) {
    const said = await appendLocalStation(p.root, p.folder, { slug:slug === 'new' ? '' : slug, title, canvas, kind:'note', text });
    await touch(p);
    forgetProject(ref);
    return { slug:said.slug };
  }
  const said = await cloudJson(`${base(ref)}/yours`, { method:'POST', body:{ kind:'note', text, topic:slug || 'new', ...(title ? { title } : {}) } });
  forgetProject(ref);
  return { slug:said?.slug || slug };
}
export async function renameLocal(ref, slug, title) { const p = projectByRef(ref); await renameLocalLine(p.root, p.folder, slug, title); forgetProject(ref); }
export async function archiveLocal(ref, slug) { const p = projectByRef(ref); await archiveLocalLine(p.root, p.folder, slug); await touch(p); forgetProject(ref); }
export async function lineForCanvas(ref, canvasPath) {
  const p = projectByRef(ref);
  return p && isLocal(ref) ? findLocalLineForCanvas(p.root, p.folder, canvasPath) : null;
}

// The very first launch with no project anywhere makes "My Notes" on this iPad, so a student can start at once.
export async function ensureStarterProject() {
  if (prefs.get('starterChecked', false)) return null;
  if (store.cloudError) return null;                          // Cloud did not answer: decide another time.
  if (store.projects.some(p => !p.system && !p.example)) { prefs.set('starterChecked', true); return null; }
  const ref = await createLocalProject('My Notes', 'local');
  prefs.set('starterChecked', true);
  return ref;
}

// Where a quick "New Canvas" goes: the last iPad project used, else the first one, else a new "My Notes".
export async function quickCanvasProject() {
  const last = prefs.get('lastProject', '');
  const p = (isLocal(last) && projectByRef(last)) || store.projects.find(x => x.group === 'ipad' && x.kind === 'local') || store.projects.find(x => x.group === 'ipad');
  if (p) return p.ref;
  return createLocalProject('My Notes', 'local');
}

export async function memoryText(ref) {
  try { return await readProjectFile(ref, 'MEMORY.md'); } catch { return ''; }
}

export async function findInProject(ref, words) {
  const q = String(words || '').trim().toLowerCase();
  if (!q) return [];
  const state = await loadProject(ref);
  const hits = [];
  for (const l of state.lines) if (`${l.title} ${l.lastText}`.toLowerCase().includes(q)) hits.push({ kind:'line', title:l.title, sub:l.code || 'Line', line:l });
  for (const c of state.canvases) if (c.name.toLowerCase().includes(q) || c.path.toLowerCase().includes(q)) hits.push({ kind:'canvas', title:c.name, sub:c.path, item:c });
  for (const d of state.docs) if (d.name.toLowerCase().includes(q)) hits.push({ kind:'doc', title:d.name, sub:d.path, item:d });
  for (const f of state.files) if (f.path.toLowerCase().includes(q)) hits.push({ kind:'file', title:f.name || f.path.split('/').pop(), sub:f.path, item:f });
  if (!isLocal(ref) && hits.length < 6) {
    try {
      const said = await cloudJson(`${base(ref)}/find?q=${encodeURIComponent(q)}`);
      for (const r of (said.results || said.hits || []).slice(0, 12)) hits.push({ kind:r.kind === 'line' || r.slug ? 'line' : 'doc', title:r.title || r.path, sub:r.excerpt || r.path || '', remote:r });
    } catch { /* Names only. */ }
  }
  return hits.slice(0, 40);
}

export { currentAccount, refreshAccount };
