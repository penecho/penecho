// A Line: its Notes, Asks and Works as one calm timeline, the agent's questions, review marks, Stop, and the bottom
// composer (shared with a project's Lines tab): + attach, the text box, Note / Ask, Send. Local lines live in
// <project>/lines/*.md (shared/local-lines.js): notes there are free and offline.
import { $, $$, esc, ic, toast, timeAgo, plural, markdown, plain, typesetMath } from './util.js';
import { href, go, setTop, openCanvas, openSheet, closeSheet, sheetHead, askText, confirmSheet, menuSheet, quickNewCanvas } from './app.js';
import { projectByRef, lineDetail, workResult, sendAsk, saveNote, stopLine, reviewWork, archiveLine, answerQuestion, renameLine, activity, markLineRead,
  isLocal, importIntoProject, lineAct, renameLocal, archiveLocal, newCanvasPath } from './data.js';
import { keepInCloudSheet, signInSheet, creditsNeededSheet } from './account.js';
import { wireLinks } from './pages.js';
import { native, blobBase64 } from '../shared/native.js';
import { setLocalLineCanvas } from '../shared/local-lines.js';
import { fs } from '../shared/fs.js';
import { signedIn } from '../shared/cloud.js';

export const lineUi = { attachments:[], answer:{}, results:new Map(), mode:'', ref:'', line:null };

const when = s => {
  if (s.when && !/^\d+\s*(min|s|h)/.test(s.when)) return s.when;
  const at = s.startedAt || Date.parse(s.at || '') || 0;
  return at ? new Date(at).toLocaleString(undefined, { month:'short', day:'numeric', hour:'numeric', minute:'2-digit' }) : '';
};

function statusTag(line) {
  if (line.state === 'run') return '<span class="tb-status working"><span class="calm-dot" aria-hidden="true"></span>Working</span>';
  if (line.state === 'wait') return '<span class="tb-status wait">Needs you</span>';
  if (line.state === 'review') return '<span class="tb-status review">To review</span>';
  return '';
}

function attachList(ref, s) {
  const files = [...(s.files || []), ...(s.pictures || [])].filter(Boolean);
  if (!files.length) return '';
  return `<div class="attach-list">${files.map(f => {
    const path = typeof f === 'string' ? f : f.path || f.source || '';
    const name = (typeof f === 'string' ? f : f.name || f.title || path).split('/').pop();
    const canvas = /\.penecho\.json$/i.test(path);
    return `<a class="attach-chip" href="${canvas ? '#' : href.file(ref, path)}" ${canvas ? `data-act="open-canvas" data-ref="${esc(ref)}" data-path="${esc(path)}"` : ''}>${ic(/\.(png|jpe?g|webp|gif)$/i.test(path) ? 'image' : canvas ? 'canvas' : 'file', 14)}<span class="ac-name">${esc(name)}</span></a>`;
  }).join('')}</div>`;
}

function askEntry(ref, s) {
  return `<div class="tl-item"><div class="ask-bubble">
    <div class="ask-head"><span>${s.agent === 'you' || !s.agent ? 'You' : esc(s.agent)}</span><span>${esc(when(s))}${s.unsent ? ' · Not sent' : ''}</span></div>
    <div class="ask-text markdown-plain">${markdown(s.text || '')}</div>${attachList(ref, s)}</div></div>`;
}
function noteEntry(ref, s) {
  return `<div class="tl-item"><div class="note-card">
    <div class="note-head"><span>${ic('note', 14)}Note</span><span>${esc(when(s))}</span></div>
    <div class="note-text markdown-plain">${markdown(s.text || s.out || '')}</div>${attachList(ref, s)}</div></div>`;
}

function questionsCard(line) {
  const qs = line.raw?.questions || [];
  return qs.map(q => {
    const options = (q.options || []).map(o => (typeof o === 'string' ? o : o?.label || '')).filter(Boolean);
    const picked = lineUi.answer[q.id];
    return `<div class="question-card" data-q="${esc(q.id)}">
      <div class="question-label">Agent question · waiting for you</div>
      <p class="question-text">${esc(q.text)}</p>
      ${options.length ? `<div class="q-opts" role="radiogroup">${options.map(o => `<button class="q-opt" role="radio" aria-checked="${picked === o}" data-act="q-pick" data-q="${esc(q.id)}" data-v="${esc(o)}"><span class="q-radio" aria-hidden="true"></span><span>${esc(o)}</span></button>`).join('')}</div>` : ''}
      <textarea class="q-input" rows="2" data-q-text="${esc(q.id)}" placeholder="${options.length ? 'Or write your own answer' : 'Write your answer'}"></textarea>
      <div class="q-foot"><button class="btn" data-act="q-answer" data-q="${esc(q.id)}">Send answer</button></div>
    </div>`;
  }).join('');
}

