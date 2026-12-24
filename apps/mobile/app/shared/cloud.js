// PenEcho Cloud (penecho.ai) for the iPad app: one bearer session of client penecho-ios kept in the Keychain, the guest
// trial token, and cloudFetch() for every call. Contract: apps/mobile/IPAD.md "Cloud contract".
import { native, isNative } from './native.js';
import { DEV_CLOUD, GUEST_FREE_LIMIT, GUEST_DAILY_LIMIT } from './config.js';

const BASE_KEY = 'penecho.cloud.base';
export const CLIENT = 'penecho-ios';
export const CALLBACK = 'ai.penecho.mobile://cloud-sign-in';

// Development can point the app at another Cloud (a local one, UAT) with ?cloud=<origin> once; it is remembered.
function chooseBase() {
  if (isNative) return /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(DEV_CLOUD) ? DEV_CLOUD : 'https://penecho.ai';
  try {
    // Only the shell accepts this development override. On Canvas, cloud is
    // a library Canvas ID and an incoming link must never change auth origins.
    const asked = location.pathname.startsWith('/canvas/') ? null : new URLSearchParams(location.search).get('cloud');
    if (asked && /^https?:\/\/[^/]+$/.test(asked)) localStorage.setItem(BASE_KEY, asked);
    return localStorage.getItem(BASE_KEY) || 'https://penecho.ai';
  } catch { return 'https://penecho.ai'; }
}
export const cloudBase = chooseBase();

const TOKEN = 'cloudAccessToken', GUEST = 'cloudGuestToken';
let token = null, guestToken = null, loaded = null;
async function load() {
  if (!loaded) loaded = (async () => {
    token = (await native.keychainGet({ key:TOKEN }).catch(() => ({}))).value || null;
    guestToken = (await native.keychainGet({ key:GUEST }).catch(() => ({}))).value || null;
  })();
  return loaded;
}

const listeners = new Set();
export function onAccount(handler) { listeners.add(handler); return () => listeners.delete(handler); }
let account = null;
function tell() { for (const handler of listeners) try { handler(account); } catch { /* One listener's problem. */ } }

export async function signedIn() { await load(); return Boolean(token); }
export function currentAccount() { return account; }

export class CloudError extends Error {
  constructor(message, { status = 0, code = '', body = null } = {}) { super(message); this.status = status; this.code = code; this.body = body; }
}

// One request to Cloud. path is '/api/v1/…' or a full URL on the same Cloud. Bodies that are plain objects go as JSON.
export async function cloudFetch(path, init = {}) {
  const url = new URL(path, cloudBase);
  if (url.origin !== new URL(cloudBase).origin || url.username || url.password) {
    throw new CloudError('Invalid PenEcho Cloud URL.', { code:'bad_cloud_url' });
  }
  await load();
  const headers = new Headers(init.headers || {});
  if (token && init.auth !== false) headers.set('authorization', `Bearer ${token}`);
  if (!token && guestToken && init.guest) headers.set('x-penecho-guest', guestToken);
  let body = init.body;
  if (body && typeof body === 'object' && !(body instanceof FormData) && !(body instanceof Blob) && !(body instanceof ArrayBuffer) && !ArrayBuffer.isView(body)) {
    body = JSON.stringify(body);
    if (!headers.has('content-type')) headers.set('content-type', 'application/json');
  }
  if (!headers.has('accept')) headers.set('accept', 'application/json');
  let response;
  try {
    response = await fetch(url, { ...init, body, headers, credentials:'omit', cache:'no-store' });
  } catch (error) {
    if (init.signal?.aborted) throw init.signal.reason;
    throw new CloudError(navigator.onLine === false ? 'You are offline.' : 'PenEcho Cloud could not be reached.', { code:'network' });
  }
  if (response.status === 401 && token && init.auth !== false) {
    const said = await response.clone().json().catch(() => ({}));
    // Only Cloud's own answer about this session signs the app out; a proxy's 401 must not.
    if (['invalid_local_session', 'unauthorized'].includes(said.code || said.error)) await forget();
  }
  return response;
}

export async function cloudJson(path, init = {}) {
  const response = await cloudFetch(path, init);
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!response.ok) {
    const code = data?.code || data?.error || '';
    if (response.status === 429 && code === 'app_guest_daily_limit') {
      throw new CloudError('Today’s free AI requests are used. More are available after the daily reset.', { status:429, code, body:data });
    }
    const message = data?.message || data?.error_description || (typeof data?.error === 'string' && data.error.includes(' ') ? data.error : '') || `PenEcho Cloud answered ${response.status}.`;
    throw new CloudError(message, { status:response.status, code, body:data });
  }
  return data;
}

async function keep(accessToken, who) {
  token = accessToken;
  await native.keychainSet({ key:TOKEN, value:accessToken });
  account = who || null;
  tell();
}
async function forget() {
  token = null;
  account = null;
  await native.keychainDelete({ key:TOKEN }).catch(() => {});
  tell();
}

