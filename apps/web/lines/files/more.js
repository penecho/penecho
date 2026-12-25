// Showing more while scrolling, without painting all again.
function flMoreMount(host, { rearm = false } = {}) {
  if (typeof IntersectionObserver !== 'function') return;
  const target = host?.querySelector?.(FL_MORE_SELECTOR) || null;
  if (target === flMoreTarget && !rearm) return;
  if (flMoreTarget) {
    flMoreObserver.unobserve(flMoreTarget);
    flMoreObserver.takeRecords?.();
  }
  flMoreTarget = target;
  if (!target) return;
  const view = $('#view'), root = typeof Element !== 'undefined' && view instanceof Element ? view : null;
  flMoreObserver ||= new IntersectionObserver(entries => {
    if (!document.hidden && flMoreTarget?.isConnected && entries.some(entry => entry.target === flMoreTarget && entry.isIntersecting)) {
      flLoadMore({ focus:false });
    }
  }, { root, rootMargin:'400px 0px' });
  flMoreObserver.observe(target);
}
function flUpdateMore(wall, hasMore) {
  const list = wall.parentElement, target = list.querySelector(FL_MORE_SELECTOR);
  if (hasMore && !target) wall.insertAdjacentHTML('afterend', FL_MORE_HTML);
  else if (!hasMore) target?.remove();
}

function flLoadMore({ focus }) {
  const p = project(), st = flState(), host = $('#flBody'), wall = flWallContainer(host);
  const shelf = flUseShelf(p) ? flShelfExact(p) : null;
  if (shelf) {
    if (!shelf.hasMore) return Promise.resolve();
    const projectId = p.id;
    const prevCount = shelf.items.length;
    const prevKey = shelf.cKey;
    const prevQKey = shelf.qKey;
    const prevShelfRev = shelf.shelfRev;
    return flLoadShelf(p, { more:true })?.then(entry => {
      const curP = project();
      if (!entry || !curP || curP.id !== projectId || entry.cKey !== prevKey) return;
      if (flShelfQueryKey(flShelfQuery(curP)) !== prevQKey || flEffectiveShelfRev(curP) !== prevShelfRev) return;
      const curHost = $('#flBody'), curWall = flWallContainer(curHost);
      const model = flBodyModel(curHost) || (curWall && flBodyParts(curP));
      if (!curWall || !model) {
        flRedraw({ sheet:false });
        if (focus) $$('#flBody .fl-list .fl-card')[prevCount]?.focus({ preventScroll:true });
        return;
      }
      const nextCount = entry.items.length;
      const html = entry.items.slice(prevCount, nextCount).map(it => flSignedCardHTML(model, it)).join('');
      const tail = curWall.lastElementChild;
      if (html) curWall.insertAdjacentHTML('beforeend', html);
      const first = html ? (tail ? tail.nextElementSibling : curWall.firstElementChild) : null, previews = [];
      for (let el = first; el; el = el.nextElementSibling) {
        const preview = el.querySelector('.fl-page-preview');
        if (preview) previews.push(preview);
      }
      model.list = entry.items;
      model.shown = entry.items.flatMap(it => it.items || [it]);
      model.count = nextCount;
      model.hasMore = Boolean(entry.hasMore);
      flBodyModels.set(curHost, model);
      flUpdateMore(curWall, entry.hasMore);
      flPreviewMount(previews);
      flMoreMount(curHost, { rearm:true });
      if (focus) first?.focus({ preventScroll:true });
    });
  }
  const model = flBodyModel(host) || (wall && flBodyParts(p));
  const prevCount = model?.count ?? FL_WALL_MOST * (1 + (st.more || 0));
  st.more = (st.more || 0) + 1;
  if (!wall) {
    flRedraw({ sheet:false });
    if (focus) $$('#flBody .fl-list .fl-card')[prevCount]?.focus({ preventScroll:true });
    return;
  }
  // Use the list on screen. A poll may have supplied a newer project while scrolling.
  const nextCount = Math.min(model.list.length, FL_WALL_MOST * (1 + st.more));
  const html = model.list.slice(prevCount, nextCount).map(it => flSignedCardHTML(model, it)).join('');
  const tail = wall.lastElementChild;
  if (html) wall.insertAdjacentHTML('beforeend', html);
  const first = html ? (tail ? tail.nextElementSibling : wall.firstElementChild) : null, previews = [];
  for (let el = first; el; el = el.nextElementSibling) {
    const preview = el.querySelector('.fl-page-preview');
    if (preview) previews.push(preview);
  }
  model.count = nextCount;
  model.hasMore = nextCount < model.list.length;
  flBodyModels.set(host, model);
  flUpdateMore(wall, model.hasMore);
  flPreviewMount(previews);
  // Reobserve so a sentinel still within the margin after an append can load another batch.
  flMoreMount(host, { rearm:true });
  if (focus) first?.focus({ preventScroll:true });
}

function flPatchSections(host, anchor, previous, next, side) {
  const index = side === 'before' ? next.length - 1 : 0, step = side === 'before' ? -1 : 1;
  const position = side === 'before' ? 'beforebegin' : 'afterend';
  for (let i = index; i >= 0 && i < next.length; i += step) {
    const [selector, html] = next[i];
    let section = host.querySelector(selector);
    if (html !== previous[i][1]) {
      if (section) {
        if (html) section.insertAdjacentHTML('beforebegin', html);
        section.remove();
      } else if (html) anchor.insertAdjacentHTML(position, html);
      section = html ? host.querySelector(selector) : null;
    }
    if (section) anchor = section;
  }
}

function flReconcileWall(host, wall, previous, next) {
  const items = next.list.slice(0, next.count);
  const signatures = new Map(items.map(it => [it.key, flCardSignature(next, it)]));
  const kept = new Map(), previews = [];
  const header = next.row ? wall.firstElementChild : null;
  for (const el of [...wall.children]) {
    if (el === header) continue;
    const { key, sig } = el.dataset;
    if (signatures.has(key) && signatures.get(key) === sig) kept.set(key, el);
    else {
      const preview = el.querySelector('.fl-page-preview');
      if (preview) flPreviewForget(preview);
      el.remove();
    }
  }
  let cursor = header ? header.nextElementSibling : wall.firstElementChild;
  for (const it of items) {
    const el = kept.get(it.key);
    if (!el) {
      const html = flSignedCardHTML(next, it, signatures.get(it.key));
      if (cursor) cursor.insertAdjacentHTML('beforebegin', html);
      else wall.insertAdjacentHTML('beforeend', html);
      const preview = (cursor ? cursor.previousElementSibling : wall.lastElementChild).querySelector('.fl-page-preview');
      if (preview) previews.push(preview);
    } else {
      if (el !== cursor) {
        // Atomic moves preserve a running iframe when an unchanged card really has to move.
        if (wall.moveBefore) wall.moveBefore(el, cursor);
        else wall.insertBefore(el, cursor);
      }
      cursor = el.nextElementSibling;
    }
  }
  const list = wall.parentElement;
  if (next.picking !== previous.picking) list.classList.toggle('picking', next.picking);
  flPatchSections(host, list, previous.before, next.before, 'before');
  flPatchSections(host, list, previous.after, next.after, 'after');
  flUpdateMore(wall, next.hasMore);
  if (!next.count) {
    wall.insertAdjacentHTML('beforebegin', next.content);
    wall.remove();
  }
  flPreviewMount(previews);
}
