// A long Task draws its older requests only when they come near the screen.
// Every request is in the page from the start, so finding words, looking one up and jumping to one work as they always did. The browser only
// leaves an older one without styles and sizes, at about its height (feed.css, [data-later]). Near the screen it is drawn, once and for good.
// The newest ones are always drawn: a Task opens at its end, and nothing there may move.
const LATER_NEWEST = 8, LATER_NEAR = 1200;
// Drawing one above your place changes the height there, and only a browser that then keeps your place (overflow-anchor) may put it off.
const LATER_OK = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && typeof IntersectionObserver === 'function'
  && CSS.supports('content-visibility', 'auto') && CSS.supports('overflow-anchor', 'auto');
// true while a request waits, false once it is drawn. Kept here, not only in the page: a repaint takes the attribute off.
const laterRows = new WeakMap();
let laterWatch = null, laterBox = null;
const isLater = el => Boolean(LATER_OK && el?.closest?.('[data-later]'));

// Run after a paint and before anything is measured.
function holdOldWorks(feed) {
  const box = LATER_OK ? feed?.closest?.('#lpScroll') : null;
  if (!box) return;
  if (laterBox !== box) {
    laterWatch?.disconnect();
    laterBox = box;
    laterWatch = new IntersectionObserver(entries => drawOldWorks(entries.filter(e => e.isIntersecting).map(e => e.target)), { root:box, rootMargin:`${LATER_NEAR}px 0px` });
  }
  const rows = feed.querySelectorAll('.lt-groups > .lt-row'), first = rows.length - LATER_NEWEST;
  rows.forEach((row, i) => {
    if (!laterRows.has(row)) {
      // One that is at work or asks something is looked for by the page, wherever it stands.
      const waits = i < first && !row.contains(document.activeElement) && !row.querySelector('.is-need, .is-run, .is-live');
      laterRows.set(row, waits);
      if (waits) laterWatch.observe(row);
    }
    if (laterRows.get(row)) row.dataset.later = '';
  });
}
function drawOldWorks(rows) {
  const due = [...rows].filter(row => laterRows.get(row));
  if (!due.length) return;
  for (const row of due) { laterRows.set(row, false); laterWatch?.unobserve(row); delete row.dataset.later; }
  const drawn = due.filter(row => row.isConnected);
  lnFitTexts(drawn);
  fitRecallRows(drawn.flatMap(row => [...row.querySelectorAll(RC_FITTED)]));
}
// Before a jump to a request, or to something in it: what stands between it and your place is drawn, so the way there has its real length.
function drawOldWorksFrom(el) {
  const rows = LATER_OK && el ? [...(el.closest('#lpTasks')?.querySelectorAll('.lt-groups > .lt-row') || [])] : [];
  const at = rows.findIndex(row => row.contains(el));
  if (at >= 0) drawOldWorks(rows.slice(Math.max(0, at - 2)));
  return el;
}
