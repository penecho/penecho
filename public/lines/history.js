// Back and forward, as in a browser, across projects: every page and every project is one step, so the line you left is one Back away.
// Where the browser can say whether there is a step to take, the arrow is dim when there is not.
function historyNavApi(win) {
  try {
    const nav = win?.navigation;
    return nav && typeof nav.canGoBack === 'boolean' ? nav : null;
  } catch { return null; }
}
const mayGo = dir => {
  const own = historyNavApi(typeof window !== 'undefined' ? window : null);
  const top = typeof window !== 'undefined' && window.top && window.top !== window ? historyNavApi(window.top) : null;
  if (!own && !top) return true;
  return dir < 0 ? Boolean(own?.canGoBack || top?.canGoBack) : Boolean(own?.canGoForward || top?.canGoForward);
};
const historyState = () => ({ canGoBack:mayGo(-1), canGoForward:mayGo(1) });
const historyKey = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+';
const historyHTML = () => (EMBED ? '' : `<span class="nav-hist" role="group" aria-label="History">${[[-1, 'left', 'Back', '['], [1, 'right', 'Forward', ']']].map(([dir, icon, label, key]) => `<button type="button" class="icon-btn" data-act="history-go" data-dir="${dir}" aria-label="${label}" title="${label} (${historyKey}${key})" ${mayGo(dir) ? '' : 'disabled'}>${ic(icon, 18)}</button>`).join('')}</span>`);
const syncHistory = () => {
  document.querySelectorAll('.nav-hist [data-dir]').forEach(b => { b.disabled = !mayGo(+b.dataset.dir); });
  if (typeof window !== 'undefined') window.PenEchoCanvasShell?.syncHistory?.();
};
ACT['history-go'] = el => history.go(+el.dataset.dir);
(() => {
  const scheduleSync = () => setTimeout(syncHistory, 0);
  const own = historyNavApi(typeof window !== 'undefined' ? window : null);
  const top = typeof window !== 'undefined' && window.top && window.top !== window ? historyNavApi(window.top) : null;
  if (own?.addEventListener) own.addEventListener('currententrychange', scheduleSync);
  if (top && top !== own && top.addEventListener) top.addEventListener('currententrychange', scheduleSync);
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('hashchange', scheduleSync);
    window.addEventListener('popstate', scheduleSync);
  }
})();
// Command or Control with [ and ], as every browser has them; the desktop app has no menu that does it.
document.addEventListener('keydown', e => {
  if (EMBED || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || (e.key !== '[' && e.key !== ']')) return;
  if (e.target.closest?.('input, textarea, select, [contenteditable="true"]') || (typeof fvShown === 'function' && fvShown()) || $('dialog[open]')) return;
  e.preventDefault();
  history.go(e.key === '[' ? -1 : 1);
});
