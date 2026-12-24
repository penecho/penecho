// The embedded browser's addresses and labels: how a page is named, what the address bar suggests and completes. No state of the pane.
// It runs before browser-pane.js (apps/web/outputs.cjs), which uses these names from its own closure.
function hostDisplay(url) {
  if (!url || url === 'about:blank') return 'New Tab';
  try { return new URL(url).hostname.replace(/^www\./, '') || url; } catch { return url; }
}

function activeTabOf(win) {
  return (win?.tabs || []).find(t => t.active) || win?.tabs?.[0] || null;
}

// A blank tab shows PenEcho's New Tab page (recent pages) in place of the native page.
function showsNewTabPage(win) {
  if (!win) return false;
  const tab = activeTabOf(win);
  if (tab?.pendingUrl && tab.pendingUrl !== 'about:blank') return false;
  const url = tab?.url || win?.url || '';
  return !url || url === 'about:blank';
}

// "https://www.example.com/a?b#c" -> "example.com/a?b": how the address bar matches and completes.
function bareUrl(url) {
  return String(url || '').replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/^www\./i, '').replace(/#.*$/, '').replace(/\/$/, '');
}

function suggestMatches(text, items) {
  const q = String(text || '').trim().toLowerCase();
  if (!q) return [];
  const scored = [];
  (items || []).forEach((item, order) => {
    const bare = bareUrl(item.url).toLowerCase();
    const title = String(item.title || '').toLowerCase();
    const score = bare.startsWith(q) ? 4
      : bare.split(/[/.?=&_-]/).some(part => part.startsWith(q)) ? 3
        : bare.includes(q) ? 2
          : title.includes(q) ? 1
            : 0;
    if (score) scored.push({ item, score, order });
  });
  scored.sort((a, b) => b.score - a.score || a.order - b.order);
  return scored.slice(0, 6).map(x => x.item);
}

// What to fill in after the typed text: the site first ("git" -> "github.com"), then the whole address once past it.
function inlineCompletion(text, items) {
  const q = String(text || '');
  const lower = q.toLowerCase();
  if (!lower || /\s/.test(lower)) return '';
  for (const item of items || []) {
    const bare = bareUrl(item.url);
    const host = bare.split('/')[0];
    if (host.toLowerCase().startsWith(lower) && host.length > q.length) return q + host.slice(q.length);
    if (bare.toLowerCase().startsWith(lower) && bare.length > q.length) return q + bare.slice(q.length);
  }
  return '';
}

// The address to open for what is in the bar: a completed recent page keeps its own scheme (http stays http).
function resolveTyped(value, items) {
  const v = String(value || '').trim();
  const lower = v.toLowerCase().replace(/\/$/, '');
  for (const item of items || []) {
    if (bareUrl(item.url).toLowerCase() === lower) return item.url;
  }
  for (const item of items || []) {
    try {
      const u = new URL(item.url);
      if (u.host.replace(/^www\./i, '').toLowerCase() === lower) return `${u.protocol}//${u.host}/`;
    } catch {}
  }
  return v;
}

const BUSY_ACTION_LABELS = {
  open:'Opening', navigate:'Navigating', back:'Going back', forward:'Going forward', reload:'Reloading',
  snapshot:'Reading', screenshot:'Capturing', click:'Clicking', dblclick:'Clicking', hover:'Hovering',
  fill:'Typing', type:'Typing', press:'Pressing key', select:'Selecting', scroll:'Scrolling', upload:'Uploading',
  eval:'Running script', wait:'Waiting', new_tab:'Opening tab', switch_tab:'Switching tab', close_tab:'Closing tab', handle_dialog:'Handling dialog',
};

function busyActionLabel(action) {
  const key = String(action || '').trim().toLowerCase();
  if (!key) return 'Working';
  return BUSY_ACTION_LABELS[key] || key.replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase());
}

function safeFaviconUrl(raw) {
  const val = String(raw || '').trim();
  if (!val || val === 'data:,') return '';
  if (/^https?:\/\//i.test(val) || /^data:image\//i.test(val)) return val;
  return '';
}
