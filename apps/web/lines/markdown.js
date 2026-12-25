// A Markdown reader that shows structure better than plain rendering, and always keeps the source one click away.
// ---------- LaTeX ----------
// Formulas stay as TeX in the page and MathJax draws them, loaded the first time one is on screen. Anything that looks like LaTeX is read as LaTeX: $…$, $$…$$, \(…\), \[…\], equation and align blocks, and a whole document pasted as it is.
const MATH_ENVS = 'equation|align|alignat|flalign|gather|multline|eqnarray|displaymath|split|cases|pmatrix|bmatrix|Bmatrix|vmatrix|Vmatrix|matrix';
const MATH_ENV_OPEN = new RegExp(`^\\\\begin\\{(${MATH_ENVS})(\\*?)\\}`);
const MATH_ENV_INLINE = new RegExp(`\\\\begin\\{(${MATH_ENVS})(\\*?)\\}([\\s\\S]*?)\\\\end\\{\\1\\2\\}`, 'g');
const MATH_BLOCK = new RegExp(`^\\s*(\\$\\$|\\\\\\[|\\\\begin\\{(?:${MATH_ENVS})\\*?\\})`);
const mathSpan = (tex, display) => {
  const trimmed = String(tex).trim();
  return `<span class="mx${display ? ' mx-d' : ''}" data-tex="${esc(trimmed).replace(/\n/g, '&#10;')}">${esc(trimmed)}</span>`;
};
const LOGOS = { LaTeX:'<span class="tex-logo">L<sup>a</sup>T<sub>e</sub>X</span>', TeX:'<span class="tex-logo">T<sub>e</sub>X</span>' };
// Unwrap equation/displaymath (MathJax 3 rejects displaymath); keep AMS environments intact so \tag and \nonumber work.
function envToDisplay(env, star, body) {
  if (env === 'equation' || env === 'displaymath') return body;
  return `\\begin{${env}${star}}${body}\\end{${env}${star}}`;
}
function findMathClose(line, close, from = 0) {
  let idx = line.indexOf(close, from);
  while (idx >= 0) {
    let slashes = 0;
    for (let k = idx - 1; k >= 0 && line[k] === '\\'; k--) slashes++;
    if (slashes % 2 === 0) return idx;
    idx = line.indexOf(close, idx + 1);
  }
  return -1;
}
function consumeMathBlock(lines, start) {
  const L = lines[start];
  if (!MATH_BLOCK.test(L)) return null;
  const open = L.trim();
  const env = open.match(MATH_ENV_OPEN);
  const close = open.startsWith('$$') ? '$$' : open.startsWith('\\[') ? '\\]' : `\\end{${env[1]}${env[2]}}`;
  const bodyStart = env ? env[0].length : 2;
  const sameLineClose = findMathClose(open, close, bodyStart);
  if (sameLineClose >= 0) {
    if (open.slice(sameLineClose + close.length).trim()) return null;
    let tex = open.slice(bodyStart, sameLineClose);
    if (env) tex = envToDisplay(env[1], env[2], tex);
    return { tex, end: start, tail: '' };
  }
  const parts = [open.slice(bodyStart)];
  for (let j = start + 1; j < lines.length; j++) {
    const closeIdx = findMathClose(lines[j], close);
    if (closeIdx >= 0) {
      parts.push(lines[j].slice(0, closeIdx));
      let tex = parts.join('\n');
      if (env) tex = envToDisplay(env[1], env[2], tex);
      return { tex, end: j, tail: lines[j].slice(closeIdx + close.length).trim() };
    }
    parts.push(lines[j]);
  }
  return null;
}
// A LaTeX document pasted as it is: its body, sections, emphasis and lists become Markdown, and its formulas are left for MathJax. Plain Markdown is returned untouched.
function texPrep(src) {
  let s = String(src ?? '');
  if (!/\\(documentclass|begin\{document\}|(sub)*section\*?\{|maketitle|usepackage|begin\{(itemize|enumerate)\})/.test(s)) return s;
  const held = [], hold = t => `\u0001${held.push(t) - 1}\u0001`;
  s = s.replace(MATH_ENV_INLINE, (_, env, star, body) => hold(`\n$$${envToDisplay(env, star, body)}$$\n`))
    .replace(/\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|\$[^$\n]+\$/g, m => hold(m));
  const body = s.match(/\\begin\{document\}([\s\S]*?)(?:\\end\{document\}|$)/);
  if (body) s = body[1];
  s = s.replace(/\\(documentclass|usepackage)(\[[^\]]*\])?\{[^}]*\}/g, '')
    .replace(/\\title\{([^}]*)\}/g, '\n# $1\n').replace(/\\(author|date)\{[^}]*\}/g, '').replace(/\\maketitle\b/g, '')
    .replace(/\\((?:sub)*)section\*?\{([^}]*)\}/g, (_, sub, t) => `\n\n${'#'.repeat(Math.min(4, 2 + sub.length / 3))} ${t}\n\n`)
    .replace(/\\textbf\{([^}]*)\}/g, '**$1**').replace(/\\(?:emph|textit)\{([^}]*)\}/g, '*$1*').replace(/\\texttt\{([^}]*)\}/g, '`$1`')
    .replace(/\\(begin|end)\{(itemize|enumerate)\}/g, '\n').replace(/\\item\s*/g, '\n- ')
    .replace(/\\\\\s*/g, '\n').replace(/\\par\b/g, '\n\n').replace(/\\(noindent|centering)\b/g, '');
  return s.replace(/\u0001(\d+)\u0001/g, (_, n) => held[+n]).replace(/[ \t]*\n[ \t]*(?=\$\$)/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
// Holds every formula in some words, so the rest can be escaped or read as Markdown.
function holdMath(s, hold, display = true) {
  return s.replace(/\$\$((?:\\[\s\S]|(?!\$\$)[^\\])+?)\$\$|\\\[((?:\\[\s\S]|[^\\])+?)\\\]/g, (_, a, b) => hold(mathSpan(a ?? b, display)))
    .replace(MATH_ENV_INLINE, (_, env, star, body) => hold(mathSpan(envToDisplay(env, star, body), display)))
    .replace(/\\\(((?:\\[\s\S]|[^\\])+?)\\\)/g, (_, t) => hold(mathSpan(t, false)))
    .replace(/(^|[^\\$\w])\$(?!\s)((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/g, (_, pre, t) => pre + hold(mathSpan(t, false)))
    .replace(/\\(LaTeX|TeX)\b(\{\})?/g, (_, k) => hold(LOGOS[k]));
}
// Split a Markdown table row without breaking pipes inside inline code or math spans.
function splitTableCells(line) {
  const held = [], hold = raw => `\u0000${held.push(raw) - 1}\u0000`;
  const s = String(line ?? '').trim().replace(/^\|/, '').replace(/(^|[^\\])((?:\\\\)*)\|$/, '$1$2')
    .replace(/`([^`\n]+)`/g, m => hold(m))
    .replace(/\$\$(?:\\[\s\S]|(?!\$\$)[^\\])+?\$\$|\\\[(?:\\[\s\S]|[^\\])+?\\\]|\\\((?:\\[\s\S]|[^\\])+?\\\)/g, m => hold(m))
    .replace(/(^|[^\\$\w])(\$(?!\s)(?:\\.|[^$\\\n])+?(?<!\s)\$(?!\d))/g, (_, pre, m) => pre + hold(m));
  return s.split(/(?<!\\)\|/).map(c => c.replace(/\\\|/g, '|').replace(/\u0000(\d+)\u0000/g, (_, n) => held[+n]).trim());
}
// Formulas in words that are not Markdown, such as the words under a stop on the map.
function texInline(text) {
  const held = [], hold = h => `\u0000${held.push(h) - 1}\u0000`;
  return esc(holdMath(String(text ?? ''), hold, false)).replace(/\u0000(\d+)\u0000/g, (_, n) => held[+n]);
}
const MathTex = {
  loading: null,
  queue: Promise.resolve(),
  load() {
    if (window.MathJax?.tex2svgPromise || window.MathJax?.tex2svg) return Promise.resolve();
    if (this.loading) return this.loading;
    window.MathJax = {
      tex: { macros: { bm: ['\\boldsymbol{#1}', 1] } },
      startup: { typeset: false },
      svg: { fontCache: 'none' },
    };
    this.loading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'vendor/mathjax-3.2.2/es5/tex-svg-full.js'; s.async = true;
      s.onload = () => Promise.resolve(window.MathJax?.startup?.promise).then(resolve, reject);
      s.onerror = reject;
      document.head.append(s);
    });
    return this.loading;
  },
  async renderOne(el) {
    if (el.dataset.done || !el.isConnected) return;
    el.dataset.done = '1';
    const tex = el.dataset.tex ?? '';
    const opts = { display: el.classList.contains('mx-d') };
    try {
      const mj = window.MathJax;
      const svg = typeof mj?.tex2svgPromise === 'function'
        ? await mj.tex2svgPromise(tex, opts)
        : mj.tex2svg(tex, opts);
      if (!el.isConnected) return;
      el.textContent = '';
      el.append(svg);
      el.title = tex;
    } catch {
      if (el.isConnected) el.classList.add('mx-bad');
    }
  },
  run(root = document) {
    const list = [...root.querySelectorAll('.mx:not([data-done])')];
    if (!list.length) return Promise.resolve();
    this.queue = this.queue.then(() => this.load()).then(async () => {
      for (const el of list) await this.renderOne(el);
    }).catch(() => { this.loading = null; });
    return this.queue;
  },
};
// Whatever draws a page, the formulas on it are drawn once it is there.
const mathWatch = typeof MutationObserver === 'function' ? new MutationObserver(() => { clearTimeout(mathWatch.t); mathWatch.t = setTimeout(() => MathTex.run(), 20); }) : null;
if (mathWatch && typeof document !== 'undefined') {
  if (document.body) mathWatch.observe(document.body, { childList:true, subtree:true });
  else addEventListener('DOMContentLoaded', () => mathWatch.observe(document.body, { childList:true, subtree:true }));
}

function mdIndentWidth(ws) {
  let w = 0;
  for (let k = 0; k < ws.length; k++) w += ws[k] === '\t' ? 4 - (w % 4) : 1;
  return w;
}

function parseMd(src, { breaks = false } = {}) {
  const lines = String(src ?? '').replace(/\r\n?/g, '\n').split('\n'), out = [];
  let i = 0;
  const isStart = idx => /^(<!--|#{1,4}\s|\s{0,3}(?:`{3,}|~{3,})|>\s?|\s*([-*]|\d+[.)])\s+|!\[[^\]]*\]\([^)]+\)\s*$|(-{3,}|\*{3,})\s*$)/.test(lines[idx]) || /^\|.*\|\s*$/.test(lines[idx]) || Boolean(consumeMathBlock(lines, idx));
  if (lines[0] === '---') {
    let j = 1; const meta = [];
    while (j < lines.length && lines[j] !== '---') { const m = lines[j].match(/^([\w ]+):\s*(.*)$/); if (m) meta.push([m[1], m[2].replace(/^"(.*)"$/, '$1')]); j++; }
    out.push({ t: 'meta', meta, a: 0, b: j }); i = j + 1;
  }
  while (i < lines.length) {
    const L = lines[i]; let m;
    if (!L.trim()) { i++; continue; }
    // HTML comments are for agents. Viewers hide them, so the reader does too.
    if (/^<!--/.test(L)) { while (i < lines.length && !lines[i].includes('-->')) i++; i++; continue; }
    if ((m = L.match(/^\s{0,3}(`{3,}|~{3,})([^\s`~]*)/))) {
      const ch = m[1][0], minLen = m[1].length, closeRe = new RegExp(`^\\s{0,3}${ch}{${minLen},}\\s*$`);
      let j = i + 1; const code = [];
      while (j < lines.length && !closeRe.test(lines[j])) code.push(lines[j++]);
      out.push({ t: 'code', lang: m[2], code: code.join('\n'), a: i, b: j }); i = j + 1; continue;
    }
    const math = consumeMathBlock(lines, i);
    if (math) {
      out.push({ t: 'math', tex: math.tex, a: i, b: math.end });
      if (math.tail) out.push({ t: 'p', text: math.tail, a: math.end, b: math.end });
      i = math.end + 1; continue;
    }
    if ((m = L.match(/^(#{1,4})\s+(.*)$/))) { out.push({ t: 'h', lvl: m[1].length, text: m[2], a: i, b: i }); i++; continue; }
    if (/^(-{3,}|\*{3,})\s*$/.test(L)) { out.push({ t: 'hr', a: i, b: i }); i++; continue; }
    if (/^>\s?/.test(L)) {
      let j = i; const q = [];
      while (j < lines.length && /^>\s?/.test(lines[j])) q.push(lines[j++].replace(/^>\s?/, ''));
      const cm = q[0] && q[0].match(/^\[!(\w+)\]\s*(.*)$/);
      out.push({ t: 'quote', kind: cm ? cm[1].toLowerCase() : null, title: cm ? cm[2] : null, lines: cm ? q.slice(1) : q, a: i, b: j - 1 }); i = j; continue;
    }
    if (/^\|.*\|\s*$/.test(L) && /^\|?[\s:|-]+\|?\s*$/.test(lines[i + 1] || '') && isMdTableSeparator(splitTableCells(lines[i + 1]))) {
      const head = splitTableCells(L), aligns = mdTableAligns(splitTableCells(lines[i + 1])), rows = []; let j = i + 2;
      while (j < lines.length && /^\|.*\|\s*$/.test(lines[j])) rows.push(splitTableCells(lines[j++]));
      out.push({ t: 'table', head, rows, aligns, a: i, b: j - 1 }); i = j; continue;
    }
    if ((m = L.match(/^!\[([^\]]*)\]\(([^)]+)\)\s*$/))) { out.push({ t: 'figure', alt: m[1], src: m[2], a: i, b: i }); i++; continue; }
    if (/^\s*([-*]|\d+[.)])\s+/.test(L)) {
      let j = i; const items = [];
      const first = L.match(/^(\s*)([-*]|\d+[.)])\s+(.*)$/);
      const baseIndent = mdIndentWidth(first[1]);
      const ordered = /^\d+[.)]$/.test(first[2]);
      while (j < lines.length) {
        const im = lines[j].match(/^(\s*)([-*]|\d+[.)])\s+(.*)$/);
        if (im) {
          const indent = mdIndentWidth(im[1]);
          const itemOrdered = /^\d+[.)]$/.test(im[2]);
          if (items.length && indent <= baseIndent && itemOrdered !== ordered) break;
          const tm = im[3].match(/^\[( |x|X)\]\s+(.*)$/);
          items.push({ line: j, indent, ordered: itemOrdered, text: tm ? tm[2] : im[3], rawText: tm ? tm[2] : null, task: tm ? tm[1].toLowerCase() === 'x' : null, marker: im[2] }); j++;
        } else if (lines[j].trim() && mdIndentWidth((lines[j].match(/^\s*/) || [''])[0]) >= 2 && items.length) {
          items[items.length - 1].text += ' ' + lines[j].trim(); j++;
        } else if (!lines[j].trim()) {
          let k = j;
          while (k < lines.length && !lines[k].trim()) k++;
          const next = (lines[k] || '').match(/^(\s*)([-*]|\d+[.)])\s+(.*)$/);
          if (!next) break;
          const nextIndent = mdIndentWidth(next[1]);
          const nextOrdered = /^\d+[.)]$/.test(next[2]);
          if (nextIndent > baseIndent || (ordered && nextOrdered)) { j = k; continue; }
          break;
        } else break;
      }
      let end = j - 1; while (end > i && !lines[end].trim()) end--;
      out.push({ t: 'list', ordered, items, a: i, b: end }); i = j; continue;
    }
    let j = i; const para = [];
    while (j < lines.length && lines[j].trim() && (j === i || !isStart(j))) para.push(lines[j++]);
    out.push({ t: 'p', text: para.join(breaks ? '\n' : ' '), a: i, b: j - 1 }); i = j;
  }
  return out;
}

