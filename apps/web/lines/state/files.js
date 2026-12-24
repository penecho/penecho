// Files that could not be found, and sending files.
function missedFile(p, path) {
  if (!p?.partial || listsFiles(p) || !path) return undefined;
  const clean = String(path).trim().replace(/^\.\//, '');
  if (!clean || /^[a-z][a-z0-9+.-]*:/i.test(clean) || clean.startsWith('/') || clean.includes('\\') || /(?:^|\/)\.\.(?:\/|$)/.test(clean)) return undefined;
  if (!/^(?:files|docs|topics|lines|works|archive)\//.test(clean)) return undefined;
  const owner = /^(?:files|works)\/([^/]+)\//.exec(clean)?.[1];
  if (owner && p.openLines?.includes(owner)) return undefined;
  const probed = probedFilePaths.get(p.id);
  if (probed && probed.rev === (p.rev || '') && probed.paths.has(clean)) return undefined;
  const probing = probingFilePaths.get(p.id);
  if (probing && probing.rev === (p.rev || '') && probing.paths.has(clean)) return undefined;
  missedFiles.add(p.id);
  let set = missedFilePaths.get(p.id);
  if (!set) missedFilePaths.set(p.id, set = new Set());
  if (set.size < 200) set.add(clean);
  return undefined;
}
async function lookupMissedFiles(p) {
  if (!p?.id || listsFiles(p) || (typeof HOSTED !== 'undefined' && HOSTED) || S.noFileLookupApi) return false;
  const set = missedFilePaths.get(p.id);
  clearMissedFiles(p.id);
  const paths = set ? [...set] : [];
  if (!paths.length) return false;
  const rev = p.rev || '';
  let probing = probingFilePaths.get(p.id);
  if (!probing || probing.rev !== rev) probingFilePaths.set(p.id, probing = { rev, paths:new Set() });
  const active = paths.filter(rel => !probing.paths.has(rel));
  if (!active.length) return false;
  for (const rel of active) probing.paths.add(rel);
  let res;
  try { res = await api(`${pathFor(p.id)}/files/lookup`, { method:'POST', body:{ paths:active } }); }
  catch (error) {
    if (error.status === 404 || error.status === 405) S.noFileLookupApi = true;
    return false;
  } finally {
    const curProbing = probingFilePaths.get(p.id);
    if (curProbing === probing) {
      for (const rel of active) curProbing.paths.delete(rel);
      if (!curProbing.paths.size) probingFilePaths.delete(p.id);
    }
  }
  let probed = probedFilePaths.get(p.id);
  if (!probed || probed.rev !== rev) probedFilePaths.set(p.id, probed = { rev, paths:new Set() });
  for (const rel of active) probed.paths.add(rel);
  const found = Array.isArray(res?.files) ? res.files : [];
  if (!found.length) return false;
  const cur = S.data[p.id];
  if (!cur || listsFiles(cur)) return false;
  let kept = lookedUpFiles.get(p.id);
  if (!kept || kept.rev !== (cur.rev || '')) lookedUpFiles.set(p.id, kept = { rev:cur.rev || '', files:new Map() });
  for (const f of found) if (f?.path) kept.files.set(f.path, f);
  return mergeFilesIntoProject(cur, found);
}
const canvasByPath = (p, path) => p?.pictures?.find(c => c.path === path || c.source === path);
// Only files inside the folder are shown. A remote image in a Markdown file is left out, so opening a file never calls anywhere.
function assetUrl(p, src, fallbackMtime) {
  const raw = String(src || '').trim();
  if (!raw) return '';
  if (/^(data:|blob:)/.test(raw)) return raw;
  if (/^(?:https?:|javascript:|\/\/)/i.test(raw) || /^[a-z][a-z0-9+.-]*:/i.test(raw)) return '';
  const clean = raw.replace(/^(\.\.?\/)+/, '');
  if (!clean || !p?.id) return '';
  if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(clean)) return '';
  const entry = fileEntry(p, clean);
  if (entry) return apiUrl(`${pathFor(p.id)}/file?path=${encodeURIComponent(entry.path)}&v=${Math.round(entry.mtime)}`);
  if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(raw)) return '';
  if (fallbackMtime != null && fallbackMtime !== '' && typeof fallbackMtime !== 'boolean' && Number.isFinite(Number(fallbackMtime))) {
    return apiUrl(`${pathFor(p.id)}/file?path=${encodeURIComponent(clean)}&v=${Math.round(Number(fallbackMtime))}`);
  }
  if (!listsFiles(p)) return apiUrl(`${pathFor(p.id)}/file?path=${encodeURIComponent(clean)}`);
  return '';
}
const docKind = (p, path) => path === 'README.md' ? 'readme' : path === 'MEMORY.md' ? 'memory' : /^(?:lines|topics)\/[^/]+\.md$/.test(path) ? (allLines(p).some(l => l.topicPath === path) ? 'topic' : 'note') : /^works\/[^/]+\/[^/]+\.md$/.test(path) ? 'detail' : 'file';
const docByPath = (p, path) => /\.md$/.test(path) && fileEntry(p, path) ? { id:path, path, kind:docKind(p, path) } : null;
const lineOfDoc = (p, doc) => doc && allLines(p).find(l => l.topicPath === doc.path || doc.path.startsWith(`works/${l.slug}/`));
const docKey = (id, path) => `${id}:${path}`;
function docById(path, p = project()) { return S.docs[docKey(p.id, path)]; }
function makeDoc(p, path, data) {
  const kind = docKind(p, path);
  return { id:path, path, kind, md:data.md, workResult:data.workResult?.text || '', codeLinks:new Set(data.codeLinks || []), hash:data.hash, mtime:data.mtime, generated:kind === 'readme', memory:kind === 'memory', title:(data.md.match(/^# (.+)$/m) || [])[1] || path.split('/').pop() };
}
const docLoadSeq = new Map(), docAppliedSeq = new Map(), pendingDocs = new Map();
async function loadDoc(p, path, { force = false } = {}) {
  const key = docKey(p.id, path), known = S.docs[key], entry = fileEntry(p, path);
  const canTrustCache = entry ? entry.mtime <= known?.mtime : (listsFiles(p) && !/^works\//.test(path));
  if (known && !force && canTrustCache) return known;
  const pending = pendingDocs.get(key);
  if (!force && pending && pending.seq === docLoadSeq.get(key) && pending.entry === entry && pending.rev === p.rev) return pending.read;
  const seq = (docLoadSeq.get(key) || 0) + 1;
  docLoadSeq.set(key, seq);
  const read = readDocVersion(p, path, key, known, seq, force);
  pendingDocs.set(key, { seq, entry, rev:p.rev, read });
  try { return await read; }
  finally { if (pendingDocs.get(key)?.seq === seq) pendingDocs.delete(key); }
}
async function readDocVersion(p, path, key, known, seq, force) {
  const data = await api(`${pathFor(p.id)}/doc?path=${encodeURIComponent(path)}`);
  // A slower earlier fetch must never overwrite a newer version already loaded for this file.
  const latest = S.docs[key] || known;
  if (latest && ((docAppliedSeq.get(key) || 0) > seq || (!force && Number.isFinite(latest.mtime) && Number.isFinite(data.mtime) && data.mtime < latest.mtime))) return latest;
  docAppliedSeq.set(key, seq);
  // Open readers hold on to this object, so a fresh copy of the file updates it in place.
  if (latest) return Object.assign(latest, makeDoc(p, path, data));
  return S.docs[key] = makeDoc(p, path, data);
}
async function saveDoc(p, doc, md, { baseHash = doc.hash } = {}) {
  const saved = await api(`${pathFor(p.id)}/doc`, { method:'PUT', body:{ path:doc.path, md, baseHash } });
  const key = docKey(p.id, doc.path), seq = (docLoadSeq.get(key) || 0) + 1;
  docLoadSeq.set(key, seq); docAppliedSeq.set(key, seq);
  doc.md = md; doc.hash = saved.hash; doc.mtime = saved.mtime; doc.workResult = '';
  if (p.knowledge?.some(t => t.path === doc.path)) topicsMine.add(`${p.id}:${doc.path}`);
  return saved;
}

// ---------- Topics that changed ----------
// Each Topic's mark (its text's hash, knowledge.js) this computer has already shown, per project. A Topic an agent
// made or changed, even while PenEcho was closed, is news once; what you edit here yourself is not. The first look only remembers.
const TOPICS_SEEN_KEY = 'penecho-topics-seen-v1';
let topicsSeen = {};
try { topicsSeen = JSON.parse(localStorage.getItem(TOPICS_SEEN_KEY) || '{}') || {}; } catch { /* Private browsing still works for this visit. */ }
const topicsMine = new Set();
function checkTopics(p = project()) {
  // The rail's state has no Topics, and while the Topics job has them moved away the folder shows none: neither is news.
  if (!p || EMBED?.rail || p.projectTopics === false || !p.knowledge?.length) return [];
  const seen = topicsSeen[p.id], now = Object.fromEntries(p.knowledge.map(t => [t.path, t.sig || '']));
  if (seen && Object.keys(now).every(k => seen[k] === now[k])) return [];
  topicsSeen[p.id] = now;
  try { localStorage.setItem(TOPICS_SEEN_KEY, JSON.stringify(topicsSeen)); } catch { /* Keep in memory if storage is unavailable. */ }
  if (!seen) return [];
  const fresh = p.knowledge.filter(t => t.sig && seen[t.path] !== t.sig && !topicsMine.delete(`${p.id}:${t.path}`)).map(t => ({ path:t.path, title:t.title, status:t.status || t.goal || '', isNew:!(t.path in seen) }));
  // A Topic gone again before you looked is no longer news; one changed twice is listed once.
  const kept = [...(S.topicsNew?.[p.id] || []).filter(t => t.path in now && !fresh.some(f => f.path === t.path)), ...fresh].slice(-12);
  if (kept.length) (S.topicsNew ||= {})[p.id] = kept; else if (S.topicsNew) delete S.topicsNew[p.id];
  if (fresh.length) (S.topicsTabFresh ||= {})[p.id] = { at:0, done:false };
  else if (!kept.length && S.topicsTabFresh) delete S.topicsTabFresh[p.id];
  return fresh;
}
const topicsGrew = p => Boolean(p && p.projectTopics !== false && S.topicsNew?.[p.id]?.length);
async function uploadFiles(p, files, dir = 'files/_incoming', uploaded = null) {
  const out = [];
  for (const f of files) {
    // On its way there already, with a drawing.
    if (f.blob && !f.path && typeof boxFilesGoing !== 'undefined') await boxFilesGoing.get(f)?.catch(() => {});
    // Already in the folder, such as something you drew.
    if (f.path) { out.push({ path:f.path, name:f.source ? 'drawing.png' : f.name, type:f.type }); continue; }
    let saved = uploaded?.get(f);
    if (!saved) {
      const upload = () => api(`${pathFor(p.id)}/upload?dir=${encodeURIComponent(dir)}&name=${encodeURIComponent(f.name)}`, { method:'POST', raw:f.blob });
      try { saved = await upload(); }
      catch (error) {
        if (!uploaded || error.status !== 409 || error.code !== 'project_changed') throw error;
        saved = await upload();
      }
      uploaded?.set(f, saved);
    }
    out.push({ path:saved.path, name:saved.name, type:f.type });
  }
  return out;
}
async function act(l, verb, body = {}, p = project()) {
  const result = await api(`${pathFor(p.id)}/topics/${encodeURIComponent(l.slug)}/${verb}`, { method:'POST', body });
  await loadState(p.id, { force:true, view:S.cur !== p.id ? 'rail' : undefined });
  return result;
}

// ---------- What a request turns into ----------
const DECK_WORDS = /\b(slides?|deck|pptx?|powerpoint|presentation)\b|幻灯片/;
// A word somewhere in a message is not a request for it. Only a message that opens by asking counts, or the quick start itself.
const ASKS_PROTOTYPE = /^(please |can you |could you )?((make|build|create|draw|show|design)( me)?( a| an| \d+| some| several| multiple| a few| two| three| four| five)?( \w+)? )?prototypes?\b|^(请|帮我)?(做|画|出|设计)?(一个|几个|多个|两三个|\d+个|个)?原型/, ASKS_GRILL = /^(please |can you |could you )?(grill[- ]me\b|ask me questions?\b)|^(请|帮我)?(先)?(反问|提问|问我问题)/;
const MAKE_WORDS = /\b(slides?|deck|pptx?|powerpoint|presentation|write|draft|summari[sz]e|report|brief|memo|draw|sketch|diagram|architecture|workflow|sequence|visual explorer|prototypes?|grill[- ]me|fix|build|implement)\b|幻灯片|原型|反问|提问/;
// A request is one run of one agent. Only a prototype or being grilled stops to talk to you first. Merging is never part of it: that is yours to choose afterwards.
function detectPath(text, c, p) {
  const t = String(text).trim().toLowerCase(), cmd = c.cmd;
  if (cmd === 'canvas') return { kind:'canvas' };
  // In a Topic you are talking to its agent, so "note: ..." is only more words.
  if (cmd === 'topic' || (!c.flags?.topic && !c.flags?.workflow && /^(note|remember):/.test(t))) return { kind:'note' };
  // In a folder that only holds notes, what you type is a note, unless you clearly ask for something made.
  if (!cmd && !c.fromDoc && !c.flags?.topic && !c.flags?.make && !c.flags?.workflow && homeShape(p) === 'notes' && !MAKE_WORDS.test(t)) return { kind:'note', stay:true };
  const grill = cmd === 'grill-me' || ASKS_GRILL.test(t), prototype = cmd === 'prototype' || ASKS_PROTOTYPE.test(t);
  return { kind:'line', path:cmd === 'deck' || c.flags?.make?.kind === 'slides' || DECK_WORDS.test(t) ? 'deck' : 'work', kinds:['ask', ...(grill ? ['grill'] : []), ...(prototype ? ['prototype'] : []), 'work'] };
}
const titleFromText = text => {
  const first = String(text).trim().split(/\n/)[0].replace(/^\/\w+\s*/, '').replace(/^(please|can you|could you)\s+/i, '');
  const sentence = first.split(/(?<=[.!?。！？])\s*/)[0].replace(/[.!?。！？]+$/, '');
  const max = 120, cut = sentence.length > max ? sentence.slice(0, max - 2) : '', byWord = cut ? cut.replace(/\s+\S*$/, '') : '';
  const short = cut ? `${byWord.length >= Math.floor(max / 2) ? byWord : cut.trimEnd()}…` : sentence;
  return short ? short[0].toUpperCase() + short.slice(1) : 'New Topic';
};

// ---------- Handing work to any agent ----------
const tokensForSize = size => Math.ceil((size || 0) / 4);
const fmtTokens = n => n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(n);
