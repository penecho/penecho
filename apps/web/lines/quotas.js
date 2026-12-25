// Agent 5h & Weekly Limit meters, hover popover, live menu patching, and Settings → Agents Usage & Limits view.
const QUOTA_TRACKED_RUNNERS = new Set(['antigravity', 'codex', 'claude', 'kimi']);
const QUOTA_POLL_MS = 1500;
const QUOTA_POLL_MAX = 45000;
const QUOTA_POP_DELAY = 180;

const QSTATE = {
  loading: false,
  pollTimer: 0,
  pollUntil: 0,
  activeMenu: null,
  popEl: null,
  popTimer: 0,
  popHideTimer: 0,
  popRow: null,
  savingPref: false,
  savingAllow: new Set(),
};

const qTr = text => (typeof linesT === 'function' ? linesT(text) : text);

function quotaOverrideKey(runner, poolId = '') {
  const r = String(runner || '').trim().toLowerCase();
  if (!r) return '';
  const p = String(poolId || '').trim().toLowerCase();
  if (!p || p === 'default' || p === r) return r;
  return `${r}:${p}`;
}

function quotaIsManuallyAllowed(snap, runner, poolId = '') {
  const map = snap?.manualAllow;
  if (!map || typeof map !== 'object') return false;
  const r = String(runner || '').trim().toLowerCase();
  if (!r) return false;
  const key = quotaOverrideKey(r, poolId);
  return Boolean(map[key] || (key !== r && map[r]));
}

function quotaPrefs(snap = S.agentQuotas) {
  const p = snap?.prefs || {};
  return {
    showInPickers: p.showInPickers !== false,
    autoSkipExhausted: p.autoSkipExhausted !== false,
    autoSkipCredits: p.autoSkipCredits !== false,
  };
}

