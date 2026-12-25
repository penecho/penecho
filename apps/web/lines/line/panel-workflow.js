// The panel of a workflow step: findings, helpers and sub-Lines.
function parseFindingMdLinks(raw) {
  const s = String(raw || '');
  if (!s.includes('](')) return { unwrapped:s, hrefs:[] };
  const n = s.length;
  // Match balanced '(' -> ')' per line in O(n) to avoid regex catastrophic backtracking.
  const closeParenOf = new Map();
  const stack = [];
  for (let k = 0; k < n; k++) {
    const ch = s[k];
    if (ch === '\n') stack.length = 0;
    else if (ch === '(') stack.push(k);
    else if (ch === ')' && stack.length) closeParenOf.set(stack.pop(), k);
  }
  let tailStart = n;
  while (tailStart > 0 && !/[\s)]/.test(s[tailStart - 1])) tailStart--;

  let out = '';
  const hrefs = [];
  let i = 0;
  while (i < n) {
    const isImg = s[i] === '!' && s[i + 1] === '[';
    if (!isImg && s[i] !== '[') {
      const nextBang = s.indexOf('![', i + 1);
      const nextBr = s.indexOf('[', i + 1);
      let next = n;
      if (nextBang !== -1 && nextBang < next) next = nextBang;
      if (nextBr !== -1 && nextBr < next) next = nextBr;
      out += s.slice(i, next);
      i = next;
      continue;
    }
    const bracketStart = isImg ? i + 1 : i;
    const closeBracket = s.indexOf(']', bracketStart + 1);
    const nl = s.indexOf('\n', bracketStart + 1);
    if (closeBracket === -1 || (nl !== -1 && nl < closeBracket)) {
      const stop = nl !== -1 ? nl + 1 : n;
      out += s.slice(i, stop);
      i = stop;
      continue;
    }
    if (s[closeBracket + 1] !== '(') {
      out += s.slice(i, closeBracket + 1);
      i = closeBracket + 1;
      continue;
    }
    const label = s.slice(bracketStart + 1, closeBracket);
    if (!isImg && !label.length) {
      out += s.slice(i, closeBracket + 1);
      i = closeBracket + 1;
      continue;
    }
    const openParen = closeBracket + 1;
    const closeParen = closeParenOf.get(openParen);
    if (closeParen !== undefined && closeParen > openParen + 1) {
      if (!isImg) hrefs.push(s.slice(openParen + 1, closeParen));
      out += label;
      i = closeParen + 1;
      continue;
    }
    if (!isImg && openParen + 1 >= tailStart && /^(?:file:\/\/|https?:\/\/)/i.test(s.slice(openParen + 1, openParen + 10))) {
      out += label;
      break;
    }
    out += s.slice(i, openParen + 1);
    i = openParen + 1;
  }
  return { unwrapped:out, hrefs };
}
function unwrapFindingMdLinks(raw) {
  return parseFindingMdLinks(raw).unwrapped;
}
function parseFindingLinkWhere(rawHref) {
  let href = String(rawHref || '').trim().replace(/^file:\/\//i, '');
  if (/^\/[A-Za-z]:/.test(href)) href = href.slice(1);
  const hashM = /#L(\d+)(?:-L?(\d+))?/i.exec(href);
  const base = href.split(/[?#]/)[0];
  let cleanBase = base;
  try { cleanBase = decodeURI(base); } catch { /* keep as written */ }
  const linePart = hashM ? `:${hashM[1]}${hashM[2] ? `-${hashM[2]}` : ''}` : '';
  return cleanBase ? `${cleanBase}${linePart}` : '';
}
function extractWhereFromFindingText(raw, parsed = null) {
  const s = String(raw || '');
  const bt = /`([^`\n]{2,140}\.[a-z0-9]{1,8}(?::\d+(?:-\d+)?)?)`/i.exec(s);
  if (bt) return bt[1].trim();
  const links = parsed && typeof parsed === 'object' ? parsed : parseFindingMdLinks(s);
  for (const href of links.hrefs) {
    if (/^file:\/\/\/?[^\s]+$/i.test(href)) {
      const where = parseFindingLinkWhere(href);
      if (where) return where;
    }
  }
  for (const href of links.hrefs) {
    if (/^(?![a-z]+:\/\/|mailto:|#)[^\s]+\.[a-z0-9]{1,8}(?::\d+(?:-\d+)?)?(?:[?#][^\s]*)?$/i.test(href)) {
      const where = parseFindingLinkWhere(href);
      if (where) return where;
    }
  }
  const bare = /\b((?:[\w.-]+\/)*[\w.-]+\.(?:[cm]?[jt]sx?|css|html|json|md|py|rb|go|rs|swift|kt|java|sql|sh|ya?ml|toml|svg|png)(?::\d+(?:-\d+)?)?)\b/i.exec(links.unwrapped);
  return bare ? bare[1].trim() : '';
}
function cleanFindingDisplay(f) {
  const rawText = String(f?.text || '');
  const rawDetail = String(f?.detail || '');
  const rawWhere = String(f?.where || '').trim();
  const where = rawWhere || extractWhereFromFindingText(rawText) || extractWhereFromFindingText(rawDetail);
  let work = unwrapFindingMdLinks(rawText).replace(/`/g, '').replace(/\s+/g, ' ').trim();
  work = work.replace(/\*\*\s*\*\*/g, '').replace(/^\*\*\s+/, '**').trim();
  let headline = '';
  let inlineDetail = '';
  const boldM = /^(?:((?:[\w.-]+\/)*[\w.-]+\.[a-z0-9]{1,8}(?::\d+(?:-\d+)?)?)\s+)?\*\*([^*]{3,160}?)\*\*(.*)$/i.exec(work);
  if (boldM) {
    const wherePrefix = boldM[1] ? `${boldM[1]} ` : '';
    let lead = `${wherePrefix}${boldM[2].replace(/\s+/g, ' ').trim()}`.replace(/[:—–\-]+$/, '').trim();
    let afterRaw = boldM[3] || '';
    if (/^\s*\.(?:\s|$)/.test(afterRaw) && !/[.!?。！？]$/.test(lead)) {
      lead = `${lead}.`;
      afterRaw = afterRaw.replace(/^\s*\./, '');
    }
    const after = afterRaw.replace(/^[\s:：—–\-]+/, '').trim();
    if (after) {
      headline = lead;
      inlineDetail = after.replace(/\*\*/g, '').trim();
    } else {
      work = lead;
    }
  }
  if (!headline) {
    const plain = work.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
    const sentRe = /([.!?]['"”’)\]]*|[。！？])(?=\s+\S)/g;
    let splitAt = -1;
    let m;
    while ((m = sentRe.exec(plain)) !== null) {
      const end = m.index + m[0].length;
      const head = plain.slice(0, end).trim();
      if (end < 6) continue;
      if (/^\d+\.$/.test(head)) continue;
      if (/\b(?:e\.g|i\.e|vs|etc|Dr|Mr|Mrs|Ms|Prof|Jr|Sr|St|No|Fig|Ref|approx|cf|viz)\.$/i.test(head)) continue;
      splitAt = end;
      break;
    }
    if (splitAt > 0) {
      headline = plain.slice(0, splitAt).trim();
      inlineDetail = plain.slice(splitAt).trim();
    } else {
      headline = plain;
    }
  }
  const cleanExtra = unwrapFindingMdLinks(rawDetail).replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim();
  let detail = '';
  if (inlineDetail && cleanExtra) {
    detail = cleanExtra.toLowerCase().startsWith(inlineDetail.toLowerCase())
      ? cleanExtra
      : inlineDetail.toLowerCase().startsWith(cleanExtra.toLowerCase())
        ? inlineDetail
        : `${inlineDetail} ${cleanExtra}`;
  } else {
    detail = inlineDetail || cleanExtra;
  }
  // The row says what is wrong; the file it is in is under Where.
  const file = /^((?:[\w@.-]+\/)*[\w@.-]+\.[a-z][a-z0-9]{0,7}(?::\d+(?:-\d+)?)?)\s*(?:[:：]|\s[—–-])\s*(?=\S{2})/i.exec(headline);
  if (file) headline = headline.slice(file[0].length).replace(/^[a-z](?=[a-z]*\s)/, c => c.toUpperCase());
  return { headline:headline.replace(/[,;:，；：]+$/, ''), detail, where:where || file?.[1] || '' };
}
function wfOwnedSubLinesOf(p, l, st, s) {
  if (!l || typeof subLinesOf !== 'function') return [];
  const all = subLinesOf(p, l).filter(x => x && !x.archived && !x.closed);
  if (!all.length) return [];
  if (st) {
    return all.filter(x => LINE_STATUS.workflowOwnsPart(st, x, () => x.stations?.find(LINE_STATUS.isWork)?.startedAt));
  }
  if (s?.id) return all.filter(x => x.orchestratorWork === s.id);
  return [];
}
function wfPanelHelpersModel(p, l, s) {
  if (!l || !s || !isWork(s)) return null;
  const stepWf = workflowForStep(l, s.id);
  const steps = Array.isArray(stepWf?.steps) ? stepWf.steps : [];
  const idx = steps.findIndex(x => workflowStepHasWork(x, s.id));
  const st = idx >= 0 ? steps[idx] : null;
  const relays = typeof helperRelay === 'function' ? helperRelay(l) : [];
  const helpers = wfStepHelpers(l, st, s, relays);
  const subLines = wfOwnedSubLinesOf(p, l, st, s);
  const verdict = st ? wfStepVerdictOf(st) : null;
  const findings = st ? wfStepFindingsOf(st) : [];
  const hasChallengers = helpers.opinions.length > 0 || Boolean(st?.isChecking && verdict);
  const hasSkills = helpers.skills.length > 0;
  const hasSubLines = subLines.length > 0;
  if (!hasChallengers && !hasSkills && !hasSubLines) return null;
  const k = st ? wfStepKind(st, s) : (s.state === 'active' ? 'run' : s.state === 'error' || (s.state === 'off' && s.off === 'stopped') ? 'bad' : s.state === 'done' ? 'done' : 'next');
  const agId = st?.agentId || s.agent || '';
  const agName = (st?.agent && st.agent !== agId) ? st.agent : ((agId && typeof agentInfo === 'function' ? agentInfo(agId)?.name : '') || st?.agent || '');
  const agentShort = typeof wfAgentParts === 'function' ? (wfAgentParts(agName, agId, s).name || agName) : agName;
  return { steps, st, idx, helpers, relays, subLines, verdict, findings, hasChallengers, hasSkills, hasSubLines, k, agentShort };
}
const hpMark = key => `data-hkey="${esc(key)}"`;
function wfHelperCardHTML(keys, icon, name, body, focus, cls = '', who = '') {
  const lit = Boolean(focus && keys.includes(focus));
  const head = `<div class="hp-head"><h3 class="hp-name">${icon ? `<span class="hp-ic" aria-hidden="true">${ic(icon, 14)}</span>` : ''}<span data-no-i18n>${esc(name)}</span></h3>${who ? `<span class="hp-who" data-no-i18n>${esc(who)}</span>` : ''}</div>`;
  return `<article class="hp-card${cls}${lit ? ' is-focus' : ''}" data-hkeys="${esc(JSON.stringify(keys))}" tabindex="-1" aria-label="${esc(name)}">${head}${body}</article>`;
}
function wfSkillBodyHTML(m, h) {
  const desc = h.description ? `<p class="hp-desc" data-no-i18n>${esc(h.description)}</p>` : '';
  const note = (m.st?.helpers?.notes || []).find(n => (h.id && n.id === h.id) || String(n.name).toLowerCase() === String(h.name).toLowerCase());
  if (note) return `${desc}<p class="hp-k">Agent says</p><p class="hp-says" data-no-i18n>${esc(note.text)}</p>`;
  if (m.k === 'done') return `${desc}<p class="hp-plain">Given. The agent did not say what it changed.</p>`;
  if (m.k === 'run') return `${desc}<p class="hp-plain">Given. What it changed is not known until the step ends.</p>`;
  if (m.k === 'bad') return `${desc}<p class="hp-plain">Given. The step stopped before it finished, so how it helped is not known.</p>`;
  return `${desc}<p class="hp-plain">Given.</p>`;
}
function wfFindingsHTML(m, l, cardKey, list = null) {
  const items = Array.isArray(list) ? list : (m.findings || []);
  return `<ul class="hp-fl">${items.map((f, i) => {
    const clean = cleanFindingDisplay(f);
    const out = wfFindingOutcome(m, l, f), lit = `see:${cardKey}:${i}`;
    const open = out.station ? `<button type="button" class="hp-link" data-act="line-work" data-line="${esc(l.id)}" data-step="${esc(out.station.id)}">Open step</button>` : '';
    const where = clean.where ? `<code class="hp-where" data-no-i18n>${esc(clean.where)}</code>` : '';
    return `<li class="hp-f"><span class="hp-sev is-${esc(f.sev.toLowerCase())}">${esc(f.sev)}</span><span class="hp-ft" data-no-i18n>${esc(clean.headline)}</span><span class="hp-fm"><span class="hp-fo${out.cls ? ` ${out.cls}` : ''}">${esc(out.text)}</span>${out.why ? `<span class="hp-why" data-no-i18n>${esc(out.why)}</span>` : ''}${where}${open}<button type="button" class="hp-link" data-act="panel-htab" data-tab="result" data-from-tab="challengers" data-from="${esc(lit)}" data-lit="${esc(clean.headline.slice(0, 60))}" ${hpMark(lit)}>See in Result</button></span></li>`;
  }).join('')}</ul>`;
}
function wfChallengerFindingsFor(h, ownList, allFindings) {
  if (!allFindings.length) return [];
  if (ownList.length <= 1) return allFindings;
  const keyOf = x => String(x || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const hid = keyOf(h.id), hname = keyOf(h.name);
  const mine = allFindings.filter(f => {
    const c = keyOf(f.challenger);
    return Boolean(c && ((hid && c === hid) || (hname && c === hname)));
  });
  return mine;
}
function wfOpinionBodyHTML(m, l, cardKey, { desc = '', findings = null, shared = false } = {}) {
  const descHtml = desc ? `<p class="hp-desc" data-no-i18n>${esc(desc)}</p>` : '';
  const v = m.verdict, found = Array.isArray(findings) ? findings : (m.findings || []);
  const seeResult = (label = 'See in Result') => `<p class="hp-foot"><button type="button" class="hp-link" data-act="panel-htab" data-tab="result" data-from-tab="challengers" data-from="${esc(`see:${cardKey}:all`)}" ${hpMark(`see:${cardKey}:all`)}>${label}</button></p>`;
  if (m.k === 'run') return `${descHtml}<p class="hp-plain">Checking now. What it finds is not known yet.</p>`;
  if (m.k === 'bad') return `${descHtml}<p class="hp-plain">Stopped before it finished, so there is no verdict.</p>`;
  if (m.k !== 'done') return `${descHtml}<p class="hp-plain">Nothing has been checked yet.</p>`;
  if (!v) return `${descHtml}<p class="hp-plain">It ran, but no verdict was recorded.</p>${seeResult()}`;
  if (v.na) return `${descHtml}<p class="hp-plain">Not applicable: nothing here for it to check.</p>`;
  if (v.unknown) return `${descHtml}<p class="hp-plain">It ran, but its verdict could not be read.</p>${seeResult()}`;
  if (v.kind === 'checklist') {
    const pass = Number(v.pass) || 0, fail = Number(v.fail) || 0, unverified = Number(v.unverified) || 0, blocked = Number(v.blocked) || (v.blockedReason ? 1 : 0);
    const issues = fail + unverified + blocked;
    const totalChecks = pass + issues;
    if (found.length) {
      const lead = totalChecks > 0
        ? `${pass}/${totalChecks} checks passed · ${issues || found.length} not passed.`
        : (found.length === 1 ? '1 check not passed.' : `${found.length} checks not passed.`);
      return `${descHtml}<p class="hp-lead">${esc(lead)}</p>${wfFindingsHTML(m, l, cardKey, found)}`;
    }
    if (!issues && pass > 0) return `${descHtml}<p class="hp-lead is-clean">${esc(`${pass}/${pass} checks passed.`)}</p>`;
    if (issues > 0) {
      const lead = totalChecks > 0
        ? `${pass}/${totalChecks} checks passed · ${issues} not passed. The list is in the Result.`
        : `${issues} ${issues === 1 ? 'check' : 'checks'} not passed. The list is in the Result.`;
      const blockedNote = v.blockedReason ? `<p class="hp-plain" data-no-i18n>${esc(v.blockedReason)}</p>` : '';
      return `${descHtml}<p class="hp-lead">${esc(lead)}</p>${blockedNote}${seeResult()}`;
    }
    return `${descHtml}<p class="hp-plain">It ran, but no checks were recorded.</p>${seeResult()}`;
  }
  if (found.length) return `${descHtml}<p class="hp-lead">${found.length === 1 ? 'Found 1 thing.' : `Found ${found.length} things.`}</p>${wfFindingsHTML(m, l, cardKey, found)}`;
  if (shared) return `${descHtml}<p class="hp-plain">Checked together in this step. See findings in the Result.</p>${seeResult()}`;
  const total = (v.p0 || 0) + (v.p1 || 0) + (v.p2 || 0) + (v.p3 || 0);
  if (!total) return `${descHtml}<p class="hp-lead is-clean">Nothing to fix.</p>`;
  return `${descHtml}<p class="hp-lead">Found ${total === 1 ? '1 thing' : `${total} things`}. The list is in the Result.</p>${seeResult()}`;
}
function wfRelayBodyHTML(p, l, s, r, idx) {
  const state = relayStatus(r), found = (() => {
    const b = r.brief;
    if (!b?.detail || typeof loadDoc !== 'function') return null;
    const k = `${p.id}:${b.detail}`;
    const sig = typeof workDocSig === 'function' ? workDocSig(p, b) : '';
    const prevMeta = LINE_LIFE.docMeta?.get(k);
    if (!(typeof workDocCacheFresh === 'function' ? workDocCacheFresh(p, b) : LINE_LIFE.docs.has(k))) {
      const force = Boolean(prevMeta && prevMeta.sig !== sig);
      if (typeof setWorkDocCache === 'function') setWorkDocCache(p, b, null, { sig, pending:true });
      else LINE_LIFE.docs.set(k, null);
      (force ? loadDoc(p, b.detail, { force:true }) : loadDoc(p, b.detail)).then(doc => {
        const text = docResultText(doc);
        if (typeof setWorkDocCache === 'function') setWorkDocCache(p, b, text, { sig, mtime:doc?.mtime });
        else LINE_LIFE.docs.set(k, text);
        const cur = typeof project === 'function' ? project() : null, line = cur && lineById(cur, l.id), at = line && lineStation(line, s.id);
        if (at && S.lineSel?.id === s.id) syncPanelHelpers(cur, line, at);
      }).catch(() => {
        if (typeof setWorkDocCache === 'function') setWorkDocCache(p, b, '', { sig, failed:true });
        else LINE_LIFE.docs.set(k, '');
      });
    }
    const md = relayDoc(p, b);
    return md ? relayFindings(md) : md;
  })();
  const list = Array.isArray(found) && found.length ? `<ul class="hp-fl">${found.map(t => `<li class="hp-f"><span class="hp-ft" data-no-i18n>${esc(t)}</span></li>`).join('')}</ul>` : '';
  return `<p class="hp-lead${r.clean ? ' is-clean' : ''}">${esc(state.text)}.</p>${list}<p class="hp-foot"><button type="button" class="hp-link" data-act="life-open" data-mode="proof" data-arg="${idx}" ${hpMark(`proof:${idx}`)}>Open Helper proof</button></p>`;
}
function wfChallengersPaneHTML(p, l, s, m, mem) {
  const focus = mem.focus || '', cards = [];
  const own = m.helpers.opinions.filter(h => h.relay === undefined);
  const allFindings = m.findings || [];
  if (own.length === 1) {
    const h = own[0];
    cards.push(wfHelperCardHTML([h.key], 'challenger', h.name, wfOpinionBodyHTML(m, l, h.key, { desc:h.description }), focus, ' is-op', m.agentShort));
  } else if (own.length > 1) {
    const anyAttributed = allFindings.some(f => Boolean(f.challenger));
    if (anyAttributed) {
      const assigned = new Set();
      for (const h of own) {
        const mine = wfChallengerFindingsFor(h, own, allFindings);
        mine.forEach(f => assigned.add(f));
        cards.push(wfHelperCardHTML([h.key], 'challenger', h.name, wfOpinionBodyHTML(m, l, h.key, { desc:h.description, findings:mine }), focus, ' is-op', m.agentShort));
      }
      const rest = allFindings.filter(f => !assigned.has(f));
      if (rest.length) {
        cards.push(wfHelperCardHTML(['so:other'], 'challenger', 'Other findings', wfFindingsHTML(m, l, 'so:other', rest), focus, ' is-op', m.agentShort));
      }
    } else {
      cards.push(wfHelperCardHTML(own.map(h => h.key), 'challenger', own.map(h => h.name).join(' · '), wfOpinionBodyHTML(m, l, own[0].key, { desc:own.map(h => h.description).filter(Boolean).join(' ') }), focus, ' is-op', m.agentShort));
    }
  } else if (m.st?.isChecking && m.verdict) {
    cards.push(wfHelperCardHTML(['so:check'], 'challenger', m.st.name || 'Review', wfOpinionBodyHTML(m, l, 'so:check'), focus, ' is-op', m.agentShort));
  }
  m.helpers.opinions.filter(h => h.relay !== undefined).forEach(h => cards.push(wfHelperCardHTML([h.key], 'challenger', h.name, wfRelayBodyHTML(p, l, s, m.relays[h.relay], h.relay), focus, ' is-op')));
  return `<div class="hp-list">${cards.join('')}</div>`;
}
function wfSkillsPaneHTML(p, l, s, m, mem) {
  const focus = mem.focus || '', cards = [];
  for (const h of m.helpers.skills) cards.push(wfHelperCardHTML([h.key], 'skill', h.name, wfSkillBodyHTML(m, h), focus));
  return `<div class="hp-list">${cards.join('')}</div>`;
}
function wfSublinesPaneHTML(p, l, s, m, mem) {
  const focus = mem.focus || '', subs = m.subLines || [];
  if (!subs.length) return '';
  const metas = subs.map(x => ({ x, meta:lnSubTimelineMeta(x) }));
  const maxSec = Math.max(1, ...metas.map(item => item.meta.totalSec || 0));
  const cards = metas.map(({ x, meta }) => {
    const info = typeof subLineInParent === 'function' ? subLineInParent(x) : { key:'done', label:'Done' };
    const w = Array.isArray(x.stations) ? latestWork(x) : null;
    const summary = w ? lnFirstSentence(workWords(x, w) || w.out || '') : (info.label || '');
    const durTxt = meta.totalSec ? wfFormatDuration(meta.totalSec * 1000) : (w?.took || info.label || '');
    const bar = meta.segs.length
      ? `<div class="lt-psub-bar">${meta.segs.map(seg => `<span class="g-${seg.fam}${seg.cut ? ' g-cut' : ''}" style="width:${Math.max(14, (seg.sec / maxSec) * 100).toFixed(1)}%" data-no-i18n>${esc(seg.name)}</span>`).join('')}</div>`
      : '';
    const swNote = meta.switchNote ? `<p class="hp-plain" data-no-i18n>${esc(meta.switchNote)}</p>` : '';
    const diff = w?.diff && (w.diff.files || w.diff.add || w.diff.del)
      ? `<span class="hp-sub-diff">${w.diff.files ? `${w.diff.files} ${w.diff.files === 1 ? 'file' : 'files'}` : ''} ${w.diff.add ? `+${w.diff.add}` : ''} ${w.diff.del ? `−${w.diff.del}` : ''}</span>`
      : '';
    const body = `${bar}${summary ? `<p class="hp-desc is-body" data-no-i18n>${esc(summary)}</p>` : ''}${swNote}
      <div class="hp-fm is-flush">${diff}<button type="button" class="hp-link" data-act="open-line" data-line="${esc(x.id)}" data-from-parent="${esc(l.id)}">Open Subtask</button></div>`;
    return wfHelperCardHTML([`sub:${x.id}`], '', x.title || x.code || x.slug, body, focus, ' is-sub', durTxt);
  });
  return `<div class="hp-list">${cards.join('')}</div>`;
}
function panelTabsHTML(l, s, m, mem, tab) {
  const ask = tab !== 'result' && panelAsks(l, s) ? '<i class="lpp-tab-ask" role="img" aria-label="Waiting for your answer"></i>' : '';
  const btn = (key, label, more = '', cls = '') => `<button type="button" class="lpp-tab${cls}" role="tab" id="lppHTab-${key}" data-act="panel-htab" data-tab="${key}" ${hpMark(`tab:${key}`)} aria-selected="${tab === key}" aria-controls="lppPane-${key}" tabindex="${tab === key ? 0 : -1}">${label}${more}</button>`;
  const wfBar = panelWfSwitcherHTML(l, s);
  const chlCount = m?.hasChallengers ? (m.helpers.opinions.length || 1) : 0;
  const skCount = m?.hasSkills ? m.helpers.skills.length : 0;
  const subCount = m?.hasSubLines ? m.subLines.length : 0;
  // The Task's Live map page shows what each Run changed; a Run's panel no longer carries an Impact tab.
  const hasImpact = false;
  const tabs = s.state === 'todo' ? '' : `<div class="lpp-tabs lpp-htabs" role="tablist" aria-label="${m ? 'This step' : 'This Run'}">${btn('result', 'Result', ask)}${btn('steps', 'Steps', '<small id="lppStepN"></small>')}${m?.hasChallengers ? btn('challengers', 'Challengers', `<small>${chlCount}</small>`, ' is-chl') : ''}${m?.hasSkills ? btn('skills', 'Skills', `<small>${skCount}</small>`) : ''}${m?.hasSubLines ? btn('sublines', 'Subtasks', `<small>${subCount}</small>`) : ''}${hasImpact ? btn('impact', 'Impact map', '<small id="lppImpactN"></small>') : ''}${btn('run', 'Run')}</div>`;
  const end = panelStepNavHTML(l, s, { omitNav:Boolean(wfBar) });
  const backTab = mem.fromTab || (m?.hasChallengers ? 'challengers' : m?.hasSkills ? 'skills' : 'challengers');
  const backLabel = backTab === 'skills' ? 'Back to Skills' : backTab === 'sublines' ? 'Back to Subtasks' : 'Back to Challengers';
  const back = tab === 'result' && mem.from ? `<div class="hp-back"><button type="button" class="hp-link" data-act="panel-htab" data-tab="${esc(backTab)}" data-back="1" ${hpMark('back')}>${ic('left', 12)}<span>${esc(backLabel)}</span></button></div>` : '';
  return wfBar || tabs || end ? `${wfBar}${tabs || end ? `<div class="lpp-tabrow">${tabs}${end}</div>` : ''}${back}${tab === 'run' ? '' : agentReasonHTML(l, s)}` : '';
}
// How many steps it took, beside Steps.
function paintStepCount(p, l, s) {
  const host = $('#lppStepN'); if (!host) return;
  let n = rowsOfStep(activityOf(p, l), s).filter(row => row.kind === 'tool').length;
  if (!n && s?.detail && typeof docById === 'function' && typeof howRowsFromMd === 'function') {
    const md = docById(s.detail, p)?.md || '';
    n = howRowsFromMd(md, l).totalCount;
  }
  const words = n ? String(n) : '';
  if (host.textContent !== words) host.textContent = words;
}
// Draws the tabs, shows the one chosen and its dedicated Challenger / Skill / Sub-Line pane. Keeps focus & scroll where they were.
function syncPanelHelpers(p, l, s) {
  const tabsHost = $('#lppHTabs'), scroller = $('#lppScroll');
  if (!tabsHost || !scroller || !s) return;
  const m = wfPanelHelpersModel(p, l, s), mem = wfHelperMem(l, s), tab = panelTabNow(l, s, m, mem);
  const panes = { challengers:$('#lppChallengers'), skills:$('#lppSkills'), sublines:$('#lppSublines') };
  const activePane = panes[tab] || null;
  const cur = typeof document !== 'undefined' ? document.activeElement : null;
  const keep = cur && (tabsHost.contains(cur) || (activePane && activePane.contains(cur))) ? cur.dataset?.hkey || '' : '';
  const zh = typeof linesTranslateTree === 'function' && typeof linesIsZh === 'function' && linesIsZh();
  const tabsHTML = panelTabsHTML(l, s, m, mem, tab);
  if (tabsHost.dataset.h !== tabsHTML) { tabsHost.dataset.h = tabsHTML; tabsHost.innerHTML = tabsHTML; if (zh) linesTranslateTree(tabsHost); }
  paintStepCount(p, l, s);
  const renderPane = (key, html) => {
    const el = panes[key];
    if (!el) return;
    if (el.dataset.h !== html) {
      const top = scroller.scrollTop;
      el.dataset.h = html;
      el.innerHTML = html;
      if (zh) linesTranslateTree(el);
      if (typeof isPanelScrollHeld === 'function' && isPanelScrollHeld(scroller)) {
        if (typeof nudgePanelScrollHold === 'function') nudgePanelScrollHold(scroller);
      } else if (top) {
        scroller.scrollTop = top;
      }
    }
  };
  renderPane('challengers', m?.hasChallengers && tab === 'challengers' ? wfChallengersPaneHTML(p, l, s, m, mem) : '');
  renderPane('skills', m?.hasSkills && tab === 'skills' ? wfSkillsPaneHTML(p, l, s, m, mem) : '');
  renderPane('sublines', m?.hasSubLines && tab === 'sublines' ? wfSublinesPaneHTML(p, l, s, m, mem) : '');
  if (tab === 'result') scroller.removeAttribute('data-htab'); else scroller.setAttribute('data-htab', tab);
  for (const key of PANEL_TABS) { const box = $(`#lppPane-${key}`); if (box && box.hidden !== (tab !== key)) box.hidden = tab !== key; }
  const impact = $('#lppPane-impact .cmi-impact');
  if (impact && l.pageType === 'study') impact.remove();
  else if (impact && tab === 'impact') window.CodeMapImpact?.mountImpact(impact, { projectId:p.id, view:'run', line:l, step:s.id });
  if (keep) [...tabsHost.querySelectorAll('[data-hkey]'), ...(activePane ? activePane.querySelectorAll('[data-hkey]') : [])].find(el => el.dataset.hkey === keep)?.focus?.({ preventScroll:true });
}
// A Skill, Challenger, or Sub-Line under a step opens that step's Node Detail directly on its dedicated tab, focused on that item.
ACT['wf-helper'] = el => {
  const p = project(), l = lineById(p, el.dataset.line || S.route?.line), s = l && lineStation(l, el.dataset.step);
  if (!l || !s) return;
  const helperKey = el.dataset.helper || '';
  const explicitTab = el.dataset.tab || '';
  const targetTab = explicitTab
    || (helperKey.startsWith('skill:') ? 'skills'
      : helperKey.startsWith('sub:') ? 'sublines'
      : 'challengers');
  LINE_LIFE.wfHelperTab.set(`${l.id}:${s.id}`, { ...wfHelperMem(l, s), tab:targetTab, focus:helperKey, from:'', fromTab:'', lit:'', explicit:true });
  pickStep(l, s, { scroll:false });
  const hostId = targetTab === 'skills' ? '#lppSkills' : targetTab === 'sublines' ? '#lppSublines' : '#lppChallengers';
  const card = [...$$(`${hostId} .hp-card`)].find(c => { try { return JSON.parse(c.dataset.hkeys || '[]').includes(helperKey); } catch { return false; } });
  if (card) { card.focus({ preventScroll:true }); card.scrollIntoView?.({ block:'nearest' }); }
};
// Each tab keeps its own place when you go to another, and a link from a finding to the Result has a
// way back that returns to that same link, with the page where it was.
ACT['panel-htab'] = el => {
  const p = project(), l = lineById(p, S.route?.line), s = S.lineSel;
  if (!p || !l || !s) return;
  const key = `${l.id}:${s.id}`, mem = { ...wfHelperMem(l, s) }, scroller = $('#lppScroll');
  const m = wfPanelHelpersModel(p, l, s), was = panelTabNow(l, s, m, mem);
  const rawTab = el.dataset.tab === 'helpers' ? (m?.hasChallengers ? 'challengers' : 'skills') : el.dataset.tab;
  const next = panelTabNow(l, s, m, { tab:PANEL_TABS.includes(rawTab) ? rawTab : 'result' });
  if (typeof capturePanelScrollNow === 'function') capturePanelScrollNow(p.id, l.id, s.id, { tab:was, includeAnchor:true, flush:true });
  if (typeof stopPanelScrollHold === 'function') stopPanelScrollHold();
  mem.scroll = { ...(mem.scroll || {}), [was]:scroller ? scroller.scrollTop : 0 };
  const back = Boolean(el.dataset.back), from = mem.from || '', prevFromTab = mem.fromTab || was;
  if (el.dataset.from) { mem.from = el.dataset.from; mem.fromTab = el.dataset.fromTab || was; mem.lit = el.dataset.lit || ''; }
  else if (!back && next !== was) { mem.from = ''; mem.fromTab = ''; mem.lit = ''; }
  if (back) { mem.from = ''; mem.fromTab = ''; mem.lit = ''; }
  mem.tab = next;
  LINE_LIFE.wfHelperTab.set(key, mem);
  syncPanelHelpers(p, l, s);
  if (typeof syncResultDetailsButtons === 'function') syncResultDetailsButtons(s.id);
  const savedNext = typeof getFreshRunTabScroll === 'function' ? getFreshRunTabScroll(p.id, l.id, s.id, next) : null;
  if (el.dataset.from) {
    if (scroller) scroller.scrollTop = savedNext ? Number(savedNext.top) || 0 : (Number(mem.scroll?.[next]) || 0);
    $('#lppHTabs [data-hkey="back"]')?.focus({ preventScroll:true });
    const lit = String(mem.lit || '').toLowerCase();
    if (lit) {
      const hit = [...$$('#lppResult li, #lppResult p, #lppResult td')].find(n => String(n.textContent || '').toLowerCase().includes(lit));
      if (hit) { hit.scrollIntoView?.({ block:'nearest' }); hit.classList.add('hp-lit'); }
    }
  } else if (back) {
    if (scroller) scroller.scrollTop = savedNext ? Number(savedNext.top) || 0 : (Number(mem.scroll?.[next]) || 0);
    const hostId = prevFromTab === 'skills' ? '#lppSkills' : prevFromTab === 'sublines' ? '#lppSublines' : '#lppChallengers';
    const target = [...$$(`${hostId} [data-hkey]`)].find(n => n.dataset.hkey === from);
    if (target) { target.focus({ preventScroll:true }); target.scrollIntoView?.({ block:'nearest' }); }
  } else {
    if (scroller) {
      if (savedNext && typeof restorePanelScrollPosition === 'function') restorePanelScrollPosition(scroller, savedNext);
      else if (next === 'steps' && mem.scroll?.steps === undefined && s.state === 'active' && typeof showPanelBottom === 'function') showPanelBottom(scroller);
      else scroller.scrollTop = next === 'steps' && mem.scroll?.steps === undefined && s.state === 'active' ? scroller.scrollHeight : Number(mem.scroll?.[next]) || 0;
    }
    $(`#lppHTabs [data-hkey="tab:${next}"]`)?.focus({ preventScroll:true });
  }
};
