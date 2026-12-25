// In-diagram editing: add, rename and remove boxes, line texts, links, descriptions
// and the theme, with undo and redo.
// The diagram edits its own semantic JSON, redraws, then asks the Canvas to save
// the new source. A refused or unanswered save puts the diagram back as it was.
import {addEntity, removeEntity, renameEntity, moveEntity, moveParticipant, setDirection, resetArrangement, setArrangeWidth, diagramSourceText, sourceHash, ENTITY_LIMITS,
  THEME_IDS, setTheme, setLinkLabel, addLink, removeLink, setEntityText} from './edit.mjs';
import {THEMES} from './theme.mjs';
import {bindDiagramDrag} from './drag.mjs';
import {bindLineSelect} from './line-select.mjs';
import {locateOptionsHtml} from '../architecture/render.mjs';

const SAVE_TIMEOUT_MS = 5000, MAX_UNDO = 50;
export const editorStyles = `
.pa-arrange{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;margin:14px 0 0;padding:5px;border:1px solid #e4e7ec;border-radius:10px;background:#f9fafb;font-size:13px;line-height:1}.pa-arrange[hidden]{display:none!important}
.pa-edit,.pa-layout{display:flex;flex-wrap:wrap;align-items:center;gap:2px}.pa-edit[hidden]{display:none!important}
.pa-layout{flex:1 0 100%;gap:6px;padding-top:6px;border-top:1px solid #eaecf0}
.pa-sep{width:1px;height:20px;margin:0 4px;background:#e4e7ec;flex:none}
.pa-arrange .pa-tb{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:30px;margin:0;padding:0 10px;border:1px solid transparent;border-radius:7px;background:transparent;color:#344054;font:inherit;font-weight:500;line-height:1;white-space:nowrap;cursor:pointer;box-shadow:none;transition:background-color .12s,border-color .12s,color .12s}
.pa-arrange .pa-tb:hover:not(:disabled){background:#fff;border-color:#d0d5dd;box-shadow:0 1px 2px #1018280d}
.pa-arrange .pa-tb:focus-visible{outline:2px solid #2563eb;outline-offset:1px}
.pa-arrange .pa-tb:disabled{color:#98a2b3;opacity:1;cursor:default}
.pa-arrange .pa-tb svg{width:16px;height:16px;flex:none}
.pa-arrange .pa-tb.pa-icon{width:30px;padding:0}
.pa-arrange .pa-tb[hidden]{display:none}
.pa-arrange .pa-tb[data-edit-action="remove"]:hover:not(:disabled){background:#fef3f2;border-color:#fecdca;color:#b42318}
.pa-arrange .pa-tb[data-edit-action="link"][aria-pressed="true"]{background:#eff4ff;border-color:#2563eb;color:#1d4ed8}
.pa-seg{display:inline-flex;gap:2px;padding:2px;border:1px solid #e4e7ec;border-radius:8px;background:#f2f4f7}
.pa-arrange .pa-seg .pa-tb{height:26px;padding:0 9px;border-radius:6px;color:#475467}
.pa-arrange .pa-seg .pa-tb svg{width:14px;height:14px}
.pa-arrange .pa-seg .pa-tb[aria-pressed="true"]{background:#fff;border-color:#e4e7ec;color:#101828;font-weight:600;box-shadow:0 1px 2px #1018281a}
.pa-arrange .pa-tb.pa-fit{border-color:#d0d5dd;background:#fff}
.pa-arrange .pa-tb.pa-fit[data-stale]{background:#2563eb;border-color:#2563eb;color:#fff}.pa-arrange .pa-tb.pa-fit[data-stale]:hover{background:#1d4ed8;border-color:#1d4ed8}
.pa-check{display:inline-flex;align-items:center;gap:7px;height:30px;padding:0 6px;color:#344054;font-weight:500;cursor:pointer;user-select:none}
.pa-check input{appearance:none;-webkit-appearance:none;position:relative;flex:none;width:28px;height:16px;margin:0;border-radius:8px;background:#d0d5dd;cursor:pointer;transition:background-color .15s}
.pa-check input::after{content:"";position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:50%;background:#fff;box-shadow:0 1px 2px #10182840;transition:transform .15s}
.pa-check input:checked{background:#2563eb}.pa-check input:checked::after{transform:translateX(12px)}
.pa-check input:focus-visible{outline:2px solid #2563eb;outline-offset:2px}.pa-check input:disabled{opacity:.5}
.pa-themes{display:inline-flex;gap:2px;margin-left:auto}
.pa-arrange .pa-themes .pa-tb{width:28px;height:28px;padding:0;border-radius:50%}
.pa-arrange .pa-themes .pa-tb[aria-pressed="true"]{border-color:#2563eb;background:#fff;box-shadow:0 0 0 1px #2563eb}
.pa-swatch{display:block;width:16px;height:16px;border-radius:50%;box-shadow:inset 0 0 0 1px #1018281f}
.pa-sr,.pa-stale{position:absolute!important;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
[data-diagram-editable] .pa-map [data-node-id]{cursor:grab!important;touch-action:none}[data-diagram-dragging] .pa-map [data-node-id]{cursor:grabbing!important}
[data-diagram-dragging] .pa-map{user-select:none;-webkit-user-select:none}.pa-map [data-node-id][data-drag]{opacity:.88}
@media(max-width:560px){.pa-themes{margin-left:0}.pa-edit .pa-tb:not(.pa-icon) .pa-label{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}.pa-edit .pa-tb:not(.pa-icon){width:30px;padding:0}}
.pa-edit-status{margin:8px 0 0;font-size:12px;color:#a14b19}.pa-edit-status:empty{display:none}
.pa-edit-status[data-hint]{color:#39516d}
[data-diagram-linking] .pa-map [data-node-id]{cursor:crosshair!important}.pa-map [data-edge-hit],.pa-map [data-edge-label]{cursor:pointer}
.pa-popover [data-describe]{margin-right:6px}.pa-popover [data-describe]+h2{margin-right:60px}
.pa-describe{display:grid;gap:10px;margin-top:8px}.pa-describe label{display:grid;gap:4px;font-size:12px;color:#526277}
.pa-describe input,.pa-describe textarea{box-sizing:border-box;width:100%;font:inherit;font-size:13px;padding:6px 8px;border:1px solid #c9d4e3;border-radius:6px;color:#172638;background:#fff}
.pa-describe textarea{min-height:96px;resize:vertical}.pa-describe input:focus,.pa-describe textarea:focus{outline:2px solid #315eea;outline-offset:-1px}
.pa-describe-actions{display:flex;gap:6px}.pa-popover .pa-describe button{float:none}.pa-describe [data-describe-save]{background:#315eea;border-color:#315eea;color:#fff;font-weight:600}
.pa-edit-name{position:absolute;z-index:10001;box-sizing:border-box;min-width:140px;font:inherit;font-size:14px;line-height:1.3;padding:5px 8px;border:2px solid #315eea;border-radius:6px;background:#fff;color:#172638;box-shadow:0 6px 20px #17263826;outline:none}
`;
function injectStyles(document) {
  if (document.getElementById('pa-edit-styles')) return;
  const style = document.createElement('style'); style.id = 'pa-edit-styles'; style.textContent = editorStyles; document.head.append(style);
}
const isMac = () => /Mac|iPhone|iPad/.test(globalThis.navigator?.platform || globalThis.navigator?.userAgent || '');
// A key that confirms or cancels an input method's candidate (pinyin, kana) while it is composed.
const composing = event => event.isComposing || event.keyCode === 229;

