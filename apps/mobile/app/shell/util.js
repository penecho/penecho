// Small helpers every page uses: escaping, icons, times, the toast, and a safe Markdown renderer.
export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);
}
export const ic = (id, size = 16) => `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-${id}"/></svg>`;

export function timeAgo(value) {
  const at = typeof value === 'number' ? value : Date.parse(value);
  if (!Number.isFinite(at) || at <= 0) return '';
  const s = Math.max(1, Math.round((Date.now() - at) / 1000));
  if (s < 60) return 'now';
  const m = Math.round(s / 60); if (m < 60) return `${m}m`;
  const h = Math.round(m / 60); if (h < 24) return `${h}h`;
  const d = Math.round(h / 24);
  if (d === 1) return 'Yesterday';
  if (d < 7) return new Date(at).toLocaleDateString(undefined, { weekday:'short' });
  return new Date(at).toLocaleDateString(undefined, { month:'short', day:'numeric' });
}
export function bytes(n) {
  const v = Number(n) || 0;
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${Math.round(v / 1024)} KB`;
  if (v < 1024 ** 3) return `${(v / 1024 / 1024).toFixed(v < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  return `${(v / 1024 ** 3).toFixed(1)} GB`;
}
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const credits = n => `${Math.round(Number(n) || 0).toLocaleString('en-US')}`;

let toastTimer = 0;
export function toast(message, ms = 2600) {
  const el = $('#toast');
  if (!el) return;
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

export function slugify(text, fallback = 'item') {
  const slug = String(text || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9一-鿿]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return slug || fallback;
}
// A folder or file name the iPad, iCloud and Cloud all accept.
export function safeName(text, fallback = 'Untitled') {
  const name = String(text || '').replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 80);
  return name || fallback;
}

// ---------- Markdown (results, docs, memory): escaped first, then a small set of marks ----------
function inline(text) {
  const maths = [];
  // Math first, so its backslashes and stars are not read as Markdown.
  let raw = String(text).replace(/\\\((.+?)\\\)|\$\$(.+?)\$\$|(^|[^\\$\w])\$([^$\s][^$]*?[^$\s\\]|[^$\s])\$(?![\w$])/g, (m, a, b, pre, c) => {
    maths.push({ tex:a ?? b ?? c, display:b != null });
    return `${pre || ''}\u0002${maths.length - 1}\u0002`;
  });
  let s = esc(raw);
  const codes = [];
  s = s.replace(/`([^`]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g, (_, alt, src) => `<span class="md-img" data-src="${src}">${alt || 'Picture'}</span>`);
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)[^)]*\)/g, (_, label, href) => `<a href="${href}" data-md-link="${href}">${label}</a>`);
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
  s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[Number(i)]}</code>`);
  return s.replace(/\u0002(\d+)\u0002/g, (_, i) => { const m = maths[Number(i)]; return `<span class="mx${m.display ? ' mx-d' : ''}" data-tex="${esc(m.tex)}">${esc(m.tex)}</span>`; });
}
export function markdown(source = '') {
  const lines = String(source).replace(/\r\n?/g, '\n').replace(/<!--[\s\S]*?-->/g, '').split('\n');
  const out = [];
  let list = null, para = [], code = null, table = null;
  const flushPara = () => { if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; } };
  const flushList = () => { if (list) { out.push(`<${list.tag}>${list.items.map(i => `<li>${inline(i)}</li>`).join('')}</${list.tag}>`); list = null; } };
  const flushTable = () => {
    if (!table) return;
    const [head, ...rows] = table.filter(r => !/^\s*\|?\s*:?-{2,}/.test(r));
    const cells = r => r.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map(c => c.trim());
    out.push(`<div class="md-table"><table><thead><tr>${cells(head).map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${cells(r).map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
    table = null;
  };
  let math = null;
  for (const raw of lines) {
    if (math) {
      if (/^\s*(\$\$|\\\])\s*$/.test(raw)) { out.push(`<div class="mx mx-d" data-tex="${esc(math.join('\n'))}">${esc(math.join('\n'))}</div>`); math = null; } else math.push(raw);
      continue;
    }
    if (/^\s*(\$\$|\\\[)\s*$/.test(raw)) { flushPara(); flushList(); flushTable(); math = []; continue; }
    if (code) {
      if (/^```/.test(raw)) { out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`); code = null; } else code.push(raw);
      continue;
    }
    if (/^```/.test(raw)) { flushPara(); flushList(); flushTable(); code = []; continue; }
    if (/^\s*\|.*\|\s*$/.test(raw)) { flushPara(); flushList(); (table ||= []).push(raw); continue; }
    flushTable();
    const heading = /^(#{1,6})\s+(.*)$/.exec(raw);
    if (heading) { flushPara(); flushList(); const level = Math.min(6, heading[1].length + 2); out.push(`<h${level}>${inline(heading[2])}</h${level}>`); continue; }
    const bullet = /^\s*[-*+]\s+(?:\[[ xX]\]\s+)?(.*)$/.exec(raw), numbered = /^\s*\d+[.)]\s+(.*)$/.exec(raw);
    if (bullet || numbered) {
      flushPara();
      const tag = bullet ? 'ul' : 'ol';
      if (!list || list.tag !== tag) { flushList(); list = { tag, items:[] }; }
      list.items.push((bullet || numbered)[1]);
      continue;
    }
    if (/^>\s?/.test(raw)) { flushPara(); flushList(); out.push(`<blockquote>${inline(raw.replace(/^>\s?/, ''))}</blockquote>`); continue; }
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(raw)) { flushPara(); flushList(); out.push('<hr>'); continue; }
    if (!raw.trim()) { flushPara(); flushList(); continue; }
    if (list && /^\s{2,}\S/.test(raw)) { list.items[list.items.length - 1] += ` ${raw.trim()}`; continue; }
    flushList();
    para.push(raw.trim());
  }
  if (code) out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
  flushPara(); flushList(); flushTable();
  return out.join('\n');
}

// Strip Markdown down to one plain line (list snippets).
export function plain(text = '', max = 180) {
  const s = String(text).replace(/<!--[\s\S]*?-->/g, '').replace(/```[\s\S]*?```/g, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[#>*_`~|]/g, '').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max), space = cut.lastIndexOf(' ');
  return (space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/, '');
}

export function debounce(fn, ms) {
  let t = 0;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

// LaTeX in results and docs: the same MathJax the Canvas ships (canvas/vendor), loaded on first use.
let mathLoading = null;
function loadMath() {
  if (globalThis.MathJax?.tex2svgPromise) return Promise.resolve();
  if (mathLoading) return mathLoading;
  globalThis.MathJax = { tex:{ macros:{ bm:['\\boldsymbol{#1}', 1] } }, startup:{ typeset:false }, svg:{ fontCache:'none' } };
  mathLoading = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'canvas/vendor/mathjax-3.2.2/es5/tex-svg-full.js'; s.async = true;
    s.onload = () => Promise.resolve(globalThis.MathJax?.startup?.promise).then(resolve, reject);
    s.onerror = reject;
    document.head.append(s);
  });
  return mathLoading;
}
export async function typesetMath(root) {
  const items = [...root.querySelectorAll('.mx:not([data-done])')];
  if (!items.length) return;
  try { await loadMath(); } catch { return; }
  for (const el of items) {
    el.dataset.done = '1';
    try { const svg = await globalThis.MathJax.tex2svgPromise(el.dataset.tex, { display:el.classList.contains('mx-d') }); if (el.isConnected) { el.textContent = ''; el.append(svg); el.title = el.dataset.tex; } } catch { /* Left as text. */ }
  }
}
