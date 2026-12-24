// A project's docs folder, and choosing folders.
// ---------- Vault: the docs folder itself ----------
function buildVaultTreeModel(p) {
  const root = { dirs:{}, files:[] };
  for (const f of p.files || []) {
    const parts = f.path.split('/'); let n = root;
    parts.slice(0, -1).forEach(seg => { n = n.dirs[seg] ||= { dirs:{}, files:[] }; });
    n.files.push({ ...f, name:parts[parts.length - 1] });
  }
  return root;
}
function findVaultDirNode(root, dirPath) {
  const parts = String(dirPath || '').split('/').filter(Boolean);
  let n = root;
  for (const seg of parts) {
    if (!n?.dirs?.[seg]) return null;
    n = n.dirs[seg];
  }
  return n;
}
function treeNode(p, name, node, depth = 0) {
  const dirOrder = d => d === 'topics' ? 0 : d === 'lines' ? 1 : d === 'works' ? 2 : d === 'files' ? 3 : d === 'archive' ? 5 : d === '.history' ? 6 : 4;
  const dirs = Object.keys(node.dirs).sort((a, b) => dirOrder(a) - dirOrder(b) || a.localeCompare(b));
  const fileKey = n => n.name;
  const files = node.files.sort((a, b) => (depth === 0 ? (a.name === 'README.md' ? -1 : b.name === 'README.md' ? 1 : 0) : 0) || fileKey(a).localeCompare(fileKey(b)));
  const sel = S.vaultSel[p.id], openMap = S.vaultDirs?.[p.id];
  const fileRow = e => {
    const kind = /\.md$/.test(e.path) ? docKind(p, e.path) : null, line = kind === 'topic' ? allLines(p).find(l => l.topicPath === e.path) : null, state = line && shownState(line);
    const icon = kind === 'detail' ? 'check' : kind === 'memory' ? 'memory' : /\.penecho\.json$/.test(e.path) ? 'code' : FILE_ICON(e.name);
    return `<button type="button" class="tree-file ${sel === e.path ? 'on' : ''}" data-act="vault-open" data-path="${esc(e.path)}" style="--d:${depth}" title="${esc(e.name)}">${ic(icon, 15)}<span>${esc(e.name)}</span>${state ? `<i class="tree-state s-${state}" title="${esc(STATE_TEXT[state])}"></i>` : ''}</button>`;
  };
  const dirRows = dirs.map(d => {
    const dir = name + '/' + d;
    const isOpen = openMap && Object.hasOwn(openMap, dir) ? openMap[dir] : depth === 0 && d !== '.history' && d !== 'archive';
    return `<details class="tree-dir" data-dir="${esc(dir)}" data-depth="${depth + 1}"${isOpen ? ' open' : ' data-lazy="1"'}><summary style="--d:${depth}" title="${esc(d)}">${ic('files', 15)}<span>${esc(d)}</span></summary>${isOpen ? treeNode(p, dir, node.dirs[d], depth + 1) : ''}</details>`;
  }).join('');
  return depth === 0 ? files.map(fileRow).join('') + dirRows : dirRows + files.map(fileRow).join('');
}
function vaultTree(p) {
  const root = buildVaultTreeModel(p);
  ((S.vaultTreeModels ||= Object.create(null))[p.id] = root);
  return treeNode(p, '', root);
}
function vaultHTML(p) {
  S.vaultSel[p.id] ||= 'README.md';
  return `<div class="page vault-page">
    <div class="vault-head">${whereRow(p, { change:false })}
      <div class="vault-acts">
        <button type="button" class="btn" data-act="download-folder">${ic('down', 15)}Download folder as zip</button>
        <button type="button" class="icon-btn" data-act="how-it-works" aria-label="How this folder works" title="How this folder works">${ic('hint', 19)}</button>
      </div>
    </div>
    <div class="vault-body">
      <nav class="tree" id="vaultTree" aria-label="Files in the docs folder">${vaultTree(p)}</nav>
      <div class="vault-preview" id="vaultPreview"></div>
    </div>
  </div>`;
}
async function vaultPreview(p) {
  const host = $('#vaultPreview'); if (!host) return;
  const path = S.vaultSel[p.id], entry = fileEntry(p, path) || fileEntry(p, 'README.md') || p.files[0];
  if (!entry) { host.innerHTML = '<p class="empty-line">This folder is empty.</p>'; return; }
  if (/\.md$/.test(entry.path)) {
    const doc = await loadDoc(p, entry.path);
    if (S.vaultSel[p.id] !== path && path) return;
    host.innerHTML = Reader.html(doc, p, { embedded:true });
    const el = $('.reader', host); Reader.bind(el, doc, p, () => {}); el._md = doc.md;
    return;
  }
  const canvas = canvasByPath(p, entry.path);
  if (canvas && entry.path === canvas.path) {
    host.innerHTML = `<div class="vp-file"><header><code>${esc(entry.path)}</code><span class="vp-tools"><button type="button" class="btn sm" data-act="open-canvas" data-canvas="${esc(canvas.source)}">${ic('pen', 14)}Edit on Canvas</button>${pptDownloadButton(canvas)}<a class="btn sm" href="${esc(fileUrl(p, entry.path, true))}">${ic('down', 14)}Download PNG</a></span></header><div class="vp-img"><img alt="${esc(canvas.title)}" src="${esc(assetUrl(p, entry.path))}"></div></div>`;
  } else if (/\.penecho\.json$/.test(entry.path)) {
    host.innerHTML = `<div class="vp-file"><header><code>${esc(entry.path)}</code></header><div class="lb-file">${ic('code', 44)}<p class="muted">The editable source of a Canvas picture. PenEcho opens it on the Canvas.</p>${canvas ? `<button type="button" class="btn" data-act="open-canvas" data-canvas="${esc(canvas.source)}">${ic('pen', 14)}Open on Canvas</button>` : ''}</div></div>`;
  } else if (/\.(png|jpe?g|gif|webp|svg)$/i.test(entry.path)) {
    host.innerHTML = `<div class="vp-file"><header><code>${esc(entry.path)}</code><a class="btn sm" href="${esc(fileUrl(p, entry.path, true))}">${ic('down', 14)}Download</a></header><div class="vp-img"><img alt="" src="${esc(assetUrl(p, entry.path))}"></div></div>`;
  } else {
    host.innerHTML = `<div class="vp-file"><header><code>${esc(entry.path)}</code><a class="btn sm" href="${esc(fileUrl(p, entry.path, true))}">${ic('down', 14)}Download</a></header><div class="lb-file">${ic(FILE_ICON(entry.path), 44)}<p class="muted">A file in the folder. Topics link to it, and agents open it only when they need it.</p></div></div>`;
  }
}
function refreshVault(p = project()) {
  const t = $('#vaultTree'); if (!t) return;
  const dirs = ((S.vaultDirs ||= Object.create(null))[p.id] ||= Object.create(null));
  $$('details.tree-dir', t).forEach(d => { dirs[d.dataset.dir] = d.open; });
  const html = vaultTree(p);
  if (t.dataset.h === html) return;
  const top = t.scrollTop;
  t.innerHTML = t.dataset.h = html;
  t.scrollTop = top;
}
// Remember folder open/closed state across polls and page switches; toggle does not bubble, so capture it.
document.addEventListener('toggle', e => {
  const d = e.target;
  if (!d?.matches?.('#vaultTree details.tree-dir')) return;
  const p = project(); if (!p) return;
  ((S.vaultDirs ||= Object.create(null))[p.id] ||= Object.create(null))[d.dataset.dir] = d.open;
  if (d.open && d.dataset.lazy === '1') {
    delete d.dataset.lazy;
    const root = S.vaultTreeModels?.[p.id] || buildVaultTreeModel(p);
    const node = findVaultDirNode(root, d.dataset.dir);
    if (node) {
      const depth = Number(d.dataset.depth) || 1;
      const summary = d.querySelector(':scope > summary');
      const frag = treeNode(p, d.dataset.dir, node, depth);
      if (summary) summary.insertAdjacentHTML('afterend', frag);
    }
  }
}, true);
ACT['vault-open'] = el => { const p = project(); S.vaultSel[p.id] = el.dataset.path; $$('.tree-file.on').forEach(x => x.classList.remove('on')); el.classList.add('on'); vaultPreview(p); };
function pathForm({ title, label, value, hint = '', onSave, pick, code = false }) {
  const b = $('#lightbox');
  b.innerHTML = `<form class="lb-card path-form" id="pathForm" role="dialog" aria-label="${esc(title)}"><header><strong>${esc(title)}</strong><button type="button" class="icon-btn" data-act="lb-close" aria-label="Close">${ic('x', 18)}</button></header>
    <div class="path-body"><label for="pathInput">${esc(label)}</label><div class="path-row"><input id="pathInput" type="text" value="${esc(value)}" autocomplete="off" spellcheck="false"><button type="button" class="btn" id="pathPick">Choose…</button></div>
    ${hint ? `<p class="muted">${esc(hint)}</p>` : ''}<p class="form-error" id="pathError" hidden></p>
    <div class="path-acts"><button type="button" class="btn" data-act="lb-close">Cancel</button><button type="submit" class="btn primary">Save</button></div></div></form>`;
  b.hidden = false; const input = $('#pathInput'); input.focus(); input.select();
  PenEchoProjects.warmFolderPicker?.();
  if (code) input.addEventListener('input', () => { input.removeAttribute('aria-invalid'); $('#pathError').hidden = true; });
  $('#pathPick').addEventListener('click', async () => {
    try {
      const chosen = await PenEchoProjects.pickFolder(pick);
      if (chosen) { input.value = chosen; input.removeAttribute('aria-invalid'); $('#pathError').hidden = true; }
    }
    catch (error) { const e = $('#pathError'); e.hidden = false; e.textContent = error.message; }
  });
  $('#pathForm').addEventListener('submit', async e => {
    e.preventDefault();
    const save = e.submitter || $('#pathForm [type="submit"]');
    // Saving can take seconds on a big project: a second click would send it again and be told the folder is already there.
    if (save.disabled) return;
    input.removeAttribute('aria-invalid'); $('#pathError').hidden = true;
    save.disabled = true; save.setAttribute('aria-busy', 'true');
    // Saved is saved: what onSave hands back shows the change (reading the project again takes seconds on a big one), with the form closed.
    try { const show = await onSave(input.value.trim()); closeLightbox(); if (typeof show === 'function') Promise.resolve(show()).catch(error => toast(error.message)); }
    catch (error) { const el = $('#pathError'); el.hidden = false; el.textContent = error.message; if (error.code === 'CODE_FOLDER_IN_USE') input.setAttribute('aria-invalid', 'true'); }
    finally { save.disabled = false; save.removeAttribute('aria-busy'); }
  });
}
async function patchProject(body, { reload = true } = {}) { const p = project(); await api(pathFor(p.id), { method:'PATCH', body }); if (reload) await reloadProject(p.id); }
async function reloadProject(id) { await loadState(id, { force:true }); await loadProjects(); }
ACT['choose-folder'] = () => { const p = project(); pathForm({ title:'Docs folder', label:'Where PenEcho stores your Tasks as plain Markdown (.md) files, along with drawings, notes, and project memory.', value:p.vault.path, hint:'PenEcho reads the folder you choose. Moving files between folders is up to you.', pick:'Choose the docs folder', onSave:async v => { await patchProject({ docsPath:v }); S.docs = {}; render(); } }); };
// Linking a code folder to a project with no lines yet brings in its conversations at once, as the start page's sync card does.
ACT['edit-code'] = () => {
  const p = project(), was = (p.vault.code[0] || {}).path || '';
  pathForm({ title:'Code folder', label:'Your existing source code or repository folder, kept separate from Docs. Leave empty if there is no code.', value:was, pick:'Choose the code folder', code:true, onSave:async v => {
    await patchProject({ codePath:v }, { reload:false });
    return async () => {
      await reloadProject(p.id); render();
      // The server's own path, so /code/ and /code are the same folder.
      const now = project(), linked = (now?.vault?.code?.[0] || {}).path || '';
      if (linked && linked !== was && now.id === p.id && now.code && !allLines(now).length && !HOSTED) ACT['sync-recent']();
    };
  } });
};
// Another code folder for this project: its own tree on the home, beside the others, never mixed with them.
ACT['add-code'] = () => {
  pathForm({ title:'Add a code folder', label:'Another source code or repository folder for this project. Its tasks get a tree of their own on the home.', value:'', pick:'Choose a code folder', code:true, onSave:async v => {
    if (!v) throw Object.assign(new Error('Choose a folder first.'), { code:'EMPTY' });
    const p = project();
    await patchProject({ addCodePath:v }, { reload:false });
    return async () => { await reloadProject(p.id); render(); };
  } });
};
ACT['remove-code'] = async el => {
  const folder = el.dataset.path || '', name = folder.split(/[\\/]/).filter(Boolean).pop() || folder;
  if (!confirm(`Remove ${name} from this project? Its folder and its tasks are kept; its tasks join the first code folder's tree.`)) return;
  try {
    await patchProject({ removeCodePath:folder });
    const p = project();
    if (p && homeChoice(p).folder === folder) setHomeChoice(p, { folder:'' });
    render();
  } catch (error) { toast(error.message); }
};
ACT['download-folder'] = () => downloadFolder(project());
// The computer running PenEcho can write its own clipboard, whatever this window is allowed to do.
async function pasteboard(body) {
  const p = project();
  if (!S.thisComputer || !p) return false;
  return api(`${pathFor(p.id)}/copy`, { method:'POST', body }).then(sent => sent?.copied === true, () => false);
}
function selectionCopy(text) {
  const area = document.createElement('textarea'), was = document.activeElement;
  area.value = text; area.readOnly = true; area.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  document.body.append(area); area.select();
  let done = false;
  try { done = document.execCommand('copy'); } catch { /* Not allowed here. */ }
  area.remove(); was?.focus?.();
  return done;
}
// By whichever way is open. An embedded window can deny the first, and a plain http address has no such thing.
async function writeClipboard(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* Try the next way. */ }
  return await pasteboard({ text }) || selectionCopy(text);
}
// The box to copy by hand is only for when every way has failed.
async function copyText(text, ok) {
  if (await writeClipboard(text)) { toast(ok); return true; }
  const b = $('#lightbox');
  b.innerHTML = `<div class="lb-card path-form" role="dialog" aria-label="Copy this"><header><strong>Copy this</strong><button type="button" class="icon-btn" data-act="lb-close" aria-label="Close">${ic('x', 18)}</button></header><div class="path-body"><textarea id="copyArea" rows="12" readonly>${esc(text)}</textarea></div></div>`;
  b.hidden = false; const a = $('#copyArea'); a.focus(); a.select();
  return false;
}
ACT['copy-prompt'] = el => { const p = project(), l = el.dataset.line ? lineById(p, el.dataset.line) : null, pr = agentPrompt(p, l); copyText(pr.text, `Copied. A new agent reads ${pr.files.length} files, about ${fmtTokens(pr.tokens)} tokens, and can carry on.`); };
ACT['copy-pointer'] = () => copyText(codePointer(project()), 'Copied. Paste it into AGENTS.md or CLAUDE.md in your code folder.');
ACT['starter-prompt'] = () => { const p = project(); copyText(`Project: "${p.name}"\nDocs folder: ${p.vault.path}\n${(p.vault.code[0] || {}).path ? `Code folder: ${p.vault.code[0].path}\n` : ''}\nThis folder is a PenEcho project. Each piece of work is one Task file in lines/: what was asked and what was done, in order${p.projectTopics === false ? '' : '; what is known about each subject is in topics/'}. Read MEMORY.md${p.projectTopics === false ? '' : ' and understanding.md'}, then help me start. Put pictures from PenEcho Canvas in the Task when they explain something better than words.\n\nMy goal: [describe what you want to achieve]`, 'Copied. Paste it into your agent.'); };
ACT['how-it-works'] = () => {
  const b = $('#lightbox');
  b.innerHTML = `<div class="lb-card model-card" role="dialog" aria-label="How this folder works"><header><strong>How this folder works</strong><button type="button" class="icon-btn" data-act="lb-close" aria-label="Close">${ic('x', 18)}</button></header>${modelExplainerHTML()}</div>`;
  b.hidden = false; $('.icon-btn', b).focus();
};
ACT['hand-note'] = async el => {
  const p = project(), doc = await loadDoc(p, el.dataset.doc, { force:true });
  const body = doc.md.replace(/^---[\s\S]*?---\n/, '').replace(/^# .*\n/m, '').trim() || doc.title;
  const plan = detectPath(body, { flags:{}, cmd:null, fromDoc:true }, p);
  const kinds = plan.kind === 'line' ? plan.kinds : ['ask', 'work'];
  try {
    const made = await api(`${pathFor(p.id)}/topics`, { method:'POST', body:{ text:body, title:doc.title, kinds, path:plan.path, fromNote:doc.path } });
    await loadState(p.id, { force:true }); await loadProjects();
    go({ view:'line', line:made.slug });
  } catch (error) { toast(error.message); }
};
// newCanvas is in canvases.js: a new Canvas gets a folder of its own.
async function newNote(text = '', files = [], template = null) {
  const p = project(), title = text ? titleFromText(text) : template && template.id !== 'blank' ? `New ${template.label.toLowerCase()} Topic` : 'Untitled Topic';
  const made = await api(`${pathFor(p.id)}/notes`, { method:'POST', body:{ title, template:template?.sections || [], text:text && text !== title ? text : '' } });
  await loadState(p.id, { force:true });
  if (files.length) {
    const refs = await uploadFiles(p, files, 'files');
    await loadState(p.id, { force:true });
    const doc = await loadDoc(project(), made.path, { force:true });
    await saveDoc(project(), doc, appendedMd(doc, '', refs));
    await loadState(p.id, { force:true });
  }
  S.freshDoc = made.path;
  Reader.mode = 'split';
  go({ view:'doc', doc:made.path });
}
ACT['new-canvas'] = () => newCanvas();
ACT['preset'] = el => { const f = $('.composer'); applyCommand(f, el.dataset.cmd); };
ACT['open-shelf'] = el => {
  ++FV.opening;
  const p = project(), { path, kind, source } = el.dataset;
  if (kind === 'canvas') { const c = canvasByPath(p, source); openCanvasPage(canvasUrl(p, { source, doc:c?.topic ? `lines/${c.topic}.md` : '', title:c?.title }), el); }
  else if (kind === 'note' || kind === 'doc') openDoc(path, el);
  else if (kind === 'image') fvOpenHome(p, path);
  else openLightbox(p, path);
};
ACT['open-asset'] = el => {
  const p = project(), path = el.dataset.path, c = canvasByPath(p, path);
  if (c) { openCanvasPage(canvasUrl(p, { source:c.source, doc:c.topic ? `lines/${c.topic}.md` : '', title:c.title }), el); return; }
  openLightbox(p, path, { list:picturesNear(el), from:el });
};
// A picture preview always stays a preview, even when an editable Canvas sits behind it.
ACT['preview-asset'] = el => openLightbox(project(), el.dataset.path, { list:picturesNear(el), from:el });
const previewable = path => /\.(png|jpe?g|gif|webp|svg)$/i.test(path || '');
const canWriteImageClipboard = () => typeof ClipboardItem === 'function' && Boolean(navigator.clipboard?.write);
async function clipboardPng(src) {
  const response = await fetch(src);
  if (!response.ok) throw new Error('Could not load the image');
  const blob = await response.blob();
  if (blob.type === 'image/png') return blob;
  const bitmap = await createImageBitmap(blob), canvas = document.createElement('canvas');
  try {
    canvas.width = bitmap.width; canvas.height = bitmap.height;
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    return await new Promise((resolve, reject) => canvas.toBlob(png => png ? resolve(png) : reject(new Error('Could not encode the image')), 'image/png'));
  } finally { bitmap.close(); }
}
async function writeImageClipboard(src) {
  if (!src || !canWriteImageClipboard()) return false;
  try {
    // Start the clipboard write during the click, even if the PNG takes time to prepare.
    const png = clipboardPng(src);
    png.catch(() => {});
    await navigator.clipboard.write([new ClipboardItem({ 'image/png':png })]);
    return true;
  } catch { return false; }
}
// The pictures of the Work, Ask, note or drawing a picture was opened from, in the order they show: ← and → go round them.
const LB_PICTURES = '[data-act="preview-asset"], [data-act="open-asset"]';
const lbPictureGroup = el => el?.closest?.('.lt-page-strip, .lp-work, .lp-ask, .lp-note, .lp-drawing, .result-pics, .t-pics, .lp-pics');
function picturesNear(el) {
  const p = project(), group = lbPictureGroup(el);
  if (!p || !group) return [];
  const paths = $$(LB_PICTURES, group)
    .filter(b => previewable(b.dataset.path) && (b.dataset.act === 'preview-asset' || !canvasByPath(p, b.dataset.path)))
    .map(b => b.dataset.path);
  return [...new Set(paths)].filter(path => fileEntry(p, path));
}
const LB = { list:[], i:0 };
const lbItemKey = (p, target) => typeof target === 'string' ? target : target?.id || (target?.path && fileEntry(p, target.path) ? target.path : target?.url || '');
function lightboxItem(p, target) {
  if (typeof target === 'string') {
    const entry = fileEntry(p, target);
    return { key:target, path:target, name:target.split('/').pop(), image:previewable(target), html:/\.html?$/i.test(target), ready:Boolean(entry), src:entry ? assetUrl(p, target) : '', download:entry ? fileUrl(p, target, true) : '', downloadName:'' };
  }
  const path = target?.path || '', entry = path && fileEntry(p, path);
  if (entry) return { ...lightboxItem(p, path), key:target.id || path };
  const src = target?.url || '', name = target?.name || 'image';
  const image = target?.page ? false : target?.workFile ? previewable(name) : Boolean(src);
  const frame = target?.page || (target?.workFile && (LINE_STATUS.workSourceFile(name) || /\.(?:md|txt|json|html)$/i.test(name)));
  return { key:target?.id || src, name, image, html:frame, ready:Boolean(src), src, download:src, downloadName:name };
}
function lbProjectImageEdit(p, item, from) {
  const path = item.path;
  if (!path || !fileEntry(p, path)) return null;
  const group = lbPictureGroup(from), step = from?.closest?.('[data-step]')?.dataset.step;
  const liveGroup = step && group?.isConnected === false ? $(`#linePage [data-step="${CSS.escape(step)}"]`) : group;
  const preview = from?.isConnected && from.dataset.path === path ? from : liveGroup && $$(LB_PICTURES, liveGroup).find(el => el.dataset.path === path);
  const pictureCard = preview?.closest('.t-pic, .lp-big-pic'), draw = pictureCard && $('[data-act="draw-picture"]', pictureCard);
  if (draw && !draw.disabled && draw.dataset.path === path) return beforeOpen => drawPicture(draw, beforeOpen);
  const canvas = canvasByPath(p, path);
  if (canvas) return beforeOpen => {
    if (beforeOpen()) return openCanvasPage(canvasUrl(p, { source:canvas.source, doc:canvas.topic ? `lines/${canvas.topic}.md` : '', title:canvas.title }), preview);
  };
  if (!/\.(png|jpe?g|gif|webp)$/i.test(path)) return null;
  return beforeOpen => {
    const source = sourceBeside(p, path, { keepOriginal:true }), title = `${item.name.replace(/\.[^.]+$/, '')} edit`;
    if (beforeOpen()) return openCanvasPage(canvasUrl(p, { source, title, seed:path }), preview, { seeded:true, fresh:true });
  };
}
function lbImageEdit(p, target, item, { from, editImage }) {
  if (!p || !can('canvas') || HOSTED?.shared || project()?.id !== p.id) return null;
  const l = S.route?.view === 'line' ? lineById(p, S.route.line) : null;
  if (l?.closed || l?.archived) return null;
  return editImage ? editImage(target) : lbProjectImageEdit(p, item, from);
}
function lbImageHTML({ name, src, many, edit, copy, download, favorite, close, count }) {
  const controls = `<button type="button" class="icon-btn" data-zoom="out" aria-label="Zoom out" title="Zoom out" disabled>${ic('minus', 16)}</button><output aria-label="Image zoom">—</output><button type="button" class="icon-btn" data-zoom="in" aria-label="Zoom in" title="Zoom in" disabled>${ic('plus', 16)}</button><button type="button" class="btn ghost-b" data-zoom="fit" aria-label="Fit image to view" title="Fit image to view" disabled>Fit</button>`;
  const gallery = many ? `<div class="lb-gallery" role="group" aria-label="Browse images"><button type="button" class="icon-btn" data-act="lb-step" data-d="-1" aria-label="Previous image" title="Previous image">${ic('left', 18)}</button>${count}<button type="button" class="icon-btn" data-act="lb-step" data-d="1" aria-label="Next image" title="Next image">${ic('right', 18)}</button></div>` : '<span class="lb-image-hint">Scroll to zoom · Drag to pan</span>';
  const actions = `${edit ? `<button type="button" class="btn primary" data-act="lb-edit">${ic('pen', 16)}Edit on canvas</button>` : ''}${copy}${download}${favorite}`;
  return `<div class="lb-card lb-image-card lb-photo-preview" role="dialog" aria-modal="true" aria-label="${esc(name)}"${many ? ' data-many="1"' : ''}>
    <header><strong title="${esc(name)}">${esc(name)}</strong><div class="lb-image-actions" role="group" aria-label="Image actions">${actions}</div>${close}</header>
    <div class="lb-image-stage"><div class="lb-image-viewport" tabindex="0" role="group" aria-label="Image preview. Plus and minus zoom. Zero fits the image. ${many ? 'Use up and down or Shift with left and right to pan.' : 'Use arrow keys to pan.'}"><img src="${esc(src)}" alt="${esc(name)}" draggable="false"></div><p class="lb-image-error" role="status" hidden>Couldn’t load this image.</p></div>
    <footer class="lb-image-tools">${gallery}<div class="lb-image-controls" role="group" aria-label="Zoom controls">${controls}</div></footer>
  </div>`;
}
