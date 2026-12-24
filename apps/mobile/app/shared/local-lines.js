// Lines of a local iPad project (root 'local' or 'icloud'), kept as plain Markdown so the shell, the Canvas right
// sidebar and Keep in Cloud all read the same files. One file per Line:
//
//   <project>/lines/<slug>.md
//   ---
//   title: "Photosynthesis notes"
//   canvas: "files/canvases/biology.penecho.json"      (optional: the Canvas this Line belongs to)
//   createdAt: "2026-12-07T09:12:00.000Z"
//   updatedAt: "2026-12-07T09:40:00.000Z"
//   ---
//
//   ## Note · 2026-12-07T09:12:00.000Z
//   text
//
//   ## Ask · 2026-12-07T09:20:00.000Z
//   text
//
//   ## Work · 2026-12-07T09:21:00.000Z · Canvas AI
//   text
//
// Archived Lines move to <project>/lines/archived/<slug>.md (kept, never deleted). Station times are ISO strings.
import { fs } from './fs.js';

const KINDS = { note:'Note', ask:'Ask', work:'Work' };
const HEAD = /^## (Note|Ask|Work) · ([^·\n]+?)(?: · (.+))?\s*$/;
const dirOf = folder => `${folder}/lines`;
const pathOf = (folder, slug) => `${dirOf(folder)}/${slug}.md`;
const archivedPathOf = (folder, slug) => `${dirOf(folder)}/archived/${slug}.md`;

function slugify(text, fallback = 'line') {
  const slug = String(text || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9一-鿿]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
  return slug || fallback;
}
const cleanSlug = slug => String(slug || '').replace(/[^a-z0-9一-鿿-]+/gi, '').slice(0, 80);

