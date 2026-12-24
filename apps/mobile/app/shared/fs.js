// Files for local projects, the same on the iPad and in a browser. Roots: 'local' (Files › On My iPad › PenEcho),
// 'icloud' (iCloud Drive › PenEcho), 'cache' (not shown to the person). Paths are relative POSIX paths. Contract: IPAD.md.
import { isNative, call } from './native.js';

export const ROOTS = ['local', 'icloud', 'cache'];

export function cleanPath(path = '') {
  const parts = String(path).replace(/\\/g, '/').split('/').filter(p => p && p !== '.');
  if (parts.some(p => p === '..')) throw Object.assign(new Error('A path may not leave its folder.'), { code:'bad_path' });
  return parts.join('/');
}
function checkRoot(root) {
  if (!ROOTS.includes(root)) throw Object.assign(new Error(`Unknown storage root ${root}.`), { code:'bad_root' });
  return root;
}
const parentOf = path => path.split('/').slice(0, -1).join('/');
const nameOf = path => path.split('/').pop() || '';

// ---------- iPad ----------
let rootsInfo = null;
async function roots() {
  if (!rootsInfo) rootsInfo = await call('fsRoots');
  return rootsInfo;
}
const nativeFs = {
  list: async (root, dir) => (await call('fsList', { root, path:dir })).entries || [],
  read: async (root, path, as) => (await call('fsRead', { root, path, as })).data,
  write: (root, path, data, as) => call('fsWrite', { root, path, data, as }),
  remove: (root, path) => call('fsRemove', { root, path }),
  move: (root, from, to) => call('fsMove', { root, from, to }),
  mkdir: (root, path) => call('fsMkdir', { root, path }),
  stat: (root, path) => call('fsStat', { root, path }),
  async url(root, path) {
    const base = (await roots())[root]?.path;
    if (!base) return '';
    const absolute = `${base.replace(/\/$/, '')}/${path.split('/').map(encodeURIComponent).join('/')}`;
    return globalThis.Capacitor.convertFileSrc(absolute.startsWith('file://') ? absolute : `file://${absolute}`);
  },
};