const MDC = { doc: null, section: '', previewLinks:false, interactive:false, taskIndex:0, aboveSteps:true, questionText:'' };
const TASK_LIST_ITEM = /^(\s*(?:[-*]|\d+[.)])\s+\[)( |x|X)(\]\s+)(.*?)(\r?)$/;
const MD_STEP_HEAD = /^(?:(?:Ask|Note|Canvas)(?:\s*·\s*.*)?|(?:\[[ xX]\]\s+)?(?:Work|Grill|Prototype|Review|Discuss|Spec|Build|Check|Read|Outline|Slides|Draft|Deploy|Merge)(?:\s+\d+)?(?:\s*·\s*.*)?)$/i;
function toggleTaskInMd(text, index, checked, expected = '') {
  if (!Number.isInteger(index) || index < 0) return String(text ?? '');
  const lines = String(text ?? '').split('\n');
  const cleanLines = lines.map(raw => raw.replace(/\r$/, ''));
  const found = [];
  let fence = false, comment = false, inList = false;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i], line = cleanLines[i];
    if (comment) { if (line.includes('-->')) comment = false; continue; }
    if (!fence && /^<!--/.test(line)) { if (!line.includes('-->')) comment = true; inList = false; continue; }
    if (/^```/.test(line)) { fence = !fence; inList = false; continue; }
    if (fence) continue;
    if (!line.trim()) { inList = false; continue; }
    if (inList && /^\s{2,}/.test(line) && !/^\s*(?:[-*]|\d+[.)])\s+/.test(line)) continue;
    if (!inList) {
      const math = consumeMathBlock(cleanLines, i);
      if (math) { i = math.end; continue; }
    }
    if (/^\s*(?:[-*]|\d+[.)])\s+/.test(line)) {
      inList = true;
      const m = raw.match(TASK_LIST_ITEM);
      if (m) found.push({ i, m, text: m[4].trim() });
      continue;
    }
    inList = false;
  }
  const want = typeof expected === 'string' ? expected.trim() : '';
  let hit = found[index] || null;
  if (want && (!hit || hit.text !== want)) {
    const matches = found.filter(t => t.text === want);
    hit = matches.length === 1 ? matches[0] : null;
  }
  if (!hit) return String(text ?? '');
  const m = hit.m;
  lines[hit.i] = `${m[1]}${checked ? 'x' : ' '}${m[3]}${m[4]}${m[5]}`;
  return lines.join('\n');
}
function toggleTaskLineInDoc(md, lineIndex, checked, expected = '') {
  const lines = String(md ?? '').split('\n');
  if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= lines.length) return null;
  const m = lines[lineIndex].match(TASK_LIST_ITEM);
  if (!m) return null;
  const want = typeof expected === 'string' ? expected.trim() : '';
  if (want && m[4].trim() !== want) return null;
  lines[lineIndex] = `${m[1]}${checked ? 'x' : ' '}${m[3]}${m[4]}${m[5]}`;
  return { line: `${m[1]}${checked ? 'x' : ' '}${m[3]}${m[4]}`, md: lines.join('\n') };
}
const mdPath = src => MDC.doc ? linkedPath(MDC.doc.path, src) : src;
const FILE_ICON = name => /\.(png|jpe?g|gif|webp|svg|heic)$/i.test(name) ? 'image' : /\.(pptx?|key)$/i.test(name) ? 'slides' : /\.(md|txt|docx?|pdf)$/i.test(name) ? 'doc' : 'file';

// Keep the bytes between links intact (code and math may already be held in slots).
function replaceMarkdownLinks(text, render) {
  let start = 0, out = '';
  for (const link of LINE_STATUS.markdownLinks(text)) {
    out += text.slice(start, link.start) + render(link);
    start = link.end;
  }
  return out + text.slice(start);
}
function workDocPath(p, detail, href) {
  const path = LINE_STATUS.linkedFilePath(href);
  if (!path) return '';
  const root = (p.vault?.path || '').replace(/\\/g, '/').replace(/\/+$/, '');
  if (/^(?:\/|[a-z]:\/|~\/)/i.test(path)) {
    const windows = /^[a-z]:\//i.test(root);
    const under = root && (windows ? path.toLowerCase().startsWith(root.toLowerCase() + '/') : path.startsWith(root + '/'));
    // Synced Works can still refer to their original absolute Work path after moving to Cloud.
    const rel = under ? path.slice(root.length + 1) : !root && path.endsWith('/' + detail) ? detail : '';
    return rel && fileEntry(p, rel) ? rel : '';
  }
  // Keep a leading marker so climbing above the docs folder cannot accidentally point to a different project file.
  const based = resolvePath('@/' + detail, path);
  const relative = based.startsWith('@/') ? based.slice(2) : '';
  return relative && fileEntry(p, relative) ? relative : fileEntry(p, path) ? path : '';
}
function workFileAnchor(label, href, p, doc) {
  if (!doc?.path) return '';
  const path = workDocPath(p, doc.path, href);
  if (path) {
    const url = /\.md$/i.test(path) && !EMBED ? '#' + routeToHash({ view:'doc', doc:path }) : fileUrl(p, path);
    return `<a href="${esc(url)}" target="_blank" rel="noopener" data-act="preview-work-file" data-path="${esc(path)}">${esc(label)}</a>`;
  }
  if (!doc.codeLinks?.has(href) || HOSTED) return '';
  const file = LINE_STATUS.linkedFilePath(href);
  const url = apiUrl(`${pathFor(p.id)}/result-file?doc=${encodeURIComponent(doc.path)}&href=${encodeURIComponent(href)}`);
  return `<a href="${esc(url)}" target="_blank" rel="noopener" data-act="preview-work-file" data-name="${esc(file.split('/').pop())}">${esc(label)}</a>`;
}
ACT['preview-work-file'] = async (el, { path = el.dataset.path || el.dataset.doc, resolveAnchor } = {}) => {
  const p = project(), box = $('#lightbox');
  if (el instanceof Node && !box.contains(el)) {
    const app = $('#app'), wasInert = app.inert;
    app.inert = true;
    box.addEventListener('penecho-lightbox-closed', () => {
      app.inert = wasInert;
      const anchor = resolveAnchor ? resolveAnchor() : el;
      if (anchor instanceof Node) anchor.focus?.({ preventScroll:true });
    }, { once:true });
  }
  if (!path) {
    openLightbox(p, { name:el.dataset.name, url:el.href, workFile:true });
  } else if (/\.md$/i.test(path)) {
    // Show the shell immediately so a later click or dismissal wins over a slow read.
    const title = path.split('/').pop();
    showViewer(title, '', true);
    const body = $('.viewer-body', box);
    $('.viewer-tools', box).hidden = true;
    body.setAttribute('role', 'status');
    body.textContent = 'Loading…';
    try {
      const doc = await loadDoc(p, path);
      if (body.isConnected) showViewer(title, doc.md, true, doc);
    } catch (error) { if (body.isConnected) body.textContent = error.message; }
  } else {
    openLightbox(p, path);
  }
};
function inlineMd(text, p, { breaks = false } = {}) {
  const slots = [];
  const hold = html => { slots.push(html); return `\u0000${slots.length - 1}\u0000`; };
  const unhold = html => html.replace(/\u0000(\d+)\u0000/g, (_, n) => slots[+n] || '');
  const emphasize = escaped => escaped
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(（])\*([^*\s\n](?:[^*\n]*[^*\s\n])?)\*(?=$|[\s.,;:!?)\]）】])/g, '$1<em>$2</em>');
  let s = String(text);
  s = s.replace(/`([^`]+)`/g, (_, c) => hold(`<code>${esc(c)}</code>`));
  s = holdMath(s, hold);
  if (MDC.previewLinks || (MDC.doc?.kind === 'detail' && MDC.section === 'Result')) {
    s = replaceMarkdownLinks(s, link => {
      if (link.image) return s.slice(link.start, link.end);
      const html = /^https?:\/\//i.test(link.href)
        ? `<a href="${esc(link.href)}" target="_blank" rel="noopener">${emphasize(esc(link.name))}</a>`
        : workFileAnchor(link.name, link.href, p, MDC.doc) || esc(link.name);
      return hold(unhold(html));
    });
  }
  s = s.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_, alt, src) => hold(`<img class="md-inline-img" alt="${esc(alt)}" src="${esc(assetUrl(p, mdPath(src)))}">`));
  s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, href) => {
    if (/^https?:/.test(href)) return hold(unhold(`<a href="${esc(href)}" target="_blank" rel="noopener">${emphasize(esc(label))}</a>`));
    const path = mdPath(href), d = p && docByPath(p, path);
    if (d) return hold(unhold(`<button type="button" class="doc-ref" data-act="open-doc" data-doc="${esc(d.path)}">${ic('doc', 14)}<span>${esc(label)}</span></button>`));
    return hold(unhold(`<button type="button" class="file-ref" data-act="open-asset" data-path="${esc(path)}">${ic(FILE_ICON(path), 15)}<span>${esc(label)}</span></button>`));
  });
  s = emphasize(esc(s));
  s = s.replace(/(^|[\s(])@([a-z][\w-]{1,30})\b/gi, (_, a, id) => `${a}<span class="mention">${av(id.toLowerCase(), 18)}${esc(agentInfo(id.toLowerCase()).name)}</span>`);
  s = s.replace(/\b([A-Z]{2}-\d{1,5})\b/g, (m, code) => {
    const line = p && allLines(p).find(x => x.code === code);
    if (line && MDC.previewLinks) return `<button type="button" class="line-ref" data-act="preview-work-file" data-path="${esc(line.topicPath)}">${code}</button>`;
    return line ? `<button type="button" class="line-ref" data-act="open-line" data-line="${esc(line.id)}">${code}</button>` : code;
  });
  if (breaks) s = s.replace(/\n/g, '<br>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, n) => slots[+n]);
}

// Tables size their columns from what is in them, the same way for every script:
// - each column gets a floor as wide as its widest cell, capped at a readable width (CSS --md-floor-cap),
//   so short Chinese labels never stack one character per line and prose never squeezes below a readable width;
// - short cells never wrap; long paths and links break after their own separators;
// - when the floors do not fit, the wrapper scrolls sideways instead of crushing columns.
// em; wider tables get a lower cap so more columns fit before the table scrolls. The CSS cap can only lower it.
const mdTableFloorMax = count => count >= 6 ? 8 : count === 5 ? 9 : 10;
const MD_TABLE_NOWRAP = 6;       // em; cells this short always stay on one line
const MD_TABLE_SEP = /^:?-+:?$/;
const mdTableAligns = cells => cells.map(c => /^:-+:$/.test(c) ? 'center' : /^-+:$/.test(c) ? 'right' : /^:-+$/.test(c) ? 'left' : '');
const isMdTableSeparator = cells => cells.length > 0 && cells.every(c => MD_TABLE_SEP.test(c));
// About how many em a cell's text takes on one line in the UI font.
function mdTextWidth(cell) {
  const text = String(cell ?? '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\\([\\|`*_$])/g, '$1')
    .replace(/[*_`~]/g, '')
    .replace(/<[^>]+>/g, '')
    .trim();
  let em = 0;
  for (const ch of text) {
    if (/[\uFE00-\uFE0F\u200B-\u200D]/.test(ch)) continue;
    if (/\p{Extended_Pictographic}/u.test(ch)) em += 1.25;
    else if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303F\uFF01-\uFF60\uFFE0-\uFFE6]/u.test(ch)) em += 1;
    else if (/\s/.test(ch)) em += 0.28;
    else if (/[iljtfrI.,:;'!|()[\]]/.test(ch)) em += 0.32;
    else if (/[mwMW@%]/.test(ch)) em += 0.86;
    else if (/[A-Z]/.test(ch)) em += 0.68;
    else if (/[0-9]/.test(ch)) em += 0.6;
    else em += 0.56;
  }
  return em;
}
// Let long unbroken runs (paths, URLs, identifiers) wrap after / . _ - ? = without changing their text.
function mdBreakLongRuns(html) {
  if (/<math|class="katex|data-tex=/.test(html)) return html;
  return html.replace(/(^|>)([^<]+)/g, (_, gt, text) => gt + text.replace(/[^\s<>]{18,}/g, run =>
    run.replace(/([/._?=-]+)(?=[^\s/._?=-])/g, '$1<wbr>')));
}
function markdownTableHTML(head, rows, inline, aligns = []) {
  const count = head.length;
  const fit = row => Array.from({ length:count }, (_, i) => row[i] ?? '');
  const body = rows.map(fit);
  const width = [fit(head), ...body].map(row => row.map(mdTextWidth));
  const floors = Array.from({ length:count }, (_, i) => {
    // Headers are bold; a small margin keeps estimates from leaving one character on a second line.
    const widest = Math.max(width[0][i] * 1.06, ...width.slice(1).map(row => row[i]));
    return widest ? Math.min(mdTableFloorMax(count), Math.round((widest * 1.06 + 0.3) * 10) / 10) : 0;
  });
  const cell = (tag, text, i, w, isHead) => {
    const style = [isHead && floors[i] ? `--md-floor:${floors[i]}em` : '', aligns[i] && aligns[i] !== 'left' ? `text-align:${aligns[i]}` : ''].filter(Boolean).join(';');
    const cls = w && w <= MD_TABLE_NOWRAP ? ' class="md-nw"' : '';
    return `<${tag}${cls}${style ? ` style="${style}"` : ''}>${mdBreakLongRuns(inline(text))}</${tag}>`;
  };
  return `<table><thead><tr>${fit(head).map((c, i) => cell('th', c, i, width[0][i], true)).join('')}</tr></thead>`
    + `<tbody>${body.map((row, r) => `<tr>${row.map((c, i) => cell('td', c, i, width[r + 1][i], false)).join('')}</tr>`).join('')}</tbody></table>`;
}

const isOrderedListItem = (it, fallbackOrdered = false) =>
  typeof it.ordered === 'boolean' ? it.ordered : (it.marker != null ? /^\d+[.)]$/.test(String(it.marker)) : Boolean(fallbackOrdered));

function buildListTree(items, fallbackOrdered = false) {
  if (!items.length) return null;
  const first = items[0];
  const firstOrdered = isOrderedListItem(first, fallbackOrdered);
  const root = {
    ordered: firstOrdered,
    start: firstOrdered ? (parseInt(first.marker, 10) || 1) : 1,
    indent: first.indent || 0,
    items: [],
  };
  const stack = [root];
  for (const it of items) {
    const indent = it.indent || 0;
    const ordered = isOrderedListItem(it, fallbackOrdered);
    const start = ordered ? (parseInt(it.marker, 10) || 1) : 1;
    while (stack.length > 1 && indent < stack[stack.length - 1].indent) stack.pop();
    let top = stack[stack.length - 1];
    if (indent > top.indent && top.items.length) {
      const parentItem = top.items[top.items.length - 1];
      const prevChild = parentItem.children[parentItem.children.length - 1];
      if (prevChild && prevChild.ordered === ordered && indent < prevChild.indent) {
        prevChild.indent = indent;
        stack.push(prevChild);
        top = prevChild;
      } else {
        const child = { ordered, start, indent, items: [] };
        parentItem.children.push(child);
        stack.push(child);
        top = child;
      }
    } else if (stack.length > 1 && ordered !== top.ordered) {
      stack.pop();
      const parent = stack[stack.length - 1];
      const parentItem = parent.items[parent.items.length - 1];
      const siblingList = { ordered, start, indent, items: [] };
      parentItem.children.push(siblingList);
      stack.push(siblingList);
      top = siblingList;
    }
    top.items.push({ item: it, children: [] });
  }
  return root;
}

function renderListNode(node, p, locked, attrs = '') {
  const tasks = node.items.some(entry => entry.item.task != null);
  const tag = node.ordered ? 'ol' : 'ul';
  const startAttr = node.ordered && node.start > 1 ? ` start="${node.start}"` : '';
  const cls = tasks ? 'md-list tasks' : 'md-list';
  return `<${tag} class="${cls}"${startAttr}${attrs}>${node.items.map(entry => {
    const it = entry.item;
    const nested = entry.children.map(child => renderListNode(child, p, locked)).join('');
    if (it.task == null) return `<li>${inlineMd(it.text, p)}${nested}</li>`;
    const question = MDC.doc?.kind === 'topic' && MDC.questionLines?.get(it.line);
    const inQuestions = MDC.doc?.kind === 'topic' && MDC.section === 'Questions for you';
    const prompt = question?.text || (inQuestions ? MDC.questionText : '');
    const source = (question || inQuestions) && MDC.doc.hash;
    const disabled = locked || (inQuestions && MDC.questionLines && !question);
    return `<li class="task ${it.task ? 'done' : ''}"><label><input type="checkbox" data-task-line="${it.line}" data-task-index="${MDC.taskIndex++}" data-task-text="${esc(it.rawText ?? it.text)}"${prompt ? ` data-question-text="${esc(prompt)}"` : ''}${source ? ` data-question-source="${esc(source)}"` : ''} ${it.task ? 'checked' : ''} ${disabled ? 'disabled' : ''}><span>${inlineMd(it.text, p)}</span></label>${nested}</li>`;
  }).join('')}</${tag}>`;
}

function blockHTML(b, p, opts) {
  const src = `data-a="${b.a}" data-b="${b.b}"`;
  if (b.t === 'p') {
    return `<p class="md-p" ${src}>${inlineMd(b.text, p, { breaks: true })}</p>`;
  }
  if (b.t === 'math') return `<div class="md-math" ${src}>${mathSpan(b.tex, true)}</div>`;
  if (b.t === 'h') return `<h${b.lvl + 1} class="md-h${b.lvl}" ${src}>${inlineMd(b.text, p)}</h${b.lvl + 1}>`;
  if (b.t === 'hr') return `<hr ${src}>`;
  if (b.t === 'code') {
    const lang = b.lang || 'text';
    return `<figure class="md-code" data-lang="${esc(lang)}" ${src}><figcaption><span class="md-code-lang" data-no-i18n>${esc(lang)}</span><span class="md-code-acts"><button type="button" class="md-code-btn" data-act="refer-code" title="Refer in reply" aria-label="Refer in reply">${ic('at', 14)}</button><button type="button" class="md-code-btn" data-act="copy-code" title="Copy code" aria-label="Copy code">${ic('copy', 14)}</button></span></figcaption><pre><code>${esc(b.code)}</code></pre></figure>`;
  }
  if (b.t === 'figure') {
    const path = mdPath(b.src), url = assetUrl(p, path), c = p && canvasByPath(p, path);
    if (c) return `<figure class="md-fig is-canvas" ${src}><button type="button" class="fig-img" data-act="open-canvas" data-canvas="${esc(c.source)}" data-doc="${esc(MDC.doc?.path || '')}" aria-label="Edit ${esc(b.alt)} on the Canvas"><img alt="${esc(b.alt)}" src="${esc(url)}"></button><figcaption><strong>${esc(b.alt)}</strong><span>${esc(path)}</span>${pptDownloadButton(c, 'btn sm fig-edit')}<button type="button" class="btn sm fig-edit" data-act="open-canvas" data-canvas="${esc(c.source)}" data-doc="${esc(MDC.doc?.path || '')}">${ic('pen', 14)}Edit on Canvas</button></figcaption></figure>`;
    return `<figure class="md-fig" ${src}>${url ? `<img alt="${esc(b.alt)}" src="${esc(url)}">` : `<div class="md-missing">${ic('image', 22)}${esc(path)}</div>`}<figcaption>${esc(b.alt)}<span>${esc(path)}</span></figcaption></figure>`;
  }
  if (b.t === 'table') {
    return `<div class="md-table" ${src}>${markdownTableHTML(b.head, b.rows, cell => inlineMd(cell, p), b.aligns)}</div>`;
  }
  if (b.t === 'quote') {
    if (b.kind === 'status') {
      const l = MDC.doc && p && lineOfDoc(p, MDC.doc), rest = l ? b.lines.filter(x => !/^(Finished|Next):/.test(x)) : b.lines;
      return `<aside class="callout c-status" ${src}><div class="c-body"><div class="c-title">${inlineMd(b.title || '', p)}</div>${l ? statusDots(l) : ''}${rest.map(x => `<p>${inlineMd(x, p)}</p>`).join('')}</div></aside>`;
    }
    if (b.kind) {
      const icon = { decision: 'check', note: 'hint', warning: 'hint' }[b.kind] || 'hint';
      const tail = (b.lines.join(' ').match(/((?:@\w+|[A-Z]{2}-\d+)(?:\s*·\s*(?:@\w+|[A-Z]{2}-\d+))*)\s*$/) || [])[1] || '';
      const body = tail ? b.lines.join(' ').slice(0, -tail.length).trim() : b.lines.join(' ');
      return `<aside class="callout c-${esc(b.kind)}" ${src}><div class="c-icon">${ic(icon, 16)}</div><div class="c-body"><div class="c-kind">${esc(b.kind[0].toUpperCase() + b.kind.slice(1))}</div><div class="c-title">${inlineMd(b.title || '', p)}</div>${body ? `<p>${inlineMd(body, p)}</p>` : ''}${tail ? `<div class="c-tail">${inlineMd(tail, p)}</div>` : ''}</div></aside>`;
    }
    return `<blockquote class="md-quote" ${src}>${inlineMd(b.lines.join(' '), p)}</blockquote>`;
  }
  if (b.t === 'list') {
    const isFlat = b.items.length > 0 && b.items.every(it => (it.indent || 0) === (b.items[0].indent || 0));
    const defs = !b.ordered && isFlat && b.items.length > 1 && b.items.every(it => it.task == null && /^\*\*[^*]+:\*\*/.test(it.text));
    if (defs) {
      return `<dl class="md-defs" ${src}>${b.items.map(it => { const m = it.text.match(/^\*\*([^*]+):\*\*\s*(.*)$/); return `<div><dt>${inlineMd(m[1], p)}</dt><dd>${inlineMd(m[2], p)}</dd></div>`; }).join('')}</dl>`;
    }
    const locked = !MDC.interactive || (MDC.doc?.generated && MDC.section !== 'Questions for you');
    const tree = buildListTree(b.items, b.ordered);
    return tree ? renderListNode(tree, p, locked, ` ${src}`) : '';
  }
  return '';
}

function metaStrip(b, p) {
  return `<div class="md-meta" data-a="${b.a}" data-b="${b.b}">${b.meta.filter(([k]) => k !== 'topic' || /\.md$/.test(b.meta.find(x => x[0] === k)[1])).map(([k, v]) => `<div><span>${esc(k[0].toUpperCase() + k.slice(1))}</span><strong>${inlineMd(/\.md$/.test(v) ? `[${v}](${v})` : v, p)}</strong></div>`).join('')}</div>`;
}

// ---------- Hints first (Study Tasks) ----------
// An answer written with Hints first on gives a hint, then puts the whole solution in <details><summary>Full solution</summary>…</details>.
// Only that one block is read, and only for a Work sent with Hints first on (on): everywhere else, and for any other HTML, the words
// stay text. The summary is text, the inside is drawn by the same renderer as the rest (so Markdown, still escaped). A fold with no
// end, as while the answer is still streaming (live) or when the agent left it open, folds everything after it, so the solution
// never shows before you open it. A tag cut in half at the end of a live answer is not shown at all.
const HINT_FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const HINT_OPEN = /^\s*<details(?:\s+open)?\s*>(.*)$/i;
const HINT_SUMMARY = /^\s*<summary>(.*?)<\/summary>(.*)$/i;
const HINT_CLOSE = /^(.*?)<\/details>(.*)$/i;
const HINT_TAG = /<details(?:\s+open)?\s*>/gi;
const hintLabel = () => (typeof linesT === 'function' ? linesT('Full solution') : 'Full solution');
// Where a fold starts on a line: at its start, or after a hint written on the same line. A tag inside `inline code` is code.
function hintOpenAt(L) {
  HINT_TAG.lastIndex = 0;
  for (let m; (m = HINT_TAG.exec(L));) if (((L.slice(0, m.index).match(/`/g) || []).length % 2) === 0) return m.index;
  return -1;
}
// While streaming, a tag cut in half at the very end (after a hint, or on its own) is held back until it is whole.
function hintTrimLive(L) {
  const m = String(L).match(/<\/?[a-z]*$/i), cut = m ? m[0].toLowerCase() : '';
  return cut && ('<details>'.startsWith(cut) || '</details>'.startsWith(cut)) ? L.slice(0, m.index) : L;
}
function hintFoldHTML(text, render, { on = false, live = false, depth = 0 } = {}) {
  const src = String(text ?? '');
  if (!on || depth > 3 || !/<details/i.test(src) && !live) return render(src);
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  if (live && lines.length) {
    const last = hintTrimLive(lines[lines.length - 1].replace(/\s+$/, ''));
    if (last.trim()) lines[lines.length - 1] = last; else lines.pop();
  }
  let html = '', plain = [], fence = null;
  const flush = () => { if (plain.length) { const words = plain.join('\n'); if (words.trim()) html += render(words); plain = []; } };
  for (let i = 0; i < lines.length; i++) {
    const L = lines[i], f = L.match(HINT_FENCE);
    if (fence) { if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !L.slice(f[0].length).trim()) fence = null; plain.push(L); continue; }
    if (f) { fence = f[1]; plain.push(L); continue; }
    const at = hintOpenAt(L);
    if (at < 0) { plain.push(L); continue; }
    // Words before <details> on the same line are the hint: they stay outside the fold.
    if (L.slice(0, at).trim()) plain.push(L.slice(0, at));
    flush();
    const open = L.slice(at).match(HINT_OPEN);
    // The summary on the same line, or on the next one.
    let rest = open[1], summary = '', j = i + 1;
    let sm = rest.match(HINT_SUMMARY);
    if (!sm && !rest.trim() && j < lines.length && HINT_SUMMARY.test(lines[j])) { sm = lines[j].match(HINT_SUMMARY); j++; }
    if (sm) { summary = sm[1].trim(); rest = sm[2]; }
    // The inside, up to the </details> that closes this one: folds inside it and code blocks are skipped over.
    const body = [];
    let level = 0, inner = null, closed = false, after = '';
    const same = hintOpenAt(rest) < 0 && rest.match(HINT_CLOSE);
    if (same) { if (same[1].trim()) body.push(same[1]); after = same[2]; closed = true; j--; }
    else if (rest.trim()) body.push(rest);
    for (; !closed && j < lines.length; j++) {
      const B = lines[j], g = B.match(HINT_FENCE);
      if (inner) { if (g && g[1][0] === inner[0] && g[1].length >= inner.length && !B.slice(g[0].length).trim()) inner = null; body.push(B); continue; }
      if (g) { inner = g[1]; body.push(B); continue; }
      if (hintOpenAt(B) >= 0) level++;
      const c = B.match(HINT_CLOSE);
      if (c && level === 0) { if (c[1].trim()) body.push(c[1]); after = c[2]; closed = true; break; }
      if (c) level--;
      body.push(B);
    }
    const inside = hintFoldHTML(body.join('\n'), render, { on, live, depth:depth + 1 });
    html += `<details class="md-fold${closed ? '' : ' is-partial'}"><summary>${esc(summary || hintLabel())}</summary><div class="md-fold-b">${inside}</div></details>`;
    if (after.trim()) plain.push(after);
    i = j;
  }
  flush();
  return html;
}
// Words someone typed, such as an Ask or a note: Markdown and LaTeX, with the line breaks they typed. No sections, title or reading depth.
// hints: the words are an answer sent with Hints first on, so its Full solution block folds (hintFoldHTML above).
function wordsMd(text, p, { interactive = false, hints = false, live = false } = {}) {
  if (hints) return hintFoldHTML(text, words => wordsMd(words, p), { on:true, live });
  MDC.doc = null; MDC.section = ''; MDC.previewLinks = false; MDC.interactive = Boolean(interactive); MDC.taskIndex = 0; MDC.aboveSteps = false; MDC.questionText = '';
  const blocks = parseMd(texPrep(text).replace(/^---\n/, '\n'), { breaks:true });
  const html = blocks.map(b => b.t === 'meta' ? '' : b.t === 'h' ? `<p class="md-p md-in-h md-in-h${b.lvl}" data-a="${b.a}" data-b="${b.b}"><strong>${inlineMd(b.text, p)}</strong></p>` : blockHTML(b, p)).join('');
  MDC.interactive = false;
  return html;
}
// Sections read as a page: the heading holds still on the left while its content scrolls beside it.
function renderMd(md, p, { compact = false, doc = null, status = true, previewLinks = false, interactive = false } = {}) {
  MDC.doc = doc; MDC.section = ''; MDC.previewLinks = previewLinks; MDC.interactive = Boolean(interactive); MDC.taskIndex = 0; MDC.aboveSteps = true; MDC.questionText = '';
  const line = doc?.kind === 'topic' && p && typeof lineOfDoc === 'function' ? lineOfDoc(p, doc) : null;
  MDC.questionLines = doc?.hash && doc.hash === line?.topicHash
    ? new Map((line.questions || []).flatMap(q => (q.optionLines || []).map(at => [at, q])))
    : null;
  const blocks = parseMd(md);
  // The overview leads with a Canvas picture when there is one, since those explain the Topic.
  const figs = blocks.filter(b => b.t === 'figure'), lead = figs.find(b => p && canvasByPath(p, mdPath(b.src))) || figs[0];
  let head = '', meta = '', html = '', section = null, leadDone = false, seenH1 = false;
  const close = () => { if (section) { html += `<section class="md-sec ${section.cls}" id="${section.id}"><div class="md-sec-h">${section.h}</div><div class="md-sec-b">${section.body}</div></section>`; section = null; } };
  blocks.forEach(b => {
    if (b.t === 'meta') { meta = metaStrip(b, p); return; }
    if (!status && b.t === 'quote' && b.kind === 'status') return;
    if (b.t === 'h' && b.lvl === 1) { head += `<h1 class="md-title" data-a="${b.a}" data-b="${b.b}">${inlineMd(b.text, p)}</h1>`; seenH1 = true; return; }
    if (!section && b.t === 'p' && !leadDone && seenH1) { head += `<p class="md-lead" data-a="${b.a}" data-b="${b.b}">${inlineMd(b.text, p)}</p>`; leadDone = true; return; }
    if (b.t === 'h' && b.lvl === 2) {
      close();
      MDC.section = b.text;
      if (MD_STEP_HEAD.test(b.text.trim())) MDC.aboveSteps = false;
      MDC.questionText = '';
      // What you added to a file here is yours to take out again, in one click.
      const yours = MDC.interactive && MDC.doc?.path && MDC.doc.kind !== 'topic' && /^Added by you\b/.test(b.text)
        ? `<button type="button" class="ghost md-sec-drop" data-act="doc-drop-added" data-doc="${esc(MDC.doc.path)}" data-a="${b.a}" data-head="${esc(b.text)}">${ic('trash', 14)}<span>Remove</span></button>` : '';
      section = { id: 'sec-' + slug(b.text), cls: /^Ask\b/.test(b.text) ? 'words-sec' : '', h: `<h2 class="md-h2" data-a="${b.a}" data-b="${b.b}">${inlineMd(b.text.replace(/^\[[xX]\] /, '✓ ').replace(/^\[ \] /, ''), p)}</h2>${yours}`, body: '', count: 0 };
      return;
    }
    if (MDC.doc?.kind === 'topic' && MDC.section === 'Questions for you') {
      if (b.t === 'p') {
        const raw = b.text.trim();
        if (raw && raw !== 'Tick one here, in any Markdown editor, or in PenEcho.') {
          const qm = raw.match(/^\*\*(.+?)\*\*(?:\s*\(@([^)]+)\))?\s*$/);
          MDC.questionText = qm ? qm[1].trim() : raw.replace(/\s*\(@([^)]+)\)\s*$/, '').replace(/^\*\*(.+?)\*\*$/, '$1').trim();
        }
      } else if (b.t === 'h' && b.lvl >= 3) {
        MDC.questionText = b.text.trim().replace(/\s*\(@([^)]+)\)\s*$/, '').replace(/^\*\*(.+?)\*\*$/, '$1').trim();
      } else if (b.t === 'list' && b.ordered && !b.items.some(it => it.task != null) && b.items.length) {
        MDC.questionText = String(b.items[b.items.length - 1].text || '').trim().replace(/\s*\(@([^)]+)\)\s*$/, '').replace(/^\*\*(.+?)\*\*$/, '$1').trim();
      }
    }
    // Reading depth: k blocks show in Key points, and the first picture shows in Overview too.
    const isFig = b.t === 'figure', key = isFig || (b.t === 'quote' && b.kind) || (section && section.count === 0);
    const glance = b === lead; if (glance && section) section.cls += ' has-g';
    const wrapped = `<div class="mb ${key ? 'k' : ''} ${glance ? 'g' : ''}">${blockHTML(b, p)}</div>`;
    if (section) { section.body += wrapped; section.count++; } else html += wrapped;
  });
  close();
  MDC.previewLinks = false;
  MDC.interactive = false;
  MDC.questionText = '';
  return `<article class="md ${compact ? 'compact' : ''}">${head || meta ? `<header class="md-head">${head}${meta}</header>` : ''}${html}</article>`;
}
function statusDots(l) {
  const cur = currentStation(l), state = lineState(l);
  return `<ol class="sdots" aria-label="Steps">${l.stations.map(s => `<li class="sd sd-${s.state} ${s === cur && !l.landed ? 'on' : ''} st-${state}"><i></i>${esc(stepLabel(s))}</li>`).join('')}</ol>`;
}

