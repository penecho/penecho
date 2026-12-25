// The account side: sign-in (Apple, or email/Google/GitHub through penecho.ai), Credits & Plan (monthly plans and one-time
// credit packs through RevenueCat), Settings with account deletion, the New project sheet, Keep in Cloud, and the
// Share-sheet inbox.
import { $, $$, esc, ic, toast, credits, bytes, timeAgo, plural } from './util.js';
import { ui, href, go, setTop, openSheet, closeSheet, sheetHead, confirmSheet, renderRail, refreshAll, guestAllowance } from './app.js';
import { store, projectByRef, loadProjects, createLocalProject, createCloudProject, keepInCloud, importIntoProject, sendAsk, isLocal, prefs } from './data.js';
import { signInWithApple, signInWithWeb, signOut, deleteAccount, currentAccount, refreshAccount, signedIn, guestStatus, cloudJson, cloudBase } from '../shared/cloud.js';
import { native, isNative } from '../shared/native.js';
import { fs } from '../shared/fs.js';
import { PLANS, CREDIT_PACKS, LINKS } from '../shared/config.js';
import { configurePurchases, plans, creditPacks, buy, restore, manageSubscriptions, activePlan } from '../shared/purchases.js';

// ---------- sign in ----------
export function signInSheet({ reason = '', done = null } = {}) {
  const card = openSheet(`${sheetHead('Sign in to PenEcho', reason)}
    <div class="signin">
      <ul class="signin-list">
        <li>${ic('check', 16)}<span>500 free credits for a new account</span></li>
        <li>${ic('check', 16)}<span>3 free Cloud projects that run while the iPad sleeps</span></li>
        <li>${ic('check', 16)}<span>Steer your Mac's agents for 0 credits</span></li>
      </ul>
      <p class="signin-keep">Notes, Canvases and projects on this iPad stay free, with or without an account.</p>
      <div class="signin-stack">
        <button class="btn apple" data-s="apple">${ic('apple', 16)}Sign in with Apple</button>
        <button class="btn" data-s="web">${ic('globe', 16)}Email, Google or GitHub</button>
        <button class="btn ghost" data-act="close-sheet">Not now</button>
      </div>
      <p class="acct-note">By signing in you agree to the <a href="${LINKS.terms}" target="_blank">Terms</a> and <a href="${LINKS.privacy}" target="_blank">Privacy Policy</a>.</p>
    </div>`, { label:'Sign in' });
  card.addEventListener('click', async e => {
    const b = e.target.closest('[data-s]');
    if (!b) return;
    $$('[data-s]', card).forEach(x => { x.disabled = true; });
    try {
      let created = false;
      if (b.dataset.s === 'apple') created = (await signInWithApple()).created;
      else await signInWithWeb();
      closeSheet();
      if (done) { await configurePurchases(currentAccount()?.id).catch(() => {}); registerPush().catch(() => {}); done(); return; }
      await afterSignIn(created);
    } catch (error) {
      $$('[data-s]', card).forEach(x => { x.disabled = false; });
      if (error.code !== 'cancelled' && !/cancel/i.test(error.message)) toast(error.message);
    }
  });
}

async function afterSignIn(created) {
  const account = currentAccount();
  await configurePurchases(account?.id).catch(() => {});
  ui.guest = null;
  await refreshAll({ quiet:true });
  toast(created ? 'Welcome to PenEcho. 500 credits are yours.' : `Signed in${account?.name ? ` as ${account.name}` : ''}`);
  registerPush().catch(() => {});
  const { route } = await import('./app.js');
  route();
}

export async function registerPush() {
  if (!isNative || !(await signedIn())) return;
  const { status } = await native.pushPermission().catch(() => ({ status:'unsupported' }));
  if (status === 'denied' || status === 'unsupported') return;
  const said = await native.pushRegister();
  if (said?.token) await cloudJson('/api/v1/app/push/devices', { method:'POST', body:{ token:said.token, environment:said.environment || 'production', platform:'ipados' } });
}

// ---------- Credits & Plan ----------
const planName = account => account?.membership?.title?.replace(/^PenEcho\s+/, '') || 'Free';