// The account as Cloud has it now: credits, plan, storage. null when signed out.
export async function refreshAccount() {
  if (!(await signedIn())) { account = null; tell(); return null; }
  try {
    const said = await cloudJson('/api/v1/local-access/session');
    account = said?.account || null;
  } catch (error) {
    if (error.status === 401) { await forget(); return null; }
    throw error;
  }
  tell();
  return account;
}

const randomState = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

// Email, Google or GitHub: Cloud's own sign-in page in the system's web sign-in sheet, then the code it hands back.
export async function signInWithWeb() {
  const state = randomState();
  const callback = `${CALLBACK}?state=${state}`;
  const url = `${cloudBase}/dashboard.html?local_client=${encodeURIComponent(CLIENT)}&local_callback=${encodeURIComponent(callback)}`;
  const { url:back } = await native.webAuth({ url, callbackScheme:'ai.penecho.mobile' });
  const returned = new URL(back.replace(/^ai\.penecho\.mobile:\/\//, 'https://app.invalid/'));
  if (returned.searchParams.get('state') !== state) throw new CloudError('That sign-in was for another request. Try again.', { code:'state' });
  const code = returned.searchParams.get('code');
  if (!code) throw new CloudError('Sign-in was cancelled.', { code:'cancelled' });
  const said = await cloudJson('/api/v1/local-access/session', { method:'POST', auth:false, body:{ code, callback } });
  await keep(said.accessToken, said.account);
  await refreshAccount().catch(() => {});
  return account;
}

export async function signInWithApple() {
  const apple = await native.signInWithApple();
  const { id:deviceId } = await native.deviceId();
  // Cloud asks a new account's first sign-in to come from a known device: the guest proof goes with it.
  await load();
  if (!guestToken) await registerGuest().catch(() => {});
  const body = JSON.stringify({
    identityToken:apple.identityToken, authorizationCode:apple.authorizationCode,
    givenName:apple.givenName || undefined, familyName:apple.familyName || undefined, deviceId,
  });
  const headers = { 'content-type':'application/json', ...(await guestHeaders(body)) };
  const said = await cloudJson('/api/v1/app/auth/apple', { method:'POST', auth:false, body, headers });
  await keep(said.accessToken, said.account);
  await refreshAccount().catch(() => {});
  return { account, created:Boolean(said.created) };
}

export async function signOut() {
  try { await cloudFetch('/api/v1/local-access/session', { method:'DELETE' }); } catch { /* Signed out here either way. */ }
  await forget();
}

export async function deleteAccount() {
  await cloudJson('/api/v1/app/account', { method:'DELETE' });
  await forget();
}

// ---------- guest Canvas AI allowance ----------
export async function guestStatus() {
  await load();
  if (token) return null;
  if (!guestToken) {
    try { await registerGuest(); } catch (error) {
      return { remaining:null, total:GUEST_FREE_LIMIT, offline:error?.code === 'network', status:error?.status || 0, error:error?.message || 'Free AI is unavailable right now.' };
    }
  }
  try { const said = await cloudJson('/api/v1/app/guest/status', { guest:true }); return { ...said, total:said?.total || GUEST_FREE_LIMIT }; }
  catch (error) {
    if (error.code === 'app_guest_daily_limit') {
      const status = error.body;
      return { remaining:status?.remaining ?? null, total:status?.total ?? GUEST_FREE_LIMIT,
        todayRemaining:0, todayLimit:status?.todayLimit ?? GUEST_DAILY_LIMIT, resetsAt:status?.resetsAt };
    }
    return { remaining:null, total:GUEST_FREE_LIMIT, error:error.message };
  }
}

async function registerGuest() {
  const { id:deviceId } = await native.deviceId();
  const { challenge } = await cloudJson('/api/v1/app/guest/challenge', { method:'POST', auth:false, body:{ deviceId } });
  const key = await native.appAttestKey().catch(() => ({ supported:false }));
  let attestation = null;
  if (key.supported && key.keyId) attestation = (await native.appAttestAttest({ keyId:key.keyId, challenge }).catch(() => ({}))).attestation || null;
  const check = await native.deviceCheckToken().catch(() => ({ supported:false }));
  const said = await cloudJson('/api/v1/app/guest/register', { method:'POST', auth:false, body:{
    deviceId, challenge, keyId:key.keyId || undefined, attestation:attestation || undefined, deviceCheckToken:check.token || undefined,
  } });
  guestToken = said.guestToken;
  await native.keychainSet({ key:GUEST, value:guestToken });
  return said;
}

// Headers a Canvas AI request carries for a guest (the Canvas runtime adds them to its own calls).
export async function guestHeaders(clientData = '') {
  await load();
  if (token || !guestToken) return {};
  const headers = { 'x-penecho-guest':guestToken };
  const key = await native.appAttestKey().catch(() => ({ supported:false }));
  if (key.supported && key.keyId && clientData) {
    const said = await native.appAttestAssert({ keyId:key.keyId, clientData }).catch(() => null);
    if (said?.assertion) headers['x-penecho-assertion'] = said.assertion;
  }
  return headers;
}

export async function bearer() { await load(); return token; }
export const cloudInfo = { base:cloudBase, native:isNative };