// The title is the result's first line; the text below starts after it.
function titleOf(s) { return plain((s.text || s.out || '').split('\n')[0], 120); }
function withoutTitle(text, s) {
  const lines = String(text || '').split('\n'), title = titleOf(s);
  return title && plain(lines[0], 120) === title ? lines.slice(1).join('\n').trim() : text;
}

function workEntry(ref, line, s, isLast) {
  const running = s.state === 'running' || s.state === 'working' || (isLast && line.running && s.state !== 'done');
  const stopped = s.state === 'stopped' || s.off === 'stopped';
  const result = lineUi.results.get(`${ref}|${line.id}|${s.id}`);
  const where = projectByRef(ref)?.kind === 'mac' ? 'Running on your Mac' : 'Running on PenEcho Cloud';
  if (running) {
    return `<div class="tl-item"><div class="work-card is-running">
      <div class="work-top"><h2 class="work-title">${esc(s.label || 'Work')}</h2><span class="state-tag run"><span class="calm-dot" aria-hidden="true"></span>Working</span></div>
      <div class="work-meta"><span>${where} · keeps going if the iPad sleeps</span></div>
      <p class="run-now" id="runNow">${s.now ? esc(s.now) : ''}</p>
      <div class="work-foot"><button class="btn ghost stop-btn" data-act="line-stop" data-step="${esc(s.id)}">${ic('stop', 15)}Stop</button></div>
      ${isLast ? questionsCard(line) : ''}</div></div>`;
  }
  const reviewed = Boolean(s.reviewed);
  const toReview = s.state === 'done' && !reviewed && !line.local;
  const files = (s.files || []).filter(f => f && (f.path || typeof f === 'string')).slice(0, 12);
  const meta = [s.agent && s.agent !== 'you' ? esc(s.agent) : '', s.took ? `took ${esc(s.took)}` : '', s.endedAt ? esc(timeAgo(s.endedAt)) : '', files.length ? `${plural(files.length, 'file')} changed` : '', stopped ? 'Stopped' : ''].filter(Boolean);
  const canvas = s.canvas || '';
  return `<div class="tl-item"><div class="work-card">
    <div class="work-top"><h2 class="work-title">${esc(titleOf(s) || (stopped ? 'Stopped before it finished' : 'Finished'))}</h2>${toReview ? '<span class="state-tag review">To review</span>' : ''}</div>
    <div class="work-meta">${meta.map(x => `<span>${x}</span>`).join('')}${reviewed && !line.local ? `<span class="reviewed-label">${ic('check', 13)}Reviewed</span>` : ''}</div>
    <div class="work-body markdown" data-result="${esc(s.id)}">${markdown(withoutTitle(result != null ? result : s.out || s.text || '', s))}</div>
    ${files.length ? `<div class="files-row">${files.map(f => { const path = typeof f === 'string' ? f : f.path; return `<a class="file-pill" href="${href.file(ref, path)}">${ic('file', 13)}${esc(path.split('/').pop())}</a>`; }).join('')}</div>` : ''}
    ${toReview || canvas || (stopped && isLast) ? `<div class="work-foot">
      ${toReview ? `<button class="btn" data-act="work-review" data-step="${esc(s.id)}" data-on="1">${ic('check', 16)}Mark reviewed</button>` : ''}
      ${stopped && isLast ? `<button class="btn" data-act="line-retry" data-step="${esc(s.id)}">${ic('refresh', 16)}Try again</button>` : ''}
      ${canvas ? `<button class="btn ghost" data-act="open-canvas" data-ref="${esc(ref)}" data-path="${esc(canvas)}" data-line="${esc(line.slug)}">${ic('pen', 16)}Open canvas</button>` : ''}</div>` : ''}
    ${isLast && !running ? questionsCard(line) : ''}</div></div>`;
}