// 16×16 line icons drawn in the button's text colour.
const ICONS = {
  add:'<path d="M8 3.5v9M3.5 8h9"/>',
  rename:'<path d="M10.2 3.3l2.5 2.5L6 12.5H3.5V10z"/><path d="M9 4.5l2.5 2.5"/>',
  link:'<path d="M6.6 9.4l2.8-2.8"/><path d="M7.3 4.8l1-1a2.6 2.6 0 0 1 3.7 3.7l-1 1"/><path d="M8.7 11.2l-1 1a2.6 2.6 0 0 1-3.7-3.7l1-1"/>',
  describe:'<rect x="3" y="2.5" width="10" height="11" rx="1.5"/><path d="M5.5 6h5M5.5 8.5h5M5.5 11h3"/>',
  remove:'<path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"/>',
  undo:'<path d="M5.5 3.5L3 6l2.5 2.5"/><path d="M3 6h6.5a3.5 3.5 0 0 1 0 7H6"/>',
  redo:'<path d="M10.5 3.5L13 6l-2.5 2.5"/><path d="M13 6H6.5a3.5 3.5 0 0 0 0 7H10"/>',
  fit:'<path d="M2.5 3v10M13.5 3v10"/><path d="M5 8h6M6.8 6.2L5 8l1.8 1.8M9.2 6.2L11 8l-1.8 1.8"/>',
  reset:'<path d="M3 3.5V7h3.5"/><path d="M3.4 7A5 5 0 1 1 4 10.5"/>',
  'direction-auto':'<rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="9" y="9" width="4.5" height="4.5" rx="1"/><path d="M7 4.8h2.2a1.6 1.6 0 0 1 1.6 1.6V9"/>',
  'direction-RIGHT':'<path d="M2.5 8h10M9.5 5l3 3-3 3"/>',
  'direction-DOWN':'<path d="M8 2.5v10M5 9.5l3 3 3-3"/>'
};
const iconSvg = name => `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICONS[name] || ''}</svg>`;
// A theme's swatch: a colourful theme shows its colours round a wheel, the others their box colours.
function swatchOf(theme) {
  if (!theme) return '';
  if (theme.cycle) return `conic-gradient(${theme.cycle.map(([stroke], i, all) => `${stroke} ${i / all.length * 360}deg ${(i + 1) / all.length * 360}deg`).join(',')})`;
  return `linear-gradient(135deg,${theme.neutral[1]} 0 50%,${theme.neutral[0]} 50% 100%)`;
}