export async function renderPlan(main, current) {
  setTop({ title:'Credits &amp; Plan', right:`<a class="tb-action" href="${href.page('settings')}"><span class="tb-label">Settings</span></a>`, find:false });
  const account = currentAccount();
  main.innerHTML = `<div class="scroll-area"><div class="page-wrap plan-page enter"><div class="loading">Loading</div></div></div>`;
  const page = $('.plan-page', main);
  if (!account) {
    if (!ui.guest) ui.guest = await guestStatus().catch(() => null);
    if (!current()) return null;
    const { label, limits, today, left, resetsAt } = guestAllowance();
    const reset = new Date(resetsAt ?? NaN);
    const resumes = Number.isFinite(reset.getTime())
      ? `Resets ${new Intl.DateTimeFormat(undefined, { weekday:'short', hour:'numeric', minute:'2-digit' }).format(reset)}.`
      : 'More after the daily reset.';
    const status = left === 0 ? 'All free AI requests have been used.' : today === 0 ? resumes : '';
    page.innerHTML = `<section class="balance-card">
        <div class="balance-main"><div class="balance-num">${esc(label)}</div>
          <p class="balance-sub">${esc(limits)}.${status ? ` ${esc(status)}` : ''}</p></div>
        <button class="btn link" data-act="sign-in">Sign in</button>
      </section>
      ${plansHTML(PLANS.map(x => ({ ...x, priceString:x.price })), null, true)}
      ${packsHTML(CREDIT_PACKS.map(x => ({ ...x, priceString:x.price })), true)}
      ${planFoot(null)}`;
    return null;
  }
  const [summary, list, packs, mine] = await Promise.all([
    cloudJson('/api/v1/credits/summary').catch(() => null),
    configurePurchases(account.id).catch(() => false).then(() => plans()).catch(() => PLANS.map(x => ({ ...x, priceString:x.price }))),
    creditPacks().catch(() => CREDIT_PACKS.map(x => ({ ...x, priceString:x.price }))),
    activePlan(),
  ]);
  if (!current()) return null;
  const available = summary?.available ?? account.credits ?? 0;
  const used = summary?.used || {};
  const usedRows = [['Cloud Works', used.lines ?? used.penecho], ['Canvas AI', used.canvas], ['MeetCue', used.meetcue]].map(([k, n]) => [k, Number(n) || 0]);
  const kept = summary?.kept;
  const cloudCount = store.projects.filter(p => p.group === 'cloud' && !p.system && !p.example).length;
  const plan = summary?.plan && summary.plan !== 'free' ? summary.plan.replace(/^\w/, c => c.toUpperCase()) : planName(account);
  page.innerHTML = `<section class="balance-card">
      <div class="balance-main"><div class="balance-num">${credits(available)} <small>credits</small></div>
        <p class="balance-sub">One wallet across penecho.ai, your Mac and this iPad.${summary?.renewsAt ? ` Renews ${esc(new Date(summary.renewsAt).toLocaleDateString())}.` : ''}</p></div>
      <div class="balance-stats">
        <div class="b-stat"><span>Plan</span><b>${esc(plan)}</b></div>
        <div class="b-stat"><span>Cloud projects</span><b>${kept ? `${kept.projects}${kept.limit ? ` / ${kept.limit}` : ''}` : plan === 'Free' ? `${cloudCount} / 3` : cloudCount}</b></div>
        ${kept ? `<div class="b-stat"><span>Storage</span><b>${bytes(kept.bytes)}${kept.maxBytes ? ` / ${bytes(kept.maxBytes)}` : ''}</b></div>` : ''}
      </div>
      <div class="usage"><div class="usage-head">Used in the last 30 days</div>
        ${usedRows.map(([k, n]) => `<div class="usage-row"><span>${k}</span><b>${credits(n)}</b></div>`).join('')}
        <div class="usage-row"><span>Works on your Mac</span><b>0</b></div></div>
    </section>
    ${plansHTML(list, mine?.productId || null, false)}
    ${packsHTML(packs, false)}
    ${planFoot(mine)}`;
  return null;
}