function reviewEntry(s) {
  const r = s.review || {};
  if (!r.score && !r.note) return '';
  return `<div class="tl-item"><div class="note-card"><div class="note-head"><span>${esc(s.label || 'Review')}${r.score ? ` · ${esc(r.score)}/${esc(r.scale || 5)}` : ''}</span></div><p class="note-text">${esc(plain(r.note || '', 400))}</p></div></div>`;
}

function timeline(ref, line) {
  const stations = line.raw?.stations || [];
  const lastWork = [...stations].reverse().find(s => s.kind === 'work');
  return stations.map(s => {
    if (s.kind === 'ask') return askEntry(ref, s);
    if (s.kind === 'note' || s.kind === 'yours') return noteEntry(ref, s);
    if (s.kind === 'work') return workEntry(ref, line, s, s === lastWork);
    if (s.isOrchReview || s.kind === 'orch-review') return reviewEntry(s);
    return '';
  }).join('') + (!lastWork ? questionsCard(line) : '');
}

// ---------- the composer: Lines tab and Line page ----------
export function composerHTML(p, line) {
  if (!lineUi.mode || lineUi.ref !== p.ref) lineUi.mode = p.group === 'ipad' ? 'note' : 'ask';
  const mode = lineUi.mode, steering = line?.running && mode === 'ask';
  const placeholder = mode === 'note' ? (line ? 'Add a note' : 'Write a note to start a line') : steering ? 'Steer the running Work' : line ? 'Write a reply' : 'Ask PenEcho';
  return `<div class="composer-bar" id="composer">
    <div class="attach-row" id="attachRow"${lineUi.attachments.length ? '' : ' hidden'}>${attachChips()}</div>
    <div class="composer-inner">
      <button class="comp-attach" data-act="comp-plus" aria-label="Attach a sketch or file">${ic('plus', 20)}</button>
      <textarea class="comp-input" id="askInput" rows="1" placeholder="${placeholder}" enterkeyhint="send" aria-label="${mode === 'note' ? 'Note' : 'Ask'}"></textarea>
      <div class="seg" role="radiogroup" aria-label="Kind">
        <button role="radio" data-act="comp-mode" data-mode="note" aria-checked="${mode === 'note'}">Note</button>
        <button role="radio" data-act="comp-mode" data-mode="ask" aria-checked="${mode === 'ask'}">Ask</button>
      </div>
      <button class="comp-send" data-act="comp-send" id="sendBtn">${ic(mode === 'note' ? 'check' : 'arrow-up', 17)}<span>${mode === 'note' ? 'Save' : steering ? 'Steer' : 'Send'}</span></button>
    </div></div>`;
}
export function wireComposer(main, draft = '') {
  const box = $('#askInput', main);
  if (!box) return;
  box.value = draft; grow(box);
  box.addEventListener('input', () => grow(box));
  box.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); acts['comp-send'](); } });
}
function attachChips() {
  return lineUi.attachments.map((a, i) => `<span class="attach-chip">${a.preview ? `<img src="${esc(a.preview)}" alt="">` : ic('file', 14)}<span class="ac-name">${esc(a.name)}</span><button class="ac-x" data-act="comp-unattach" data-i="${i}" aria-label="Remove">${ic('close', 13)}</button></span>`).join('');
}
function grow(box) { box.style.height = 'auto'; box.style.height = `${Math.min(140, Math.max(44, box.scrollHeight))}px`; }