function highlightSource(md) {
  let fence = false, front = md.startsWith('---\n');
  let frontEnded = !front;
  return md.split('\n').map((line, n) => {
    let cls = '', html = esc(line);
    if (/^<!--.*-->\s*$/.test(line)) cls = 'src-front';
    else if (front && !frontEnded) {
      cls = 'src-front';
      if (n > 0 && line === '---') frontEnded = true;
    } else if (/^```/.test(line)) { fence = !fence; cls = 'src-fence'; }
    else if (fence) cls = 'src-codeblock';
    else if (/^#{1,6}\s/.test(line)) cls = 'src-h';
    else if (/^>\s?/.test(line)) cls = 'src-q';
    else if (/^\|/.test(line)) cls = 'src-t';
    if (!fence && cls !== 'src-fence' && cls !== 'src-front') {
      html = html.replace(/^(\s*)([-*]|\d+[.)])(\s)/, '$1<i class="tk-m">$2</i>$3')
        .replace(/\*\*([^*]+)\*\*/g, '<b class="tk-b">**$1**</b>')
        .replace(/`([^`]+)`/g, '<i class="tk-c">`$1`</i>')
        .replace(/(!?\[[^\]]*\]\([^)]*\))/g, '<i class="tk-l">$1</i>')
        .replace(/(^|\s)(@\w+)/g, '$1<i class="tk-at">$2</i>');
    }
    return `<div class="src-line ${cls}" data-n="${n}"><span class="src-gut">${n + 1}</span><code>${html || ' '}</code></div>`;
  }).join('');
}