function plansHTML(list, activeId, guest) {
  return `<section aria-labelledby="monthly-plans">
    <div class="action-bar"><h2 id="monthly-plans" class="action-bar-title">Monthly plans</h2></div>
    <div class="list-card plan-list">${list.map(x => {
      const current = x.id === activeId;
      return `<div class="plan-row${guest ? '' : ' has-action'}">
        <b class="plan-name">${esc(x.name)}</b>
        <span class="plan-credits">${credits(x.credits)} credits / mo</span>
        <span class="plan-price">${esc(x.priceString || x.price)}/mo</span>
        ${guest ? '' : current ? '<span class="plan-current">Current plan</span>' :
          `<button class="btn${x.pkg === 'plus' && x.available !== false ? ' primary' : ''}" data-act="buy" data-kind="plan" data-id="${esc(x.id)}" aria-label="Choose ${esc(x.name)}"${x.available === false ? ' disabled' : ''}>Choose</button>`}
      </div>`;
    }).join('')}</div>
    <p class="plan-perks">Every plan includes unlimited Cloud projects, share links that do not expire, several Macs and automatic iPad backup.</p>
    </section>`;
}

function packsHTML(list, guest) {
  return `<section aria-labelledby="credit-packs">
    <div class="action-bar"><h2 id="credit-packs" class="action-bar-title">Credit packs</h2><span class="quiet-note">One-time purchase</span></div>
    <div class="list-card plan-list">${list.map(x => `<div class="plan-row pack-row${guest ? '' : ' has-action'}">
      <b class="plan-name">${esc(x.name)}</b>
      <span class="plan-price">${esc(x.priceString || x.price)}</span>
      ${guest ? '' : `<button class="btn" data-act="buy" data-kind="pack" data-id="${esc(x.id)}" aria-label="Buy ${esc(x.name)}"${x.available === false ? ' disabled' : ''}>Buy</button>`}
    </div>`).join('')}</div></section>`;
}

function planFoot(mine) {
  return `<div class="plan-foot">
      <button class="btn link" data-act="restore">${ic('refresh', 16)}Restore purchases</button>
      ${mine ? `<button class="btn link" data-act="manage-sub">${ic('external', 16)}Manage subscription</button>` : ''}
    </div>
    <p class="plan-legal">Plans renew monthly until cancelled in your Apple Account settings. Credits from plans and packs stay in your wallet. <a href="${LINKS.terms}" target="_blank">Terms</a> · <a href="${LINKS.privacy}" target="_blank">Privacy</a></p>`;
}

export function creditsNeededSheet(said = {}) {
  return openSheet(`${sheetHead('Not enough credits', 'Your Ask is saved and waits on its line')}
    <div class="sh-body"><p>This Work needs about <b>${credits(said.required || 0)}</b> credits; you have <b>${credits(said.balance || 0)}</b>. Add credits with a plan or a credit pack, then press Send again.</p></div>
    <div class="sh-actions"><button class="btn ghost" data-act="close-sheet">Later</button><button class="btn primary" data-act="go-plan">Get credits</button></div>`, { label:'Credits' });
}

// ---------- Settings ----------
export async function renderSettings(main, current) {
  setTop({ title:'Settings', right:`<a class="tb-action" href="${href.page('plan')}">${ic('coins', 17)}<span class="tb-label">Plan</span></a>`, find:false });
  const account = currentAccount();
  const info = await native.appInfo().catch(() => ({}));
  const push = (await native.pushPermission().catch(() => ({ status:'unsupported' }))).status;
  if (!current()) return null;
  const { label } = guestAllowance();
  const section = (label, rows) => `<div class="set-section"><div class="set-label">${label}</div><div class="set-card">${rows}</div></div>`;
  const row = (title, sub, action = '') => `<div class="set-row"><div class="set-copy"><b>${title}</b>${sub ? `<span>${sub}</span>` : ''}</div>${action}</div>`;
  main.innerHTML = `<div class="scroll-area"><div class="page-wrap settings-page enter">
    ${section('Account', account
      ? row(esc(account.name || 'Your account'), `${credits(account.credits)} credits · ${esc(planName(account))} plan`, `<a class="btn soft" href="${href.page('plan')}">Credits &amp; Plan</a>`)
        + row('Session', 'Projects on this iPad stay in Files.', `<button class="btn soft" data-act="sign-out">${ic('logout', 16)}Sign out</button>`)
      : row('Guest', esc(label), `<button class="btn link" data-act="sign-in">Sign in</button>`))}
    ${section('Notifications', row('When a Work finishes or needs you', push === 'granted' ? 'On' : push === 'denied' ? 'Off in iPad Settings › PenEcho' : account ? 'Off' : 'For Cloud and Mac projects, after you sign in',
      push !== 'granted' && push !== 'denied' && push !== 'unsupported' && account ? `<button class="btn soft" data-act="enable-push">${ic('bell', 16)}Turn on</button>` : ''))}
    ${section('Storage', row('On this iPad', 'Files › On My iPad › PenEcho. Deleting the app deletes these projects.', isNative ? `<button class="btn soft" data-act="open-local-files">Open</button>` : '')
      + row('iCloud Drive', fs.available('icloud') ? 'Files › iCloud Drive › PenEcho. Kept by your iCloud, even if the app is deleted.' : 'Sign in to iCloud in iPad Settings to keep projects in iCloud Drive.'))}
    ${section('About', row('PenEcho for iPad', `Version ${esc(info.version || '1.0')} (${esc(info.build || '1')})${cloudBase !== 'https://penecho.ai' ? ` · ${esc(cloudBase)}` : ''}`,
      `<div class="set-links"><a href="${LINKS.privacy}" target="_blank">Privacy</a><a href="${LINKS.terms}" target="_blank">Terms</a><a href="${LINKS.support}" target="_blank">Support</a></div>`))}
    ${account ? section('Delete account', row('Cloud data', 'Removes your Cloud projects, credits and sign-in after the recovery period. Projects on this iPad stay.',
      `<button class="btn danger" data-act="delete-account">${ic('trash', 16)}Delete</button>`)) : ''}
  </div></div>`;
  return null;
}