// ---------- browser (IndexedDB), for building and testing the pages on a computer ----------
const DB = 'penecho-ipad-fs';
let dbPromise = null;
function db() {
  if (!dbPromise) dbPromise = new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('entries', { keyPath:'key' });
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  return dbPromise;
}
async function tx(mode, run) {
  const store = (await db()).transaction('entries', mode).objectStore('entries');
  return new Promise((resolve, reject) => {
    const request = run(store);
    if (!request) { store.transaction.oncomplete = () => resolve(); store.transaction.onerror = () => reject(store.transaction.error); return; }
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
const key = (root, path) => `${root}:${path}`;
const allEntries = () => tx('readonly', s => s.getAll());
async function putEntry(entry) { await tx('readwrite', s => s.put(entry)); }
async function ensureFolders(root, path) {
  const parts = path.split('/');
  for (let i = 1; i < parts.length; i += 1) {
    const dir = parts.slice(0, i).join('/');
    const found = await tx('readonly', s => s.get(key(root, dir)));
    if (!found) await putEntry({ key:key(root, dir), root, path:dir, dir:true, mtime:Date.now(), size:0 });
  }
}
const encoder = new TextEncoder();
const browserFs = {
  async list(root, dir) {
    const prefix = dir ? `${dir}/` : '';
    return (await allEntries())
      .filter(e => e.root === root && e.path.startsWith(prefix) && e.path.length > prefix.length && !e.path.slice(prefix.length).includes('/'))
      .map(e => ({ name:nameOf(e.path), path:e.path, dir:e.dir, size:e.size || 0, mtime:e.mtime }));
  },
  async read(root, path, as) {
    const entry = await tx('readonly', s => s.get(key(root, path)));
    if (!entry || entry.dir) throw Object.assign(new Error(`${path} was not found.`), { code:'not_found' });
    if (as === 'base64') return entry.as === 'base64' ? entry.data : btoa(unescape(encodeURIComponent(entry.data)));
    return entry.as === 'base64' ? decodeURIComponent(escape(atob(entry.data))) : entry.data;
  },
  async write(root, path, data, as) {
    await ensureFolders(root, path);
    const size = as === 'base64' ? Math.floor(data.length * 3 / 4) : encoder.encode(data).length;
    await putEntry({ key:key(root, path), root, path, dir:false, data, as, size, mtime:Date.now() });
  },
  async remove(root, path) {
    const doomed = (await allEntries()).filter(e => e.root === root && (e.path === path || e.path.startsWith(`${path}/`)));
    await tx('readwrite', s => { for (const e of doomed) s.delete(e.key); return null; });
  },
  async move(root, from, to) {
    const moving = (await allEntries()).filter(e => e.root === root && (e.path === from || e.path.startsWith(`${from}/`)));
    if (!moving.length) throw Object.assign(new Error(`${from} was not found.`), { code:'not_found' });
    if (await tx('readonly', s => s.get(key(root, to)))) throw Object.assign(new Error(`${to} already exists.`), { code:'exists' });
    await ensureFolders(root, to);
    await tx('readwrite', s => {
      for (const e of moving) { s.delete(e.key); const path = to + e.path.slice(from.length); s.put({ ...e, key:key(root, path), path }); }
      return null;
    });
  },
  async mkdir(root, path) { await ensureFolders(root, `${path}/x`); },
  async stat(root, path) {
    if (!path) return { exists:true, dir:true, size:0, mtime:0 };
    const entry = await tx('readonly', s => s.get(key(root, path)));
    return entry ? { exists:true, dir:entry.dir, size:entry.size || 0, mtime:entry.mtime } : { exists:false };
  },
  async url(root, path) {
    const base64 = await browserFs.read(root, path, 'base64');
    const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    return URL.createObjectURL(new Blob([bytes], { type:mimeOf(path) }));
  },
};

export function mimeOf(path) {
  const ext = (path.split('.').pop() || '').toLowerCase();
  return { png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', gif:'image/gif', webp:'image/webp', heic:'image/heic', svg:'image/svg+xml',
    pdf:'application/pdf', md:'text/markdown', txt:'text/plain', json:'application/json', html:'text/html', csv:'text/csv' }[ext] || 'application/octet-stream';
}

const impl = isNative ? nativeFs : browserFs;
let iCloudAvailable = !isNative ? true : null;

export const fs = {
  list: (root, dir = '') => impl.list(checkRoot(root), cleanPath(dir)),
  read: (root, path, { as = 'text' } = {}) => impl.read(checkRoot(root), cleanPath(path), as),
  write: (root, path, data, { as = 'text' } = {}) => impl.write(checkRoot(root), cleanPath(path), data, as),
  remove: (root, path) => impl.remove(checkRoot(root), cleanPath(path)),
  move: (root, from, to) => impl.move(checkRoot(root), cleanPath(from), cleanPath(to)),
  mkdir: (root, path) => impl.mkdir(checkRoot(root), cleanPath(path)),
  stat: (root, path) => impl.stat(checkRoot(root), cleanPath(path)),
  url: (root, path) => impl.url(checkRoot(root), cleanPath(path)),
  async readJson(root, path, fallback = null) {
    try { return JSON.parse(await fs.read(root, path)); } catch { return fallback; }
  },
  writeJson: (root, path, value) => fs.write(root, path, `${JSON.stringify(value, null, 2)}\n`),
  async exists(root, path) { try { return (await fs.stat(root, path)).exists; } catch { return false; } },
  // Every file below a folder (depth-first), for search and the Canvases tab.
  async walk(root, dir = '', { skip = name => name.startsWith('.') && name !== '.penecho', max = 5000 } = {}) {
    const out = [], queue = [cleanPath(dir)];
    while (queue.length && out.length < max) {
      const here = queue.shift();
      let entries = [];
      try { entries = await fs.list(root, here); } catch { continue; }
      for (const e of entries) {
        if (skip(e.name)) continue;
        if (e.dir) queue.push(e.path); else out.push(e);
      }
    }
    return out;
  },
  available(root) {
    if (root !== 'icloud') return true;
    return iCloudAvailable !== false;
  },
  async refreshAvailability() {
    if (!isNative) return;
    rootsInfo = null;
    try { iCloudAvailable = Boolean((await roots()).icloud?.available); } catch { iCloudAvailable = false; }
  },
  parentOf,
  nameOf,
};
