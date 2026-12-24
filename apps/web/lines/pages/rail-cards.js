// The card of a Line in the sidebar.
// A Line's name is cut to the width of the sidebar. Resting on it shows the whole name, its status and the code folder it
// works in at once, so nothing waits for the browser's own tooltip. The line's own folder is used when a project holds
// more than one; the first is the folder for lines made before folders could differ.
const RailLineCard = { el:null, row:null, enter:0 };
function railLineCardHide() {
  clearTimeout(RailLineCard.enter);
  RailLineCard.enter = 0;
  RailLineCard.el?.remove();
  RailLineCard.el = null;
  RailLineCard.row = null;
}
function railLineCardPlace(card, row) {
  const rail = $('#rail');
  if (!rail) { railLineCardHide(); return false; }
  const vp = typeof pageViewport === 'function' ? pageViewport() : { width:innerWidth, height:innerHeight };
  const rectOf = el => typeof pageRect === 'function' ? pageRect(el) : el.getBoundingClientRect();
  const at = rectOf(row), toRail = rectOf(rail), gap = 6;
  let left = toRail.right + gap, top = at.top, maxWidth = Math.min(340, vp.width - left - 8);
  // With no room beside the sidebar, the card opens under its Line instead of covering the page.
  const below = maxWidth < 200;
  if (below) {
    left = Math.max(8, Math.min(at.left, vp.width - 208));
    top = at.bottom + gap;
    maxWidth = Math.min(320, vp.width - left - 8);
  }
  card.classList.toggle('is-below', below);
  card.style.maxWidth = `${Math.max(160, maxWidth)}px`;
  card.style.left = `${Math.round(left)}px`;
  card.style.top = `${Math.round(Math.max(8, Math.min(top, vp.height - card.offsetHeight - 8)))}px`;
  return true;
}
function railLineCardHTML(row) {
  const d = row.dataset, folder = d.tipFolder || '';
  const name = folder ? folder.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || folder : '';
  const project = d.tipProject ? `<span class="rlc-project">${esc(d.tipProject)}</span>` : '';
  // To review carries no dot, just like its sidebar row. The violet dot means unread, so the card never borrows it for a status.
  const dot = (d.tipTone || 'quiet') !== 'review' ? '<i aria-hidden="true"></i>' : '';
  const meta = d.tipStatus || project ? `<div class="rlc-meta">${d.tipStatus ? `<span class="rlc-state is-${esc(d.tipTone || 'quiet')}">${dot}<span>${esc(d.tipStatus)}</span></span>` : ''}${project}</div>` : '';
  const where = folder ? `<div class="rlc-folder">${ic('files', 15)}<span title="${esc(folder)}">${esc(name)}</span></div>` : '';
  const branch = d.tipBranch ? `<div class="rlc-folder rlc-branch">${ic('branch', 15)}<span title="${esc(d.tipBranch)}">${esc(d.tipBranch)}</span></div>` : '';
  // How long its conversation is now (the input of its last request) and what all its Works cost, by their saved prices.
  const showCost = typeof PENECHO_SHOW_COST !== 'undefined' && PENECHO_SHOW_COST;
  const size = Number(d.tipSize) || 0, unpriced = showCost ? Number(d.tipUnpriced) || 0 : 0, cost = showCost && d.tipCost != null ? Number(d.tipCost) : null;
  const money = cost == null ? '' : cost > 0 || !unpriced ? (typeof orchMoney === 'function' ? orchMoney(cost) : `$${cost.toFixed(2)}`) : '';
  const facts = [size ? `<span title="Tokens in this conversation now">${esc(railLength(size))} tokens</span>` : '',
    money ? `<span title="What this Task's Runs cost">${esc(money)}${unpriced ? ` + ${unpriced} unpriced` : ''}</span>` : unpriced ? `<span>${unpriced} Run${unpriced === 1 ? '' : 's'} unpriced</span>` : ''].filter(Boolean);
  const usage = facts.length ? `<div class="rlc-usage">${facts.join('')}</div>` : '';
  return `<strong class="rlc-title">${esc(d.tipTitle || '')}</strong>${meta}${where}${branch}${usage}`;
}
function railLineCardShow(row) {
  if (!row?.isConnected || railPictureOnly || railProjectGesture) { railLineCardHide(); return; }
  if ($('#menu') || document.querySelector('dialog[open]')) { railLineCardHide(); return; }
  if (RailLineCard.row === row && RailLineCard.el) { railLineCardPlace(RailLineCard.el, row); return; }
  railCardHide();
  if (!RailLineCard.el) {
    const card = document.createElement('div');
    card.className = 'rail-card rail-line-card';
    card.setAttribute('role', 'tooltip');
    card.setAttribute('aria-hidden', 'true');
    document.body.append(card);
    RailLineCard.el = card;
  }
  const card = RailLineCard.el, html = railLineCardHTML(row);
  if (card.dataset.h !== html) {
    card.innerHTML = html;
    card.dataset.h = html;
    if (typeof linesTranslateTree === 'function' && typeof linesIsZh === 'function' && linesIsZh()) linesTranslateTree(card);
  }
  RailLineCard.row = row;
  railLineCardPlace(card, row);
}
document.addEventListener('pointerover', e => {
  if (e.pointerType === 'touch') return;
  const row = !railPictureOnly ? e.target.closest?.('#railList .rail-line[data-tip-title]') : null;
  if (row && !e.buttons) {
    if (RailLineCard.row === row && RailLineCard.el) return;
    clearTimeout(RailLineCard.enter); RailLineCard.enter = 0;
    if (Date.now() < railScrollUntil) return;
    RailLineCard.enter = setTimeout(() => {
      RailLineCard.enter = 0;
      if (!row.isConnected || Date.now() < railScrollUntil) return;
      railLineCardShow(row);
    }, RAIL_HOVER_DELAY);
  } else if (RailLineCard.row || RailLineCard.enter) railLineCardHide();
}, { passive:true });
document.addEventListener('focusin', e => {
  const row = !railPictureOnly ? e.target.closest?.('#railList .rail-line[data-tip-title]') : null;
  if (row && row.matches?.(':focus-visible')) railLineCardShow(row);
  else if (RailLineCard.row && !RailLineCard.row.contains(e.target)) railLineCardHide();
});
document.addEventListener('focusout', e => { if (RailLineCard.row && !RailLineCard.row.contains(e.relatedTarget)) railLineCardHide(); });
document.documentElement.addEventListener('pointerleave', railLineCardHide);
['pointerdown', 'wheel', 'scroll'].forEach(t => addEventListener(t, () => {
  if (t === 'wheel' || t === 'scroll') railScrollUntil = Date.now() + RAIL_SCROLL_COOLDOWN;
  if (RailLineCard.row || RailLineCard.enter) railLineCardHide();
}, { capture:true, passive:true }));
['blur', 'resize', 'keydown', 'penecho:page-scale-change'].forEach(t => addEventListener(t, e => { if ((RailLineCard.row || RailLineCard.enter) && (t !== 'blur' || e.target === window)) railLineCardHide(); }, true));
// Settings opens over the page, so the project beneath stays lit and its bar stays as it was.
const underPage = () => !S.shelfPage || (typeof settingsUp === 'function' && settingsUp());
// A project you click is lit at once, even while it is still being read: the wait shows only where its page will be.
const railLit = p => (S.railTo ? p.id === S.railTo : p.id === S.cur && !S.newPage && !S.quickStart && underPage());
function railGoing(id, { draw = true } = {}) {
  if ((S.railTo || null) === (id || null)) return;
  S.railTo = id || null;
  $('#view')?.classList.toggle('view-wait', Boolean(id));
  if (draw) renderRail();
}
let lastRailSig = '', lastRailHost = null;
