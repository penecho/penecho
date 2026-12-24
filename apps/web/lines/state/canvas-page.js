// What an agent is told from here, and opening a Canvas.
function agentPrompt(p, l) {
  const code = (p.vault.code[0] || {}).path;
  const files = ['README.md', 'MEMORY.md', ...(l ? [l.topicPath] : [])];
  const text = [
    `You are picking up work in the PenEcho project "${p.name}".`,
    `Docs folder: ${p.vault.path}`,
    code ? `Code folder: ${code}${l?.branch ? ` (branch ${l.branch})` : ''}` : 'This project has no code folder.',
    '',
    'Read only these files first:',
    ...files.map((f, i) => `${i + 1}. ${f}`),
    '',
    l ? `Then carry on with "${l.title}".` : 'Then ask me which task to work on, or start one in lines/.',
    '',
    'Rules:',
    `- Follow the "Keeping this file" part of MEMORY.md. Change MEMORY.md only with \`${p.memoryCommand || 'sh .penecho/memory'}\` (run it with help to see how).`,
    '- The status at the top of the Topic and its steps say where things stand. Each step links a detail file: open one only if you need it.',
    '- Never rewrite the words under an "Ask" heading. New ones at the end are what to do next.',
    '- When a picture explains something better than words, draw it with PenEcho Canvas and link it from the Topic.',
    '- Follow links to pictures and files only when you need them.',
    ...(String(p.prompt || '').trim() ? ['', 'The person’s instructions for this project:', String(p.prompt).trim()] : []),
  ].join('\n');
  return { text, files, tokens:files.reduce((n, f) => n + tokensForSize(fileEntry(p, f)?.size), tokensForSize(text.length)) };
}
const codePointer = p => `<!-- penecho:project -->\n## Project docs\nThe docs for this code live in ${p.vault.path}.\nBefore working, read MEMORY.md there and follow its "Keeping this file" part, then README.md and the Topic you are working on. Change MEMORY.md only with ${p.memoryCommand || 'its memory command'}.\nDo not create a second status file here.\n<!-- /penecho:project -->`;
function canvasUrl(p, { source, doc, title, summary, seed, draft }) {
  const back = S.quickStart && typeof quickStartHashFor === 'function' ? quickStartHashFor().slice(1) : location.hash.slice(1);
  const q = new URLSearchParams({ linesProject:p.id, linesCanvas:source, linesBack:back });
  if (seed) q.set('linesSeed', seed);
  if (draft) q.set('linesDraft', '1');
  if (doc) q.set('linesDoc', doc);
  if (title) q.set('linesTitle', title);
  if (summary) q.set('linesSummary', summary);
  return `${HOSTED && !HOSTED.read ? '/canvas/project' : '/'}?${q}`;
}
// A picture grows to fill the screen and its Canvas opens under that same picture.
// A picture opened to draw on (seeded) grows only to where its new Canvas will show it, and the Canvas takes it from there (project-lines-cover.js).
async function openCanvasPage(url, from, { seeded = false, fresh = false, picture = null } = {}) {
  if (embedOpens(url)) return;
  if (HOSTED?.read) { hostedCanvas(url); return; }
  if (typeof window !== 'undefined' && window.PenEchoCanvasShell?.enabled?.()) {
    await window.PenEchoCanvasShell.open(url, { from, seeded, fresh, picture });
    return;
  }
  if (HOSTED) { hostedGo(url); return; }
  if (orchFileWrites.size) await Promise.all(orchFileWrites);
  const img = from?.tagName === 'IMG' ? from : from?.querySelector?.('img'), src = img?.naturalWidth ? img.currentSrc || img.src : '';
  const motion = src && !reducedMotion() && document.body.animate, nw = img?.naturalWidth, nh = img?.naturalHeight;
  const end = motion && seeded ? seedLanding(nw, nh) : null;
  const coverSrc = src && !/^blob:/i.test(src) ? src : '';
  try {
    if (coverSrc) sessionStorage.setItem('penecho-lines-opening', coverSrc); else sessionStorage.removeItem('penecho-lines-opening');
    if (coverSrc && end) sessionStorage.setItem('penecho-lines-opening-at', JSON.stringify(end)); else sessionStorage.removeItem('penecho-lines-opening-at');
  } catch { /* It only means a blank cover. */ }
  // The cover hides the sidebar on the way to the Canvas, so it is not carried across the change of page either (lines.css).
  $('#rail')?.classList.add('rail-leaving');
  if (reducedMotion() || !document.body.animate) { location.assign(url); return; }
  const cover = document.createElement('div');
  cover.id = 'canvasZoom';
  document.body.append(cover);
  // The page changes when the animation ends, or soon after in any case: a tab in the background, or a browser that holds
  // animations back, never finishes it, and the cover would then stay over the page with nothing under it.
  let gone = false;
  const go = () => { if (!gone) { gone = true; location.assign(url); } };
  setTimeout(go, src ? 900 : 600);
  const fade = cover.animate([{ opacity:0 }, { opacity:1 }], { duration:src ? 220 : 130, fill:'forwards', easing:'ease-out' });
  if (!src) { fade.onfinish = go; return; }
  const vp = typeof pageViewport === 'function' ? pageViewport() : { width:innerWidth, height:innerHeight };
  const box = typeof pageRect === 'function' ? pageRect(img) : img.getBoundingClientRect(), small = Math.min(box.width / nw, box.height / nh), fromW = nw * small, fromH = nh * small;
  const big = Math.min((vp.width - 128) / nw, (vp.height - 128) / nh), { width:w, height:h, left, top } = end || { width:nw * big, height:nh * big, left:(vp.width - nw * big) / 2, top:(vp.height - nh * big) / 2 };
  const shot = new Image();
  shot.src = src; shot.alt = '';
  shot.style.cssText = `left:${left}px;top:${top}px;width:${w}px;height:${h}px;`;
  cover.append(shot);
  const grow = shot.animate([{ transform:`translate(${box.left + (box.width - fromW) / 2 - left}px,${box.top + (box.height - fromH) / 2 - top}px) scale(${fromW / w})` }, { transform:'none' }], { duration:300, easing:'cubic-bezier(.3,.7,.2,1)', fill:'forwards' });
  grow.onfinish = go;
}
// Where a new Canvas shows a picture it was opened to draw on, as the Canvas places it (projectLinesSeeded and canvasAgentFramePlan):
// 600 to 1800 wide, 60 around it, framed in the view below the Canvas's top bar, never above 100%.
const CANVAS_BAR = 48;
function seedLanding(nw, nh) {
  const vp = typeof pageViewport === 'function' ? pageViewport() : { width:innerWidth, height:innerHeight };
  const w = Math.max(600, Math.min(1800, nw)), h = Math.round(w * nh / nw), vw = vp.width, vh = Math.max(1, vp.height - CANVAS_BAR);
  const scale = Math.max(.03, Math.min(1, vw / (w + 120), vh / (h + 120)));
  return { left:(vw - w * scale) / 2, top:CANVAS_BAR + (vh - h * scale) / 2, width:w * scale, height:h * scale };
}
function freeSource(p, dir, name) {
  let candidate = `${dir}/${name}.penecho.json`, n = 2;
  while (fileEntry(p, candidate)) candidate = `${dir}/${name}-${n++}.penecho.json`;
  return candidate;
}

