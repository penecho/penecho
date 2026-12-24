// Drag a box to move it (workflow, architecture) or a participant to change the
// order (sequence). While dragging, the lines are redrawn around the box; the
// change itself is made once, on release, through the editor so it saves and undoes.
const THRESHOLD = 4;

export function bindDiagramDrag({root, kind, arrange, entities, canDrag, offsetOf, close, move, moveParticipant}) {
  const document = root.ownerDocument, view = document.defaultView;
  let active = null, frame = 0, swallowClick = false;

  const svgOf = () => root.querySelector('.pa-map svg');
  function scaleOf(svg) {
    const box = svg.viewBox?.baseVal, rect = svg.getBoundingClientRect();
    const width = box?.width || Number(svg.getAttribute('width')) || rect.width;
    return rect.width > 0 ? width / rect.width : 1;
  }

  function paint() {
    frame = 0;
    if (!active?.dragging) return;
    const {node, id, base, delta} = active;
    if (kind === 'sequence') { node.setAttribute('transform', `translate(${delta[0]} 0)`); return; }
    const offset = [base[0] + delta[0], base[1] + delta[1]];
    node.setAttribute('transform', `translate(${delta[0]} ${delta[1]})`);
    const html = arrange.preview?.(id, offset); if (!html) return;
    const template = document.createElement('template'); template.innerHTML = html;
    const next = template.content.querySelector('svg'), svg = node.ownerSVGElement; if (!next || !svg) return;
    // Replace everything except the box under the pointer, which keeps the pointer capture.
    for (const child of [...svg.children]) if (child !== node && !['style', 'defs'].includes(child.localName)) child.remove();
    let before = true;
    for (const child of [...next.children]) {
      if (['style', 'defs'].includes(child.localName)) continue;
      if (child.getAttribute('data-node-id') === id) { before = false; continue; }
      if (before) svg.insertBefore(child, node); else svg.append(child);
    }
  }
  const schedule = () => { if (!frame) frame = view.requestAnimationFrame(paint); };

  function finish(commit) {
    const current = active; active = null;
    if (frame) { view.cancelAnimationFrame(frame); frame = 0; }
    if (!current) return;
    try { current.node.releasePointerCapture?.(current.pointerId); } catch {}
    delete root.dataset.diagramDragging; current.node.removeAttribute('data-drag');
    if (!current.dragging) return;
    swallowClick = true; view.setTimeout(() => { swallowClick = false; }, 0);
    const {id, base, delta, node} = current;
    if (kind === 'sequence') {
      node.removeAttribute('transform');
      if (!commit) return;
      const centre = element => { const box = (element.querySelector('[data-node-box]') || element).getBBox(); return box.x + box.width / 2; };
      const mine = centre(node) + delta[0];
      const others = [...root.querySelectorAll('.pa-map [data-node-id]')].filter(element => element !== node);
      const index = others.filter(element => centre(element) < mine).length;
      if (index !== entities().findIndex(item => item.id === id)) void moveParticipant(id, index);
      return;
    }
    const offset = [Math.round(base[0] + delta[0]), Math.round(base[1] + delta[1])];
    if (commit && (offset[0] !== base[0] || offset[1] !== base[1])) void Promise.resolve(move(id, offset)).then(() => { if (svgOf()?.contains(node)) arrange.redraw?.(); });
    else arrange.redraw?.();
  }

  function onPointerDown(event) {
    if (event.button !== 0 || !event.isPrimary || !canDrag()) return;
    const node = event.target.closest?.('.pa-map [data-node-id]'); if (!node || !root.contains(node)) return;
    const svg = node.ownerSVGElement; if (!svg) return;
    active = {node, id:node.dataset.nodeId, pointerId:event.pointerId, x:event.clientX, y:event.clientY, scale:scaleOf(svg), base:[...offsetOf(node.dataset.nodeId)], delta:[0, 0], dragging:false};
  }
  function onPointerMove(event) {
    if (!active || event.pointerId !== active.pointerId) return;
    const dx = event.clientX - active.x, dy = event.clientY - active.y;
    if (!active.dragging) {
      if (Math.hypot(dx, dy) < THRESHOLD) return;
      if (!canDrag()) { active = null; return; }
      active.dragging = true; close?.();
      try { active.node.setPointerCapture?.(active.pointerId); } catch {}
      root.dataset.diagramDragging = ''; active.node.setAttribute('data-drag', '');
    }
    event.preventDefault();
    active.delta = [dx * active.scale, dy * active.scale];
    schedule();
  }
  function onPointerUp(event) { if (active && event.pointerId === active.pointerId) finish(true); }
  function onPointerCancel(event) { if (active && event.pointerId === active.pointerId) finish(false); }
  function onKeyDown(event) { if (event.key === 'Escape' && active?.dragging) { event.preventDefault(); event.stopPropagation(); finish(false); } }
  // The click that ends a drag must not open the box's details.
  function onClick(event) { if (swallowClick) { swallowClick = false; event.preventDefault(); event.stopPropagation(); } }

  root.addEventListener('pointerdown', onPointerDown);
  root.addEventListener('pointermove', onPointerMove);
  root.addEventListener('pointerup', onPointerUp);
  root.addEventListener('pointercancel', onPointerCancel);
  root.addEventListener('keydown', onKeyDown, true);
  root.addEventListener('click', onClick, true);
  return {
    cancel() { finish(false); },
    dispose() {
      finish(false);
      root.removeEventListener('pointerdown', onPointerDown); root.removeEventListener('pointermove', onPointerMove);
      root.removeEventListener('pointerup', onPointerUp); root.removeEventListener('pointercancel', onPointerCancel);
      root.removeEventListener('keydown', onKeyDown, true); root.removeEventListener('click', onClick, true);
    },
  };
}