export function bindDiagramEditor({root, kind, index, copyFor, getData, setData, relayout, interactions, initialSourceText, arrange = null, host = globalThis.parent, target = globalThis}) {
  const document = root.ownerDocument;
  injectStyles(document);
  let editable = false, busy = false, revision = 0, baseHash = sourceHash(initialSourceText), disposed = false, field = null, linking = null;
  const undoStack = [], redoStack = [];
  let nav, status, row, drag = null;
  const entities = () => kind === 'sequence' ? getData().participants : getData().nodes;
  const linksIn = data => kind === 'sequence' ? data.messages : data.edges;
  const links = () => linksIn(getData());
  const stale = () => { const width = getData()?.arrange?.width; return Boolean(arrange && width && arrange.currentWidth() !== width); };
  const lines = bindLineSelect({root, kind, interactions, canSelect:() => editable && !busy && !disposed && linking === null});
  function selectedLine() {
    const line = lines.selectedIndex();
    return line !== null && getData() && links()[line] ? line : null;
  }

  function ensureControls() {
    if (nav?.isConnected && status?.isConnected) return;
    const header = root.querySelector('.pa-header'); if (!header) return;
    const element = (tag, className, attributes = {}) => {
      const node = document.createElement(tag); if (className) node.className = className;
      for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
      return node;
    };
    // A toolbar button: its icon, then its words (read aloud only when the button shows just the icon).
    const tool = (attributes, icon, {iconOnly = false, className = ''} = {}) => {
      const button = element('button', `pa-tb${iconOnly ? ' pa-icon' : ''}${className ? ` ${className}` : ''}`, {type:'button', ...attributes});
      if (icon) button.insertAdjacentHTML('beforeend', iconSvg(icon));
      button.append(element('span', iconOnly ? 'pa-label pa-sr' : 'pa-label'));
      return button;
    };
    row?.remove(); status?.remove();
    row = element('div', 'pa-arrange', {role:'toolbar', 'data-diagram-edit':'', 'data-html2canvas-ignore':''}); row.hidden = !editable;
    nav = element('nav', 'pa-edit', {'data-diagram-edit':'', 'data-html2canvas-ignore':''}); nav.hidden = !editable;
    for (const action of ['add', 'rename', 'link', 'describe', 'remove']) nav.append(tool({'data-edit-action':action}, action));
    nav.append(element('span', 'pa-sep', {'aria-hidden':'true'}));
    for (const action of ['undo', 'redo']) nav.append(tool({'data-edit-action':action}, action, {iconOnly:true}));
    const layout = element('div', 'pa-layout');
    if (arrange) {
      // A sequence always reads across, so it has no direction to choose.
      if (kind !== 'sequence') {
        const segment = element('div', 'pa-seg', {role:'group', 'data-direction-group':''});
        for (const direction of ['auto', 'RIGHT', 'DOWN']) segment.append(tool({'data-direction':direction}, `direction-${direction}`));
        layout.append(segment);
      }
      const check = element('label', 'pa-check'), box = element('input', '', {type:'checkbox', role:'switch', 'data-arrange-resize':''});
      check.append(box, element('span'));
      layout.append(check, tool({'data-edit-action':'fit'}, 'fit', {className:'pa-fit'}));
      if (kind !== 'sequence') layout.append(tool({'data-edit-action':'reset'}, 'reset'));
      layout.append(element('span', 'pa-stale', {role:'status'}));
    }
    const themes = element('div', 'pa-themes', {role:'group', 'data-theme-group':''});
    for (const id of THEME_IDS) {
      const button = element('button', 'pa-tb', {type:'button', 'data-theme':id}), swatch = element('span', 'pa-swatch', {'aria-hidden':'true'});
      swatch.style.background = swatchOf(THEMES[id]);
      button.append(swatch, element('span', 'pa-theme-name pa-sr')); themes.append(button);
    }
    row.append(nav, themes);
    if (layout.childElementCount) row.append(layout);
    header.after(row);
    status = element('p', 'pa-edit-status', {role:'status', 'aria-live':'polite', 'data-html2canvas-ignore':''});
    row.after(status);
    refreshCopy();
  }
  function refreshCopy() {
    if (!nav) return;
    const copy = copyFor(), mod = isMac() ? '⌘' : 'Ctrl+';
    nav.setAttribute('aria-label', copy.editNav);
    const text = {add:[copy.add[kind], `${mod}Enter`], rename:[copy.rename, 'F2'], remove:[copy.remove, 'Delete'], link:[copy.link, 'L'], describe:[copy.describe, null],
      undo:[copy.undo, `${mod}Z`], redo:[copy.redo, isMac() ? '⌘⇧Z' : 'Ctrl+Y'], reset:[copy.resetArrange, null], fit:[copy.arrangeFit, null]};
    for (const button of row.querySelectorAll('[data-edit-action]')) {
      const [label, shortcut] = text[button.dataset.editAction];
      button.querySelector('.pa-label').textContent = label; button.dataset.tip = shortcut ? `${label} (${shortcut})` : label;
      if (button.classList.contains('pa-icon')) button.setAttribute('aria-label', label);
    }
    row.setAttribute('aria-label', copy.arrangeNav);
    row.querySelector('[data-direction-group]')?.setAttribute('aria-label', copy.directionGroup);
    row.querySelector('[data-theme-group]')?.setAttribute('aria-label', copy.themeGroup);
    for (const button of row.querySelectorAll('[data-theme]')) {
      const name = copy.themeName[button.dataset.theme];
      button.querySelector('.pa-theme-name').textContent = name; button.title = name;
    }
    for (const button of row.querySelectorAll('[data-direction]'))
      button.querySelector('.pa-label').textContent = {auto:copy.directionAuto, RIGHT:copy.directionAcross, DOWN:copy.directionDown}[button.dataset.direction];
    const check = row.querySelector('.pa-check');
    if (check) { check.querySelector('span').textContent = copy.arrangeOnResize; check.title = copy.arrangeAutoHint; }
    const staleNote = row.querySelector('.pa-stale'); if (staleNote) staleNote.textContent = copy.arrangeStale;
    const map = root.querySelector('.pa-map'); if (map && arrange) { if (editable) map.title = copy.dragHint[kind]; else map.removeAttribute('title'); }
    if (field) field.setAttribute('aria-label', field.dataset.linkIndex !== undefined ? copy.lineField : copy.nameField);
    // An open Describe form keeps its inputs and draft; only its words change.
    const form = root.querySelector('.pa-popover [data-describe-form]');
    if (form) {
      const words = {subtitle:copy.describeSubtitle, text:copy.describeText};
      for (const span of form.querySelectorAll('[data-describe-label]')) span.textContent = words[span.dataset.describeLabel];
      form.querySelector('[data-describe-save]').textContent = copy.save;
      form.querySelector('[data-describe-cancel]').textContent = copy.cancel;
      form.closest('.pa-popover').querySelector('[data-close]')?.setAttribute('aria-label', copy.closeDetails);
    }
    if (status?.dataset.code) say(status.dataset.code); else if (linking !== null) hint(copy.linkHint);
    refreshState();
  }
  function refreshState() {
    if (!nav) return;
    nav.hidden = !editable; row.hidden = !editable;
    if (editable) root.dataset.diagramEditable = ''; else delete root.dataset.diagramEditable;
    const has = Boolean(targetId()), line = selectedLine() !== null, data = getData(), isStale = stale(), copy = copyFor();
    const moved = Object.keys(data?.arrange?.moved || {}).length > 0, auto = !data?.arrange?.width;
    for (const button of row.querySelectorAll('[data-edit-action]')) {
      const action = button.dataset.editAction;
      const needsBox = (action === 'rename' || action === 'remove') && !has && !line || (action === 'link' || action === 'describe') && !has && !(action === 'link' && linking !== null);
      button.disabled = busy || needsBox
        || action === 'undo' && !undoStack.length || action === 'redo' && !redoStack.length
        || action === 'reset' && !moved || action === 'fit' && !isStale;
      // The tooltip says why a button cannot be used right now.
      button.title = needsBox ? `${button.dataset.tip} · ${copy.selectFirst}`
        : action === 'fit' ? (isStale ? copy.arrangeFitHint : copy.arrangeFitted)
        : action === 'reset' ? (moved ? copy.resetArrangeHint : copy.resetArrangeNone) : button.dataset.tip;
      if (action === 'link') button.setAttribute('aria-pressed', String(linking !== null));
      // With Auto-fit on, the diagram is always laid out for its width: there is nothing to fit by hand.
      if (action === 'fit') { button.hidden = auto; if (isStale) button.dataset.stale = ''; else delete button.dataset.stale; }
    }
    const current = data?.direction || 'auto';
    for (const button of row.querySelectorAll('[data-direction]')) {
      button.setAttribute('aria-pressed', String(button.dataset.direction === current));
      button.disabled = busy;
    }
    const theme = THEME_IDS.includes(data?.theme) ? data.theme : THEME_IDS[0];
    for (const button of row.querySelectorAll('[data-theme]')) { button.setAttribute('aria-pressed', String(button.dataset.theme === theme)); button.disabled = busy; }
    const box = row.querySelector('[data-arrange-resize]'); if (box) { box.checked = auto; box.disabled = busy; }
    const staleNote = row.querySelector('.pa-stale'); if (staleNote) staleNote.hidden = !isStale;
    if (isStale) root.dataset.diagramStale = 'true'; else delete root.dataset.diagramStale;
  }
  function say(code, detail = '') {
    if (!status) return;
    delete status.dataset.hint;
    if (!code) { status.textContent = ''; delete status.dataset.code; delete root.dataset.diagramEditCode; delete root.dataset.diagramEditDetail; return; }
    // The validators refuse an oversized diagram as invalid; say plainly why.
    if (code === 'invalid' && /exceeds 60000 characters/.test(detail)) code = 'tooLarge';
    const copy = copyFor(), message = copy.refused[code] ?? copy.refused.invalid;
    status.textContent = typeof message === 'function' ? message(ENTITY_LIMITS[kind]) : message;
    status.dataset.code = code;
    root.dataset.diagramEditCode = code;
    if (detail) root.dataset.diagramEditDetail = detail; else delete root.dataset.diagramEditDetail;
  }
  // A hint is guidance, not a refusal: it does not set diagramEditCode.
  function hint(text) {
    if (!status) return;
    say('');
    if (text) { status.textContent = text; status.dataset.hint = ''; }
  }
  function targetId() {
    const focused = document.activeElement?.closest?.('[data-node-id]');
    if (focused && root.contains(focused)) return focused.dataset.nodeId;
    const selected = interactions.selectedId?.();
    return selected && getData() && entities().some(item => item.id === selected) ? selected : null;
  }
  function nodeElement(id) { return id ? root.querySelector(`[data-node-id="${CSS.escape(id)}"]`) : null; }

  function save(next) {
    const current = ++revision;
    return new Promise(resolve => {
      let timer;
      const done = reply => { clearTimeout(timer); target.removeEventListener('message', onMessage); resolve(reply); };
      function onMessage(event) {
        const message = event.data;
        if (event.source !== host || message?.type !== 'penecho-diagram-saved' || message.kind !== kind || message.index !== index || message.revision !== current) return;
        done({ok:message.ok === true, code:message.code});
      }
      target.addEventListener('message', onMessage);
      timer = setTimeout(() => done({ok:false, code:'timeout'}), SAVE_TIMEOUT_MS);
      try { host.postMessage({type:'penecho-diagram-change', kind, index, revision:current, baseHash, source:next}, '*'); }
      catch { done({ok:false, code:'unreachable'}); }
    });
  }

  // Draw the new data, save it, and put everything back if either step fails.
  async function apply(next) {
    const previous = getData();
    // Line numbers can shift with any change; the change's own follow-up selects again.
    if (kind !== 'sequence') lines.select(null);
    setData(next); interactions.setData?.(next);
    if (!await relayout()) {
      setData(previous); interactions.setData?.(previous); await relayout();
      say('layoutFailed'); return false;
    }
    const reply = await save(next);
    if (disposed) return false;
    if (!reply.ok) {
      setData(previous); interactions.setData?.(previous); await relayout();
      if (reply.code === 'tooLarge') say('tooLarge'); else say('saveFailed', reply.code || ''); return false;
    }
    const text = diagramSourceText(next);
    baseHash = sourceHash(text);
    const source = root.querySelector(`script[data-${kind}-source]`); if (source) source.textContent = text;
    const select = root.querySelector('.pa-view-controls select'); if (select) select.innerHTML = locateOptionsHtml(next, copyFor());
    say('');
    return true;
  }
  // A text still being typed (a box's name or a line's text) is saved as its own step
  // before the next action runs. If that save fails, the next action is skipped and the
  // typed text stays in the field.
  async function run(work) {
    if (busy || !editable || disposed) return;
    const pending = takePendingName();
    busy = true; root.dataset.diagramEditBusy = 'true'; refreshState();
    let renamed = !pending;
    try {
      if (pending?.type === 'entity') renamed = await change(data => renameEntity(kind, data, pending.id, pending.label), () => focusNode(pending.id));
      else if (pending?.type === 'link') renamed = await change(data => setLinkLabel(kind, data, pending.index, pending.label), () => lines.select(pending.index));
      if (renamed && work) await work();
    }
    catch (error) { if (error?.code) say(error.code, error.detail || ''); else say('invalid', String(error?.message || error)); }
    finally {
      busy = false; delete root.dataset.diagramEditBusy; refreshState();
      if (!renamed && !disposed && editable) {
        if (pending.type === 'link') openLinkField(pending.index, pending.label); else openField(pending.id, pending.label);
      }
    }
  }
  // What the open field would change, or null when its text is unchanged.
  function pendingOf(current) {
    if (!current) return null;
    const label = current.value;
    if (current.dataset.linkIndex !== undefined) {
      const at = Number(current.dataset.linkIndex), link = links()[at];
      return link && label.trim() !== String(link.label ?? '') ? {type:'link', index:at, label} : null;
    }
    const id = current.dataset.entityId, entity = entities().find(item => item.id === id);
    return entity && label.trim() !== entity.label ? {type:'entity', id, label} : null;
  }
  function takePendingName() {
    const current = field; closeField(false);
    return pendingOf(current);
  }
  async function change(make, after) {
    const before = getData();
    const result = make(before);
    if (!await apply(result.data)) return false;
    undoStack.push({before, after:result.data}); if (undoStack.length > MAX_UNDO) undoStack.shift();
    redoStack.length = 0;
    await after?.(result);
    return true;
  }
  function focusMap() { root.querySelector('.pa-map')?.focus({preventScroll:true}); }
  function focusNode(id, popover = false) {
    interactions.select?.(id, {popover});
    nodeElement(id)?.focus({preventScroll:true});
  }
  // A new line that must carry a text: every sequence message, a decision's way out, a loop.
  function needsText(data, at) {
    if (kind === 'sequence') return true;
    const link = linksIn(data)[at];
    return kind === 'workflow' && Boolean(link) && (link.kind === 'loop' || data.nodes.find(node => node.id === link.from)?.type === 'decision');
  }

  function startLinking(fromId) {
    linking = fromId; root.dataset.diagramLinking = fromId;
    interactions.close?.(); lines.select(null);
    // Closing the popover drops the focus to the page, where Escape would leave the Widget.
    if (!root.contains(document.activeElement) || document.activeElement?.closest?.('.pa-popover')) (nodeElement(fromId) || root.querySelector('.pa-map'))?.focus({preventScroll:true});
    hint(copyFor().linkHint); refreshState();
  }
  function stopLinking() {
    if (linking === null) return;
    linking = null; delete root.dataset.diagramLinking;
    if (status?.dataset.hint !== undefined) hint('');
    refreshState();
  }

  const actions = {
    add: () => run(() => {
      const copy = copyFor(), afterId = targetId();
      return change(data => addEntity(kind, data, {afterId, label:copy.newEntity[kind], branchLabel:copy.newBranch, messageLabel:copy.newMessage}),
        ({id}) => { focusNode(id); openField(id); });
    }),
    // A focused or selected box goes first; otherwise the selected line.
    remove: () => run(() => {
      const id = targetId();
      if (id) return change(data => removeEntity(kind, data, id), () => { interactions.close?.(); focusMap(); });
      const line = selectedLine(); if (line === null) return;
      return change(data => removeLink(kind, data, line), () => { lines.select(null); interactions.close?.(); focusMap(); });
    }),
    // A name still being typed stays in its field; a different box saves that name first.
    rename: () => {
      if (!editable || busy) return;
      const id = targetId();
      if (!id) {
        const line = selectedLine(); if (line === null) return;
        if (field?.dataset.linkIndex === String(line)) { field.focus({preventScroll:true}); return; }
        if (field) return run(async () => { openLinkField(line); });
        openLinkField(line); return;
      }
      if (field?.dataset.entityId === id) { field.focus({preventScroll:true}); return; }
      if (field) return run(async () => { openField(id); });
      openField(id);
    },
    // Link from the box chosen now; the next click on a box makes the line.
    link: () => {
      if (!editable || busy) return;
      if (linking !== null) { stopLinking(); return; }
      const fromId = targetId(); if (!fromId) return;
      return run(async () => { startLinking(fromId); });
    },
    linkTo: (fromId, toId) => run(() => {
      const copy = copyFor();
      return change(data => addLink(kind, data, fromId, toId, {branchLabel:copy.newBranch, loopLabel:copy.newLoop, messageLabel:copy.newMessage}),
        ({data, index:at}) => { lines.select(at); if (needsText(data, at)) openLinkField(at); });
    }),
    describe: (id = targetId()) => {
      if (!id || !editable || busy) return;
      if (field) return run(async () => { openDescribe(id); });
      openDescribe(id);
    },
    saveDescription: (id, subtitle, description) => run(() =>
      change(data => setEntityText(kind, data, id, {subtitle, description}), () => interactions.select?.(id, {popover:true}))),
    theme: id => run(() => {
      if ((getData().theme || THEME_IDS[0]) === id) return;
      return change(data => setTheme(kind, data, id));
    }),
    move: (id, offset) => run(() => change(data => moveEntity(kind, data, id, offset), () => focusNode(id))),
    moveParticipant: (id, toIndex) => run(() => change(data => moveParticipant(data, id, toIndex), () => focusNode(id))),
    direction: value => run(() => {
      const next = value === 'auto' ? null : value;
      if ((getData().direction || null) === next) return;
      return change(data => setDirection(kind, data, next), () => { interactions.close?.(); });
    }),
    reset: () => run(() => change(data => resetArrangement(kind, data), () => { interactions.close?.(); })),
    fit: () => run(() => { if (stale()) return change(data => setArrangeWidth(kind, data, arrange.currentWidth())); }),
    onResize: every => run(() => {
      if (!arrange || every === !getData().arrange?.width) return;
      return change(data => setArrangeWidth(kind, data, every ? null : arrange.currentWidth()));
    }),
    undo: () => run(async () => {
      const entry = undoStack.at(-1); if (!entry) return;
      if (await apply(entry.before)) { undoStack.pop(); redoStack.push(entry); interactions.close?.(); focusMap(); }
    }),
    redo: () => run(async () => {
      const entry = redoStack.at(-1); if (!entry) return;
      if (await apply(entry.after)) { redoStack.pop(); undoStack.push(entry); interactions.close?.(); focusMap(); }
    }),
  };

  // The floating field Rename uses, for a box's name or a line's text.
  function placeField(rect, {value, maxLength, label, centred, attributes}) {
    const outer = root.getBoundingClientRect(), width = Math.max(140, rect.width + (centred ? 16 : 0));
    field = document.createElement('input');
    field.className = 'pa-edit-name'; field.type = 'text'; field.maxLength = maxLength; field.value = value;
    for (const [name, text] of Object.entries(attributes)) field.dataset[name] = text;
    field.setAttribute('aria-label', label); field.setAttribute('data-html2canvas-ignore', '');
    const left = rect.left - outer.left + root.scrollLeft - (centred ? (width - rect.width) / 2 : 0);
    Object.assign(field.style, {left:`${Math.max(0, left)}px`, top:`${rect.top - outer.top + root.scrollTop + Math.max(0, rect.height / 2 - 17)}px`, width:`${width}px`});
    const current = field;
    field.addEventListener('keydown', event => {
      event.stopPropagation();
      // Enter or Escape that confirms an input method's candidate (pinyin) is not ours.
      if (composing(event)) return;
      if (event.key === 'Enter') { event.preventDefault(); commitField(current); }
      if (event.key === 'Escape') { event.preventDefault(); closeField(true); }
    });
    field.addEventListener('blur', () => { if (field === current) commitField(current); });
    root.append(field);
    field.focus({preventScroll:true}); field.select();
  }
  function openField(id, value) {
    closeField(false);
    const node = nodeElement(id), box = node?.querySelector('[data-node-box]') || node;
    const entity = entities().find(item => item.id === id);
    if (!box || !entity) return;
    placeField(box.getBoundingClientRect(), {value:value ?? entity.label, maxLength:100, label:copyFor().nameField, centred:false, attributes:{entityId:id}});
  }
  // The element a line's text sits on: its label rect, or for a line without one, its hit path.
  function lineLabelElement(at) {
    if (kind === 'sequence') {
      const message = root.querySelector(`[data-message-id="message-${at}"]`);
      return message?.querySelector('[data-message-label],[data-message-box]') || message;
    }
    const label = root.querySelector(`[data-edge-label][data-edge-index="${at}"]`);
    return label?.querySelector('rect') || label || root.querySelector(`[data-edge-hit="${at}"]`);
  }
  function openLinkField(at, value) {
    closeField(false);
    const link = links()[at], anchor = lineLabelElement(at);
    if (!link || !anchor) return;
    placeField(anchor.getBoundingClientRect(), {value:value ?? String(link.label ?? ''), maxLength:120, label:copyFor().lineField, centred:true, attributes:{linkIndex:String(at)}});
  }
  function closeField(refocus) {
    const current = field; field = null; if (!current) return;
    const id = current.dataset.entityId, isLink = current.dataset.linkIndex !== undefined; current.remove();
    if (refocus) { if (isLink) focusMap(); else nodeElement(id)?.focus({preventScroll:true}); }
  }
  function commitField(current) {
    if (field !== current) return;
    if (!pendingOf(current)) { closeField(true); return; }
    void run(null);
  }

  // Describe: the popover's body becomes a subtitle field and a description, one line per row.
  function openDescribe(id) {
    const entity = entities().find(item => item.id === id);
    interactions.select?.(id, {popover:true});
    const popover = root.querySelector('.pa-popover');
    if (!entity || !popover || popover.hidden) return;
    const copy = copyFor(), make = (tag, attributes = {}, text = '') => {
      const node = document.createElement(tag);
      for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
      if (text) node.textContent = text;
      return node;
    };
    const close = make('button', {'aria-label':copy.closeDetails, 'data-close':''}, '×');
    const form = make('div', {class:'pa-describe', 'data-describe-form':'', 'data-entity-id':id});
    const subtitle = make('input', {type:'text', maxlength:'160', 'data-describe-subtitle':''});
    const text = make('textarea', {rows:'5', 'data-describe-text':''});
    subtitle.value = entity.subtitle || ''; text.value = (entity.details || []).join('\n');
    const subtitleLabel = make('label'), textLabel = make('label'), buttons = make('div', {class:'pa-describe-actions'});
    subtitleLabel.append(make('span', {'data-describe-label':'subtitle'}, copy.describeSubtitle), subtitle);
    textLabel.append(make('span', {'data-describe-label':'text'}, copy.describeText), text);
    buttons.append(make('button', {type:'button', 'data-describe-save':''}, copy.save), make('button', {type:'button', 'data-describe-cancel':''}, copy.cancel));
    form.append(subtitleLabel, textLabel, buttons);
    popover.replaceChildren(close, make('h2', {}, entity.label), form);
    placePopover(popover, nodeElement(id));
    subtitle.focus({preventScroll:true});
  }
  // The popover was placed while it was short; keep the grown form inside the frame.
  function placePopover(popover, anchor) {
    if (!anchor) return;
    const box = anchor.getBoundingClientRect(), width = popover.offsetWidth, height = popover.offsetHeight;
    popover.style.left = `${Math.max(12, Math.min(innerWidth - width - 12, box.right + 12))}px`;
    popover.style.top = `${Math.max(12, Math.min(innerHeight - height - 12, box.top))}px`;
  }
  function cancelDescribe(form) {
    const id = form.dataset.entityId;
    interactions.select?.(id, {popover:true});
    nodeElement(id)?.focus({preventScroll:true});
  }
  function saveDescribe(form) {
    const id = form.dataset.entityId;
    void actions.saveDescription(id, form.querySelector('[data-describe-subtitle]').value, form.querySelector('[data-describe-text]').value);
  }

  // Link mode takes the next click on the map: a box makes the line, anything else stops.
  // Registered for the capture phase so the popover and line selection never see that click.
  function onLinkClick(event) {
    if (linking === null) return;
    const map = root.querySelector('.pa-map');
    if (!map?.contains(event.target)) {
      if (event.target.closest?.('[data-edit-action="link"]')) { event.preventDefault(); event.stopPropagation(); stopLinking(); }
      else if (!event.target.closest?.('.pa-popover')) stopLinking();
      return;
    }
    event.preventDefault(); event.stopPropagation();
    const fromId = linking, node = event.target.closest?.('[data-node-id]');
    stopLinking();
    if (node && editable) void actions.linkTo(fromId, node.dataset.nodeId);
  }
  function onClick(event) {
    // A click already taken by link mode (see onLinkClick) does nothing more here.
    if (event.defaultPrevented) return;
    const button = event.target.closest?.('[data-edit-action]');
    if (button && row?.contains(button) && !button.disabled) { event.preventDefault(); void actions[button.dataset.editAction](); return; }
    const direction = event.target.closest?.('[data-direction]');
    if (direction && row?.contains(direction) && !direction.disabled) { event.preventDefault(); void actions.direction(direction.dataset.direction); return; }
    const theme = event.target.closest?.('[data-theme]');
    if (theme && row?.contains(theme) && !theme.disabled) { event.preventDefault(); void actions.theme(theme.dataset.theme); return; }
    const popover = event.target.closest?.('.pa-popover');
    if (popover && editable) {
      if (event.target.closest('[data-describe]')) { event.preventDefault(); void actions.describe(interactions.selectedId?.()); return; }
      const form = event.target.closest('[data-describe-form]');
      if (form && event.target.closest('[data-describe-save]')) { event.preventDefault(); saveDescribe(form); return; }
      if (form && event.target.closest('[data-describe-cancel]')) { event.preventDefault(); cancelDescribe(form); return; }
    }
    // The checkbox reports its new state in a change event; refreshing first would put the old state back.
    if (event.target.closest?.('.pa-check')) return;
    if (field && !event.target.closest?.('.pa-edit-name')) return;
    queueMicrotask(refreshState);
  }
  function onDoubleClick(event) {
    if (!editable || busy || linking !== null) return;
    const node = event.target.closest?.('[data-node-id]');
    if (node) { event.preventDefault(); openField(node.dataset.nodeId); return; }
    const at = lines.indexOf(event.target);
    if (at === null || !links()[at]) return;
    event.preventDefault();
    if (field) { void run(async () => { lines.select(at); openLinkField(at); }); return; }
    lines.select(at); openLinkField(at);
  }
  function onKeyDown(event) {
    if (!editable || event.defaultPrevented) return;
    const form = event.target.closest?.('[data-describe-form]');
    if (form && composing(event)) return;
    if (form && event.key === 'Enter' && event.target.matches?.('input')) { event.preventDefault(); event.stopPropagation(); saveDescribe(form); return; }
    if (form && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancelDescribe(form); return; }
    if (event.target.closest?.('input,select,textarea,[contenteditable]')) return;
    if (linking !== null && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); stopLinking(); return; }
    const mod = event.metaKey || event.ctrlKey, key = event.key;
    let action = null;
    if ((key === 'Delete' || key === 'Backspace') && !mod) action = 'remove';
    else if (key === 'F2') action = 'rename';
    else if (key === 'Enter' && mod) action = 'add';
    else if ((key === 'l' || key === 'L') && !mod && !event.altKey) action = 'link';
    else if (mod && (key === 'z' || key === 'Z')) action = event.shiftKey ? 'redo' : 'undo';
    else if (event.ctrlKey && (key === 'y' || key === 'Y')) action = 'redo';
    const arrow = {ArrowLeft:[-1, 0], ArrowRight:[1, 0], ArrowUp:[0, -1], ArrowDown:[0, 1]}[key];
    const focused = arrow && arrange && !mod && !event.altKey ? event.target.closest?.('[data-node-id]')?.dataset.nodeId : null;
    if (focused && entities().some(item => item.id === focused)) {
      // Arrow keys move the focused box; in a sequence they change the participant's place.
      if (kind === 'sequence') {
        if (!arrow[0]) return;
        event.preventDefault(); event.stopPropagation();
        void actions.moveParticipant(focused, entities().findIndex(item => item.id === focused) + arrow[0]);
      } else {
        event.preventDefault(); event.stopPropagation();
        const step = event.shiftKey ? 48 : 12, [dx, dy] = getData().arrange?.moved?.[focused] || [0, 0];
        void actions.move(focused, [dx + arrow[0] * step, dy + arrow[1] * step]);
      }
      return;
    }
    if (!action) return;
    if ((action === 'remove' || action === 'rename') && !targetId() && selectedLine() === null) return;
    if (action === 'link' && (linking !== null || !targetId())) return;
    event.preventDefault(); event.stopPropagation();
    void actions[action]();
  }
  function onFocus() { refreshState(); }
  // Keep focus on the box when a toolbar button is pressed, so Rename/Remove act on
  // a box reached with Tab instead of being disabled by the focus move.
  function onMouseDown(event) { if (event.target.closest?.('[data-edit-action],[data-direction],[data-theme]')) event.preventDefault(); }
  function onChange(event) {
    const box = event.target.closest?.('[data-arrange-resize]');
    if (box && row?.contains(box)) void Promise.resolve(actions.onResize(box.checked)).then(refreshState);
  }
  function onWidgetState(event) {
    if (event.source !== host || event.data?.type !== 'penecho-widget-state') return;
    const next = event.data.editable === true;
    if (next === editable) return;
    editable = next;
    if (!editable) { closeField(false); stopLinking(); lines.select(null); say(''); drag?.cancel(); }
    refreshCopy();
  }
  root.addEventListener('click', onLinkClick, true);
  root.addEventListener('click', onClick);
  root.addEventListener('dblclick', onDoubleClick);
  root.addEventListener('keydown', onKeyDown, true);
  root.addEventListener('focusin', onFocus);
  root.addEventListener('mousedown', onMouseDown);
  root.addEventListener('change', onChange);
  target.addEventListener('message', onWidgetState);
  ensureControls();
  if (arrange) drag = bindDiagramDrag({root, kind, arrange, entities, canDrag:() => editable && !busy && !disposed && !field && linking === null,
    offsetOf:id => getData().arrange?.moved?.[id] || [0, 0], close:() => interactions.close?.(),
    move:(id, offset) => actions.move(id, offset), moveParticipant:(id, toIndex) => actions.moveParticipant(id, toIndex)});

  return {
    refreshCopy,
    refresh() { ensureControls(); lines.refresh(); refreshState(); },
    dispose() {
      disposed = true; closeField(false); stopLinking(); lines.dispose();
      root.removeEventListener('click', onLinkClick, true); root.removeEventListener('click', onClick); root.removeEventListener('dblclick', onDoubleClick);
      root.removeEventListener('keydown', onKeyDown, true); root.removeEventListener('focusin', onFocus); root.removeEventListener('mousedown', onMouseDown);
      root.removeEventListener('change', onChange); drag?.dispose();
      target.removeEventListener('message', onWidgetState);
      row?.remove(); status?.remove();
    },
    // For tests and debugging only.
    get state() { return {editable, busy, revision, baseHash, undo:undoStack.length, redo:redoStack.length, stale:stale(), linking, line:selectedLine()}; },
    actions,
  };
}
