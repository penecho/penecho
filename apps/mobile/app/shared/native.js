// The one door to the iPad: the PenEchoNative Capacitor plugin (apps/mobile/native/ios), with a browser stand-in for
// each method so every page also runs in desktop Chrome while it is being built. Contract: apps/mobile/IPAD.md.
const cap = globalThis.Capacitor;
export const isNative = Boolean(cap?.isNativePlatform?.());
const plugin = isNative ? cap.Plugins?.PenEchoNative : null;

const listeners = new Map();
export function on(event, handler) {
  if (plugin?.addListener) {
    const handle = plugin.addListener(event, handler);
    return () => Promise.resolve(handle).then(h => h?.remove?.());
  }
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(handler);
  return () => listeners.get(event)?.delete(handler);
}
// Browser stand-in for native events (and a way to test them from the console).
export function emit(event, data) { for (const handler of listeners.get(event) || []) handler(data); }

const randomId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`);
const store = {
  get: key => { try { return localStorage.getItem(`penecho.native.${key}`); } catch { return null; } },
  set: (key, value) => { try { localStorage.setItem(`penecho.native.${key}`, value); } catch { /* Private window. */ } },
  remove: key => { try { localStorage.removeItem(`penecho.native.${key}`); } catch { /* Private window. */ } },
};
const unsupported = name => Promise.reject(Object.assign(new Error(`${name} needs the iPad app.`), { code:'unsupported' }));

// What a browser can do in place of the native method; a method missing here only works in the app.
const fallback = {
  async keychainGet({ key }) { return { value:store.get(`kc.${key}`) }; },
  async keychainSet({ key, value }) { store.set(`kc.${key}`, value); return {}; },
  async keychainDelete({ key }) { store.remove(`kc.${key}`); return {}; },
  async deviceId() { let id = store.get('deviceId'); if (!id) { id = randomId(); store.set('deviceId', id); } return { id }; },
  async appAttestKey() { return { supported:false }; },
  async deviceCheckToken() { return { supported:false }; },
  async appInfo() { return { version:'dev', build:'0', environment:'sandbox', iCloudSignedIn:false, browser:true }; },
  async webAuth({ url, callbackScheme }) {
    // A browser cannot catch the app's own address: the page signs in in a new tab and the code is pasted back by hand.
    window.open(url, '_blank', 'noopener');
    const pasted = window.prompt(`Sign in in the new tab, then paste the ${callbackScheme}:// address it tried to open:`);
    if (!pasted) throw Object.assign(new Error('Cancelled'), { code:'cancelled' });
    return { url:pasted.trim() };
  },
  async signInWithApple() { return unsupported('Sign in with Apple'); },
  async share({ url, text }) {
    if (navigator.share) { await navigator.share({ url, text }); return {}; }
    if (url || text) await navigator.clipboard?.writeText(url || text);
    return { copied:true };
  },
  async pickFiles({ types = ['any'], multiple = true } = {}) {
    const input = Object.assign(document.createElement('input'), { type:'file', multiple });
    input.accept = types.includes('any') ? '' : types.map(t => (t === 'pdf' ? 'application/pdf' : t === 'image' ? 'image/*' : '')).join(',');
    const files = await new Promise(resolve => { input.onchange = () => resolve([...input.files]); input.click(); });
    const { fs } = await import('./fs.js');
    const out = [];
    for (const file of files) {
      const path = `imports/${Date.now().toString(36)}-${file.name}`;
      await fs.write('cache', path, await blobBase64(file), { as:'base64' });
      out.push({ path, name:file.name, size:file.size, type:file.type });
    }
    return { files:out };
  },
  async exportFile({ root, path }) {
    const { fs } = await import('./fs.js');
    const a = Object.assign(document.createElement('a'), { href:await fs.url(root, path), download:path.split('/').pop() });
    a.click();
    return {};
  },
  async openInFiles() { return unsupported('Show in Files'); },
  async pushPermission() { return { status:'unsupported' }; },
  async pushRegister() { return unsupported('Notifications'); },
  async shareInbox() { return { items:[] }; },
  async shareInboxClear() { return {}; },
};

export async function blobBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export function call(method, args = {}) {
  if (plugin && typeof plugin[method] === 'function') return plugin[method](args);
  if (fallback[method]) return fallback[method](args);
  return unsupported(method);
}

export const native = new Proxy({}, { get:(_, method) => args => call(method, args) });