// A title from the first words of a text: whole words, never cut with dots.
const WEAK = /\s+(the|a|an|of|in|on|at|to|for|and|or|with|by|from|into|as|is|are)$/i;
export function titleFromText(text, max = 56) {
  const first = String(text || '').replace(/^#+\s*/gm, '').split('\n').map(s => s.trim()).find(Boolean) || '';
  const sentence = (/^.*?[.!?。！？](?=\s|$)/.exec(first)?.[0] || first).replace(/[.。]$/, '');
  if (sentence.length <= max) return sentence;
  const head = sentence.slice(0, max), clause = head.split(/[,;:，；：—]\s*/)[0];
  if (clause.length < head.length && clause.length >= max * 0.5) return clause.trim();
  let cut = sentence.slice(0, max);
  const space = cut.lastIndexOf(' ');
  cut = space > max * 0.5 ? cut.slice(0, space) : cut;
  while (WEAK.test(cut)) cut = cut.replace(WEAK, '');
  return cut.replace(/[\s,;:.]+$/, '');
}

const quote = value => JSON.stringify(String(value ?? ''));
function unquote(raw) {
  const v = String(raw || '').trim();
  if (/^".*"$/.test(v)) { try { return JSON.parse(v); } catch { return v.slice(1, -1); } }
  if (/^'.*'$/.test(v)) return v.slice(1, -1).replace(/''/g, "'");
  return v;
}

// Station text may not start a line with a station heading of its own: such lines are kept with a backslash.
const escapeText = text => String(text || '').replace(/\r\n?/g, '\n').replace(/^(\\*)(## (?:Note|Ask|Work) · )/gm, '\\$1$2').trim();
const unescapeText = text => text.replace(/^\\(\\*## (?:Note|Ask|Work) · )/gm, '$1');

export function parseLocalLine(source, slug = '') {
  const text = String(source || '').replace(/\r\n?/g, '\n');
  const meta = {};
  let body = text;
  const fm = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (fm) {
    for (const row of fm[1].split('\n')) {
      const m = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(row);
      if (m) meta[m[1]] = unquote(m[2]);
    }
    body = text.slice(fm[0].length);
  }
  const stations = [];
  let current = null;
  for (const row of body.split('\n')) {
    const h = HEAD.exec(row);
    if (h) {
      if (current) stations.push(current);
      const kind = h[1].toLowerCase();
      current = { id:`${kind}-${stations.length + 1}`, kind, at:h[2].trim(), agent:(h[3] || '').trim(), lines:[] };
      continue;
    }
    if (current) current.lines.push(row);
  }
  if (current) stations.push(current);
  return {
    slug, title:meta.title || slug || 'Untitled line', canvas:meta.canvas || '',
    createdAt:meta.createdAt || stations[0]?.at || '', updatedAt:meta.updatedAt || stations[stations.length - 1]?.at || meta.createdAt || '',
    stations:stations.map(s => ({ id:s.id, kind:s.kind, at:s.at, agent:s.agent, text:unescapeText(s.lines.join('\n').trim()) })),
  };
}

export function formatLocalLine(line) {
  const head = ['---', `title: ${quote(line.title || 'Untitled line')}`];
  if (line.canvas) head.push(`canvas: ${quote(line.canvas)}`);
  head.push(`createdAt: ${quote(line.createdAt || new Date().toISOString())}`, `updatedAt: ${quote(line.updatedAt || new Date().toISOString())}`, '---', '');
  const parts = (line.stations || []).map(s => `## ${KINDS[s.kind] || 'Note'} · ${s.at || new Date().toISOString()}${s.kind === 'work' && s.agent ? ` · ${String(s.agent).replace(/\n/g, ' ')}` : ''}\n\n${escapeText(s.text)}\n`);
  return `${head.join('\n')}\n${parts.join('\n')}`;
}

// A Line as lists show it: no station bodies beyond the last one's text.
function summary(line) {
  const last = line.stations[line.stations.length - 1] || null;
  return { slug:line.slug, title:line.title, canvas:line.canvas, createdAt:line.createdAt, updatedAt:line.updatedAt,
    count:line.stations.length, notes:line.stations.filter(s => s.kind === 'note').length,
    lastKind:last?.kind || '', lastText:last?.text || '' };
}

export async function listLocalLines(root, folder) {
  let entries = [];
  try { entries = await fs.list(root, dirOf(folder)); } catch { return []; }
  const out = [];
  for (const e of entries.filter(x => !x.dir && /\.md$/i.test(x.name) && !x.name.startsWith('.'))) {
    const slug = e.name.replace(/\.md$/i, '');
    try {
      const line = parseLocalLine(await fs.read(root, e.path), slug);
      if (!line.updatedAt && e.mtime) line.updatedAt = new Date(e.mtime).toISOString();
      out.push(summary(line));
    } catch { /* An unreadable file is skipped, never rewritten. */ }
  }
  return out.sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0));
}

export async function readLocalLine(root, folder, slug) {
  const clean = cleanSlug(slug);
  if (!clean) return null;
  try { return parseLocalLine(await fs.read(root, pathOf(folder, clean)), clean); }
  catch {
    try { return { ...parseLocalLine(await fs.read(root, archivedPathOf(folder, clean)), clean), archived:true }; } catch { return null; }
  }
}

export async function findLocalLineForCanvas(root, folder, canvasPath) {
  if (!canvasPath) return null;
  const all = await listLocalLines(root, folder);
  return all.find(l => l.canvas === canvasPath) || null;
}

async function freeSlug(root, folder, title) {
  const base = slugify(title);
  let slug = base, n = 2;
  while (await fs.exists(root, pathOf(folder, slug)) || await fs.exists(root, archivedPathOf(folder, slug))) slug = `${base}-${n++}`;
  return slug;
}

// Add a Note, Ask or Work to a Line, making the Line first when slug is empty or not there. Answers { slug, line }.
export async function appendLocalStation(root, folder, { slug = '', title = '', canvas = '', kind = 'note', text = '', agent = '' } = {}) {
  const words = String(text || '').trim();
  if (!words) throw Object.assign(new Error('Write something first.'), { code:'empty' });
  const now = new Date().toISOString();
  let line = slug ? await readLocalLine(root, folder, slug) : null;
  if (line?.archived) line = null;
  if (!line) {
    const name = String(title || '').trim() || titleFromText(words) || 'New line';
    const fresh = slug && cleanSlug(slug) && !(await fs.exists(root, pathOf(folder, cleanSlug(slug)))) && !(await fs.exists(root, archivedPathOf(folder, cleanSlug(slug))))
      ? cleanSlug(slug) : await freeSlug(root, folder, name);
    line = { slug:fresh, title:name, canvas, createdAt:now, updatedAt:now, stations:[] };
  }
  if (canvas && !line.canvas) line.canvas = canvas;
  line.stations.push({ id:`${kind}-${line.stations.length + 1}`, kind:KINDS[kind] ? kind : 'note', at:now, agent:kind === 'work' ? agent : '', text:words });
  line.updatedAt = now;
  await fs.write(root, pathOf(folder, line.slug), formatLocalLine(line));
  return { slug:line.slug, line };
}

export async function renameLocalLine(root, folder, slug, title) {
  const line = await readLocalLine(root, folder, slug);
  if (!line || line.archived) throw Object.assign(new Error('This line is not in the project any more.'), { code:'gone' });
  line.title = String(title || '').trim() || line.title;
  line.updatedAt = new Date().toISOString();
  await fs.write(root, pathOf(folder, line.slug), formatLocalLine(line));
  return line;
}

// Link a Line to its Canvas (kept when it already has one).
export async function setLocalLineCanvas(root, folder, slug, canvas) {
  const line = await readLocalLine(root, folder, slug);
  if (!line || line.archived || line.canvas === canvas) return line;
  if (line.canvas) return line;
  line.canvas = canvas;
  line.updatedAt = new Date().toISOString();
  await fs.write(root, pathOf(folder, line.slug), formatLocalLine(line));
  return line;
}

// Archive is always the person's choice: the file moves to lines/archived/ and stays there.
export async function archiveLocalLine(root, folder, slug) {
  const clean = cleanSlug(slug);
  if (!clean || !(await fs.exists(root, pathOf(folder, clean)))) throw Object.assign(new Error('This line is not in the project any more.'), { code:'gone' });
  let target = archivedPathOf(folder, clean), n = 2;
  while (await fs.exists(root, target)) target = archivedPathOf(folder, `${clean}-${n++}`);
  await fs.move(root, pathOf(folder, clean), target);
  return target;
}