// ---------- New project: a sheet for everyone; iPad and iCloud need no account ----------
export function newProjectSheet() {
  const account = currentAccount();
  const kept = store.projects.filter(p => p.group === 'cloud' && !p.system && !p.example).length;
  const free = account && !account.membership;
  const icloud = isNative && fs.available('icloud');
  let where = 'local';
  const choice = (id, title, sub, tag) => `<button type="button" class="choice-btn" role="radio" data-pick="${id}" aria-checked="${where === id}"><div><b>${title}</b>${sub ? `<span>${sub}</span>` : ''}</div>${tag ? `<span class="line-time">${tag}</span>` : ''}</button>`;
  const card = openSheet(`${sheetHead('New project')}
    <form class="sh-form" id="newForm">
      <label class="field"><span>Project name</span><input name="name" placeholder="Physics notes" autocomplete="off" maxlength="80"></label>
      <div class="choice-list" role="radiogroup" aria-label="Where it lives">
        ${choice('local', 'On this iPad', 'Works offline in Files', 'Free')}
        ${icloud ? choice('icloud', 'iCloud Drive', 'Backed up by iCloud', 'Free') : ''}
        ${choice('cloud', 'In Cloud', 'Agents run in the background', !account ? 'Account required' : free ? `${kept}/3 free` : 'Included')}
        ${choice('mac', 'On your Mac', 'Runs on your Mac’s agents', '0 credits')}
      </div>
      <p class="quiet-note" id="newHint" hidden></p>
      <div class="sh-actions"><button type="button" class="btn ghost" data-act="close-sheet">Cancel</button><button class="btn primary" type="submit">Create project</button></div>
    </form>`, { label:'New project' });
  const form = $('#newForm', card), hint = $('#newHint', card), submit = $('button[type=submit]', form);
  const pick = id => {
    where = id;
    $$('[data-pick]', card).forEach(b => b.setAttribute('aria-checked', String(b.dataset.pick === id)));
    hint.hidden = !(id === 'cloud' && !account);
    hint.textContent = 'New accounts receive 500 signup credits.';
    submit.textContent = id === 'cloud' && !account ? 'Sign in' : id === 'mac' ? 'How it works' : 'Create project';
  };
  card.addEventListener('click', e => { const b = e.target.closest('[data-pick]'); if (b) pick(b.dataset.pick); });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const name = form.name.value.trim() || 'New project';
    if (where === 'mac') { macHowSheet(); return; }
    if (where === 'cloud' && !(await signedIn())) { signInSheet({ reason:'A Cloud project needs an account. Your iPad projects stay free.' }); return; }
    submit.disabled = true;
    try {
      const ref = where === 'cloud' ? await createCloudProject(name) : await createLocalProject(name, where === 'icloud' ? 'icloud' : 'local');
      closeSheet();
      renderRail();
      go(href.project(ref));
    } catch (error) { toast(error.message); submit.disabled = false; }
  });
}