export async function renderLine(route, main, current) {
  const p = projectByRef(route.ref);
  if (!p) throw Object.assign(new Error('It may have been deleted or moved.'), { code:'gone' });
  let { line } = await lineDetail(route.ref, route.slug, { force:true });
  if (!current()) return null;
  if (!line) throw Object.assign(new Error('This line is not in the project any more.'), { code:'gone' });
  lineUi.attachments = [];
  if (lineUi.ref !== p.ref) lineUi.mode = '';
  lineUi.ref = p.ref;
  lineUi.line = line;
  const paint = () => {
    const works = (line.raw?.stations || []).filter(s => s.kind === 'work');
    const canvas = line.raw?.canvas || line.canvas || '';
    setTop({ crumb:`<a href="${href.project(p.ref)}">${esc(p.name)}</a>`, title:esc(line.title), after:statusTag(line),
      right:`<button class="tb-action" data-act="line-menu" aria-label="Line actions">More</button>`, find:false });
    const scroller = $('.scroll-area', main), scroll = scroller?.scrollTop, atEnd = scroller && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 40;
    const draft = $('#askInput', main)?.value || '';
    const runner = p.group === 'ipad' ? 'On this iPad' : p.group === 'mac' ? 'Your Mac' : 'PenEcho Cloud';
    const cost = p.group === 'mac' ? '0 credits' : p.group === 'cloud' ? 'Uses credits' : '';
    main.innerHTML = `<div class="scroll-area"><div class="page-wrap">
      <div class="line-context"><span>${esc(runner)}${works.length ? ` · ${plural(works.length, 'Work')}` : ''}${line.createdAt ? ` · started ${esc(timeAgo(line.createdAt))}` : ''}</span>
        <span class="line-context-right"><span class="line-status">${statusTag(line)}</span>${canvas ? `<button class="btn soft" data-act="open-canvas" data-ref="${esc(p.ref)}" data-path="${esc(canvas)}" data-line="${esc(line.slug)}">${ic('pen', 16)}Open canvas</button>` : ''}${cost ? `<span>${esc(cost)}</span>` : ''}</span></div>
      <div class="timeline" id="timeline">${timeline(p.ref, line) || '<div class="list-card"><div class="empty-row">Nothing on this line yet.</div></div>'}</div>
    </div></div>${line.archived ? '' : composerHTML(p, line)}`;
    wireComposer(main, draft);
    wireLinks($('#timeline', main), p);
    typesetMath($('#timeline', main));
    const sc = $('.scroll-area', main);
    if (scroll == null || atEnd) sc.scrollTop = sc.scrollHeight; else sc.scrollTop = scroll;
    if (!line.local) fillResults(p.ref, line, main);
  };
  paint();
  markLineRead(p.ref, line);
  lineUi.repaint = async () => {
    const next = (await lineDetail(p.ref, line.id, { force:true })).line;
    if (!next || !current()) return;
    const sig = l => JSON.stringify(l.raw?.stations?.map(s => [s.id, s.kind, s.state, s.reviewed, (s.out || s.text || '').length, s.now])) + l.state + (l.raw?.questions || []).length + l.title;
    const changed = sig(next) !== sig(line);
    line = next;
    lineUi.line = line;
    if (changed && !(document.activeElement?.matches?.('textarea,input') && main.contains(document.activeElement) && document.activeElement.value)) { paint(); markLineRead(p.ref, line); }
  };
  if (line.local) return () => { lineUi.repaint = null; };
  // While a Work runs: what the agent is doing now, and the line again when it settles.
  const tick = async () => {
    if (document.hidden || !current()) return;
    if (line.running) {
      const a = await activity(p.ref, line.slug);
      const now = $('#runNow', main);
      const last = a && (a.now || (a.items || a.activity || []).slice(-1)[0]?.text || '');
      if (now && last) now.textContent = plain(String(last), 220);
      if (a && a.running === false) await lineUi.repaint();
    } else await lineUi.repaint();
  };
  const timer = setInterval(tick, 4000);
  return () => { clearInterval(timer); lineUi.repaint = null; };
}

async function fillResults(ref, line, main) {
  for (const s of (line.raw?.stations || []).filter(x => x.kind === 'work' && x.state === 'done' && x.detail)) {
    const key = `${ref}|${line.id}|${s.id}`;
    if (lineUi.results.has(key)) continue;
    workResult(ref, s).then(text => {
      lineUi.results.set(key, text);
      const el = $(`[data-result="${CSS.escape(s.id)}"]`, main);
      if (el?.isConnected) { el.innerHTML = markdown(withoutTitle(text, s)); wireLinks(el, projectByRef(ref)); typesetMath(el); }
    }).catch(() => {});
  }
}