function quotaNormToken(value) {
  return String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function quotaWindowActive(win, now = Date.now()) {
  if (!win || typeof win !== 'object') return null;
  if (!Number.isFinite(Number(win.left))) return null;
  const resetsAt = Number(win.resetsAt) || 0;
  if (resetsAt > 0 && resetsAt <= now) return null;
  return {
    left: Math.max(0, Math.min(1, Number(win.left))),
    resetsAt,
    observedAt: Number(win.observedAt) || 0,
  };
}

function quotaProviderStale(provider, now = Date.now()) {
  if (!provider) return false;
  if (typeof provider.stale === 'boolean') return provider.stale;
  const freshMs = Number(provider.freshMs) || 0;
  const checkedAt = Number(provider.checkedAt) || 0;
  return freshMs > 0 && checkedAt > 0 && (now - checkedAt) > freshMs;
}

function quotaReactiveFor(runner, model, snap, now = Date.now()) {
  const map = snap?.reactiveLimits;
  if (!map || typeof map !== 'object') return null;
  const normModel = quotaNormToken(model);
  const candidates = [
    normModel ? map[`${runner}:${normModel}`] : null,
    map[runner],
  ].filter(Boolean);
  for (const hit of candidates) {
    if (hit.model && normModel && quotaNormToken(hit.model) !== normModel) continue;
    const resetsAt = Number(hit.resetsAt) || 0;
    const hitAt = Number(hit.hitAt) || 0;
    if (resetsAt > 0 && resetsAt <= now) continue;
    if (!resetsAt && hitAt > 0 && (now - hitAt) > 5 * 3600 * 1000) continue;
    return { hitAt, resetsAt, model: hit.model || '', reason: hit.reason || '' };
  }
  return null;
}

function quotaMatchAntigravityPool(pools, model) {
  if (!Array.isArray(pools) || !pools.length) return null;
  const raw = String(model || '').trim().toLowerCase();
  const norm = quotaNormToken(raw);
  if (norm) {
    for (const pool of pools) {
      const matchers = Array.isArray(pool.modelMatchers) ? pool.modelMatchers : [];
      const models = Array.isArray(pool.models) ? pool.models : [];
      if (matchers.some(m => {
        const k = quotaNormToken(m);
        return k && (norm === k || norm.startsWith(`${k}-`) || norm.includes(k));
      })) return pool;
      if (models.some(m => {
        const k = quotaNormToken(m);
        return k && (norm === k || norm.includes(k) || k.includes(norm));
      })) return pool;
    }
    if (/(?:claude|gpt|opus|sonnet|haiku|o1|o3|o4)/.test(raw)) {
      return pools.find(p => p.id === '3p' || /claude|gpt/i.test(p.label || '')) || pools[0];
    }
    if (/(?:gemini|orchestrator)/.test(raw)) {
      return pools.find(p => p.id === 'gemini' || /gemini/i.test(p.label || '')) || pools[0];
    }
  }
  return pools.find(p => p.id === 'gemini') || pools[0];
}

function quotaResolveEntry(entry, snap = S.agentQuotas, now = Date.now()) {
  if (!entry || entry.isAuto || entry.isPenecho) return null;
  const runner = String(entry.agent || '').trim();
  if (!runner) return null;
  const model = String(entry.model || entry.effectiveModel || '').trim();
  const reactive = quotaReactiveFor(runner, model, snap, now);
  const provider = snap?.providers?.[runner] || null;
  if (!provider) {
    const manualAllow = quotaIsManuallyAllowed(snap, runner, '');
    return (reactive || manualAllow) ? { runner, label: (typeof agentInfo === 'function' ? agentInfo(runner)?.name : runner) || runner, models: '', reactive, manualAllow, hasMeters: false, stale: false, sourceLabel: '' } : null;
  }
  const pools = Array.isArray(provider.pools) ? provider.pools : [];
  let pool = null;
  if (runner === 'antigravity') {
    const fallbackModel = model || S.agentCheck?.agents?.find(a => a.id === 'antigravity')?.model?.name || '';
    pool = quotaMatchAntigravityPool(pools, fallbackModel);
  } else if (runner === 'codex') {
    const norm = quotaNormToken(model);
    pool = (norm && pools.find(p => quotaNormToken(p.id) === norm || (Array.isArray(p.models) && p.models.some(m => quotaNormToken(m) === norm))))
      || pools.find(p => p.id === 'codex')
      || pools[0]
      || null;
  } else if (runner === 'claude') {
    pool = pools[0] || null;
  } else {
    pool = pools[0] || null;
  }

  if (!pool) {
    const manualAllow = quotaIsManuallyAllowed(snap, runner, '');
    if (reactive || manualAllow) {
      return {
        runner,
        provider,
        label: agentInfo(runner)?.name || runner,
        models: '',
        reactive,
        manualAllow,
        hasMeters: false,
        stale: false,
        checkedAt: reactive?.hitAt || 0,
        sourceLabel: provider.sourceLabel || 'Reactive limit-hit tracking',
      };
    }
    return null;
  }

  let w5h = quotaWindowActive(pool.windows?.['5h'], now);
  let wWk = quotaWindowActive(pool.windows?.week, now);

  if (runner === 'claude' && pool.buckets) {
    const b5 = quotaWindowActive(pool.buckets.five_hour, now);
    if (b5) w5h = b5;
    const lowModel = model.toLowerCase();
    const bOpus = /opus/.test(lowModel) ? quotaWindowActive(pool.buckets.seven_day_opus, now) : null;
    const bSonnet = /sonnet/.test(lowModel) ? quotaWindowActive(pool.buckets.seven_day_sonnet, now) : null;
    const bWeek = bOpus || bSonnet || quotaWindowActive(pool.buckets.seven_day, now);
    if (bWeek) wWk = bWeek;
  }

  const unlimited = Boolean(pool.credits?.unlimited);
  const creditFallback = Boolean(pool.ordinaryUsageAllowed === false && pool.credits?.hasCredits && !unlimited);
  const hasAnyWindow = Boolean(w5h || wWk);
  const hasMeters = !unlimited && !reactive && (hasAnyWindow || (provider.status === 'ok' || provider.status === 'partial'));
  const runnerName = typeof agentInfo === 'function' ? agentInfo(runner).name : runner;
  const poolLabel = pool.label && !pool.label.toLowerCase().startsWith(runnerName.toLowerCase())
    ? `${runnerName} · ${pool.label}`
    : (pool.label || runnerName);
  const modelList = Array.isArray(pool.models) ? pool.models.filter(m => m && m !== '*').join(', ') : '';

  return {
    runner,
    provider,
    pool,
    label: poolLabel,
    models: modelList,
    w5h,
    wWk,
    creditFallback,
    unlimited,
    reactive,
    manualAllow: quotaIsManuallyAllowed(snap, runner, pool?.id || ''),
    hasMeters,
    stale: quotaProviderStale(provider, now),
    refreshing: Boolean(provider.refreshing),
    checkedAt: Number(provider.checkedAt) || 0,
    sourceLabel: provider.sourceLabel || provider.source || '',
  };
}

function quotaCellState(win, isCreditFallback = false) {
  if (!win) return { cls: 'is-none', pctText: '—', width: 0, pct: null };
  const pct = Math.round(Math.max(0, Math.min(1, Number(win.left))) * 100);
  if (pct <= 0) {
    return isCreditFallback
      ? { cls: 'is-credit', pctText: '0%', width: 0, pct: 0 }
      : { cls: 'is-empty', pctText: '0%', width: 0, pct: 0 };
  }
  if (pct < 10) return { cls: 'is-crit', pctText: `${pct}%`, width: Math.max(pct, 6), pct };
  if (pct <= 25) return { cls: 'is-low', pctText: `${pct}%`, width: pct, pct };
  return { cls: 'is-ok', pctText: `${pct}%`, width: pct, pct };
}

function quotaClock(ms) {
  if (!(ms > 0)) return '';
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function quotaDayClock(ms) {
  if (!(ms > 0)) return '';
  const d = new Date(ms);
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return `${days[d.getDay()]} ${quotaClock(ms)}`;
}

function quotaFmtReset(resetsAt, now = Date.now()) {
  const ts = Number(resetsAt) || 0;
  if (!(ts > now)) return '';
  const mins = Math.max(1, Math.round((ts - now) / 60000));
  if (mins < 60) return `in ${mins}m (${quotaClock(ts)})`;
  const hours = Math.floor(mins / 60), remMins = mins % 60;
  if (hours < 24) return `in ${hours}h${remMins ? ` ${remMins}m` : ''} (${quotaClock(ts)})`;
  const days = Math.floor(hours / 24), remHours = hours % 24;
  return `in ${days}d${remHours ? ` ${remHours}h` : ''} (${quotaDayClock(ts)})`;
}

function quotaFmtResetShort(resetsAt, now = Date.now()) {
  const ts = Number(resetsAt) || 0;
  if (!(ts > now)) return '';
  const mins = Math.max(1, Math.round((ts - now) / 60000));
  if (mins < 60) return `in ${mins}m`;
  const hours = Math.floor(mins / 60), remMins = mins % 60;
  if (hours < 24) return `in ${hours}h${remMins ? ` ${remMins}m` : ''}`;
  const days = Math.floor(hours / 24), remHours = hours % 24;
  return `in ${days}d${remHours ? ` ${remHours}h` : ''}`;
}

function quotaFmtAge(ts, now = Date.now()) {
  const at = Number(ts) || 0;
  if (!(at > 0)) return '';
  const diff = Math.max(0, now - at);
  if (diff < 60000) return 'just now';
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function quotaRowExtraNote(resolved, now = Date.now()) {
  if (!resolved) return null;
  const allowSuffix = resolved.manualAllow ? ` · ${qTr('Manually allowed')}` : '';
  const clsOf = fallback => (resolved.manualAllow ? 'is-allow' : fallback);
  if (resolved.reactive) {
    const reset = quotaFmtResetShort(resolved.reactive.resetsAt, now);
    const base = reset ? `${qTr('Limit hit')} · ${qTr('resets')} ${reset}` : qTr('Limit hit');
    return { cls: clsOf('is-red'), text: `${base}${allowSuffix}` };
  }
  if (resolved.creditFallback && resolved.wWk && resolved.wWk.left <= 0) {
    const bal = resolved.pool?.credits?.balance;
    const balText = Number.isFinite(Number(bal)) ? ` (${Math.round(Number(bal)).toLocaleString()} ${qTr('left')})` : '';
    return { cls: clsOf('is-amber'), text: `${qTr('Weekly limit reached · using credits')}${balText}${allowSuffix}` };
  }
  if (resolved.w5h && resolved.w5h.left <= 0) {
    const reset = quotaFmtResetShort(resolved.w5h.resetsAt, now);
    const base = reset ? `${qTr('5h limit reached')} · ${qTr('resets')} ${reset}` : qTr('5h limit reached');
    return { cls: clsOf('is-red'), text: `${base}${allowSuffix}` };
  }
  if (resolved.wWk && resolved.wWk.left <= 0) {
    const reset = quotaFmtResetShort(resolved.wWk.resetsAt, now);
    const base = reset ? `${qTr('Weekly limit reached')} · ${qTr('resets')} ${reset}` : qTr('Weekly limit reached');
    return { cls: clsOf('is-red'), text: `${base}${allowSuffix}` };
  }
  if (resolved.manualAllow) {
    return { cls: 'is-allow', text: qTr('Manually allowed') };
  }
  return null;
}

function quotaAriaSummary(resolved) {
  if (!resolved) return '';
  const parts = [];
  if (resolved.reactive) {
    parts.push(qTr('limit reached'));
  } else {
    if (resolved.w5h) parts.push(`5-hour limit ${Math.round(resolved.w5h.left * 100)} percent left`);
    if (resolved.wWk) {
      const pct = Math.round(resolved.wWk.left * 100);
      parts.push(resolved.creditFallback && pct <= 0 ? 'weekly limit 0 percent left, using extra credits' : `weekly limit ${pct} percent left`);
    }
  }
  if (resolved.manualAllow) parts.push(qTr('manually allowed'));
  return parts.join(', ');
}

function quotaRenderCellHTML(win, isCreditFallback = false) {
  const s = quotaCellState(win, isCreditFallback);
  if (s.cls === 'is-none') {
    return '<div class="q-cell is-none"><b class="q-pct">—</b></div>';
  }
  return `<div class="q-cell ${s.cls}"><b class="q-pct">${s.pctText}</b><i class="q-bar"><i class="q-fill" style="width:${s.width}%"></i></i></div>`;
}

function quotaAnyRefreshing(snap = S.agentQuotas) {
  if (!snap?.providers) return false;
  return Object.values(snap.providers).some(p => Boolean(p?.refreshing));
}

function quotaLatestCheckedAt(snap = S.agentQuotas) {
  if (!snap?.providers) return 0;
  let latest = 0;
  for (const p of Object.values(snap.providers)) {
    const at = Number(p?.checkedAt) || 0;
    if (at > latest) latest = at;
  }
  return latest;
}

function quotaRefreshSvg() {
  return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36L21 8"/><path d="M21 3v5h-5"/></svg>';
}

function quotaStopPoll() {
  if (QSTATE.pollTimer) {
    clearTimeout(QSTATE.pollTimer);
    QSTATE.pollTimer = 0;
  }
}

function quotaSchedulePollIfNeeded() {
  quotaStopPoll();
  if (typeof HOSTED !== 'undefined' && HOSTED) return;
  if (!quotaAnyRefreshing(S.agentQuotas)) return;
  const menuOpen = Boolean(QSTATE.activeMenu?.menu?.isConnected);
  const settingsLimitsOpen = typeof agentsLimitsUp === 'function' && agentsLimitsUp();
  if (!menuOpen && !settingsLimitsOpen) return;
  if (Date.now() > QSTATE.pollUntil) return;
  QSTATE.pollTimer = setTimeout(() => {
    QSTATE.pollTimer = 0;
    loadAgentQuotas({ refreshStale: false });
  }, QUOTA_POLL_MS);
}

async function loadAgentQuotas({ refreshStale = false } = {}) {
  if (typeof HOSTED !== 'undefined' && HOSTED) return null;
  if (QSTATE.loading) return S.agentQuotas || null;
  QSTATE.loading = true;
  try {
    const data = await api(`/agents/quotas${refreshStale ? '?refresh=1' : ''}`);
    if (data && typeof data === 'object') {
      S.agentQuotas = data;
      if (quotaAnyRefreshing(data)) QSTATE.pollUntil = Math.max(QSTATE.pollUntil, Date.now() + QUOTA_POLL_MAX);
      patchActiveQuotaMenu();
      if (typeof agentsLimitsUp === 'function' && agentsLimitsUp() && typeof settingsRender === 'function') settingsRender();
      quotaSchedulePollIfNeeded();
    }
    return S.agentQuotas;
  } catch {
    return S.agentQuotas || null;
  } finally {
    QSTATE.loading = false;
  }
}

async function refreshAgentQuotas(providers = null) {
  if (typeof HOSTED !== 'undefined' && HOSTED) return null;
  try {
    const body = Array.isArray(providers) && providers.length ? { providers } : {};
    const data = await api('/agents/quotas/refresh', { method: 'POST', body });
    if (data && typeof data === 'object') {
      S.agentQuotas = data;
      QSTATE.pollUntil = Date.now() + QUOTA_POLL_MAX;
      patchActiveQuotaMenu();
      if (typeof agentsLimitsUp === 'function' && agentsLimitsUp() && typeof settingsRender === 'function') settingsRender();
      quotaSchedulePollIfNeeded();
    }
    return data;
  } catch (error) {
    if (typeof toast === 'function') toast(error.message);
    return null;
  }
}

async function updateAgentQuotaPref(key, value) {
  if (typeof HOSTED !== 'undefined' && HOSTED || QSTATE.savingPref) return;
  QSTATE.savingPref = true;
  try {
    const data = await api('/agents/quotas/prefs', { method: 'PATCH', body: { [key]: Boolean(value) } });
    if (data && typeof data === 'object') S.agentQuotas = data;
    patchActiveQuotaMenu();
    if (typeof settingsRender === 'function') settingsRender();
  } catch (error) {
    if (typeof toast === 'function') toast(error.message);
  } finally {
    QSTATE.savingPref = false;
  }
}

async function updateAgentQuotaManualAllow(key, allowed) {
  if (typeof HOSTED !== 'undefined' && HOSTED || !key || QSTATE.savingAllow.has(key)) return;
  QSTATE.savingAllow.add(key);
  let err = null;
  try {
    const data = await api('/agents/quotas/manual-allow', { method: 'PATCH', body: { key, allowed: Boolean(allowed) } });
    if (data && typeof data === 'object') S.agentQuotas = data;
  } catch (error) {
    err = error;
  } finally {
    QSTATE.savingAllow.delete(key);
  }
  if (err && typeof toast === 'function') toast(err.message);
  patchActiveQuotaMenu();
  if (typeof settingsRender === 'function') settingsRender();
}

/* ---------- Hover / Focus Popover ---------- */
function closeQuotaPopover() {
  clearTimeout(QSTATE.popTimer);
  clearTimeout(QSTATE.popHideTimer);
  QSTATE.popTimer = 0;
  QSTATE.popHideTimer = 0;
  QSTATE.popRow = null;
  if (QSTATE.popEl) {
    QSTATE.popEl.remove();
    QSTATE.popEl = null;
  }
}

function quotaPopoverHTML(entry, resolved, now = Date.now()) {
  const avHtml = typeof av === 'function' ? av(resolved.runner, 22) : '';
  if (resolved.reactive) {
    const reset = quotaFmtReset(resolved.reactive.resetsAt, now);
    const body = resolved.manualAllow
      ? `<div class="q-callout is-allow"><strong>${esc(qTr('Manually allowed.'))}</strong> ${esc(qTr('PenEcho Auto and the Orchestrator will still use this agent while manually allowed.'))}${reset ? ` ${esc(qTr('Resets'))} ${esc(reset)}.` : ''}</div>`
      : `<div class="q-callout is-red"><strong>${esc(qTr('Limit hit detected'))}</strong> ${esc(qTr('from a recent Run.'))} ${reset ? `${esc(qTr('Resets'))} ${esc(reset)}. ` : ''}${esc(qTr('Row remains clickable if you want to retry.'))}</div>`;
    return `<div class="q-pop-head">${avHtml}<div><div class="q-pop-title">${esc(resolved.label)}</div><div class="q-pop-sub">${esc(qTr('Reactive limit-hit tracking'))}</div></div></div>${body}`;
  }
  const s5 = quotaCellState(resolved.w5h, false);
  const sW = quotaCellState(resolved.wWk, resolved.creditFallback);
  const winBlock = (title, win, st) => {
    const valText = win ? `${st.pct}% ${qTr('left')}` : qTr('Unknown (—)');
    const resetText = win
      ? (win.resetsAt > now ? `${qTr('Resets')} ${quotaFmtReset(win.resetsAt, now)}` : qTr('Full headroom'))
      : qTr('Not observed yet (or reset window passed)');
    return `<div class="q-metric">
      <div class="q-metric-top"><span class="q-metric-name">${esc(title)}</span><span class="q-metric-val ${st.cls}">${esc(valText)}</span></div>
      <div class="q-mbar ${st.cls}"><i style="width:${st.width}%"></i></div>
      <div class="q-mreset">${esc(resetText)}</div>
    </div>`;
  };
  let callout = '';
  if (resolved.creditFallback) {
    const bal = resolved.pool?.credits?.balance;
    const resetCredits = Number(resolved.pool?.credits?.resetCreditsAvailable) || 0;
    const balStr = Number.isFinite(Number(bal)) ? `<strong>${esc(Math.round(Number(bal)).toLocaleString())}</strong> ${esc(qTr('left'))}` : esc(qTr('available'));
    const rcStr = resetCredits ? ` · ${resetCredits} ${esc(qTr('free reset available'))}` : '';
    callout = resolved.manualAllow
      ? `<div class="q-callout is-allow"><strong>${esc(qTr('Manually allowed.'))}</strong> ${esc(qTr('Extra credits are active'))} (${balStr}${rcStr}). ${esc(qTr('PenEcho Auto and the Orchestrator will still use this pool while manually allowed.'))}</div>`
      : `<div class="q-callout is-amber"><strong>${esc(qTr('Weekly subscription limit reached.'))}</strong> ${esc(qTr('Extra credits are active'))} (${balStr}${rcStr}). ${esc(qTr('PenEcho Auto skips this pool unless you pick Codex manually.'))}</div>`;
  } else if (resolved.w5h && resolved.w5h.left <= 0) {
    const reset = quotaFmtReset(resolved.w5h.resetsAt, now);
    callout = resolved.manualAllow
      ? `<div class="q-callout is-allow"><strong>${esc(qTr('Manually allowed.'))}</strong> ${esc(qTr('PenEcho Auto and the Orchestrator will still use this pool while manually allowed.'))}</div>`
      : `<div class="q-callout is-red"><strong>${esc(qTr('5-hour quota exhausted.'))}</strong> ${esc(qTr('Still clickable in case the cache is stale, while PenEcho Auto skips this pool'))}${reset ? ` ${esc(qTr('until'))} ${esc(reset)}` : ''}.</div>`;
  } else if (resolved.wWk && resolved.wWk.left <= 0) {
    const reset = quotaFmtReset(resolved.wWk.resetsAt, now);
    callout = resolved.manualAllow
      ? `<div class="q-callout is-allow"><strong>${esc(qTr('Manually allowed.'))}</strong> ${esc(qTr('PenEcho Auto and the Orchestrator will still use this pool while manually allowed.'))}</div>`
      : `<div class="q-callout is-red"><strong>${esc(qTr('Weekly quota exhausted.'))}</strong> ${esc(qTr('Still clickable in case the cache is stale, while PenEcho Auto skips this pool'))}${reset ? ` ${esc(qTr('until'))} ${esc(reset)}` : ''}.</div>`;
  } else if (resolved.manualAllow) {
    callout = `<div class="q-callout is-allow"><strong>${esc(qTr('Manually allowed.'))}</strong> ${esc(qTr('Auto and the Orchestrator will use this agent even if PenEcho detects 0% remaining or a limit hit.'))}</div>`;
  } else if (resolved.runner === 'claude') {
    callout = `<div class="q-callout is-neutral"><strong>${esc(qTr('Passive capture:'))}</strong> ${esc(qTr("Updated from PenEcho's own Claude runs (no Keychain prompts). Activity outside PenEcho is not included."))}</div>`;
  }
  const age = quotaFmtAge(resolved.checkedAt, now);
  return `<div class="q-pop-head">${avHtml}<div><div class="q-pop-title">${esc(resolved.label)}</div>${resolved.models ? `<div class="q-pop-sub">${esc(qTr('Shared by:'))} ${esc(resolved.models)}</div>` : ''}</div></div>
    ${winBlock(qTr('5-hour rolling window'), resolved.w5h, s5)}
    ${winBlock(qTr('Weekly window'), resolved.wWk, sW)}
    ${callout}
    <div class="q-meta">
      ${resolved.sourceLabel ? `<span><strong>${esc(qTr('Source:'))}</strong> ${esc(resolved.sourceLabel)}</span>` : ''}
      <span><strong>${esc(qTr('Freshness:'))}</strong> ${age ? `${esc(qTr('Checked'))} ${esc(age)}` : esc(qTr('Not checked yet'))}${resolved.stale ? ` (${esc(qTr('stale — refreshing in background'))})` : ''}</span>
    </div>`;
}

function showQuotaPopover(menu, rowBtn, entry) {
  if (typeof window !== 'undefined' && window.innerWidth <= 600) return;
  const resolved = quotaResolveEntry(entry, S.agentQuotas, Date.now());
  if (!resolved || (!resolved.hasMeters && !resolved.reactive)) { closeQuotaPopover(); return; }
  if (!menu?.isConnected || !rowBtn?.isConnected) { closeQuotaPopover(); return; }
  let pop = QSTATE.popEl;
  if (!pop || !pop.isConnected) {
    pop = document.createElement('div');
    pop.id = 'quotaPop';
    pop.className = 'q-pop';
    pop.setAttribute('role', 'tooltip');
    pop.addEventListener('mouseenter', () => { clearTimeout(QSTATE.popHideTimer); });
    pop.addEventListener('mouseleave', () => scheduleHideQuotaPopover());
    document.body.append(pop);
    QSTATE.popEl = pop;
  }
  QSTATE.popRow = rowBtn;
  pop.innerHTML = quotaPopoverHTML(entry, resolved, Date.now());
  const vp = typeof pageViewport === 'function' ? pageViewport() : { width: window.innerWidth, height: window.innerHeight };
  const mr = typeof pageRect === 'function' ? pageRect(menu) : menu.getBoundingClientRect();
  const rr = typeof pageRect === 'function' ? pageRect(rowBtn) : rowBtn.getBoundingClientRect();
  const pr = typeof pageRect === 'function' ? pageRect(pop) : pop.getBoundingClientRect();
  const gap = 8;
  const topBar = document.querySelector('.topbar, .tb, header.top');
  const minTop = Math.max(8, (topBar ? (typeof pageRect === 'function' ? pageRect(topBar).bottom : topBar.getBoundingClientRect().bottom) : 0) + 8);
  const canRight = mr.right + gap + pr.width <= vp.width - 8;
  const canLeft = mr.left - gap - pr.width >= 8;
  const left = canRight
    ? mr.right + gap
    : canLeft
      ? mr.left - gap - pr.width
      : Math.max(8, vp.width - pr.width - 8);
  const maxTop = Math.max(minTop, vp.height - pr.height - 8);
  const top = Math.max(minTop, Math.min(rr.top - 12, maxTop));
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

function scheduleHideQuotaPopover() {
  clearTimeout(QSTATE.popTimer);
  clearTimeout(QSTATE.popHideTimer);
  QSTATE.popHideTimer = setTimeout(() => closeQuotaPopover(), 140);
}

/* ---------- Menu Decoration & Live Patching ---------- */
function patchQuotaMenuDOM(ctx) {
  const { menu, entries, startIndex, headLabel } = ctx;
  if (!menu?.isConnected) return;
  const snap = S.agentQuotas;
  const prefs = quotaPrefs(snap);
  const now = Date.now();
  const hasAnyTracked = entries.some(e => e && !e.isAuto && !e.isPenecho && (QUOTA_TRACKED_RUNNERS.has(e.agent) || quotaResolveEntry(e, snap, now)));
  const show = prefs.showInPickers && hasAnyTracked && !(typeof HOSTED !== 'undefined' && HOSTED);

  menu.classList.toggle('has-quotas', show);

  // Header bar: enhance existing .menu-head or inject one if menu has none (e.g. orchAgentMenu).
  let head = menu.querySelector('.menu-head');
  if (show) {
    if (!head) {
      head = document.createElement('div');
      head.className = 'menu-head q-injected-head';
      menu.prepend(head);
    }
    const baseTitle = head.dataset.baseTitle || headLabel || head.textContent.trim() || qTr('Run with');
    head.dataset.baseTitle = baseTitle;
    head.classList.add('q-menu-head');
    const spinning = quotaAnyRefreshing(snap);
    const latest = quotaLatestCheckedAt(snap);
    const tip = spinning
      ? qTr('Refreshing quotas in background…')
      : latest
        ? `${qTr('Refresh quotas')} · ${qTr('Updated')} ${quotaFmtAge(latest, now)}`
        : qTr('Refresh quotas in background');
    head.innerHTML = `<div class="q-head-left"><span class="q-head-title">${esc(baseTitle)}</span><button type="button" class="q-refresh-btn${spinning ? ' is-spinning' : ''}" data-quota-refresh="1" title="${esc(tip)}" aria-label="${esc(qTr('Refresh quotas'))}">${quotaRefreshSvg()}</button></div><div class="q-cols-head" aria-hidden="true"><span>${esc(qTr('5h'))}</span><span>${esc(qTr('Week'))}</span></div>`;
    const refreshBtn = head.querySelector('[data-quota-refresh]');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();
        refreshAgentQuotas();
      });
    }
  } else if (head) {
    if (head.classList.contains('q-injected-head')) head.remove();
    else if (head.classList.contains('q-menu-head')) {
      head.classList.remove('q-menu-head');
      head.textContent = head.dataset.baseTitle || headLabel || '';
    }
  }

  // Rows
  entries.forEach((entry, idx) => {
    const rowIndex = Number.isInteger(entry?.rowIndex) ? entry.rowIndex : (startIndex + idx);
    const btn = menu.querySelector(`button[data-i="${rowIndex}"]`);
    if (!btn) return;
    btn.querySelector('.q-cols')?.remove();
    btn.querySelector('.q-check-gap')?.remove();
    const span = btn.querySelector(':scope > span:not(.av)');
    const oldWarn = span?.querySelector('.q-warn-wrap');
    if (oldWarn) oldWarn.remove();

    if (!show) {
      if (btn.dataset.qBaseAria) btn.setAttribute('aria-label', btn.dataset.qBaseAria);
      else btn.removeAttribute('aria-label');
      return;
    }

    const resolved = quotaResolveEntry(entry, snap, now);
    const checkSvg = btn.querySelector(':scope > svg:last-child');
    const isChecked = btn.classList.contains('on') && Boolean(checkSvg);

    // Extra inline warning note inside <small>
    const extra = quotaRowExtraNote(resolved, now);
    if (extra && span) {
      let small = span.querySelector('small');
      if (!small) {
        btn.classList.add('has-note');
        small = document.createElement('small');
        span.append(small);
      }
      const sep = small.textContent.trim() ? ' · ' : '';
      small.insertAdjacentHTML('beforeend', `<i class="q-warn-wrap">${sep}<em class="q-warn ${extra.cls}">${esc(extra.text)}</em></i>`);
    }

    // Meter columns (placed right before checkmark or end)
    if (resolved?.hasMeters) {
      const cols = document.createElement('div');
      cols.className = `q-cols${resolved.stale ? ' is-stale' : ''}`;
      cols.setAttribute('aria-hidden', 'true');
      cols.innerHTML = `${quotaRenderCellHTML(resolved.w5h, false)}${quotaRenderCellHTML(resolved.wWk, resolved.creditFallback)}`;
      if (isChecked) btn.insertBefore(cols, checkSvg);
      else btn.append(cols);
    }

    // Keep checkmark gutter consistent so 5h & Week columns align across checked & unchecked rows
    if (!isChecked) {
      const gap = document.createElement('i');
      gap.className = 'q-check-gap';
      gap.setAttribute('aria-hidden', 'true');
      btn.append(gap);
    }

    // Accessible label
    if (btn.dataset.qBaseAria === undefined) btn.dataset.qBaseAria = btn.getAttribute('aria-label') || '';
    const summary = quotaAriaSummary(resolved);
    if (summary) {
      const baseText = (btn.dataset.qBaseAria || span?.textContent || '').replace(/\s+/g, ' ').trim();
      btn.setAttribute('aria-label', `${baseText}, ${summary}`);
    }

    // Hover & focus popover binding (once per button)
    if (!btn.dataset.qBound) {
      btn.dataset.qBound = '1';
      btn.addEventListener('mouseenter', () => {
        clearTimeout(QSTATE.popHideTimer);
        clearTimeout(QSTATE.popTimer);
        QSTATE.popTimer = setTimeout(() => showQuotaPopover(menu, btn, entry), QUOTA_POP_DELAY);
      });
      btn.addEventListener('mouseleave', () => scheduleHideQuotaPopover());
      btn.addEventListener('focus', () => {
        clearTimeout(QSTATE.popHideTimer);
        showQuotaPopover(menu, btn, entry);
      });
      btn.addEventListener('blur', () => scheduleHideQuotaPopover());
    }
  });

  // Footer freshness age
  menu.querySelector('.q-foot-age')?.remove();
  menu.querySelector('.q-foot-bar')?.remove();
  if (show) {
    const spinning = quotaAnyRefreshing(snap);
    const latest = quotaLatestCheckedAt(snap);
    const ageText = spinning
      ? qTr('Refreshing quotas…')
      : latest
        ? `${qTr('Updated')} ${quotaFmtAge(latest, now)}`
        : '';
    if (ageText) {
      const lastBtn = menu.querySelector('button[data-i]:last-of-type');
      const isManageFooter = lastBtn && /manage agents|orchestrator settings/i.test(lastBtn.textContent || '');
      if (isManageFooter) {
        lastBtn.insertAdjacentHTML('beforeend', `<span class="q-foot-age">${esc(ageText)}</span>`);
      } else {
        menu.insertAdjacentHTML('beforeend', `<div class="q-foot-bar"><span>${esc(qTr('5h & weekly headroom'))}</span><span>${esc(ageText)}</span></div>`);
      }
    }
  }

  if (QSTATE.popEl?.isConnected && QSTATE.popRow?.isConnected) {
    const idx = entries.findIndex((e, i) => String(Number.isInteger(e?.rowIndex) ? e.rowIndex : (startIndex + i)) === QSTATE.popRow.dataset.i);
    if (idx >= 0) showQuotaPopover(menu, QSTATE.popRow, entries[idx]);
  }
  if (typeof placeMenu === 'function') placeMenu(menu);
}

function patchActiveQuotaMenu() {
  if (!QSTATE.activeMenu) return;
  if (!QSTATE.activeMenu.menu?.isConnected) {
    QSTATE.activeMenu = null;
    closeQuotaPopover();
    return;
  }
  patchQuotaMenuDOM(QSTATE.activeMenu);
}

function runMenuQuotas(menu, entries, { startIndex = 1, headLabel = '' } = {}) {
  if (!menu || !Array.isArray(entries) || (typeof HOSTED !== 'undefined' && HOSTED)) return;
  QSTATE.activeMenu = { menu, entries, startIndex, headLabel };
  patchQuotaMenuDOM(QSTATE.activeMenu);
  loadAgentQuotas({ refreshStale: true });
}

/* ---------- Settings → Agents → Usage & Limits Panel ---------- */
function quotaSettingsPoolCardsHTML(snap, now = Date.now()) {
  const providers = snap?.providers || {};
  const prefs = quotaPrefs(snap);
  const cards = [];

  const allowCheckSvg = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';
  const allowPill = allowed => (allowed ? `<span class="q-pill is-allow">${esc(qTr('Manually allowed'))}</span>` : '');
  const allowCallout = allowed => (allowed
    ? `<div class="q-callout is-allow"><strong>${esc(qTr('Manually allowed.'))}</strong> ${esc(qTr('Auto and the Orchestrator will use this agent even if PenEcho detects 0% remaining or a limit hit.'))}</div>`
    : '');
  const allowBtn = (key, allowed, needed) => {
    const busy = QSTATE.savingAllow.has(key);
    const title = allowed
      ? qTr('Manually allowed in Auto and the Orchestrator. Click to follow automatic limit checks again.')
      : qTr('Always allow Auto and the Orchestrator to use this agent, even if PenEcho detects 0% remaining or a limit hit.');
    return `<button type="button" class="q-allow-btn${!allowed && needed ? ' is-needed' : ''}" aria-pressed="${allowed ? 'true' : 'false'}" data-act="quota-manual-allow" data-allow-key="${esc(key)}" title="${esc(title)}"${busy ? ' disabled' : ''}>${allowed ? allowCheckSvg : ''}<span>${esc(allowed ? qTr('Manually allowed') : qTr('Allow manually'))}</span></button>`;
  };
  const cardFoot = (sourceText, key, allowed, needed) => `<div class="q-pool-foot"><span class="q-pool-source">${esc(sourceText)}</span>${allowBtn(key, allowed, needed)}</div>`;

  const winCard = (name, win, creditFallback, emptyHint) => {
    const st = quotaCellState(win, creditFallback);
    const resetText = win
      ? (win.resetsAt > now ? `${qTr('Resets')} ${quotaFmtReset(win.resetsAt, now)}` : qTr('Full headroom'))
      : emptyHint;
    return `<div class="q-metric">
      <div class="q-metric-top">
        <span class="q-metric-name">${esc(name)}</span>
        <span class="q-metric-val ${st.cls}">${win ? `${st.pct}% ${esc(qTr('left'))}` : '—'}</span>
      </div>
      <div class="q-mbar ${st.cls}"><i style="width:${st.width}%"></i></div>
      <div class="q-mreset">${esc(resetText)}</div>
    </div>`;
  };

  // Antigravity pools
  const agy = providers.antigravity;
  const agyInstalled = Boolean(S.agents?.some(a => a.id === 'antigravity' && a.available) || agy?.pools?.length);
  if (agyInstalled) {
    const agyPools = agy?.pools?.length ? agy.pools : null;
    if (agyPools) {
      for (const pool of agyPools) {
        const w5h = quotaWindowActive(pool.windows?.['5h'], now);
        const wWk = quotaWindowActive(pool.windows?.week, now);
        const stale = quotaProviderStale(agy, now);
        const age = quotaFmtAge(agy.checkedAt, now);
        const pillCls = agy.refreshing ? 'is-amber' : stale ? 'is-amber' : 'is-live';
        const pillText = agy.refreshing ? qTr('Refreshing…') : age ? `${stale ? qTr('Stale') : qTr('Live')} · ${age}` : qTr('Cached');
        const modelsText = Array.isArray(pool.models) && pool.models.length ? pool.models.join(', ') : qTr('Antigravity models');
        const key = quotaOverrideKey('antigravity', pool.id);
        const allowed = quotaIsManuallyAllowed(snap, 'antigravity', pool.id);
        const exhausted = Boolean((w5h && w5h.left <= 0) || (wWk && wWk.left <= 0));
        const needed = Boolean(prefs.autoSkipExhausted && exhausted);
        const sourceText = `${qTr('Source:')} ${agy.sourceLabel || 'agy usage --json'}${age ? ` · ${qTr('Checked')} ${age}` : ''}`;
        cards.push(`<div class="q-pool-card${allowed ? ' is-allowed' : ''}">
          <div class="q-pool-top">
            ${typeof av === 'function' ? av('antigravity', 28) : ''}
            <div class="q-pool-info">
              <div class="q-pool-name">${esc(`Antigravity · ${pool.label || pool.id}`)}</div>
              <div class="q-pool-models">${esc(modelsText)}</div>
            </div>
            <div class="q-pool-pills">${allowPill(allowed)}<span class="q-pill ${pillCls}">${esc(pillText)}</span></div>
          </div>
          <div class="q-pool-windows">
            ${winCard(qTr('5-hour limit'), w5h, false, qTr('Not reported for this tier'))}
            ${winCard(qTr('Weekly limit'), wWk, false, qTr('Not reported for this tier'))}
          </div>
          ${allowCallout(allowed)}
          ${cardFoot(sourceText, key, allowed, needed)}
        </div>`);
      }
    } else {
      const key = 'antigravity';
      const allowed = quotaIsManuallyAllowed(snap, 'antigravity');
      const hit = quotaReactiveFor('antigravity', '', snap, now);
      const needed = Boolean(agy?.error || (prefs.autoSkipExhausted && hit));
      cards.push(`<div class="q-pool-card${allowed ? ' is-allowed' : ''}">
        <div class="q-pool-top">
          ${typeof av === 'function' ? av('antigravity', 28) : ''}
          <div class="q-pool-info">
            <div class="q-pool-name">Antigravity</div>
            <div class="q-pool-models">${esc(qTr('Gemini Models & Claude / GPT pools'))}</div>
          </div>
          <div class="q-pool-pills">${allowPill(allowed)}<span class="q-pill${agy?.refreshing ? ' is-amber' : agy?.error ? ' is-red' : ''}">${esc(agy?.refreshing ? qTr('Refreshing…') : agy?.error ? qTr('Check failed') : qTr('Not checked yet'))}</span></div>
        </div>
        <div class="q-callout ${agy?.error ? 'is-red' : 'is-neutral'}" style="margin-top:0">${esc(agy?.error || qTr('Click Refresh all to read live 5-hour and weekly quotas via agy usage --json (~15–20 s in background).'))}</div>
        ${allowCallout(allowed)}
        ${cardFoot(`${qTr('Source:')} ${agy?.sourceLabel || 'agy usage'}`, key, allowed, needed)}
      </div>`);
    }
  }

  // Codex pools
  const cx = providers.codex;
  const cxInstalled = Boolean(S.agents?.some(a => a.id === 'codex' && a.available) || cx?.pools?.length);
  if (cxInstalled) {
    const cxPools = cx?.pools?.length ? cx.pools : null;
    if (cxPools) {
      for (const pool of cxPools) {
        const w5h = quotaWindowActive(pool.windows?.['5h'], now);
        const wWk = quotaWindowActive(pool.windows?.week, now);
        const creditFallback = Boolean(pool.ordinaryUsageAllowed === false && pool.credits?.hasCredits && !pool.credits?.unlimited);
        const stale = quotaProviderStale(cx, now);
        const age = quotaFmtAge(cx.checkedAt, now);
        const pillCls = cx.refreshing ? 'is-amber' : creditFallback ? 'is-amber' : stale ? 'is-amber' : 'is-live';
        const pillText = cx.refreshing ? qTr('Refreshing…') : creditFallback ? qTr('Using credits') : age ? `${stale ? qTr('Stale') : qTr('Live')} · ${age}` : qTr('Cached');
        const bal = pool.credits?.balance;
        const rc = Number(pool.credits?.resetCreditsAvailable) || 0;
        const key = quotaOverrideKey('codex', pool.id);
        const allowed = quotaIsManuallyAllowed(snap, 'codex', pool.id);
        const exhausted = Boolean((w5h && w5h.left <= 0) || (wWk && wWk.left <= 0));
        const needed = Boolean((creditFallback && prefs.autoSkipCredits) || (!creditFallback && exhausted && prefs.autoSkipExhausted));
        const sourceText = `${qTr('Source:')} ${cx.sourceLabel || 'codex app-server'}${age ? ` · ${qTr('Checked')} ${age}` : ''}`;
        cards.push(`<div class="q-pool-card${allowed ? ' is-allowed' : ''}">
          <div class="q-pool-top">
            ${typeof av === 'function' ? av('codex', 28) : ''}
            <div class="q-pool-info">
              <div class="q-pool-name">${esc(pool.label || 'Codex')}</div>
              <div class="q-pool-models">${esc(qTr('All Codex presets'))}</div>
            </div>
            <div class="q-pool-pills">${allowPill(allowed)}<span class="q-pill ${pillCls}">${esc(pillText)}</span></div>
          </div>
          <div class="q-pool-windows">
            ${winCard(qTr('5-hour limit'), w5h, false, qTr('No active 5-hour window'))}
            ${winCard(qTr('Weekly limit'), wWk, creditFallback, qTr('No active weekly window'))}
          </div>
          ${creditFallback && Number.isFinite(Number(bal)) ? `<div class="q-callout is-amber">${esc(qTr('Weekly subscription exhausted ·'))} <strong>${esc(Math.round(Number(bal)).toLocaleString())}</strong> ${esc(qTr('extra credits available'))}${rc ? ` (${rc} ${esc(qTr('free reset credit'))})` : ''}.</div>` : ''}
          ${allowCallout(allowed)}
          ${cardFoot(sourceText, key, allowed, needed)}
        </div>`);
      }
    } else {
      const key = 'codex';
      const allowed = quotaIsManuallyAllowed(snap, 'codex');
      const hit = quotaReactiveFor('codex', '', snap, now);
      const needed = Boolean(cx?.error || (prefs.autoSkipExhausted && hit));
      cards.push(`<div class="q-pool-card${allowed ? ' is-allowed' : ''}">
        <div class="q-pool-top">
          ${typeof av === 'function' ? av('codex', 28) : ''}
          <div class="q-pool-info">
            <div class="q-pool-name">Codex</div>
            <div class="q-pool-models">${esc(qTr('All Codex presets'))}</div>
          </div>
          <div class="q-pool-pills">${allowPill(allowed)}<span class="q-pill${cx?.refreshing ? ' is-amber' : cx?.error ? ' is-red' : ''}">${esc(cx?.refreshing ? qTr('Refreshing…') : cx?.error ? qTr('Check failed') : qTr('Not checked yet'))}</span></div>
        </div>
        <div class="q-callout ${cx?.error ? 'is-red' : 'is-neutral'}" style="margin-top:0">${esc(cx?.error || qTr('Click Refresh all to read Codex 5-hour, weekly, and extra credit limits via codex app-server.'))}</div>
        ${allowCallout(allowed)}
        ${cardFoot(`${qTr('Source:')} ${cx?.sourceLabel || 'codex app-server'}`, key, allowed, needed)}
      </div>`);
    }
  }

  // Claude Code (passive Phase 1)
  const cl = providers.claude;
  const clInstalled = Boolean(S.agents?.some(a => a.id === 'claude' && a.available) || cl?.pools?.length);
  if (clInstalled) {
    const pool = cl?.pools?.[0] || null;
    const w5h = quotaWindowActive(pool?.windows?.['5h'] || pool?.buckets?.five_hour, now);
    const wWk = quotaWindowActive(pool?.windows?.week || pool?.buckets?.seven_day, now);
    const age = quotaFmtAge(cl?.checkedAt, now);
    const key = 'claude';
    const allowed = quotaIsManuallyAllowed(snap, 'claude');
    const hit = quotaReactiveFor('claude', '', snap, now);
    const exhausted = Boolean((w5h && w5h.left <= 0) || (wWk && wWk.left <= 0));
    const needed = Boolean(prefs.autoSkipExhausted && (exhausted || hit));
    const sourceText = `${qTr('Source:')} ${cl?.sourceLabel || 'stream-json rate_limit_event (PenEcho runs)'}${age ? ` · ${qTr('Observed')} ${age}` : ''}`;
    cards.push(`<div class="q-pool-card${allowed ? ' is-allowed' : ''}">
      <div class="q-pool-top">
        ${typeof av === 'function' ? av('claude', 28) : ''}
        <div class="q-pool-info">
          <div class="q-pool-name">${esc(pool?.label || 'Claude Code')}</div>
          <div class="q-pool-models">${esc(qTr("Shared 5h & weekly windows captured passively from PenEcho's own Claude runs"))}</div>
        </div>
        <div class="q-pool-pills">${allowPill(allowed)}<span class="q-pill is-amber">${esc(qTr('Passive stream'))}</span></div>
      </div>
      <div class="q-pool-windows">
        ${winCard(qTr('5-hour limit'), w5h, false, qTr('Waiting for next Claude turn in PenEcho'))}
        ${winCard(qTr('Weekly limit'), wWk, false, qTr('Waiting for next Claude turn in PenEcho'))}
      </div>
      ${allowCallout(allowed)}
      ${cardFoot(sourceText, key, allowed, needed)}
    </div>`);
  }

  // Kimi (reactive)
  const kimiInstalled = Boolean(S.agents?.some(a => a.id === 'kimi' && a.available) || quotaReactiveFor('kimi', '', snap, now) || quotaIsManuallyAllowed(snap, 'kimi'));
  if (kimiInstalled) {
    const hit = quotaReactiveFor('kimi', '', snap, now);
    const key = 'kimi';
    const allowed = quotaIsManuallyAllowed(snap, 'kimi');
    const needed = Boolean(prefs.autoSkipExhausted && hit);
    cards.push(`<div class="q-pool-card${allowed ? ' is-allowed' : ''}">
      <div class="q-pool-top">
        ${typeof av === 'function' ? av('kimi', 28) : ''}
        <div class="q-pool-info">
          <div class="q-pool-name">Kimi</div>
          <div class="q-pool-models">${esc(qTr('Reactive limit-hit tracking only'))}</div>
        </div>
        <div class="q-pool-pills">${allowPill(allowed)}<span class="q-pill${hit ? ' is-red' : ''}">${esc(hit ? qTr('Limit hit') : qTr('Reactive only'))}</span></div>
      </div>
      ${hit
        ? `<div class="q-callout is-red" style="margin-top:0">${esc(qTr('Hit rate limit on a recent run'))}${hit.resetsAt > now ? ` · ${esc(qTr('resets'))} ${esc(quotaFmtReset(hit.resetsAt, now))}` : ''}.</div>`
        : `<div class="q-callout is-neutral" style="margin-top:0">${esc(qTr('Kimi CLI does not expose a headless usage command yet. PenEcho displays a temporary warning only if a Run hits a rate limit.'))}</div>`}
      ${allowCallout(allowed)}
      ${cardFoot(`${qTr('Source:')} ${qTr('Reactive only')}`, key, allowed, needed)}
    </div>`);
  }

  // Any other runner that has an active reactive limit hit or manual allow override
  const extraRunners = new Set();
  for (const k of Object.keys(snap?.reactiveLimits || {})) {
    const r = k.split(':')[0];
    if (r && !QUOTA_TRACKED_RUNNERS.has(r) && quotaReactiveFor(r, '', snap, now)) extraRunners.add(r);
  }
  for (const k of Object.keys(snap?.manualAllow || {})) {
    const r = k.split(':')[0];
    if (r && !QUOTA_TRACKED_RUNNERS.has(r)) extraRunners.add(r);
  }
  for (const runner of extraRunners) {
    const hit = quotaReactiveFor(runner, '', snap, now);
    const allowed = quotaIsManuallyAllowed(snap, runner);
    const needed = Boolean(prefs.autoSkipExhausted && hit);
    const name = (typeof agentInfo === 'function' ? agentInfo(runner)?.name : runner) || runner;
    cards.push(`<div class="q-pool-card${allowed ? ' is-allowed' : ''}">
      <div class="q-pool-top">
        ${typeof av === 'function' ? av(runner, 28) : ''}
        <div class="q-pool-info">
          <div class="q-pool-name">${esc(name)}</div>
          <div class="q-pool-models">${esc(qTr('Reactive limit-hit tracking only'))}</div>
        </div>
        <div class="q-pool-pills">${allowPill(allowed)}<span class="q-pill${hit ? ' is-red' : ''}">${esc(hit ? qTr('Limit hit') : qTr('Reactive only'))}</span></div>
      </div>
      ${hit ? `<div class="q-callout is-red" style="margin-top:0">${esc(qTr('Hit rate limit on a recent run'))}${hit.resetsAt > now ? ` · ${esc(qTr('resets'))} ${esc(quotaFmtReset(hit.resetsAt, now))}` : ''}.</div>` : ''}
      ${allowCallout(allowed)}
      ${cardFoot(`${qTr('Source:')} ${qTr('Reactive only')}`, runner, allowed, needed)}
    </div>`);
  }

  if (!cards.length) {
    return `<div class="sys-empty"><strong>${esc(qTr('No quota-tracked agents detected yet'))}</strong><p>${esc(qTr('Install Antigravity, Codex, or Claude Code in Local providers to track 5-hour and weekly headroom here.'))}</p></div>`;
  }
  return cards.join('');
}

function agentsLimitsSectionHTML() {
  const snap = S.agentQuotas || null;
  const prefs = quotaPrefs(snap);
  const spinning = quotaAnyRefreshing(snap);
  const toggle = (key, title, desc, checked) => `<div class="q-toggle-row">
    <div>
      <div class="q-toggle-title">${esc(qTr(title))}</div>
      <div class="q-toggle-desc">${esc(qTr(desc))}</div>
    </div>
    <button type="button" class="q-switch" role="switch" aria-checked="${checked ? 'true' : 'false'}" aria-label="${esc(qTr(title))}" data-act="quota-pref" data-pref="${esc(key)}"${QSTATE.savingPref ? ' disabled' : ''}></button>
  </div>`;

  return `<section class="sys-sec" aria-labelledby="sysLimits">
    <header class="sys-head">
      <div>
        <h2 id="sysLimits">${esc(qTr('Usage & Limits by Provider'))}</h2>
        <p class="sys-sub">${esc(qTr('Remaining 5-hour and weekly headroom, reset timers, and freshness across your local agents.'))}</p>
      </div>
      <button type="button" class="btn sm" data-act="quota-refresh-all"${spinning ? ' disabled' : ''}>
        <span class="q-refresh-btn${spinning ? ' is-spinning' : ''}" style="width:14px;height:14px;pointer-events:none">${quotaRefreshSvg()}</span>
        <span>${esc(spinning ? qTr('Refreshing…') : qTr('Refresh all'))}</span>
      </button>
    </header>
    <div class="q-settings-grid">
      <div id="quotaSettingsPools">${quotaSettingsPoolCardsHTML(snap)}</div>
      <aside>
        <div class="q-prefs-card">
          <div class="q-prefs-eyebrow">
            <span>${esc(qTr('Quota Preferences'))}</span>
            <span>${esc(qTr('Local computer'))}</span>
          </div>
          ${toggle('showInPickers', 'Show 5h & weekly limits in pickers', 'Displays remaining headroom columns in Run with, Carry on with, Review with, and Orchestrator menus.', prefs.showInPickers)}
          ${toggle('autoSkipExhausted', 'Auto avoids exhausted pools', 'PenEcho Auto and the Orchestrator skip agents at 0% remaining until their reset window passes.', prefs.autoSkipExhausted)}
          ${toggle('autoSkipCredits', 'Auto avoids spending Codex credits', 'When Codex weekly subscription reaches 0%, keep extra credits for manual runs only.', prefs.autoSkipCredits)}
        </div>
      </aside>
    </div>
  </section>`;
}

if (typeof ACT === 'object' && ACT) {
  ACT['quota-refresh-all'] = () => { refreshAgentQuotas(); };
  ACT['quota-pref'] = el => {
    const key = el.dataset.pref;
    if (!key) return;
    const next = el.getAttribute('aria-checked') !== 'true';
    el.setAttribute('aria-checked', String(next));
    updateAgentQuotaPref(key, next);
  };
  ACT['quota-manual-allow'] = el => {
    const key = el.dataset.allowKey;
    if (!key) return;
    const next = el.getAttribute('aria-pressed') !== 'true';
    el.setAttribute('aria-pressed', String(next));
    updateAgentQuotaManualAllow(key, next);
  };
}