function macHowSheet() {
  openSheet(`${sheetHead('A project on your Mac', 'Made in PenEcho for Mac, shown here')}
    <div class="sh-body"><ol class="steps-list">
      <li>Open <b>PenEcho</b> on your Mac and sign in with the same account.</li>
      <li>Open the project there and turn on <b>Sync</b>.</li>
      <li>It appears here under <b>On my Mac</b>. Asks you send from the iPad run on your Mac, for 0 credits.</li>
    </ol></div>
    <div class="sh-actions"><a class="btn ghost" href="https://penecho.ai/downloads.html" target="_blank">${ic('download', 16)}Get PenEcho for Mac</a><button class="btn primary" data-act="close-sheet">OK</button></div>`, { label:'On your Mac' });
}

// ---------- Keep in Cloud ----------
export async function keepInCloudSheet(ref) {
  const p = projectByRef(ref);
  if (!(await signedIn())) { signInSheet({ reason:'Keep in Cloud needs an account' }); return; }
  const account = currentAccount();
  const kept = store.projects.filter(x => x.group === 'cloud' && !x.system && !x.example).length;
  const free = !account?.membership;
  const full = free && kept >= 3;
  const files = await fs.walk(p.root, p.folder, { skip:name => name.startsWith('.') });
  const size = files.reduce((n, f) => n + (f.size || 0), 0);
  const card = openSheet(`${sheetHead(`Keep ${esc(p.name)} in Cloud`)}
    <div class="sh-body keep-body">
      <div class="keep-row">${ic('upload', 16)}<span><b>${plural(files.length, 'file')}</b> · ${bytes(size)} go to penecho.ai</span></div>
      <div class="keep-row">${ic('cloud', 16)}<span>${free ? `Uses Cloud project <b>${Math.min(kept + 1, 3)} of 3</b> on the free plan` : 'Included in your plan'}</span></div>
      <div class="keep-row">${ic('folder', 16)}<span>This folder stays in Files on this iPad</span></div>
      <div class="keep-row">${ic('spark', 15)}<span>Agents then work on the Cloud copy, using credits</span></div>
      <div class="keep-progress" hidden><div class="meter big"><i style="width:0%"></i></div><span class="hint"></span></div>
    </div>
    <div class="sh-actions"><button class="btn ghost" data-act="close-sheet">Cancel</button>${full ? `<button class="btn primary" data-act="go-plan">See plans</button>` : `<button class="btn primary" data-k>${ic('cloud', 15)}Keep in Cloud</button>`}</div>`, { label:'Keep in Cloud' });
  $('[data-k]', card)?.addEventListener('click', async e => {
    const b = e.currentTarget;
    b.disabled = true;
    const bar = $('.keep-progress', card); bar.hidden = false;
    try {
      const target = await keepInCloud(ref, ({ done, total, path }) => {
        $('.meter i', bar).style.width = `${total ? Math.round(done / total * 100) : 100}%`;
        $('.hint', bar).textContent = path ? `Uploading ${path}` : 'Done';
      });
      closeSheet();
      toast(`${p.name} is kept in Cloud`);
      renderRail();
      go(href.project(target));
    } catch (error) {
      b.disabled = false;
      toast(error.status === 402 || /limit|plan/i.test(error.message) ? 'Your free Cloud projects are used. See plans for more.' : error.message);
    }
  });
}