// Reading is kept for each docs folder on this computer (.penecho/reads.json), so every window, the desktop app and a second PenEcho
// server on the same folder agree (PE-1494). This browser keeps a copy to draw from at once, and hands over what it read before the
// folder kept them, once. On penecho.ai reading stays in this browser. The server's seen.json is for agent ingestion.
const READ_KEY = 'penecho-line-reads-v1';
const READ_GIVEN_KEY = 'penecho-line-reads-given-v1';
const LINE_UNREAD_MARK = '__unread__';
function bumpRailMeta() { S.railMetaVer++; }
let lineReads = {};
try { lineReads = JSON.parse(localStorage.getItem(READ_KEY) || '{}') || {}; } catch { /* Private browsing still works for this visit. */ }
let readsStamp = '', readsAt = 0;
const readsSending = {}, readsSeq = {};
const readsShared = () => typeof HOSTED === 'undefined' || !HOSTED;
const receiptKey = (p, l) => `${p.id}:${l.id}`;
const lineMarkedUnread = (pid, id) => Boolean(pid && id && lineReads[`${pid}:${id}`] === LINE_UNREAD_MARK);
// A Line with a review, read before reviews stopped counting, was read at the version it had then (readAlso) until it next changes.
const readCounts = (l, kept) => Boolean(kept) && (kept === l.readRevision || (Boolean(l.readAlso) && kept === l.readAlso));
const lineUnread = (p, l) => {
  const key = receiptKey(p, l), kept = lineReads[key];
  if (kept === LINE_UNREAD_MARK) return true;
  return Boolean(l.readRevision && !readCounts(l, kept));
};
// One label in one place, before the title, so they line up down the page. A question waiting for you beats Unread, and opening the line does not clear it.
const lineHint = (p, l) => (l.asking && !LINE_STATUS.orchOwned(l)) ? 'asking' : lineUnread(p, l) ? 'unread' : '';
const lineHintClass = (p, l) => { const hint = lineHint(p, l); return hint ? ` is-${hint}` : ''; };
// Unread shows only as a bold title; a question still says Answer.
const lineHintTag = (p, l) => lineHint(p, l) === 'asking' ? '<span class="line-hint line-answer">Answer</span>' : '';
const keepReads = () => { bumpRailMeta(); try { localStorage.setItem(READ_KEY, JSON.stringify(lineReads)); } catch { /* Keep in memory if storage is unavailable. */ } };
function takeKeptReads() {
  try {
    const kept = JSON.parse(localStorage.getItem(READ_KEY) || '{}');
    if (kept && Object.keys(kept).some(key => kept[key] !== lineReads[key])) {
      lineReads = { ...lineReads, ...kept };
      bumpRailMeta();
    }
  } catch { /* Keep this visit's receipts. */ }
}
const projectReads = pid => Object.fromEntries(Object.entries(lineReads).filter(([k, v]) => k.startsWith(`${pid}:`) && typeof v === 'string').map(([k, v]) => [k.slice(pid.length + 1), v]));
// The folder's marks for one project take the place of this browser's. True when that changes anything.
function adoptReads(pid, marks) {
  const prefix = `${pid}:`, had = projectReads(pid), next = Object.fromEntries(Object.entries(lineReads).filter(([k]) => !k.startsWith(prefix)));
  for (const [slug, mark] of Object.entries(marks || {})) if (typeof mark === 'string') next[prefix + slug] = mark;
  lineReads = next;
  const now = projectReads(pid);
  const changed = Object.keys(had).length !== Object.keys(now).length || Object.entries(now).some(([slug, mark]) => had[slug] !== mark);
  if (changed) bumpRailMeta();
  return changed;
}
function readsShown() {
  keepReads();
  if (typeof renderRail === 'function') renderRail();
  if (typeof project === 'function' && project() && S.route.view === 'home' && typeof refreshAfterChange === 'function') refreshAfterChange();
}
// Which projects this browser has handed its own marks to: the first word to a project's folder brings them, whatever it says.
const readsGiven = () => { try { const v = JSON.parse(localStorage.getItem(READ_GIVEN_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const giveReads = pid => { try { localStorage.setItem(READ_GIVEN_KEY, JSON.stringify([...new Set([...readsGiven(), pid])])); } catch { /* Handed over again: the folder keeps the newer mark. */ } };
// set: { slug: mark | null }; seed: marks this browser had before the folder kept them. The answer is the folder's marks for the project.
function sendReads(p, set, seed) {
  if (!readsShared() || !p?.id) return Promise.resolve(false);
  const pid = p.id, seq = (readsSeq[pid] = (readsSeq[pid] || 0) + 1), first = !readsGiven().includes(pid);
  const handed = first ? { ...projectReads(pid), ...(seed || {}) } : seed;
  readsSending[pid] = (readsSending[pid] || 0) + 1;
  return api(`${pathFor(pid)}/reads`, { method:'POST', body:{ ...(set ? { set } : {}), ...(handed && Object.keys(handed).length ? { seed:handed } : {}) } })
    .then(kept => {
      if (first) giveReads(pid);
      if (kept?.marks && readsSeq[pid] === seq && adoptReads(pid, kept.marks)) readsShown();
      return true;
    })
    .catch(() => false)   // Kept in this browser; the folder is asked again on the next look.
    .finally(() => { readsSending[pid] -= 1; });
}