// ---------- Sketch: a quick Pencil drawing attached as a picture ----------
function sketchSheet() {
  return new Promise(resolve => {
    let done = false;
    const card = openSheet(`${sheetHead('Sketch', 'Draw with Apple Pencil or a finger')}
      <div class="sketch-pad"><canvas id="sketchCanvas"></canvas></div>
      <div class="sh-actions sketch-bar">
        <button class="btn soft" data-s="pen" aria-pressed="true">${ic('pen', 16)}Pen</button>
        <button class="btn soft" data-s="eraser" aria-pressed="false">${ic('eraser', 16)}Eraser</button>
        <button class="btn soft" data-s="undo">${ic('undo', 16)}Undo</button>
        <span style="flex:1"></span>
        <button class="btn ghost" data-act="close-sheet">Cancel</button><button class="btn primary" data-s="done">Attach</button></div>`,
      { wide:true, label:'Sketch', onClose:() => { if (!done) resolve(null); } });
    const canvas = $('#sketchCanvas', card), pad = $('.sketch-pad', card);
    const dpr = window.devicePixelRatio || 1, w = pad.clientWidth, h = pad.clientHeight;
    canvas.width = w * dpr; canvas.height = h * dpr; canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
    const ctx = canvas.getContext('2d', { desynchronized:true });
    ctx.scale(dpr, dpr); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const strokes = []; let tool = 'pen', live = null;
    const draw = () => {
      ctx.clearRect(0, 0, w, h); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
      for (const s of strokes) {
        ctx.globalCompositeOperation = s.tool === 'eraser' ? 'destination-out' : 'source-over';
        for (let i = 1; i < s.pts.length; i += 1) {
          const a = s.pts[i - 1], b = s.pts[i];
          ctx.lineWidth = s.tool === 'eraser' ? 22 : 1.2 + 3.2 * (b.p || 0.5);
          ctx.strokeStyle = '#0f172a';
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        }
      }
      ctx.globalCompositeOperation = 'source-over';
    };
    draw();
    const point = e => { const r = canvas.getBoundingClientRect(); return { x:e.clientX - r.left, y:e.clientY - r.top, p:e.pressure || 0.5 }; };
    canvas.addEventListener('pointerdown', e => { canvas.setPointerCapture(e.pointerId); live = { tool, pts:[point(e)] }; strokes.push(live); });
    canvas.addEventListener('pointermove', e => { if (!live) return; for (const c of e.getCoalescedEvents?.() || [e]) live.pts.push(point(c)); draw(); });
    const end = () => { live = null; };
    canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
    card.addEventListener('click', e => {
      const b = e.target.closest('[data-s]');
      if (!b) return;
      if (b.dataset.s === 'pen' || b.dataset.s === 'eraser') { tool = b.dataset.s; $$('[data-s=pen],[data-s=eraser]', card).forEach(x => x.setAttribute('aria-pressed', String(x === b))); }
      if (b.dataset.s === 'undo') { strokes.pop(); draw(); }
      if (b.dataset.s === 'done') {
        if (!strokes.length) { toast('Draw something first.'); return; }
        done = true;
        canvas.toBlob(blob => { closeSheet(); resolve(blob); }, 'image/png');
      }
    });
  });
}

// ---------- moves ----------
async function uploadAttachments(ref) {
  if (!lineUi.attachments.length) return [];
  const picked = [];
  for (const a of lineUi.attachments) {
    if (a.blob) {
      const path = `imports/${Date.now().toString(36)}-${a.name}`;
      await fs.write('cache', path, await blobBase64(a.blob), { as:'base64' });
      picked.push({ path, name:a.name, type:a.type });
    } else picked.push(a.file);
  }
  return (await importIntoProject(ref, picked, 'files/_incoming')).map(x => ({ path:x.path, name:x.name, type:x.type }));
}

function reattach() { const row = $('#attachRow'); if (row) { row.hidden = !lineUi.attachments.length; row.innerHTML = attachChips(); } }