// ---------- the Share sheet: what other apps sent to PenEcho ----------
export async function takeShareInbox() {
  const { items = [] } = await native.shareInbox().catch(() => ({ items:[] }));
  if (!items.length) return;
  await loadProjects().catch(() => {});
  const choices = store.projects.filter(p => p.group === 'ipad' || p.group === 'cloud' || p.group === 'mac');
  const card = openSheet(`${sheetHead('Add to PenEcho', plural(items.length, 'item'))}
    <div class="sh-body"><ul class="inbox-list">${items.map(x => `<li>${ic(x.kind === 'image' ? 'image' : x.kind === 'url' ? 'globe' : 'file', 15)}<span>${esc(x.name || x.url || (x.text || '').slice(0, 80))}</span></li>`).join('')}</ul>
      <label class="field"><span>Project</span><select id="inboxProject">${choices.map(p => `<option value="${esc(p.ref)}"${p.ref === (items.find(x => x.project)?.project || prefs.get('lastProject')) ? ' selected' : ''}>${esc(p.name)} · ${p.group === 'ipad' ? 'On this iPad' : p.group === 'mac' ? 'On my Mac' : 'In Cloud'}</option>`).join('')}<option value="__new">New project on this iPad</option></select></label>
      ${items.some(x => x.kind === 'url' || x.kind === 'text') ? `<label class="field"><span>Ask about it (Cloud and Mac projects)</span><textarea id="inboxAsk" rows="2" placeholder="Optional"></textarea></label>` : ''}
    </div>
    <div class="sh-actions"><button class="btn ghost" data-act="close-sheet">Later</button><button class="btn primary" data-in>Add</button></div>`, { label:'Add to PenEcho' });
  $('[data-in]', card).addEventListener('click', async e => {
    e.currentTarget.disabled = true;
    try {
      let ref = $('#inboxProject', card).value;
      if (ref === '__new') ref = await createLocalProject('Inbox');
      const filesIn = items.filter(x => x.path).map(x => ({ path:x.path, name:x.name || x.path.split('/').pop(), type:x.type || '' }));
      if (filesIn.length) await importIntoProject(ref, filesIn, 'files/inbox');
      const notes = items.filter(x => x.url || x.text).map(x => x.url || x.text).join('\n');
      const ask = $('#inboxAsk', card)?.value.trim();
      if (notes && !isLocal(ref) && ask) await sendAsk(ref, { slug:'new', text:`${ask}\n\n${notes}` });
      else if (notes && isLocal(ref)) {
        const p = projectByRef(ref);
        await fs.write(p.root, `${p.folder}/docs/inbox-${new Date().toISOString().slice(0, 10)}.md`, `# Inbox\n\n${notes}\n`);
      }
      await native.shareInboxClear({ ids:items.map(x => x.id) });
      closeSheet();
      toast('Added');
      go(href.project(ref, filesIn.length ? 'files' : 'lines'));
    } catch (error) { toast(error.message); e.currentTarget.disabled = false; }
  });
}

// ---------- moves ----------
export const acts = {
  'go-plan':() => { closeSheet(); go(href.page('plan')); },
  'go-settings':() => go(href.page('settings')),
  'open-local-files':() => native.openInFiles({ root:'local', path:'' }),
  buy:async el => {
    const list = el.dataset.kind === 'pack' ? await creditPacks() : await plans();
    const item = list.find(x => x.id === el.dataset.id);
    if (!item) return;
    el.disabled = true;
    try {
      const said = await buy(item);
      if (said.ok) {
        toast(item.kind === 'pack' ? `${item.name} bought. They arrive in a moment.` : `${item.name} is active. Credits arrive in a moment.`);
        setTimeout(() => refreshAll({ quiet:true }), 2500);
        setTimeout(() => refreshAll({ quiet:true }), 9000);
        go(href.page('plan'), { replace:true });
      }
    } finally { if (el.isConnected) el.disabled = false; }
  },
  restore:async () => {
    const active = await restore();
    toast(active ? 'Your plan is restored.' : 'No plan to restore on this Apple Account.');
    refreshAll({ quiet:true });
  },
  'manage-sub':() => manageSubscriptions(),
  'enable-push':async () => { await registerPush(); go(href.page('settings'), { replace:true }); },
  'sign-out':async () => {
    if (!(await confirmSheet({ title:'Sign out?', body:'<p>Cloud and Mac projects leave this iPad until you sign in again. Projects on this iPad stay.</p>', action:'Sign out' }))) return;
    await signOut();
    await configurePurchases(null).catch(() => {});
    await refreshAll({ quiet:true });
    toast('Signed out');
    go('#/', { replace:true });
  },
  'delete-account':async () => {
    const ok = await confirmSheet({ title:'Delete your account?', danger:true, action:'Delete account',
      body:'<p>Your Cloud projects, credits and sign-in are removed after the recovery period. A subscription bought in the App Store must also be cancelled in your Apple Account settings. Projects on this iPad stay.</p>' });
    if (!ok) return;
    await deleteAccount();
    await configurePurchases(null).catch(() => {});
    await refreshAll({ quiet:true });
    toast('Account deletion started. Check your email to undo it during the recovery period.');
    go('#/', { replace:true });
  },
};