// In the Vault a Topic reads as a plain file: where it stands and how to add to it are on its own page.
const readerLineArchived = (p, doc) => {
  const line = doc?.kind === 'topic' && lineOfDoc(p, doc);
  return Boolean(line?.archived || line?.closed);
};
const readerBody = (md, p, doc, embedded) => renderMd(md, p, { compact: embedded, status: !embedded, doc, interactive: Boolean(doc && !doc.memory && !doc.rule && !(typeof HOSTED !== 'undefined' && HOSTED?.read) && !readerLineArchived(p, doc)) });
// The project docs the Docs page lists (project-docs.js isDocPath): docs/ two folders deep, runbooks/ one.
const READER_PLAIN = /^(?:docs\/(?:[^/.][^/]*\/)?|runbooks\/)[^/]+\.md$/i;
// One reader for every document: Reading, Split and Source. Edits go straight back to the Markdown.
const Reader = {
  mode: 'read',
  html(doc, p, { mode, embedded = false, back = null } = {}) {
    // MEMORY.md is kept by agents with its command; here it is read, and an earlier version can come back (Recover).
    const archived = readerLineArchived(p, doc);
    const m = mode || this.mode, canEdit = !doc.generated && !doc.memory && !doc.rule && !archived, line = embedded && lineOfDoc(p, doc);
    // A project doc can join every prompt, and can be deleted (MEMORY.md and the rule files cannot). Both are shown only once
    // /docs has listed it.
    const info = p && typeof S !== 'undefined' ? S.docsInfo?.[p.id] : null, pin = info?.docs?.find(d => d.path === doc.path) || null;
    // A project doc is plain knowledge to read and edit: no drawing on it, and no Overview or Key points.
    const plain = READER_PLAIN.test(doc.path);
    return `<div class="reader mode-${m} ${embedded ? 'embedded' : ''}" data-doc="${esc(doc.path)}">
      <div class="reader-bar">
        <div class="reader-path">${back ? `<button type="button" class="ghost reader-back" data-act="${esc(back.act)}">${ic('left', 15)}<span>${esc(back.label)}</span></button>` : ''}${ic(doc.memory ? 'memory' : 'doc', 17)}<span>${esc(doc.path)}</span></div>
        <div class="seg" role="tablist" aria-label="Document view">
          ${[['read', 'Reading', 'read'], ['split', 'Split', 'split'], ['source', 'Source', 'code']].map(([k, label, icon]) => `<button type="button" role="tab" aria-selected="${m === k}" data-act="reader-mode" data-mode="${k}">${ic(icon, 15)}<span>${label}</span></button>`).join('')}
        </div>
        <div class="reader-tools">
          ${pin && !embedded ? `<button type="button" class="pv-toggle doc-pin" data-act="docs-pin" data-doc="${esc(doc.path)}" aria-pressed="${Boolean(pin.inPrompt)}" title="In every prompt">${ic('pin', 14)}<span>In every prompt</span></button>` : ''}
          ${canEdit ? `${embedded ? '' : `<button type="button" class="ghost" data-act="add-visual" data-doc="${esc(doc.path)}">${ic('canvas', 15)}<span>Add picture</span></button>
          ${plain ? '' : `<button type="button" class="ghost" data-act="draw-doc" data-doc="${esc(doc.path)}">${ic('pen', 15)}<span>Draw on this</span></button>`}`}
          <button type="button" class="ghost" data-act="reader-edit" id="rdEdit">${ic('doc', 15)}<span>Edit</span></button>` : archived ? '' : `<span class="reader-kept">${doc.rule ? 'Rule file' : doc.kind === 'readme' ? 'Kept by PenEcho' : 'Kept by agents'}</span>${doc.memory && !HOSTED ? `<button type="button" class="ghost" data-act="memory-recover" title="Recover an earlier version" aria-label="Recover an earlier version">${ic('undo', 15)}<span>Recover</span></button>` : ''}`}
          ${doc.rule ? '' : `<button type="button" class="ghost" data-act="reader-download" data-doc="${esc(doc.path)}">${ic('down', 15)}<span>Download</span></button>`}
          ${pin && !embedded && canEdit && (typeof can !== 'function' || can('files')) ? `<button type="button" class="icon-btn doc-delete" data-act="docs-delete" data-doc="${esc(doc.path)}" aria-label="Delete ${esc(doc.path)}" title="Delete">${ic('trash', 15)}</button>` : ''}
          ${line ? `<button type="button" class="btn sm vault-go" data-act="open-doc" data-doc="${esc(doc.path)}">Open this Topic${ic('right', 14)}</button>` : ''}
        </div>
      </div>
      <div class="reader-panes">
        <div class="rd-pane rd-rendered depth-all" id="rdRendered">
          ${plain ? '' : `<div class="depth seg" role="tablist" aria-label="How much to read">${[['glance', 'Overview'], ['key', 'Key points'], ['all', 'Everything']].map(([k, l]) => `<button type="button" role="tab" aria-selected="${k === 'all'}" data-act="reader-depth" data-depth="${k}"><span>${l}</span></button>`).join('')}</div>`}
          <div id="rdBody">${readerBody(doc.md, p, doc, embedded)}</div>
        </div>
        <div class="rd-pane rd-source" id="rdSource"><div class="src" id="rdSrc">${highlightSource(doc.md)}</div><textarea id="rdArea" class="src-edit" spellcheck="false" hidden aria-label="Edit Markdown source"></textarea></div>
      </div>
    </div>`;
  },
  refresh(el, doc, p) {
    const r = $('#rdBody', el), s = $('#rdSrc', el);
    if (r) { const pane = $('#rdRendered', el), top = pane.scrollTop; r.innerHTML = readerBody(doc.md, p, doc, el.classList.contains('embedded')); pane.scrollTop = top; }
    if (s && !$('#rdArea', el)?.matches(':focus')) s.innerHTML = highlightSource(doc.md);
    el._md = doc.md;
  },
  bind(el, doc, p, onChange) {
    el.addEventListener('change', e => {
      const box = e.target.closest('[data-task-line]'); if (!box || box.disabled) return;
      const n = +box.dataset.taskLine, checked = Boolean(box.checked);
      const expectedText = box.dataset.taskText || '', questionText = box.dataset.questionText || '';
      const area = $('#rdArea', el);
      // While editing in Split view, toggle inside the draft textarea instead of saving against stale doc.md.
      if (area && !area.hidden) {
        const patched = toggleTaskLineInDoc(area.value, n, checked, expectedText);
        if (patched) {
          area.value = patched.md;
          const r = $('#rdBody', el);
          if (r) { const pane = $('#rdRendered', el), top = pane.scrollTop; r.innerHTML = readerBody(area.value, p || project(), doc, el.classList.contains('embedded')); pane.scrollTop = top; }
          onChange?.();
        }
        return;
      }
      box.closest('li.task')?.classList.toggle('done', checked);
      const ownerProject = p || project();
      doc._taskPending = (doc._taskPending || 0) + 1;
      const prev = doc._taskQueue || Promise.resolve();
      const run = prev.catch(() => {}).then(async () => {
        try {
          if (doc.kind === 'topic') {
            await answerFromBox(el, doc, { line: n, checked, expectedText, questionText, questionSource:box.dataset.questionSource, ownerProject }, onChange);
            return;
          }
          const patched = toggleTaskLineInDoc(doc.md, n, checked, expectedText);
          if (!patched) throw new Error('That checkbox changed. Refresh and try again.');
          await saveDoc(ownerProject, doc, patched.md);
          onChange?.();
        } catch (error) {
          toast(error.message);
        } finally {
          doc._taskPending = Math.max(0, (doc._taskPending || 1) - 1);
          if (!doc._taskPending && el.isConnected) Reader.refresh(el, doc, ownerProject);
        }
      });
      doc._taskQueue = run;
      run.finally(() => { if (doc._taskQueue === run) doc._taskQueue = null; });
    });
    // Point at a block to find its source lines, in either direction.
    el.addEventListener('pointerover', e => {
      if (!el.classList.contains('mode-split')) return;
      const block = e.target.closest('[data-a]');
      $$('.src-line.hl', el).forEach(x => x.classList.remove('hl'));
      $$('.rd-rendered .hl', el).forEach(x => x.classList.remove('hl'));
      if (!block || !block.closest('.rd-rendered')) return;
      block.classList.add('hl');
      const a = +block.dataset.a, b = +block.dataset.b;
      for (let i = a; i <= b; i++) $(`.src-line[data-n="${i}"]`, el)?.classList.add('hl');
      const first = $(`.src-line[data-n="${a}"]`, el), pane = $('#rdSource', el);
      if (first && pane) {
        const pr = pane.getBoundingClientRect(), fr = first.getBoundingClientRect();
        if (fr.top < pr.top + 8 || fr.bottom > pr.bottom - 8) pane.scrollTop += fr.top - pr.top - 60;
      }
    });
    el.addEventListener('click', e => {
      const srcLine = e.target.closest('.src-line');
      if (!srcLine || !el.classList.contains('mode-split')) return;
      const n = +srcLine.dataset.n;
      const hit = $$('.rd-rendered [data-a]', el).find(b => n >= +b.dataset.a && n <= +b.dataset.b);
      if (hit) { hit.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' }); hit.classList.add('flash'); setTimeout(() => hit.classList.remove('flash'), 1100); }
    });
    const area = $('#rdArea', el);
    area?.addEventListener('input', () => {
      // The file is written when you press Done. Until then only the preview changes.
      const r = $('#rdBody', el);
      if (r) { const pane = $('#rdRendered', el), top = pane.scrollTop; r.innerHTML = readerBody(area.value, project(), doc, el.classList.contains('embedded')); pane.scrollTop = top; }
      onChange?.();
    });
  },
  flashEnd(el, doc) {
    const r = $('#rdBody', el), blocks = r ? $$('[data-a]', r) : [];
    if (!blocks.length) return;
    const lines = doc.md.split('\n'), cut = doc.lastAddedAt ?? lines.length - 1;
    const hits = blocks.filter(b => +b.dataset.a >= cut);
    (hits.length ? hits : [blocks[blocks.length - 1]]).forEach(b => { b.classList.add('flash'); setTimeout(() => b.classList.remove('flash'), 1800); });
    (hits[0] || blocks[blocks.length - 1]).scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
    const src = $('#rdSource', el), line = $(`.src-line[data-n="${cut}"]`, el);
    if (src && line) { src.scrollTop = line.offsetTop - 40; for (let i = cut; i < lines.length; i++) $(`.src-line[data-n="${i}"]`, el)?.classList.add('hl'); }
  },
};
ACT['reader-mode'] = el => {
  const m = el.dataset.mode, reader = el.closest('.reader');
  Reader.mode = m;
  reader.classList.remove('mode-read', 'mode-split', 'mode-source'); reader.classList.add('mode-' + m);
  $$('.seg button', reader).forEach(b => b.setAttribute('aria-selected', String(b.dataset.mode === m)));
};
ACT['reader-edit'] = async el => {
  const reader = el.closest('.reader'), area = $('#rdArea', reader), src = $('#rdSrc', reader), p = project();
  const doc = docById(reader.dataset.doc);
  if (readerLineArchived(p, doc)) { toast('Reopen this Task to edit it.'); return; }
  if (area.hidden) {
    if (reader.classList.contains('mode-read')) ACT['reader-mode']($('.seg button[data-mode="split"]', reader));
    area.value = doc.md; area.hidden = false; src.hidden = true; area.focus();
    el.innerHTML = `${ic('check', 15)}<span>Done</span>`;
    return;
  }
  await finishEdit(reader);
};
// Writes what you typed. If the file changed underneath you, nothing of yours is lost and you choose.
async function finishEdit(reader, { quiet = false } = {}) {
  const area = $('#rdArea', reader), src = $('#rdSrc', reader), p = project(), doc = docById(reader.dataset.doc), button = $('#rdEdit', reader);
  if (!area || area.hidden || !doc) return true;
  const text = area.value, changed = text !== doc.md;
  if (changed && readerLineArchived(p, doc)) { toast('Reopen this Task to save your edits.'); return false; }
  try {
    if (changed) {
      const saved = await saveDoc(p, doc, text);
      await loadState(p.id, { force:true });
      if (!quiet && saved.picked) toast(`Saved. The agent will pick this up from ${doc.path.split('/').pop()}.`);
    }
  } catch (error) {
    if (error.status !== 409) { toast(error.message); return false; }
    toast('This file changed while you were editing. Your text is still here.', { label:'Keep mine', fn:async () => { await saveDoc(p, doc, text, { baseHash:null }); await finishEdit(reader); } });
    doc.hash = error.data.currentHash;
    return false;
  }
  area.hidden = true; src.hidden = false;
  if (button) button.innerHTML = `${ic('doc', 15)}<span>Edit</span>`;
  Reader.refresh(reader, doc, p);
  if (!quiet) refreshAfterChange();
  return true;
}
ACT['reader-depth'] = el => {
  const pane = el.closest('.rd-rendered');
  pane.classList.remove('depth-glance', 'depth-key', 'depth-all'); pane.classList.add('depth-' + el.dataset.depth);
  $$('.depth button', pane).forEach(b => b.setAttribute('aria-selected', String(b === el)));
};
ACT['reader-download'] = async el => { const p = project(), doc = await loadDoc(p, el.dataset.doc); openMenu(el, await downloadItems(p, doc), { align:'right' }); };
// A new picture opens on the real Canvas. It is linked into the file when it is first saved, so no link ever points at nothing.
ACT['add-visual'] = el => {
  const p = project(), docPath = el.dataset.doc, l = allLines(p).find(x => x.topicPath === docPath);
  if (l?.archived || l?.closed) { toast('Reopen this Task to add a picture.'); return; }
  const draw = () => openCanvasPage(canvasUrl(p, { source:freeSource(p, l ? `files/${l.slug}` : 'files', 'canvas'), doc:docPath, title:'Canvas' }));
  const asks = l && availableAgents().length ? [{ head:`Ask ${agentInfo(l.agent || availableAgents()[0].id).name} to draw` }, ...PICTURE_ASKS.map(item => ({ label:item.label, icon:item.icon, fn:() => sendFeedback(l, { text:item.text }).then(() => { refreshAfterChange(); if (S.route.view !== 'line') go({ view:'line', line:l.id }); }).catch(error => toast(error.message)) })), { sep:1 }] : [];
  openMenu(el, [...asks, { label:'Draw it myself on the Canvas', icon:'canvas', fn:draw }], { align:'right' });
};
// Takes out one "Added by you" part: its heading down to the next heading. Pictures it showed stay in files/.
function withoutAdded(md, at, head) {
  const lines = md.split('\n'), mark = `## ${head}`;
  let from = lines[at] === mark ? at : lines.indexOf(mark);
  if (from < 0) return null;
  let to = from + 1;
  while (to < lines.length && !/^#{1,2}\s/.test(lines[to])) to++;
  while (from > 0 && !lines[from - 1].trim()) from--;
  const kept = [...lines.slice(0, from), ...(to < lines.length ? ['', ...lines.slice(to)] : [])].join('\n').replace(/\n*$/, '\n');
  return kept;
}
ACT['doc-drop-added'] = el => {
  const p = project(), path = el.dataset.doc, head = el.dataset.head || '';
  if (!p || !path || !head) return;
  const run = async () => {
    const doc = await loadDoc(p, path, { force:true }), md = withoutAdded(doc.md, Number(el.dataset.a), head);
    if (md == null) throw new Error('That part has already changed. Open the file again.');
    await saveDoc(p, doc, md);
    const host = $(`.reader[data-doc="${CSS.escape(path)}"]`);
    if (host) Reader.refresh(host, doc, p);
  };
  if (typeof docsConfirm === 'function') docsConfirm({ title:'Remove what you added?', words:head, note:'Pictures it showed stay in the files folder.', yes:'Remove', anchor:el, run });
  else run().catch(error => toast(error.message));
};
ACT['open-doc'] = el => openDoc(el.dataset.doc, el);
ACT['open-canvas'] = el => {
  // A drawing on a line keeps its button in a footer under the picture, so look in the whole card.
  const p = project(), c = canvasByPath(p, el.dataset.canvas), card = el.closest('.lp-pic, .result-pic, .lp-drawing'), from = (card && $('.pic-preview', card)) || el;
  if (c) openCanvasPage(canvasUrl(p, { source:c.source, doc:el.dataset.doc || (c.topic ? `lines/${c.topic}.md` : ''), title:c.title }), from);
};
function openDoc(path, from, opts) {
  const o = from ? { ...opts, from } : opts;
  if (path === 'MEMORY.md') go({ view:'docs', doc:'MEMORY.md' }, o);
  else go({ view:'doc', doc:path }, o);
}
// Turns what you typed and attached into real Markdown with real, relative references.
function appendedMd(doc, text, refs) {
  const parts = [];
  if (text.trim()) parts.push(text.trim());
  for (const f of refs) { const rel = relPath(doc.path, f.path); parts.push(/\.(png|jpe?g|gif|webp|svg)$/i.test(f.name) ? `![${f.name}](${rel})` : `[${f.name}](${rel})`); }
  const trimmed = doc.md.trimEnd();
  doc.lastAddedAt = trimmed.split('\n').length + 1;
  return `${trimmed}\n\n## Added by you, ${nowClock()}\n\n${parts.join('\n\n')}\n`;
}