// Ask on a local project: Canvas AI works right away on the Canvas; Lines agents need the project in Cloud.
function localAskSheet(p, text) {
  const line = lineUi.line;
  const canvas = line?.raw?.canvas || line?.canvas || '';
  const card = openSheet(`${sheetHead('Ask AI about this', 'On this iPad')}
    <div class="choice-list">
      <button class="choice-btn" data-k="canvas"><div><b>Ask with Canvas AI</b><span>${canvas ? 'Open this line’s Canvas and ask there' : 'Open a Canvas for this line and ask there'}. Uses your free AI requests or credits.</span></div>${ic('pen', 18)}</button>
      <button class="choice-btn" data-k="note"><div><b>Save it as a note</b><span>Free and offline. Ask about it later.</span></div>${ic('check', 18)}</button>
      ${p.keptIn ? `<a class="choice-btn" href="${href.project(`cloud:${p.keptIn.key}`)}"><div><b>Ask on the Cloud copy</b><span>Agents work there and keep going while the iPad sleeps.</span></div>${ic('cloud', 18)}</a>`
        : `<button class="choice-btn" data-k="keep"><div><b>Keep in Cloud</b><span>Agents work on a Cloud copy while the iPad sleeps. Sign in for 500 credits.</span></div>${ic('cloud', 18)}</button>`}
    </div>`, { label:'Ask AI' });
  card.addEventListener('click', async e => {
    const b = e.target.closest('[data-k]');
    if (!b) return;
    closeSheet();
    try {
      if (b.dataset.k === 'keep') return keepInCloudSheet(p.ref);
      // Canvas AI and the note both keep the words on the line first, so nothing typed is lost.
      const target = b.dataset.k === 'canvas' ? canvas || (await newCanvasPath(p.ref, line?.title || 'Canvas')).path : canvas;
      let slug = line?.slug || '';
      if (text) slug = (await saveNote(p.ref, { slug:slug || 'new', text, canvas:target })).slug;
      const box = $('#askInput'); if (box) { box.value = ''; grow(box); }
      if (b.dataset.k === 'note') { toast('Saved'); if (line) await lineUi.repaint?.(); else go(href.line(p.ref, slug)); return; }
      if (slug && target) await setLocalLineCanvas(p.root, p.folder, slug, target);
      return openCanvas(p.ref, target, { create:!canvas, line:slug });
    } catch (error) { toast(error.message); }
  });
}

