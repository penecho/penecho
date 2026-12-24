// Which line of a diagram is selected. In a workflow or architecture diagram a single
// click on a line's hit path, route or text selects it and marks its routes with
// data-edge-selected; a click anywhere else on the map clears it. In a sequence the
// selected message (the popover code's own selection) is the selected line.
export function bindLineSelect({root, kind, canSelect = () => true, interactions = null}) {
  const sequence = kind === 'sequence';
  let index = null;

  // The index of the line an element belongs to, or null.
  function indexOf(element) {
    if (sequence) {
      const message = element?.closest?.('[data-message-id]');
      const match = message && root.contains(message) ? /^message-(\d+)$/.exec(message.dataset.messageId) : null;
      return match ? Number(match[1]) : null;
    }
    const line = element?.closest?.('[data-edge-hit],[data-edge-index]');
    if (!line || !root.contains(line)) return null;
    const value = line.dataset.edgeHit ?? line.dataset.edgeIndex;
    return /^\d+$/.test(String(value)) ? Number(value) : null;
  }
  function mark() {
    for (const route of root.querySelectorAll('[data-edge-selected]')) route.removeAttribute('data-edge-selected');
    if (index === null) return;
    const routes = root.querySelectorAll(`[data-edge-index="${index}"]:not([data-edge-label])`);
    if (!routes.length) { index = null; return; }
    for (const route of routes) route.setAttribute('data-edge-selected', '');
  }
  function selectedIndex() {
    if (!sequence) return index;
    const message = root.querySelector('[data-message-id][data-selected]');
    return message ? indexOf(message) : null;
  }
  function select(next) {
    const value = Number.isInteger(next) && next >= 0 ? next : null;
    if (sequence) {
      if (value === null) { if (selectedIndex() !== null) interactions?.close?.(); return; }
      interactions?.select?.(`message-${value}`, {popover:false, type:'message'});
      return;
    }
    index = value;
    if (value !== null) {
      // A line and a box are never selected together.
      interactions?.close?.();
      const focused = root.ownerDocument.activeElement?.closest?.('[data-node-id]');
      if (focused && root.contains(focused)) root.querySelector('.pa-map')?.focus({preventScroll:true});
    }
    mark();
  }
  function onClick(event) {
    if (sequence) return;
    const map = root.querySelector('.pa-map');
    if (!map?.contains(event.target)) return;
    const hit = canSelect() ? indexOf(event.target) : null;
    if (hit !== null && !event.target.closest?.('[data-node-id]')) { select(hit); return; }
    if (index !== null) select(null);
  }
  root.addEventListener('click', onClick);
  return {
    selectedIndex,
    select,
    indexOf,
    refresh() { if (!sequence) mark(); },
    dispose() { root.removeEventListener('click', onClick); index = null; mark(); },
  };
}
