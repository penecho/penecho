// Tokens used and saved.
function tokenPeriodData(p, period = S.tokenPeriod || 'week', now = Date.now()) {
  const d = p.tokens || {}, since = periodSince(period, now);
  let periods = tokenPeriods.get(d);
  if (!periods) tokenPeriods.set(d, periods = new Map());
  const cached = periods.get(period);
  if (cached && cached.result.since === since && now >= cached.at && now < cached.until) return cached.result;
  let until = Infinity;
  const inPeriod = at => {
    if (at > now) until = Math.min(until, at);
    return at >= since && at <= now;
  };
  const starts = (d.starts || []).filter(x=>inPeriod(x.at)), compared = starts.filter(x=>x.status === 'compared');
  const days = (d.daily || []).filter(x=>inPeriod(Date.parse(`${x.day}T00:00:00Z`)));
  const sum = key => days.some(x=>x[key] != null) ? days.reduce((n,x)=>n+(x[key] || 0),0) : null;
  const result = { since,tasks:starts.length,compared:compared.length,difference:compared.length ? compared.reduce((n,x)=>n+x.difference,0) : null,
    taskEstimate:compared.length ? compared.reduce((n,x)=>n+(x.taskEstimate ?? x.difference),0) : null,
    baseline:compared.length ? compared.reduce((n,x)=>n+(x.baseline || 0),0) : null, cost:tokenCostTotals(compared),
    inputTokens:period === 'all' ? d.inputTokens ?? null : sum('inputTokens'),outputTokens:period === 'all' ? d.outputTokens ?? null : sum('outputTokens'),
    cacheReadInputTokens:period === 'all' ? d.cacheReadInputTokens ?? null : sum('cacheReadInputTokens'),days };
  periods.set(period, { at:now, until, result });
  return result;
}
// The most bars the card draws, the newest fresh starts.
const TOKEN_BARS = 40;
// Short enough for three numbers side by side: 1.47B, 41.2M, 7.2M.
const tokenBrief = n => (n == null ? '—' : Math.abs(n) >= 1e9 ? `${+(Math.abs(n) / 1e9).toFixed(2)}B` : Math.abs(n) >= 1e6 ? `${+(Math.abs(n) / 1e6).toFixed(1)}M` : tokenShort(n));
// The saving as a full-width strip above Topics: headline savings, comparison bar + per-start bars, token totals, and Details.
// With Topics on the page their switch sets the period; with none, the strip has its own.
function tokenProjectHTML(p) {
  if (!(typeof PENECHO_SHOW_COST !== 'undefined' && PENECHO_SHOW_COST)) return '';
  const period = periodNow(), t = tokenPeriodData(p,period), k = t.cost, own = p.projectTopics === false || !(p.knowledge || []).length;
  if (!p.tokens?.measuredWorks) return '';
  const per = { today:'Today', week:'Last 7 days', all:'All time' }[period];
  const pct = k?.costPercent;
  const usdDiff = k?.resumed?.usd != null && k?.fresh?.usd != null ? k.resumed.usd - k.fresh.usd : null;
  const usdTag = usdDiff != null && Math.abs(usdDiff) >= 0.005 ? ` · ≈ ${esc(tokenMoney(Math.abs(usdDiff)))}` : '';
  const big = pct != null ? `<b>≈ ${esc(tokenPct(pct))}</b> ${pct >= 0 ? 'less cost' : 'more cost'}${usdTag}` : t.taskEstimate > 0 ? `<b>≈ ${esc(tokenShort(t.taskEstimate))}</b> tokens saved` : '<b>—</b> nothing compared yet';
  const sub = t.compared ? `${k ? `${esc(tokenFewerCount(k))} · ` : ''}${esc(plural(t.compared, 'fresh start', 'fresh starts'))}` : '';
  // PenEcho's cost as a share of resuming's; when it cost more, resuming's share of PenEcho's, and the rest is the extra.
  const fc = k?.fresh.cost, rc = k?.resumed.cost, fill = rc > 0 && fc > 0 ? 100 * Math.min(fc, rc) / Math.max(fc, rc) : null, more = k && fc > rc;
  const bar = fill == null ? '' : `<div class="tk-cmp${more ? ' is-more' : ''}" role="img" aria-label="${more ? `PenEcho cost ${esc(tokenPct(pct))} more than resuming` : `PenEcho cost ${Math.round(fill)}% of resuming`}"><span class="tk-pe" style="width:${fill.toFixed(1)}%" title="${more ? 'Resuming' : `With PenEcho: ${Math.round(fill)}% of the cost of resuming`}"></span><span class="tk-saved" title="${more ? 'More than resuming' : 'Saved, compared with resuming the conversation'}">${more ? '+' : '−'}${esc(tokenPct(pct))}</span></div>`;
  const starts = (p.tokens.starts || []).filter(x => x.at >= t.since && x.cost?.costPercent != null).sort((a, b) => a.at - b.at).slice(-TOKEN_BARS), max = Math.max(1, ...starts.map(x => Math.abs(x.cost.costPercent)));
  const spark = starts.length > 1 ? `<div class="tk-spark" aria-hidden="true">${starts.map(x => { const v = x.cost.costPercent, h = 22 * Math.abs(v) / max; return `<i class="${v < 0 ? 'is-more' : ''}" title="${esc(`${tokenPct(v)} ${v < 0 ? 'more' : 'less'} cost · fresh start · ${shortWhen(x.at)}`)}"><b style="${v >= 0 ? `bottom:34%;height:${Math.max(1.5, h).toFixed(1)}px` : `top:66%;height:${Math.max(1.5, h / 2).toFixed(1)}px`}"></b></i>`; }).join('')}</div>` : '';
  const nums = t.inputTokens == null ? '' : `<dl class="tk-nums">${tokenNewIn(t) == null ? `<div><dt>In</dt><dd>${esc(tokenBrief(t.inputTokens))}</dd></div>` : `<div><dt>New in</dt><dd>${esc(tokenBrief(tokenNewIn(t)))}</dd></div><div class="is-cache"><dt>From cache</dt><dd>${esc(tokenBrief(t.cacheReadInputTokens))}</dd></div>`}<div><dt>Out</dt><dd>${esc(tokenBrief(t.outputTokens))}</dd></div></dl>`;
  const head = own ? `<header class="tk-head"><h2>Token savings</h2>${periodHTML('Token savings period')}</header>` : `<div class="tk-eyebrow"><span>Token savings</span><em>${per}</em></div>`;
  const vis = bar || spark ? `<div class="tk-vis">${bar}${spark}</div>` : '';
  return `<section class="hm-card token-project is-strip" aria-label="Project token savings, ${per}">${head}
    <div class="tk-lead"><div class="tk-big${pct < 0 ? ' is-more' : ''}">${big}</div>${sub ? `<p class="tk-sub">${sub}</p>` : ''}</div>
    ${vis}${nums}
    <button type="button" class="tk-details" data-act="token-proof">Details</button>
  </section>`;
}
ACT['token-period'] = el => {
  S.tokenPeriod = el.dataset.period;
  const host = el.closest('#hmWeek, #hmTokens')?.id;
  refreshDesk();
  $(`${host ? `#${host} ` : ''}[data-act="token-period"][data-period="${S.tokenPeriod}"]`)?.focus();
};
// ---- Token savings evidence, drawn (PE-927) ----
// Dollars when the model's price is saved (Agent record & prices); otherwise the cost in that model's own new-input tokens.
const tokenMoney = n => `$${n >= 100 ? Math.round(n) : n >= 0.01 ? n.toFixed(2) : n.toFixed(3)}`;
const tokenAmount = (side, k) => side.usd != null ? tokenMoney(side.usd) : `${tokenBrief(side.cost)}${k ? ' new-input tokens' : ''}`;
// What each side cost and what it is made of: one bar each on the same scale. The earlier conversation, sent again with every
// request, is the part a fresh start does not pay.
const TOKEN_PARTS = [['s-earlier', 'Sent again with every request'], ['s-own', 'This Run’s own context'], ['s-out', 'Output']];
function tokenCostBarsHTML(k, c) {
  const parts = k?.parts;
  if (!parts || parts.fresh.length !== 3 || !(k.resumed.cost > 0) || !(k.fresh.cost > 0)) return '';
  const unit = k.prices?.usd || 0, amount = v => unit ? tokenMoney(v * unit) : tokenBrief(v), whole = Math.max(k.resumed.cost, k.fresh.cost);
  const seg = (i, v, total, what) => v > 0 ? `<i class="tkc-seg ${TOKEN_PARTS[i][0]}" style="flex:${v} 1 0" tabindex="0" data-tip="${esc(what || TOKEN_PARTS[i][1])}" data-value="${esc(`${amount(v)} · ${Math.round(100 * v / total)}%`)}"></i>` : '';
  const row = (name, side, list, carried, about) => `<div class="tkc-row"><span class="tkc-name">${name}</span><div class="tkc-track"><div class="tkc-bar" style="width:${(100 * side.cost / whole).toFixed(2)}%">${seg(0, list[0], side.cost, carried)}${seg(1, list[1], side.cost)}${seg(2, list[2], side.cost)}</div></div><b class="tkc-val">${about ? '≈ ' : ''}${esc(tokenAmount(side))}</b></div>`;
  return `<figure class="tkc"><figcaption>What that costs${unit ? '' : ', in new-input tokens'}</figcaption>
    <div class="tkc-bars" role="img" aria-label="${esc(`Resuming: about ${tokenAmount(k.resumed)}, of which ${amount(parts.resumed[0])} is the earlier conversation sent again with every request. Fresh start: ${tokenAmount(k.fresh)}, of which ${amount(parts.fresh[0])} is the fresh start sent again.`)}">
      ${row('Resuming', k.resumed, parts.resumed, `The earlier conversation${c?.baseline?.input ? ` (${tokenShort(c.baseline.input)} tokens)` : ''}, sent again with every request`, true)}
      ${row('Fresh start', k.fresh, parts.fresh, `The fresh start${c?.first?.input ? ` (${tokenShort(c.first.input)} tokens)` : ''}, sent again with every request`, false)}
    </div>
    <ul class="tkc-legend">${TOKEN_PARTS.map(([cls, name]) => `<li><i class="${cls}"></i>${esc(name)}</li>`).join('')}</ul></figure>`;
}
// The tokens each request sent: what the fresh start really sent, and what resuming would have (the earlier conversation in place of
// the fresh start). Drawn from the Work's own saved record when its evidence is opened; nothing is asked of any model.
const tokenNiceMax = v => { const p = 10 ** Math.floor(Math.log10(Math.max(1, v))), n = v / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p; };
function tokenRequestsHTML(fresh, resumed, earlier) {
  const n = fresh.length;
  if (n < 2) return '';
  const W = 640, H = 196, L = 46, R = 132, T = 14, B = 26, pw = W - L - R, ph = H - T - B, max = tokenNiceMax(Math.max(...resumed, ...fresh));
  const x = i => L + pw * i / (n - 1), y = v => T + ph * (1 - v / max), pts = list => list.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const grid = [0, max / 2, max].map(v => `<line class="tkc-grid" x1="${L}" x2="${L + pw}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/><text class="tkc-tick" x="${L - 8}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${esc(tokenBrief(v))}</text>`).join('');
  // The two ends are labelled where they finish; when they finish close together the labels are moved apart, each still beside its own dot.
  let ya = y(resumed[n - 1]), yb = y(fresh[n - 1]);
  if (Math.abs(ya - yb) < 34) { const mid = (ya + yb) / 2, up = ya <= yb; ya = mid + (up ? -17 : 17); yb = mid + (up ? 17 : -17); }
  const end = (list, cls, yy, value, name) => `<circle class="tkc-dot ${cls}" cx="${x(n - 1).toFixed(1)}" cy="${y(list[n - 1]).toFixed(1)}" r="4"/><text class="tkc-end" x="${(x(n - 1) + 12).toFixed(1)}" y="${(yy - 2).toFixed(1)}"><tspan class="v">${esc(value)}</tspan><tspan class="n" x="${(x(n - 1) + 12).toFixed(1)}" dy="14">${name}</tspan></text>`;
  return `<figure class="tkc"><figcaption>Tokens sent with each request</figcaption>
    <ul class="tkc-legend is-lines"><li><i class="s-earlier"></i>Resuming the ${esc(tokenShort(earlier))} conversation</li><li><i class="s-own"></i>Fresh start</li></ul>
    <div class="tkc-plot" data-fresh="${esc(fresh.join(','))}" data-resumed="${esc(resumed.join(','))}" data-l="${L / W}" data-w="${pw / W}">
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`Over ${n} requests the fresh start sent ${tokenBrief(fresh[0])} to ${tokenBrief(fresh[n - 1])} tokens each time; resuming would have sent about ${tokenBrief(resumed[0])} to ${tokenBrief(resumed[n - 1])}.`)}">
        ${grid}<text class="tkc-tick" x="${L}" y="${H - 6}">Request 1</text><text class="tkc-tick" x="${L + pw}" y="${H - 6}" text-anchor="end">${n}</text>
        <polygon class="tkc-wash s-own" points="${L},${y(0)} ${pts(fresh)} ${L + pw},${y(0)}"/>
        <polyline class="tkc-line s-earlier" points="${pts(resumed)}"/><polyline class="tkc-line s-own" points="${pts(fresh)}"/>
        <line class="tkc-cross" y1="${T}" y2="${T + ph}" hidden/><circle class="tkc-dot s-earlier tkc-at" r="4" hidden/><circle class="tkc-dot s-own tkc-at" r="4" hidden/>
        ${end(resumed, 's-earlier', ya, `≈ ${tokenBrief(resumed[n - 1])}`, 'resuming')}${end(fresh, 's-own', yb, tokenBrief(fresh[n - 1]), 'fresh start')}
      </svg></div></figure>`;
}
// A Work's requests from its saved evidence: what each sent, and what resuming would have sent in its place.
function tokenRequestsOf(evidence, c) {
  const fresh = (evidence?.attempts || []).flatMap(a => a.requests || []).map(r => r.inputTokens).filter(Number.isFinite), earlier = c?.baseline?.input, first = fresh[0];
  if (fresh.length < 2 || !Number.isFinite(earlier)) return null;
  return { fresh, resumed:fresh.map(v => Math.max(earlier, earlier + v - first)), earlier };
}
function tokenProofWorkHTML({s,l}, p, open) {
  const t=s.tokens, c=t?.startup, b=c?.baseline, f=c?.first, k=c?.status === 'compared' ? c.cost : null;
  const head = k?.costPercent != null ? `${tokenSavedPct(k)} · ${tokenFewer(k)} than resuming` : c?.status === 'compared' ? (c.difference > 0 ? tokenSaved(c.taskEstimate ?? c.difference) : `${tokenShort(c.difference)} more at the start`) : c?.status === 'continuation' ? 'Continued the same conversation' : c?.status === 'recovered' ? 'Started a new conversation: the earlier one could not be resumed' : c?.status === 'review' ? 'An Orchestrator review: not compared with resuming' : c?.status === 'earlier' ? 'Ran before PenEcho chose the context for each task' : c?.status === 'app' || c?.status === 'running' ? c.reason : 'No earlier conversation to compare with';
  const rereads = k ? (k.rereads === 'matched' ? 'matched with what the earlier conversation read' : k.rereads === 'every read counted' ? 'the earlier conversation’s reads were not recorded, so every read counts' : 'not recorded for this Run') : '';
  const pricesUsed = k ? `${k.prices.source === 'saved' ? `${k.prices.model || k.prices.name}, as saved in Agent record & prices` : `typical ${k.prices.name} prices`}: cache hit ${+k.prices.read.toFixed(3)}×, cache write ${+k.prices.write.toFixed(2)}×, output ${+k.prices.output.toFixed(2)}× new input` : '';
  const costRows = k ? `<div><dt>Tokens in: fresh / resumed</dt><dd>${esc(tokenNumber(k.fresh.tokensIn))} / ≈ ${esc(tokenNumber(k.resumed.tokensIn))} (${esc(tokenFewer(k))})</dd></div><div><dt>Cost${k.fresh.usd != null ? '' : ' in new-input tokens'}: fresh / resumed</dt><dd>${esc(k.fresh.usd != null ? tokenMoney(k.fresh.usd) : tokenNumber(k.fresh.cost))} / ≈ ${esc(k.resumed.usd != null ? tokenMoney(k.resumed.usd) : tokenNumber(k.resumed.cost))} (${esc(tokenSavedPct(k))})</dd></div><div><dt>Cache when it would have resumed</dt><dd>${esc(tokenCacheWords(k))}</dd></div>${k.otherCache?.costPercent != null ? `<div><dt>Had the cache ${k.otherCache.cache === 'expired' ? 'expired' : 'been warm'}</dt><dd>${esc(tokenSavedPct(k.otherCache))}</dd></div>` : ''}<div><dt>Read again by the fresh start</dt><dd>${esc(tokenNumber(k.rereadTokens))} tokens, ${esc(rereads)}${k.skippedRequests ? `; ${k.skippedRequests} request${k.skippedRequests === 1 ? '' : 's'} that only re-read left out` : ''}</dd></div><div><dt>Prices used</dt><dd>${esc(pricesUsed)}</dd></div>` : '';
  const evidence = t && s.tokenEvidencePath ? apiUrl(`${pathFor(p.id)}/file?path=${encodeURIComponent(s.tokenEvidencePath)}`) : '';
  // The saving first, then how it comes about, in pictures; the figures behind them stay one click away.
  const hero = k?.costPercent != null ? `<div class="tkp-hero${k.costPercent > 0 ? '' : ' is-more'}"><b>${esc(tokenSavedPct(k))}</b>${k.fresh.usd != null ? `<span>${esc(tokenMoney(k.fresh.usd))} instead of ≈ ${esc(tokenMoney(k.resumed.usd))}</span>` : ''}<span>${esc(tokenFewerCount(k))}</span></div>` : `<strong>${esc(head)}</strong>`;
  const how = k && b ? `<p class="tkp-how">A conversation is sent again, whole, with every request. Resuming would have carried the earlier ${esc(tokenShort(b.input))} tokens through all ${esc(tokenNumber(c.requests))} requests of this Run; the fresh start began with ${esc(tokenShort(f?.input))}.</p>` : '';
  const requests = k && evidence ? `<div class="tkp-requests" data-evidence="${esc(evidence)}" data-earlier="${esc(b.input)}"${open ? ' data-open' : ''}>${open ? '' : '<button type="button" class="link" data-act="token-requests">Show each request</button>'}</div>` : '';
  const unsure = k?.cache === 'model' ? `<p class="tkp-note">The earlier conversation ran on ${esc((b?.models || [b?.model]).join(', '))} and this Run on ${esc(f?.model)}. A model cannot use another’s cache, so resuming would have written the whole conversation to it again.</p>` : k?.cache === 'unknown' ? `<p class="tkp-note">Whether the earlier conversation was still in its agent’s cache after ${k.idleMinutes == null ? 'the pause' : esc(tokenIdle(k.idleMinutes))} is not known, so it is counted as if it were: the smaller saving.${k.otherCache?.costPercent != null ? ` Had it expired: ${esc(tokenSavedPct(k.otherCache))}.` : ''}</p>` : '';
  const numbers = `<dl>${c?.status === 'compared' ? `<div><dt>Conversation it would have resumed (last request)</dt><dd>${esc(tokenNumber(b?.input))}</dd></div><div><dt>Fresh start (first request)</dt><dd>${esc(tokenNumber(f?.input))}</dd></div>${costRows || `<div><dt>Saved at the start</dt><dd>${esc(tokenNumber(c.difference))}${c.percent ? ` (${c.percent}%)` : ''}</dd></div>`}<div><dt>Requests in this task</dt><dd>${esc(tokenNumber(c.requests))}</dd></div>` : ''}${tokenNewIn(t) != null ? `<div><dt>New in / out</dt><dd>${esc(tokenNumber(tokenNewIn(t)))} / ${esc(tokenNumber(t.outputTokens))}</dd></div><div><dt>Tokens in, whole context</dt><dd>${esc(tokenNumber(t.inputTokens))}</dd></div>` : `<div><dt>Tokens in / out</dt><dd>${esc(tokenNumber(t?.inputTokens))} / ${esc(tokenNumber(t?.outputTokens))}</dd></div>`}<div><dt>Of which cache reads / writes</dt><dd>${esc(tokenNumber(t?.cacheReadInputTokens))} / ${esc(tokenNumber(t?.cacheWriteInputTokens))}</dd></div>${tokenCachePct(t) ? `<div><dt>Cache hit rate</dt><dd>${esc(tokenCachePct(t))}</dd></div>` : ''}</dl>
    ${t ? `<p class="token-source">${t.backfilled ? 'Read back from PenEcho’s run log' : 'Recorded as the agent ran'} · ${t.requests ?? 0} requests · ${esc(t.coverage)}<br>Model: ${esc(f?.model || b?.model || t.lastRequest?.model || 'not reported')}${b?.requestId ? `<br>Resumed conversation’s last request: ${esc(b.requestId)}` : ''}${f?.requestId ? `<br>First request: ${esc(f.requestId)}` : ''}</p>` : ''}`;
  const runName = raw => (typeof displayStepLabel === 'function' ? displayStepLabel(raw) : String(raw || '').replace(/^Work(?=$|\s+\d+$)/, 'Run'));
  return `<section class="token-proof-work"><h3>${esc(l.title)} · ${esc(s.isOrchReview ? `Review of ${runName(s.workLabel || 'Work')}` : runName(s.label) || s.id)}</h3>${hero}${t?.decision?.why ? `<p class="tkp-why">Why ${t.decision.mode === 'new' ? 'a fresh start' : c?.status === 'recovered' ? 'it was to continue' : 'it continued'}: ${esc(t.decision.why)}.</p>` : ''}
    ${how}${requests}${k ? tokenCostBarsHTML(k, c) : ''}${unsure}
    ${k ? `<details class="tkp-more"><summary>The figures</summary>${numbers}</details>` : numbers}
    <div class="token-proof-acts"><button type="button" class="link" data-act="token-open-work" data-line="${esc(l.id)}" data-step="${esc(s.id)}">Open Run</button>${evidence ? `<a class="link" href="${esc(evidence)}" download>Usage evidence (JSON)</a>` : ''}${t?.manifest ? `<a class="link" href="${esc(apiUrl(`${pathFor(p.id)}/file?path=${encodeURIComponent(t.manifest)}`))}" download>Context sources (JSON)</a>` : ''}</div></section>`;
}
// How many Works the evidence dialog draws at once; more load as you scroll, newest first.
const TOKEN_PROOF_BATCH = 10;
const tokenProofMs = v => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v ? Date.parse(v) || 0 : 0);
const tokenProofStart = ({ s }) => tokenProofMs(s?.tokens?.startup?.first?.at) || tokenProofMs(s?.tokens?.createdAt) || tokenProofMs(s?.startedAt) || 0;
const tokenProofAt = ({ s, l }) => Math.max(tokenProofMs(s?.tokens?.lastRequest?.at), tokenProofMs(s?.endedAt)) || tokenProofStart({ s }) || tokenProofMs(l?.lastActivityAt) || tokenProofMs(l?.updatedAt) || tokenProofMs(l?.createdAt) || 0;
function tokenProofSort(rows) {
  return rows
    .map((row, index) => ({ row, at:tokenProofAt(row), start:tokenProofStart(row), index }))
    .sort((a, b) => (b.at - a.at) || (b.start - a.start) || (b.index - a.index))
    .map(x => x.row);
}
function tokenProofMoreHTML(shown, total) {
  if (shown >= total) return '';
  return `<div class="token-proof-more" data-token-proof-more><span class="token-proof-count">Showing ${esc(tokenNumber(shown))} of ${esc(tokenNumber(total))}</span><button type="button" class="link" data-act="token-proof-more">Load more</button></div>`;
}
function tokenProofBody(rows, p, { limit = TOKEN_PROOF_BATCH, sorted = false } = {}) {
  const ordered = sorted ? rows : tokenProofSort(rows);
  // With a few Works their requests are drawn at once; in a long list each is drawn when asked for.
  const open = ordered.length <= 3;
  const shown = limit > 0 ? ordered.slice(0, limit) : ordered;
  const list = shown.length ? `<div class="token-proof-list">${shown.map(row => tokenProofWorkHTML(row, p, open)).join('')}</div>${tokenProofMoreHTML(shown.length, ordered.length)}` : '<p>No measured Run in this period yet.</p>';
  return `${list}
    <details class="tkp-more tkp-method"><summary>How this is worked out</summary>
    <p>PenEcho continues the last conversation while it is still in its agent’s cache and under that agent’s size limit (Claude Code 80k tokens, Codex 120k, the others 60k), where continuing costs less. An answer to the agent’s question continues at any size while the cache holds. Otherwise, and always after another agent’s Run, it starts the new request fresh, with only the parts of the Task it needs. You never have to choose.</p>
    <p><strong>Each fresh start is compared with resuming the conversation its agent would otherwise have continued, for the same work.</strong></p>
    <ul><li><strong>Fresh:</strong> what the agent reported for this Run.</li>
      <li><strong>Resumed:</strong> every request of this Run carrying the earlier conversation instead of the fresh start. Files and searches this Run read again, that the earlier conversation had already read, are taken out, so the fresh start pays for its own catching up; of a command that showed several things, the share read before. The earlier conversation is taken whole, as it was at its last request.</li>
      <li><strong>Cache:</strong> within the agent’s cache time (Claude Code and Codex 1 hour, as measured on their past resumes; the others taken as 1 hour) the earlier conversation is a cache hit. Claude Code’s cache is known to end after its hour. Codex’s is taken as gone after 3 hours: 18 of 22 past resumes found nothing by then. When the others’ end is not published. Between its hour and then (a day for the others), the saving is counted as if the cache were still warm, which is the smaller figure; the other is given beside it. Each model has its own cache, so after a change of model nothing of the earlier conversation is in it. The pause counts from the earlier conversation’s last request, not from your last message on the Task.</li>
      <li><strong>Cost:</strong> each kind of token weighed by its price: the one saved for the model in Agent record &amp; prices, shown in dollars, or typical list prices when none is saved, shown in that model’s new-input tokens. Each Run names the prices used.</li></ul>
    <p><strong>New in</strong> is input the model had not cached, as Codex and Claude Code show it. <strong>From cache</strong> is the earlier context each request sends again, read from the cache at a fraction of the price. Together they are <strong>tokens in</strong>: every request’s whole context.</p>
    <p>PenEcho works this out from the saved records on this computer. No AI is called to make it.</p></details>`;
}
// One tooltip for the evidence's pictures: a bar's part under the pointer or the keyboard, or the request nearest the pointer.
function tokenProofHover(dialog) {
  const tip = document.createElement('div'); tip.className = 'tkc-tip'; tip.hidden = true; dialog.append(tip);
  const rectOf = el => typeof pageRect === 'function' ? pageRect(el) : el.getBoundingClientRect();
  const pointOf = (x, y) => typeof pagePoint === 'function' ? pagePoint(x, y) : { x, y };
  const show = (lines, cx, cy) => {
    tip.replaceChildren(...lines.map(([value, label, cls]) => { const row = document.createElement('div'); if (cls) { const key = document.createElement('i'); key.className = cls; row.append(key); } const b = document.createElement('b'); b.textContent = value; const span = document.createElement('span'); span.textContent = label; row.append(b, span); return row; }));
    tip.hidden = false;
    const box = rectOf(dialog), w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = `${Math.max(8, Math.min(box.width - w - 8, cx - box.left + 12))}px`; tip.style.top = `${Math.max(8, cy - box.top - h - 10)}px`;
  };
  const hide = plot => { tip.hidden = true; for (const el of (plot || dialog).querySelectorAll('.tkc-cross, .tkc-at')) el.setAttribute('hidden', ''); };
  const part = el => { const r = rectOf(el); show([[el.dataset.value, el.dataset.tip, el.className.replace('tkc-seg ', '')]], r.left + r.width / 2, r.top); };
  dialog.addEventListener('pointermove', e => {
    const seg = e.target.closest?.('.tkc-seg'), plot = e.target.closest?.('.tkc-plot'), pt = pointOf(e.clientX, e.clientY);
    if (seg) { hide(); show([[seg.dataset.value, seg.dataset.tip, seg.className.replace('tkc-seg ', '')]], pt.x, pt.y); return; }
    if (!plot) { hide(); return; }
    const fresh = plot.dataset.fresh.split(',').map(Number), resumed = plot.dataset.resumed.split(',').map(Number), n = fresh.length, svg = plot.querySelector('svg'), r = rectOf(svg);
    const i = Math.max(0, Math.min(n - 1, Math.round((n - 1) * ((pt.x - r.left) / r.width - Number(plot.dataset.l)) / Number(plot.dataset.w))));
    const [vw, vh] = svg.getAttribute('viewBox').split(' ').slice(2).map(Number), L = Number(plot.dataset.l) * vw, pw = Number(plot.dataset.w) * vw, max = tokenNiceMax(Math.max(...resumed, ...fresh)), x = L + pw * i / (n - 1), y = v => 14 + (vh - 40) * (1 - v / max);
    const cross = plot.querySelector('.tkc-cross'), [a, b] = plot.querySelectorAll('.tkc-at');
    cross.setAttribute('x1', x); cross.setAttribute('x2', x); cross.removeAttribute('hidden');
    a.setAttribute('cx', x); a.setAttribute('cy', y(resumed[i])); a.removeAttribute('hidden'); b.setAttribute('cx', x); b.setAttribute('cy', y(fresh[i])); b.removeAttribute('hidden');
    show([[`Request ${i + 1}`, ''], [`≈ ${tokenNumber(resumed[i])}`, 'resuming', 's-earlier'], [tokenNumber(fresh[i]), 'fresh start', 's-own']], pt.x, r.top + r.height * y(resumed[i]) / vh);
  });
  dialog.addEventListener('pointerleave', () => hide());
  dialog.addEventListener('focusin', e => { if (e.target.matches?.('.tkc-seg')) part(e.target); });
  dialog.addEventListener('focusout', e => { if (e.target.matches?.('.tkc-seg')) hide(); });
}
// A Work's requests are drawn from its own saved evidence file, read when the picture is wanted.
async function tokenRequestsDraw(host) {
  if (!host || host.dataset.drawn) return;
  host.dataset.drawn = '1';
  try {
    const evidence = await (await fetch(host.dataset.evidence)).json(), d = tokenRequestsOf(evidence, { baseline:{ input:Number(host.dataset.earlier) } });
    host.innerHTML = d ? tokenRequestsHTML(d.fresh, d.resumed, d.earlier) : '';
  } catch { host.innerHTML = ''; }
}
const tokenProofLoaders = new WeakMap();
function tokenProofLazy(dialog, rows, p, batch = TOKEN_PROOF_BATCH) {
  const body = dialog.querySelector('.token-proof-body'), list = body?.querySelector('.token-proof-list');
  if (!body || !list || rows.length <= batch) return () => 0;
  let shown = list.querySelectorAll('.token-proof-work').length, observer = null, raf = 0;
  const moreEl = () => body.querySelector('[data-token-proof-more]');
  const stop = () => {
    if (observer) { observer.disconnect(); observer = null; }
    if (raf && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(raf); raf = 0; }
    body.removeEventListener('scroll', onScroll);
    tokenProofLoaders.delete(dialog);
  };
  const load = ({ fromClick = false } = {}) => {
    if (shown >= rows.length) { stop(); return 0; }
    const next = rows.slice(shown, shown + batch);
    if (!next.length) { stop(); return 0; }
    const prevCount = list.children.length;
    list.insertAdjacentHTML('beforeend', next.map(row => tokenProofWorkHTML(row, p, false)).join(''));
    shown += next.length;
    const footer = moreEl();
    if (shown >= rows.length) {
      const focused = fromClick && footer?.contains(document.activeElement);
      footer?.remove();
      if (focused) {
        const added = list.children[prevCount];
        if (added) { added.tabIndex = -1; added.focus?.({ preventScroll:true }); }
      }
      stop();
    } else if (footer) {
      const count = footer.querySelector('.token-proof-count');
      if (count) count.textContent = `Showing ${tokenNumber(shown)} of ${tokenNumber(rows.length)}`;
      if (observer) { observer.unobserve(footer); observer.observe(footer); }
    }
    return next.length;
  };
  const nearBottom = () => {
    if (shown >= rows.length) return false;
    const footer = moreEl();
    if (!footer) return false;
    if (body.scrollHeight > body.clientHeight && body.scrollTop + body.clientHeight >= body.scrollHeight - 280) return true;
    const br = body.getBoundingClientRect?.(), fr = footer.getBoundingClientRect?.();
    return Boolean(br && fr && br.height > 0 && fr.top <= br.bottom + 240);
  };
  const onScroll = () => {
    if (shown >= rows.length) { stop(); return; }
    if (nearBottom()) load();
  };
  tokenProofLoaders.set(dialog, load);
  body.addEventListener('scroll', onScroll, { passive:true });
  const footer = moreEl();
  if (footer && typeof IntersectionObserver === 'function') {
    observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) load();
    }, { root:body, rootMargin:'240px 0px' });
    observer.observe(footer);
  }
  if (typeof requestAnimationFrame === 'function') raf = requestAnimationFrame(() => { raf = 0; if (nearBottom()) load(); });
  dialog.addEventListener('close', stop, { once:true });
  return load;
}
ACT['token-requests'] = el => tokenRequestsDraw(el.closest('.tkp-requests'));
ACT['token-proof-more'] = el => { const dialog = el.closest('dialog'); if (dialog) tokenProofLoaders.get(dialog)?.({ fromClick:true }); };
// Each Work's own record is read when the evidence for all of them is.
ACT['token-proof'] = el => {
  const p = project(), needs = { parts:['tokens'] };
  if (el.dataset.line || !lacks(p, needs)) return tokenProof(el);
  readNeeds(p, needs).then(() => { if (project()?.id === p.id) tokenProof(el); }, error => toast(error.message));
};
function tokenProof(el) {
  const p = project(), line = el.dataset.line, step = el.dataset.step;
  let rows;
  if (line) {
    const l = allLines(p).find(x => x.id === line);
    rows = l ? l.stations.filter(s => (isWork(s) && !s.unsent || s.isOrchReview && s.tokens) && (!step || s.id === step)).map(s => ({ s, l })) : [];
  } else {
    const period = S.tokenPeriod || 'week', d = tokenPeriodData(p, period);
    const byLine = new Map(allLines(p).map(l => [l.id, l]));
    rows = (p.tokens?.records || []).filter(r => (r.startup?.first?.at || r.createdAt || r.lastRequest?.at || 0) >= d.since).map(r => {
      const [, oldSlug, oldId] = String(r.workId || '').split('/'), slug = r.lineId || oldSlug, id = r.stepId || oldId;
      const l = byLine.get(slug) || { id:slug, title:slug }, st = l.stations?.find(x => x.id === id);
      return { l, s:{ id, label:r.label || st?.label || id, ...(st?.startedAt ? { startedAt:st.startedAt } : {}), ...(st?.endedAt ? { endedAt:st.endedAt } : {}), tokens:r, tokenEvidencePath:r.evidencePath || `works/${slug}/${id}.tokens.json` } };
    });
  }
  rows = tokenProofSort(rows);
  const dialog = document.createElement('dialog'); dialog.className = 'token-proof-dialog';
  dialog.innerHTML = `<header><h2>Token savings evidence</h2><button type="button" class="icon-btn" data-act="token-close" aria-label="Close token evidence">${ic('x',18)}</button></header><div class="token-proof-body">${tokenProofBody(rows, p, { sorted:true })}</div>`;
  document.body.append(dialog); dialog.addEventListener('close',()=>dialog.remove(),{once:true}); dialog.showModal();
  tokenProofHover(dialog);
  tokenProofLazy(dialog, rows, p);
  for (const host of dialog.querySelectorAll('.tkp-requests[data-open]')) tokenRequestsDraw(host);
}
ACT['token-close'] = el => el.closest('dialog')?.close();
ACT['token-open-work'] = el => { el.closest('dialog')?.close(); go({view:'line',line:el.dataset.line,step:el.dataset.step}); };

// ---------- 1.5.2 Home Autopilot Overview: Ready for you, Running on Autopilot, Auto-formed Lines & Recent tasks Why/Move ----------
const AP_HOME = { byProj:new Map(), openClusters:new Set(), pop:null, popAnchor:null };