export const acts = {
  'comp-mode':el => {
    lineUi.mode = el.dataset.mode;
    const p = projectByRef(lineUi.ref), bar = $('#composer');
    if (!p || !bar) return;
    const draft = $('#askInput')?.value || '';
    bar.outerHTML = composerHTML(p, lineUi.line);
    wireComposer($('#main'), draft);
    $('#askInput')?.focus();
  },
  'comp-send':async () => {
    const box = $('#askInput'), btn = $('#sendBtn');
    const text = box?.value.trim();
    if (!text && !lineUi.attachments.length) { box?.focus(); return; }
    const { ref, line } = lineUi;
    const p = projectByRef(ref);
    if (!p) return;
    if (lineUi.mode === 'ask' && isLocal(ref)) { localAskSheet(p, text); return; }
    if (!isLocal(ref) && !(await signedIn())) { signInSheet(); return; }
    btn.disabled = true;
    try {
      const attachments = await uploadAttachments(ref);
      if (lineUi.mode === 'note') {
        const words = isLocal(ref) && attachments.length ? `${text || ''}\n\n${attachments.map(a => `![${a.name}](${a.path})`).join('\n')}`.trim() : text || 'See the attached file.';
        const said = isLocal(ref)
          ? await saveNote(ref, { slug:line?.slug || 'new', text:words, canvas:line?.raw?.canvas || '' })
          : await saveNote(ref, { slug:line?.slug || 'new', text:words });
        box.value = ''; grow(box); lineUi.attachments = []; reattach();
        toast('Note saved');
        if (!line) { go(href.line(ref, said.slug)); return; }
        await lineUi.repaint?.();
        return;
      }
      const said = await sendAsk(ref, { slug:line?.slug || 'new', text:text || 'See the attached picture.', attachments });
      box.value = ''; grow(box);
      lineUi.attachments = []; reattach();
      if (said.held === 'credits') creditsNeededSheet(said);
      else if (said.held === 'busy') toast('Saved. It runs when your Mac is free.');
      else toast(said.mode === 'steered' ? 'Steered into the running Work' : said.mode === 'queued' ? 'Queued after this Work' : 'Sent');
      if (!line) { go(href.line(ref, said.slug)); return; }
      await lineUi.repaint?.();
    } catch (error) {
      toast(error.message);
      if (!line && error.slug && error.slug !== 'new') { box.value = ''; go(href.line(ref, error.slug)); }
    } finally { if (btn.isConnected) btn.disabled = false; }
  },
  'comp-plus':async () => {
    const m = await menuSheet('Add', [
      { id:'sketch', label:'Sketch', icon:'pen' },
      { id:'files', label:'Files or photos', icon:'folder' },
      ...(!lineUi.line ? [{ id:'canvas', label:'Start with a Canvas', icon:'canvas' }] : []),
    ]);
    if (m === 'sketch') {
      const blob = await sketchSheet();
      if (!blob) return;
      lineUi.attachments.push({ name:`sketch-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.png`, type:'image/png', blob, preview:URL.createObjectURL(blob) });
      reattach();
    }
    if (m === 'files') {
      const { files = [] } = await native.pickFiles({ types:['any'], multiple:true });
      for (const f of files) lineUi.attachments.push({ name:f.name, type:f.type, file:f, preview:/^image\//.test(f.type) ? await fs.url('cache', f.path).catch(() => '') : '' });
      reattach();
    }
    if (m === 'canvas') {
      const p = projectByRef(lineUi.ref);
      if (p && isLocal(p.ref)) return quickNewCanvas(p.ref);
      const { path } = await newCanvasPath(lineUi.ref, 'Canvas');
      openCanvas(lineUi.ref, path, { create:true });
    }
  },
  'comp-unattach':el => { lineUi.attachments.splice(Number(el.dataset.i), 1); reattach(); },
  'line-stop':async el => {
    el.disabled = true;
    await stopLine(lineUi.ref, lineUi.line.slug, el.dataset.step);
    toast('Stopped');
    await lineUi.repaint?.();
  },
  'line-retry':async el => {
    el.disabled = true;
    await lineAct(lineUi.ref, lineUi.line.slug, 'retry', { step:el.dataset.step });
    await lineUi.repaint?.();
  },
  'work-review':async el => {
    await reviewWork(lineUi.ref, lineUi.line.slug, el.dataset.step, el.dataset.on === '1');
    await lineUi.repaint?.();
  },
  'q-pick':el => {
    lineUi.answer[el.dataset.q] = el.dataset.v;
    $$(`.q-opt[data-q="${CSS.escape(el.dataset.q)}"]`).forEach(b => b.setAttribute('aria-checked', String(b === el)));
  },
  'q-answer':async el => {
    const id = el.dataset.q, q = (lineUi.line.raw?.questions || []).find(x => x.id === id);
    const typed = $(`[data-q-text="${CSS.escape(id)}"]`)?.value.trim();
    const answer = typed || lineUi.answer[id];
    if (!answer) { toast('Pick an answer or write one.'); return; }
    el.disabled = true;
    try { await answerQuestion(lineUi.ref, lineUi.line, q || { id }, answer); delete lineUi.answer[id]; toast('Answered'); await lineUi.repaint?.(); }
    catch (error) { el.disabled = false; throw error; }
  },
  'line-menu':async () => {
    const { ref, line } = lineUi;
    const p = projectByRef(ref);
    const canvas = line.raw?.canvas || line.canvas || '';
    const reviewedWork = [...(line.raw?.stations || [])].reverse().find(s => s.kind === 'work' && s.state === 'done' && s.reviewed);
    const m = await menuSheet(esc(line.title), [
      { id:'rename', label:'Rename line', icon:'edit' },
      canvas ? { id:'canvas', label:'Open canvas', icon:'pen' } : null,
      !line.local && reviewedWork ? { id:'unreview', label:'Mark not reviewed', icon:'refresh' } : null,
      !line.local ? { id:'web', label:'Open on penecho.ai', icon:'external' } : null,
      line.archived ? null : { sep:true },
      line.archived ? null : { id:'archive', label:'Archive line', icon:'archive' },
    ].filter(Boolean), p ? (p.group === 'ipad' ? 'On this iPad' : p.name) : '');
    try {
      if (m === 'rename') {
        const t = await askText({ title:'Rename line', label:'Title', value:line.title });
        if (t) { if (line.local) await renameLocal(ref, line.slug, t); else await renameLine(ref, line, t); await lineUi.repaint?.(); }
      }
      if (m === 'canvas') openCanvas(ref, canvas, { line:line.slug });
      if (m === 'unreview') { await reviewWork(ref, line.slug, reviewedWork.id, false); await lineUi.repaint?.(); }
      if (m === 'web') window.open(`https://penecho.ai/lines/${encodeURIComponent(p.key)}#line/${encodeURIComponent(line.slug)}`, '_blank');
      if (m === 'archive') {
        const body = line.local ? '<p>It leaves this project’s Lines. The file stays in the project folder under lines/archived.</p>' : '<p>It leaves this project’s Lines. You can bring it back from the Archive on penecho.ai or your Mac.</p>';
        if (!(await confirmSheet({ title:'Archive this line?', body, action:'Archive' }))) return;
        if (line.local) await archiveLocal(ref, line.slug); else await archiveLine(ref, line.slug);
        toast('Archived');
        go(href.project(ref), { replace:true });
      }
    } catch (error) { toast(error.message); }
  },
};
