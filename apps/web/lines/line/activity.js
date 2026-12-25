// What an agent did, row by row, while it works and after.
async function loadActivity(p, l, { full = false } = {}) {
  // A line still being saved has no file yet, so nothing has run on it.
  if (typeof isSaving === 'function' && isSaving(l.slug)) return false;
  const key = `${p.id}:${l.slug}`;
  const flightKey = full ? `${key}:full` : key;
  if (activityInFlight.has(flightKey)) return activityInFlight.get(flightKey);
  const a = activityOf(p, l);
  const initialTail = !full && a.seq === 0;
  const verb = full ? 'activity?after=0' : initialTail ? `activity?after=0&tail=${ACT_TAIL_LIMIT}` : `activity?after=${a.seq}`;
  const req = api(topicApi(p, l, verb)).then(data => {
    const incoming = Array.isArray(data?.rows) ? data.rows : [];
    const prevSeq = a.seq || 0, prevTotal = a.total || 0;
    const nextSeq = Number.isFinite(Number(data?.seq)) ? Number(data.seq) : prevSeq;
    const serverTotal = Number.isFinite(Number(data?.total)) ? Number(data.total) : null;
    const sameLineFull = full && incoming.some(r => r && r.i != null && a.rows.get(r.i)?.at === r.at);
    const rolledBack = !sameLineFull && ((prevSeq > 0 && nextSeq < prevSeq) || (serverTotal !== null && prevTotal > 0 && serverTotal < prevTotal));
    const prevTruncated = Boolean(a.truncated), prevExpanded = Boolean(a.windowExpanded);
    if (rolledBack) {
      a.rows.clear();
      a.truncated = false;
      a.fullLoaded = false;
      a.windowExpanded = false;
      activityAutoFullTried.delete(key);
    }
    for (const row of incoming) if (row && row.i != null) a.rows.set(row.i, row);
    if (rolledBack && !full && !initialTail && nextSeq > 0 && incoming.length === 0) {
      // Incremental poll missed rows 1..nextSeq after Line delete+recreate; reset to 0 so the next poll loads them cleanly.
      a.seq = 0;
      a.total = 0;
    } else {
      if (full) {
        a.truncated = false;
        a.fullLoaded = true;
        a.windowExpanded = true;
        a.total = Math.max(serverTotal || 0, a.rows.size);
        activityAutoFullTried.delete(key);
      } else if (initialTail && !a.fullLoaded) {
        a.truncated = Boolean(data?.truncated);
        a.total = serverTotal !== null ? serverTotal : a.rows.size;
      } else if (rolledBack) {
        a.truncated = Boolean(data?.truncated);
        a.total = serverTotal !== null ? serverTotal : a.rows.size;
      } else {
        a.total = Math.max(a.total || 0, serverTotal || 0, a.rows.size);
      }
      a.seq = rolledBack ? nextSeq : Math.max(prevSeq, nextSeq);
    }
    const changed = rolledBack || incoming.length > 0 || a.seq !== prevSeq || Boolean(data?.running) !== Boolean(a.running) || !a.loaded || prevTruncated !== Boolean(a.truncated) || prevExpanded !== Boolean(a.windowExpanded);
    a.running = Boolean(data?.running);
    a.started = data?.started || 0;
    a.heardAt = data?.heardAt || 0;
    a.heardAts = data?.heardAts || {};
    a.now = data?.now || '';
    a.nows = data?.nows || {};
    a.reviews = data?.reviews || {};
    a.loaded = true;
    return changed;
  }).finally(() => {
    if (activityInFlight.get(flightKey) === req) activityInFlight.delete(flightKey);
  });
  activityInFlight.set(flightKey, req);
  return req;
}
// Enough Markdown for what agents say: paragraphs, lists, code, math and tables stay readable, and nothing from it can run.
function inlineSay(text) {
  const held = [], hold = html => { held.push(html); return `\u0000${held.length - 1}\u0000`; };
  const codeHeld = String(text ?? '').replace(/\u0000/g, '').replace(/`([^`\n]+)`/g, (_, code) => hold(`<code>${esc(code)}</code>`));
  const mathHeld = typeof holdMath === 'function' ? holdMath(codeHeld, hold, false) : codeHeld;
  return esc(mathHeld)
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(（])\*([^*\s\n](?:[^*\n]*[^*\s\n])?)\*(?=$|[\s.,;:!?)\]）】])/g, '$1<em>$2</em>')
    .replace(/\[([^\]\n]+)\]\([^)\n]+\)/g, '$1')
    .replace(/\u0000(\d+)\u0000/g, (_, n) => held[+n]);
}
// The whole reply can link to a web page or a file referenced by its Work. On the map and in lists the words sit inside a button, and a link cannot, so inlineSay keeps only its label.
function sayInline(text, fileLink, { breaks = false } = {}) {
  const held = [], hold = html => { held.push(html); return `\u0000${held.length - 1}\u0000`; };
  const emphasize = escaped => escaped
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(（])\*([^*\s\n](?:[^*\n]*[^*\s\n])?)\*(?=$|[\s.,;:!?)\]）】])/g, '$1<em>$2</em>');
  const webLink = (label, url) => hold(`<a href="${url}" target="_blank" rel="noopener">${label}</a>`);
  // Protect code before parsing links. Escape the label and destination exactly once.
  const codeHeld = String(text ?? '').replace(/\u0000/g, '').replace(/`([^`\n]+)`/g, (_, code) => hold(`<code>${esc(code)}</code>`));
  const restore = words => words.replace(/\u0000(\d+)\u0000/g, (_, n) => held[+n] || '');
  const linked = replaceMarkdownLinks(holdMath(codeHeld, hold), ({ image, name, href }) => {
    if (/^https?:\/\//i.test(href)) return (image ? '!' : '') + webLink(restore(emphasize(esc(name))), esc(href));
    const anchor = !image && fileLink?.(name, href);
    return anchor ? hold(restore(anchor)) : (image ? '!' : '') + name;
  });
  let out = emphasize(esc(linked)
    .replace(/(^|[\s(（])(https?:\/\/[^\s<\u0000]+)/g, (_, before, found) => {
      const url = found.replace(/(?:[.,;:!?。，；：！？）」》]|&#39;|&quot;)+$/, ''), rest = found.slice(url.length);
      return `${before}${webLink(url, url)}${rest}`;
    }));
  if (breaks) out = out.replace(/\n/g, '<br>');
  return out.replace(/\u0000(\d+)\u0000/g, (_, n) => held[+n]);
}
function sayHTML(text, fileLink) {
  const inline = words => sayInline(words, fileLink);
  const out = []; let list = null, para = [], table = null;
  const flush = () => {
    if (para.length) {
      out.push(`<p>${sayInline(para.join('\n'), fileLink, { breaks:true })}</p>`);
      para = [];
    }
    if (list) {
      const start = list.tag === 'ol' && list.start !== 1 ? ` start="${list.start}"` : '';
      out.push(`<${list.tag}${start}>${list.items.map(x => `<li>${inline(x)}</li>`).join('')}</${list.tag}>`);
      list = null;
    }
    if (table) {
      const isSep = typeof isMdTableSeparator === 'function' ? isMdTableSeparator : r => r.every(c => /^:?-+:?$/.test(c));
      const sep = table.find(isSep), [head = [], ...body] = table.filter(r => !isSep(r));
      out.push(`<div class="say-table">${markdownTableHTML(head, body, inline, sep && typeof mdTableAligns === 'function' ? mdTableAligns(sep) : [])}</div>`);
      table = null;
    }
  };
  const lines = String(text).split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = line.match(MD_FENCE_OPEN);
    if (fence) {
      flush();
      const ch = fence[1][0], len = fence[1].length, code = [];
      i++;
      while (i < lines.length) {
        const close = lines[i].match(MD_FENCE_OPEN);
        if (close && close[1][0] === ch && close[1].length >= len && /^\s*$/.test(lines[i].slice(close[0].length))) break;
        code.push(lines[i++]);
      }
      out.push(`<pre>${esc(code.join('\n'))}</pre>`);
      continue;
    }
    const math = typeof consumeMathBlock === 'function' ? consumeMathBlock(lines, i) : null;
    if (math) {
      flush();
      out.push(`<div class="md-math">${mathSpan(math.tex, true)}</div>`);
      if (math.tail) para.push(math.tail);
      i = math.end;
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) { if (para.length || list) flush(); (table ||= []).push(typeof splitTableCells === 'function' ? splitTableCells(line) : line.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim())); continue; }
    if (table) flush();
    if (!para.length && /^ {0,3}(?:---+|\*\*\*+|___+)\s*$/.test(line)) { flush(); out.push('<hr>'); continue; }
    const bullet = line.match(/^\s*[-*]\s+(.*)$/), number = line.match(/^\s*(\d+)[.)]\s+(.*)$/), heading = line.match(/^#{1,6}\s+(.*)$/);
    if (heading) { flush(); out.push(`<p class="say-h">${inline(heading[1])}</p>`); continue; }
    if (bullet || number) { const tag = bullet ? 'ul' : 'ol'; if (para.length || list?.tag !== tag) flush(); list ||= { tag, items:[], start:number ? parseInt(number[1], 10) : 1 }; list.items.push(bullet ? bullet[1] : number[2]); continue; }
    if (!line.trim()) { flush(); continue; }
    if (list) flush();
    para.push(line);
  }
  flush();
  return out.join('');
}
function toolRow(row, l) {
  const info = describeToolRow(row, l);
  const icon = row.questions && row.state === 'running' ? ic('hint', 14) : row.state === 'running' ? '<i class="spin"></i>' : row.state === 'failed' ? ic('x', 14) : ic(info.icon || 'check', 14);
  const verbHTML = info.verb ? `<span class="at-verb">${esc(info.verb)}</span>` : '';
  const targetHTML = toolRowTargetHTML(row, info);
  const badgeHTML = info.badge ? `<span class="at-badge is-${esc(info.badgeTone || 'muted')}">${esc(info.badge)}</span>` : '';
  const thumbsHTML = toolRowThumbsHTML(row, l);
  const body = toolBodyHTML(row, info, l, { includeMeta:true });
  const chevHTML = body ? `<span class="at-chev" aria-hidden="true">${ic('right', 11)}</span>` : '';
  const head = `<span class="at-icon">${icon}</span><span class="at-main">${verbHTML}${targetHTML}${chevHTML}</span>${badgeHTML}${thumbsHTML}`;
  return body
    ? `<details class="at s-${esc(row.state)}" data-row="${row.i}"><summary>${head}</summary><div class="at-body">${body}</div></details>`
    : `<div class="at s-${esc(row.state)}" data-row="${row.i}">${head}</div>`;
}
const activityPicSrc = (l, name) => apiUrl(topicApi(project(), l, `activity-picture?name=${encodeURIComponent(name)}`));
// Small pictures beside a step: each opens the picture viewer over the page (not the step), ← and → go round all of them.
// The viewer names a picture after the file the agent read, when it read one.
function activityPics(row, l) {
  const base = String(describeToolRow(row, l).detail || '').split('/').pop();
  return (row.pictures || []).map(name => [name, /\.(?:png|jpe?g|gif|webp|bmp|svg)$/i.test(base) ? base : `Picture${name.slice(name.lastIndexOf('.'))}`]);
}
function activityThumbsHTML(kind, pics, l, max) {
  const shown = pics.slice(0, max).map(([name]) => name), extra = pics.length - shown.length;
  const btn = (i, inner, cls, label) => `<button type="button" class="${cls}" data-act="view-activity-pic" data-line="${esc(l.id)}" data-i="${i}" aria-label="${esc(label)}" title="${esc(label)}">${inner}</button>`;
  const more = extra > 0 ? btn(shown.length, `+${extra}`, 'at-group-more', `Open ${extra} more pictures`) : '';
  return `<span class="at-${kind}-thumbs" data-pics="${esc(JSON.stringify(pics))}">${more}${shown.map((name, i) => btn(i, `<img class="at-${kind}-thumb" src="${esc(activityPicSrc(l, name))}" alt="" loading="lazy">`, 'at-thumb', 'Open picture')).join('')}</span>`;
}
function toolRowThumbsHTML(row, l) {
  return row.pictures?.length ? activityThumbsHTML('row', activityPics(row, l), l, 2) : '';
}
function toolRowTargetHTML(row, info) {
  if (!info.detail) return '';
  const title = esc(info.fullTitle || info.detail);
  if (info.asCode && (row.verb === 'Read' || row.verb === 'Wrote' || row.verb === 'Edited')) {
    const raw = String(info.detail);
    const slash = raw.lastIndexOf('/');
    if (slash > 0 && slash < raw.length - 1) {
      const dir = raw.slice(0, slash), name = raw.slice(slash + 1);
      return `<span class="at-file" title="${title}"><span class="at-file-name">${esc(name)}</span><span class="at-file-dir">${esc(dir)}</span></span>`;
    }
    return `<span class="at-file" title="${title}"><span class="at-file-name">${esc(raw)}</span></span>`;
  }
  return info.asCode
    ? `<code title="${title}">${esc(info.detail)}</code>`
    : `<span class="at-target" title="${title}">${esc(info.detail)}</span>`;
}
function stripCommandCd(command) {
  let text = String(command || '').trim();
  while (/^cd\s+(?:"[^"]*"|'[^']*'|[^\s;&|]+)\s*(?:&&|;)\s*/.test(text)) {
    text = text.replace(/^cd\s+(?:"[^"]*"|'[^']*'|[^\s;&|]+)\s*(?:&&|;)\s*/, '').trim();
  }
  return text;
}
function parseCheckOutcome(kind, output, state) {
  if (state === 'running') return { badge:'Running', tone:'run' };
  const text = String(output || '');
  if (kind === 'test') {
    const nodePass = text.match(/^ℹ pass (\d+)/m), nodeFail = text.match(/^ℹ fail (\d+)/m);
    if (nodePass || nodeFail) {
      const p = Number(nodePass?.[1] || 0), f = Number(nodeFail?.[1] || 0);
      if (f > 0) return { badge:p > 0 ? `${f} failed, ${p} passed` : `${f} failed`, tone:'fail' };
      if (p > 0) return { badge:`${p} passed`, tone:'pass' };
    }
    const genFail = text.match(/\b(\d+)\s+failed\b/i), genPass = text.match(/\b(\d+)\s+(?:passed|passing)\b/i);
    if (genFail && Number(genFail[1]) > 0) {
      const f = Number(genFail[1]), p = Number(genPass?.[1] || 0);
      return { badge:p > 0 ? `${f} failed, ${p} passed` : `${f} failed`, tone:'fail' };
    }
    if (genPass && Number(genPass[1]) > 0) return { badge:`${Number(genPass[1])} passed`, tone:'pass' };
    if (state === 'failed') return { badge:'Failed', tone:'fail' };
    if (state === 'done') return { badge:'Passed', tone:'pass' };
  }
  if (kind === 'browser') {
    const okMatch = text.match(/"ok"\s*:\s*(true|false)/);
    const ceEmpty = /"consoleErrors"\s*:\s*\[\s*\]/.test(text), peEmpty = /"pageErrors"\s*:\s*\[\s*\]/.test(text);
    if (state === 'failed' || okMatch?.[1] === 'false') return { badge:'Failed', tone:'fail' };
    if (okMatch?.[1] === 'true' && ceEmpty && peEmpty) return { badge:'0 errors', tone:'pass' };
    if (okMatch?.[1] === 'true' || state === 'done') return { badge:'Passed', tone:'pass' };
  }
  if (kind === 'build') {
    if (state === 'failed') return { badge:'Failed', tone:'fail' };
    if (state === 'done') return { badge:'Passed', tone:'pass' };
  }
  if (state === 'failed') {
    const code = text.match(/Command exited with code (\d+)/i);
    return { badge:code ? `Exit ${code[1]}` : 'Failed', tone:'fail' };
  }
  return { badge:'', tone:'' };
}
function extractTestNames(clean) {
  const matches = [...clean.matchAll(/(?:^|\s)([\w./-]+\.(?:test|spec)\.[cm]?[jt]sx?)/g)].map(m => m[1].split('/').pop());
  const uniq = [...new Set(matches)];
  if (!uniq.length) return '';
  return uniq.length === 1 ? uniq[0] : `${uniq[0]} (+${uniq.length - 1})`;
}
function beforeShellOp(text) {
  let quote = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\' && quote === '"') { i++; continue; }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '|' || ch === ';' || (ch === '&' && text[i + 1] === '&')) return text.slice(0, i).trim();
  }
  return text.trim();
}
function extractSearchSummary(clean, l) {
  const head = beforeShellOp(clean);
  const qm = head.match(/^(?:rg|grep)\b(?:\s+-[A-Za-z0-9-]+|\s+--[\w-]+(?:=(?:"[^"]*"|'[^']*'|\S+))?)*\s+(?:"([^"]+)"|'([^']+)'|(\S+))(.*)$/);
  if (!qm) return head.slice(0, 120);
  const pattern = (qm[1] ?? qm[2] ?? qm[3] ?? '').trim();
  const rest = (qm[4] || '').replace(/--[\w-]+(?:=(?:"[^"]*"|'[^']*'|\S+)|\s+(?:"[^"]*"|'[^']*'|\S+))?/g, '').replace(/\s-[A-Za-z]+/g, '').trim();
  const scope = rest ? rest.split(/\s+/).filter(Boolean).slice(0, 2).map(s => shortTarget(s.replace(/^['"]|['"]$/g, ''), l)).join(', ') : '';
  const pat = pattern.length > 42 ? `${pattern.slice(0, 42)}…` : pattern;
  return scope ? `${pat} in ${scope}` : pat;
}
function describeCommand(command, output, state, summary, l) {
  const raw = String(command || ''), clean = stripCommandCd(raw), firstLine = clean.split('\n')[0].trim();
  let icon = 'code', verb = 'Ran', detail = firstLine.slice(0, 140), asCode = true, checkKind = '';
  const hasTest = /\bnode\s+--test\b|\bnpm\s+(?:run\s+)?test\b|\bpytest\b|\bunittest\b|\bjest\b|\bvitest\b|\bcargo\s+test\b|\bgo\s+test\b/.test(clean);
  const hasBuild = /\bnpm\s+run\s+(?:build|check|lint|typecheck)[\w:-]*|\bnode\s+--check\b|\btsc\b|\beslint\b|\bxcodebuild\b|\bcargo\s+build\b/.test(clean);
  const hasBrowser = /\$(?:env:)?PENECHO_BROWSER_HELPER|browser-call\.js|\bplaywright\b|\bchromium\b|verify-[\w-]+|screenshot/i.test(clean);
  if (/\$(?:env:)?PENECHO_ORCH_HELPER|orch-call\.js/.test(clean)) {
    icon = 'orchestrate'; verb = 'Orchestrator'; asCode = false;
    const action = clean.match(/"do"\s*:\s*"([^"]+)"/)?.[1] || '';
    const route = clean.match(/"route"\s*:\s*"([^"]+)"/)?.[1] || '';
    detail = action === 'decide' && route ? `decide (${route})` : action || 'call';
  } else if (/MEMORY\.md|\.penecho[\\/]memory/.test(clean)) {
    icon = 'memory'; verb = 'Memory'; asCode = false;
    detail = /\.penecho[\\/]memory(?:\.cmd)?['"]?\s+(?:apply|add|replace|delete)/.test(clean) ? 'Updated project memory' : 'Read project memory';
  } else if (hasBrowser) {
    icon = 'liveBrowser'; verb = 'Browser check'; checkKind = 'browser'; asCode = false;
    const page = clean.match(/(?:https?:\/\/[^\s'"\\]+)|([\w-]+\.html)/)?.[0] || '';
    const script = !page ? (clean.match(/\b([\w.-]+\.(?:c?js|mjs|ts))\b/)?.[1] || '') : '';
    detail = page ? page.split('/').pop().slice(0, 80) : script || 'Headless browser';
  } else if (hasTest) {
    icon = 'liveTests'; verb = hasBuild ? 'Build & tests' : 'Tests'; checkKind = 'test'; asCode = false;
    const names = extractTestNames(clean);
    const scripts = [...clean.matchAll(/npm\s+run\s+([\w:-]+)/g)].map(m => m[1]);
    detail = hasBuild && scripts.length ? `${scripts[0]}, ${names || 'tests'}` : names || 'Test suite';
  } else if (hasBuild) {
    icon = 'check'; verb = 'Build & check'; checkKind = 'build'; asCode = false;
    const scripts = [...clean.matchAll(/npm\s+run\s+([\w:-]+)/g)].map(m => m[1]);
    detail = scripts.length ? [...new Set(scripts)].slice(0, 3).join(', ') : firstLine.slice(0, 100);
  } else if (/^git\b/.test(clean)) {
    icon = 'branch'; asCode = false;
    const parts = clean.split('&&').map(s => s.trim()).filter(Boolean);
    if (parts.length > 1 && parts.every(p => /^(?:git|ls|npm run check)\b/.test(p))) {
      verb = 'Git';
      detail = parts.map(p => beforeShellOp(p).replace(/^git\s+/, '').slice(0, 44)).slice(0, 2).join(' · ');
    } else {
      const head = beforeShellOp(clean);
      const sub = head.match(/^git\s+(?:-[Cc]\s+\S+\s+|--[\w-]+(?:=\S+)?\s+)*([a-z][\w-]*)/)?.[1] || '';
      verb = sub ? `Git ${sub}` : 'Git';
      detail = head.replace(/^git\s+(?:-[Cc]\s+\S+\s+|--[\w-]+(?:=\S+)?\s+)*[a-z][\w-]*\s*/, '').trim().slice(0, 100);
    }
  } else if (/^(?:rg|grep)\b/.test(clean)) {
    icon = 'search'; verb = 'Searched'; asCode = false;
    detail = extractSearchSummary(clean, l);
  } else if (/^(?:ls|find|tree|cat|head|tail|sed|wc|stat)\b/.test(clean)) {
    icon = 'read'; verb = /^(?:ls|find|tree)\b/.test(clean) ? 'Listed' : 'Inspected'; asCode = true;
    const head = beforeShellOp(firstLine);
    detail = head.replace(/^(?:ls|find|tree|cat|head|tail|sed|wc|stat)\s+(?:-[A-Za-z0-9]+\s+)*/, '').trim().slice(0, 110) || head.slice(0, 110);
  } else if (/^npm\s+(?:i|install|ci)\b|^pip3?\s+install\b|^brew\s+install\b/.test(clean)) {
    icon = 'pen'; verb = 'Installed'; asCode = false; detail = firstLine.slice(0, 110);
  }
  const outcome = parseCheckOutcome(checkKind, output, state);
  const cleanSummary = typeof summary === 'string' ? summary.trim() : '';
  if (cleanSummary) {
    return {
      icon,
      verb:'',
      detail:cleanSummary,
      asCode:false,
      fullTitle:clean || raw,
      badge:outcome.badge,
      badgeTone:outcome.tone,
      checkKind,
      rawCommand:raw,
    };
  }
  return {
    icon,
    verb,
    detail,
    asCode,
    fullTitle:clean || raw,
    badge:outcome.badge,
    badgeTone:outcome.tone,
    checkKind,
    rawCommand:raw,
  };
}
function describeToolRow(row, l) {
  const v = String(row.verb || ''), t = String(row.target || '');
  if (v === 'Ran' && row.code) return describeCommand(t, row.output, row.state, row.summary, l);
  if (v === 'Read') {
    const file = t ? shortTarget(t, l) : '';
    const detail = file && row.range ? `${file}:${row.range}` : file;
    return { icon:'read', verb:'Read', detail, asCode:true, fullTitle:file || t, badge:row.state === 'failed' ? 'Failed' : '', badgeTone:row.state === 'failed' ? 'fail' : '', checkKind:'', files:file ? [file] : [] };
  }
  if (v === 'Wrote') {
    const file = t ? shortTarget(t, l) : '';
    return { icon:'doc', verb:'Created', detail:file, asCode:true, fullTitle:file || t, badge:row.state === 'failed' ? 'Failed' : '', badgeTone:row.state === 'failed' ? 'fail' : '', checkKind:'', files:file ? [file] : [] };
  }
  if (v === 'Edited') {
    const files = Array.isArray(row.files) && row.files.length ? row.files.map(f => shortTarget(f, l)) : (t ? [shortTarget(t, l)] : []);
    const detail = files.length > 1 ? `${files[0]} (+${files.length - 1})` : (files[0] || t);
    return { icon:'pen', verb:'Edited', detail, asCode:true, fullTitle:files.join(', ') || t, badge:row.state === 'failed' ? 'Failed' : '', badgeTone:row.state === 'failed' ? 'fail' : '', checkKind:'', files };
  }
  if (/^Searched for|^Looked for/.test(v)) return { icon:'search', verb:v, detail:t, asCode:true, fullTitle:t, badge:'', badgeTone:'', checkKind:'' };
  if (/^Searched the web/.test(v)) return { icon:'liveWeb', verb:'Web search', detail:t, asCode:false, fullTitle:t, badge:'', badgeTone:'', checkKind:'' };
  if (v === 'Opened') return { icon:'link', verb:'Opened', detail:t, asCode:false, fullTitle:t, badge:'', badgeTone:'', checkKind:'' };
  if (/helper/.test(v)) return { icon:'orchestrate', verb:'Helper', detail:t, asCode:false, fullTitle:t, badge:'', badgeTone:'', checkKind:'' };
  if (v === 'Updated its plan') {
    const todos = Array.isArray(row.todos) ? row.todos : [];
    const done = todos.filter(x => x.status === 'completed').length;
    const detail = todos.length ? `${done}/${todos.length} done` : t;
    return { icon:'check', verb:'Plan', detail, asCode:false, fullTitle:detail, badge:'', badgeTone:'', checkKind:'' };
  }
  if (v === 'Asked you') return { icon:'hint', verb:'Asked you', detail:row.questions?.[0]?.text || '', asCode:false, fullTitle:row.questions?.[0]?.text || '', badge:'', badgeTone:'', checkKind:'' };
  return { icon:'check', verb:v, detail:t ? shortTarget(t, l) : '', asCode:Boolean(t), fullTitle:t, badge:row.state === 'failed' ? 'Failed' : '', badgeTone:row.state === 'failed' ? 'fail' : '', checkKind:'' };
}
function todoListHTML(todos, { live = true } = {}) {
  if (!Array.isArray(todos) || !todos.length) return '';
  return `<ul class="at-todos">${todos.map(item => {
    const st = item.status === 'completed' ? 'done' : item.status === 'in_progress' ? 'active' : 'pending';
    const mark = st === 'done' ? ic('check', 12) : st === 'active' && live ? '<i class="spin" aria-hidden="true"></i>' : '<i class="at-todo-dot" aria-hidden="true"></i>';
    return `<li class="is-${st}"><span class="at-todo-mark">${mark}</span><span>${esc(item.text)}</span></li>`;
  }).join('')}</ul>`;
}
function toolBodyHTML(row, info, l, { includeMeta = false } = {}) {
  const parts = [];
  if (Array.isArray(row.todos) && row.todos.length) parts.push(todoListHTML(row.todos));
  if (includeMeta && Array.isArray(row.files) && row.files.length > 1) {
    parts.push(`<pre>${esc(row.files.map(f => (l ? shortTarget(f, l) : f)).join('\n'))}</pre>`);
  } else if (includeMeta && !row.code && (info.fullTitle || row.target)) {
    const label = info.fullTitle || (l ? shortTarget(row.target, l) : row.target);
    const full = row.range && !String(label).endsWith(`:${row.range}`) ? `${label}:${row.range}` : label;
    if (full) parts.push(`<div class="at-meta"><code>${esc(full)}</code></div>`);
  }
  const rawCmd = row.code && info.rawCommand ? `$ ${info.rawCommand}` : '';
  const out = String(row.output || '');
  if (rawCmd || out) parts.push(`<pre>${rawCmd && out ? `${esc(rawCmd)}\n\n${esc(out)}` : esc(rawCmd || out)}</pre>`);
  if (l && row.pictures?.length) parts.push(toolPictures(row, l));
  return parts.join('');
}
function briefFileChipHTML(entry, { synthetic = false, jumpLine = '', jumpStep = '' } = {}) {
  const base = entry.path.split(/[\\/]/).filter(Boolean).pop() || entry.path;
  const prefix = entry.created ? '+' : '';
  const mult = entry.count > 1 ? `<em>×${entry.count}</em>` : '';
  const inner = `${prefix ? `<b class="at-chip-plus" aria-hidden="true">+</b>` : ''}<span>${esc(base)}</span>${mult}`;
  if (synthetic || !entry.lastRow) return `<span class="at-chip${entry.created ? ' is-new' : ''}" title="${esc(entry.path)}">${inner}</span>`;
  const target = jumpLine && jumpStep ? ` data-line="${esc(jumpLine)}" data-step="${esc(jumpStep)}"` : '';
  return `<button type="button" class="at-chip${entry.created ? ' is-new' : ''}" data-act="act-jump" data-row="${entry.lastRow}"${target} title="${esc(entry.path)}">${inner}</button>`;
}
function briefCheckHTML(item, rowPrefix) {
  const { row, info } = item;
  const icon = row.state === 'running' ? '<i class="spin" aria-hidden="true"></i>' : row.state === 'failed' ? ic('x', 13) : ic('check', 13);
  const label = [info.verb, info.detail].filter(Boolean).join(' · ') || row.verb || 'Check';
  const badge = info.badge ? `<span class="at-badge is-${esc(info.badgeTone || 'muted')}">${esc(info.badge)}</span>` : '';
  const body = toolBodyHTML(row, info);
  const head = `<span class="at-check-ic">${icon}</span><span class="at-check-label" title="${esc(info.fullTitle || label)}">${esc(label)}</span>${badge}`;
  return body
    ? `<details class="at-check s-${esc(row.state)}" data-row="${rowPrefix}-${row.i}"><summary>${head}</summary>${body}</details>`
    : `<div class="at-check s-${esc(row.state)}">${head}</div>`;
}
// Structured progress briefing at the top of a Work's Details: plan, files changed, checks/tests, issues, and explored files.
function activityBriefHTML(rows, l, { synthetic = false, jumpLine = '', jumpStep = '', live = false } = {}) {
  const changed = new Map(), read = new Map(), checks = [], issues = [];
  let latestTodos = null;
  for (const row of rows) {
    if (row.kind !== 'tool') continue;
    const info = describeToolRow(row, l);
    if (Array.isArray(row.todos) && row.todos.length) latestTodos = row.todos;
    if (row.verb === 'Edited' || row.verb === 'Wrote') {
      const files = info.files?.length ? info.files : [];
      for (const filePath of files) {
        if (!filePath || /^\.{1,2}$/.test(filePath)) continue;
        const prev = changed.get(filePath);
        if (prev) { prev.count++; prev.lastRow = row.i; }
        else changed.set(filePath, { path:filePath, created:row.verb === 'Wrote', count:1, lastRow:row.i });
      }
    } else if (row.verb === 'Read') {
      const filePath = info.files?.[0] || '';
      if (filePath && !/^\.{1,2}$/.test(filePath)) {
        const prev = read.get(filePath);
        if (prev) { prev.count++; prev.lastRow = row.i; read.delete(filePath); read.set(filePath, prev); }
        else read.set(filePath, { path:filePath, created:false, count:1, lastRow:row.i });
      }
    }
    if (info.checkKind) {
      checks.push({ row, info });
    } else if (row.state === 'failed') {
      issues.push({ row, info });
    }
  }
  const changedList = [...changed.values()];
  const readList = [...read.values()].filter(entry => !changed.has(entry.path)).reverse();
  const hasSubstance = Boolean(latestTodos?.length || changedList.length || checks.length || issues.length || readList.length >= 2);
  if (!hasSubstance) return '';
  const chip = entry => briefFileChipHTML(entry, { synthetic, jumpLine, jumpStep });
  const sections = [];
  if (latestTodos?.length) {
    const done = latestTodos.filter(x => x.status === 'completed').length;
    sections.push(`<div class="at-brief-row at-brief-plan"><span class="at-brief-k">Plan<em>${done}/${latestTodos.length}</em></span><div class="at-brief-v">${todoListHTML(latestTodos, { live })}</div></div>`);
  }
  if (changedList.length) {
    const head = changedList.slice(0, 6), rest = changedList.slice(6);
    const chips = `${head.map(chip).join('')}${rest.length ? `<details class="at-brief-more" data-group="brief-changed"><summary>+${rest.length} more</summary><div class="at-chips">${rest.map(chip).join('')}</div></details>` : ''}`;
    sections.push(`<div class="at-brief-row"><span class="at-brief-k">Changed<em>${changedList.length}</em></span><div class="at-brief-v at-chips">${chips}</div></div>`);
  }
  if (checks.length) {
    const ordered = [...checks].reverse(), shown = ordered.slice(0, 4), rest = ordered.slice(4);
    const items = `${shown.map(item => briefCheckHTML(item, 'brief-chk')).join('')}${rest.length ? `<details class="at-brief-more" data-group="brief-checks"><summary>+${rest.length} earlier ${rest.length === 1 ? 'check' : 'checks'}</summary><div class="at-checks">${rest.map(item => briefCheckHTML(item, 'brief-chk')).join('')}</div></details>` : ''}`;
    sections.push(`<div class="at-brief-row"><span class="at-brief-k">Checks<em>${checks.length}</em></span><div class="at-brief-v at-checks">${items}</div></div>`);
  }
  if (issues.length) {
    const shown = [...issues].reverse().slice(0, 3);
    sections.push(`<div class="at-brief-row"><span class="at-brief-k is-fail">Issues<em>${issues.length}</em></span><div class="at-brief-v at-checks">${shown.map(item => briefCheckHTML(item, 'brief-err')).join('')}</div></div>`);
  }
  if (readList.length) {
    const head = readList.slice(0, 6), rest = readList.slice(6);
    const chips = `${head.map(chip).join('')}${rest.length ? `<details class="at-brief-more" data-group="brief-read"><summary>+${rest.length} more</summary><div class="at-chips">${rest.map(chip).join('')}</div></details>` : ''}`;
    sections.push(`<div class="at-brief-row"><span class="at-brief-k">${changedList.length ? 'Also read' : 'Read'}<em>${readList.length}</em></span><div class="at-brief-v at-chips">${chips}</div></div>`);
  }
  return `<section class="at-brief" aria-label="Run progress summary">${sections.join('')}</section>`;
}
// Parse a saved Work file's ## How it was done and ## Changes sections into synthetic tool rows when live activity rows are not loaded.
function howRowsFromMd(md, l) {
  const source = String(md || '');
  if (!source) return { rows:[], totalCount:0 };
  const how = mdSection(source, 'How it was done');
  const changes = mdSection(source, 'Changes');
  const rows = [];
  let seq = 0, omitted = 0;
  const seenEdited = new Set();
  for (const rawLine of String(how || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const more = /^(\d+)\s+earlier steps? (?:are|is) left out\.?$/i.exec(line);
    if (more) { omitted += Number(more[1]) || 0; continue; }
    if (!line.startsWith('- ')) continue;
    const body = line.slice(2).trim();
    const failed = /\s+\(failed\)$/.test(body);
    const clean = failed ? body.replace(/\s+\(failed\)$/, '').trim() : body;
    const m = /^([^`]+?)\s+`([^`]+)`$/.exec(clean);
    const verb = m ? m[1].trim() : clean;
    const target = m ? m[2] : '';
    if (!verb) continue;
    if ((verb === 'Edited' || verb === 'Wrote') && target) seenEdited.add(shortTarget(target, l));
    rows.push({ i:++seq, kind:'tool', verb, target, code:verb === 'Ran', state:failed ? 'failed' : 'done', synthetic:true });
  }
  const howCount = rows.length + omitted;
  for (const rawLine of String(changes || '').split(/\r?\n/)) {
    const m = /^-\s+`([^`]+)`(?:\s+\+\d+\s+[−-]\d+)?$/.exec(rawLine.trim());
    if (!m) continue;
    const file = shortTarget(m[1], l);
    if (file && !seenEdited.has(file)) {
      seenEdited.add(file);
      rows.push({ i:++seq, kind:'tool', verb:'Edited', target:m[1], code:false, state:'done', synthetic:true });
    }
  }
  return { rows, totalCount:howCount || rows.length };
}
function stoppedWorkRows(p, l, s, doc = null) {
  if (!s) return { rows:[], toolCount:0, fromFile:false };
  const a = typeof activityOf === 'function' && p && l ? activityOf(p, l) : null;
  const liveRows = a ? rowsOfStep(a, s) : [];
  const liveTools = liveRows.filter(r => r.kind === 'tool');
  if (liveTools.length || liveRows.some(r => r.kind === 'say' && !r.thinking)) {
    return { rows:liveRows, toolCount:liveTools.length, fromFile:false };
  }
  const md = doc?.md || (s.detail && typeof docById === 'function' ? docById(s.detail, p)?.md || '' : '');
  const parsed = howRowsFromMd(md, l);
  return { rows:parsed.rows, toolCount:parsed.totalCount, fromFile:true };
}
function stoppedWorkNarration(rows) {
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    if (!r) continue;
    if (r.kind === 'start') break;
    if (r.kind === 'say' && !r.thinking) {
      const text = String(r.text || '').trim();
      if (text && !/^(?:stopped by you|you stopped it|stopped)\.?$/i.test(text)) return text;
    }
  }
  return '';
}
function stoppedWorkRecentActionsHTML(rows, l) {
  const tools = rows.filter(r => r.kind === 'tool').slice(-4);
  if (!tools.length) return '';
  const items = tools.map(r => {
    const info = describeToolRow(r, l);
    const label = [info.verb, info.detail].filter(Boolean).join(' ') || r.verb || 'Step';
    return `<li class="${r.state === 'failed' ? 'is-fail' : ''}">${esc(label)}</li>`;
  }).join('');
  return `<ul class="ln-stopped-acts">${items}</ul>`;
}
// Structured detail of what a stopped Work had already done before stopping: latest note, plan/files/checks/issues, and a jump to full steps.
function stoppedWorkDetailHTML(p, l, s, { doc = null, inPanel = false, hasResultText = false } = {}) {
  if (!s || s.off === 'discarded') return '';
  const { rows, toolCount, fromFile } = stoppedWorkRows(p, l, s, doc);
  const note = hasResultText ? '' : stoppedWorkNarration(rows);
  const brief = rows.length
    ? activityBriefHTML(rows, l, { synthetic:fromFile, jumpLine:inPanel ? '' : l.id, jumpStep:inPanel ? '' : s.id })
    : '';
  const recent = !brief && toolCount > 0 ? stoppedWorkRecentActionsHTML(rows, l) : '';
  const diffMeta = s.diff && (s.diff.add || s.diff.del || s.diff.files)
    ? `<span class="ln-stopped-diff">+${s.diff.add || 0} −${s.diff.del || 0}${s.diff.files ? ` · ${s.diff.files} ${s.diff.files === 1 ? 'file' : 'files'}` : ''}</span>`
    : '';
  if (!note && !brief && !recent && !toolCount && !diffMeta) return '';
  const stepsLabel = `View all ${toolCount} ${toolCount === 1 ? 'step' : 'steps'}`;
  const stepsBtn = toolCount > 0
    ? (inPanel
      ? `<button type="button" class="ln-stopped-steps-btn" data-act="panel-htab" data-tab="steps"><span>${esc(stepsLabel)}</span>${ic('right', 12)}</button>`
      : `<button type="button" class="ln-stopped-steps-btn" data-act="line-work" data-line="${esc(l.id)}" data-step="${esc(s.id)}" data-tab="steps" aria-controls="lpPanel"><span>${esc(stepsLabel)}</span>${ic('right', 12)}</button>`)
    : '';
  return `<section class="ln-stopped-detail${inPanel ? ' is-panel' : ''}" aria-label="Work done before stopping">
    <div class="ln-stopped-head"><span class="ln-stopped-k">Work done before stopping</span>${diffMeta}${stepsBtn}</div>
    ${note ? `<div class="ln-stopped-say at-say" data-no-i18n>${sayHTML(note)}</div>` : ''}
    ${brief || recent}
  </section>`;
}
const LIVE_QUIET_MS = 3 * 60000;
function liveFooterText(rows, l, a, s, reviewStep, nowMs = Date.now()) {
  const running = rows.filter(r => r.kind === 'tool' && r.state === 'running');
  if (running.length > 1) return `Running ${running.length} steps in parallel`;
  if (running.length === 1) {
    const info = describeToolRow(running[0], l);
    return [info.verb, info.detail].filter(Boolean).join(' · ') || stepNow(a, s);
  }
  const last = rows[rows.length - 1];
  const base = last?.kind === 'retry' && last.text ? last.text
    : reviewStep ? stepNow(a, s)
    : rows.some(r => r.kind === 'tool' || (r.kind === 'say' && r.thinking)) ? 'Thinking…'
    : stepNow(a, s);
  if (reviewStep) return base;
  const heardAt = (s?.id && a?.heardAts?.[s.id]) || a?.heardAt || 0;
  const quietMs = heardAt > 0 ? nowMs - heardAt : 0;
  if (quietMs >= LIVE_QUIET_MS) return `${base} · no new output for ${Math.floor(quietMs / 60000)}m`;
  return base;
}
// What the agent saw when it read a picture, as its own app shows it.
function toolPictures(row, l) {
  if (!row.pictures?.length) return '';
  return `<div class="at-pictures" data-pics="${esc(JSON.stringify(activityPics(row, l)))}">${row.pictures.map((name, i) => `<a href="${esc(activityPicSrc(l, name))}" target="_blank" rel="noopener" data-act="view-activity-pic" data-line="${esc(l.id)}" data-i="${i}" aria-label="Open picture"><img src="${esc(activityPicSrc(l, name))}" alt="" loading="lazy"></a>`).join('')}</div>`;
}
ACT['view-activity-pic'] = el => {
  const p = project(), l = p && lineById(p, el.dataset.line);
  let pics = [];
  try { pics = JSON.parse(el.closest('[data-pics]')?.dataset.pics || '[]'); } catch {}
  if (!l || !pics.length || typeof openLightbox !== 'function') return;
  const list = pics.map(([name, title]) => ({ id:`activity:${name}`, name:title, url:activityPicSrc(l, name) }));
  openLightbox(p, list[Math.min(+el.dataset.i || 0, list.length - 1)], { list, from:el });
};
// Agents report real paths, and a folder can be reached through a link (macOS's /var and /private/var), so both spellings count.
const samePrefix = (text, folder) => [folder, `/private${folder}`].find(x => x && (text === x || text.startsWith(`${x}/`)));
function shortTarget(target, l) {
  const text = String(target), work = samePrefix(text, l.workdir), docs = samePrefix(text, project()?.vault?.path);
  if (work) return text.slice(work.length).replace(/^\//, '') || '.';
  return docs ? `docs/${text.slice(docs.length).replace(/^\//, '')}` : shortPath(text);
}
function toolGroupFile(target, l) {
  const short = target ? shortTarget(target, l) : '';
  const name = short ? short.split(/[\\/]/).filter(Boolean).pop() || short : '';
  return name && name.length <= 36 ? name : '';
}
function toolGroupBucket(row, l) {
  const v = String(row.verb || ''), t = String(row.target || '');
  if (/MEMORY\.md|\.penecho[\\/]memory/.test(t)) {
    const writing = /\.penecho[\\/]memory(\.cmd)?['"]?\s+(apply|add|replace|delete)/.test(t) || v === 'Wrote' || v === 'Edited';
    return writing
      ? { key:'memory-write', past:['updated memory', n => `updated memory ${n} times`], active:'updating memory' }
      : { key:'memory-read', past:['recalled a memory', n => `recalled ${n} memories`], active:'recalling a memory' };
  }
  if (v === 'Ran') return { key:'ran', past:['ran a command', n => `ran ${n} commands`], active:'running a command' };
  if (v === 'Read') return { key:'read', file:toolGroupFile(t, l), past:[f => f ? `read <span class="at-group-file">${esc(f)}</span>` : 'read a file', n => `read ${n} files`], active:f => f ? `reading <span class="at-group-file">${esc(f)}</span>` : 'reading a file' };
  if (v === 'Edited') return { key:'edit', file:toolGroupFile(t, l), past:[f => f ? `edited <span class="at-group-file">${esc(f)}</span>` : 'edited a file', n => `edited ${n} files`], active:f => f ? `editing <span class="at-group-file">${esc(f)}</span>` : 'editing a file' };
  if (v === 'Wrote') return { key:'write', file:toolGroupFile(t, l), past:[f => f ? `wrote <span class="at-group-file">${esc(f)}</span>` : 'wrote a file', n => `wrote ${n} files`], active:f => f ? `writing <span class="at-group-file">${esc(f)}</span>` : 'writing a file' };
  if (/^Searched for|^Looked for/.test(v)) return { key:'search', past:['searched the code', n => `searched ${n} times`], active:'searching the code' };
  if (/^Searched the web/.test(v)) return { key:'web-search', past:['searched the web', n => `searched the web ${n} times`], active:'searching the web' };
  if (v === 'Opened') return { key:'web-open', past:['opened a web page', n => `opened ${n} web pages`], active:'opening a web page' };
  if (/helper/.test(v)) return { key:'helper', past:['asked a helper', n => `asked ${n} helpers`], active:'asking a helper' };
  if (v === 'Updated its plan') return { key:'plan', past:['updated its plan', () => 'updated its plan'], active:'updating its plan' };
  if (v === 'Asked you') return { key:'ask', past:['asked you', () => 'asked you'], active:'asking you' };
  const tool = v.replace(/^Used\s+/, '').trim();
  return { key:'tool', tool, past:[name => name ? `used ${esc(name)}` : 'used a tool', n => `used ${n} tools`], active:name => name ? `using ${esc(name)}` : 'using a tool' };
}
function toolGroupCap(html) {
  return html.replace(/^([a-z])/, (_, ch) => ch.toUpperCase());
}
function toolGroupSummaryHTML(rows, l, live) {
  const order = [], map = new Map();
  for (const row of rows) {
    const b = toolGroupBucket(row, l);
    let entry = map.get(b.key);
    if (!entry) {
      entry = { b, count:0, running:0, file:b.file || '', tools:new Set() };
      map.set(b.key, entry);
      order.push(entry);
    }
    entry.count++;
    if (live && row.state === 'running') entry.running++;
    if (!entry.file && b.file) entry.file = b.file;
    if (b.tool) entry.tools.add(b.tool);
  }
  const clauses = order.map(entry => {
    const { b, count, running, file, tools } = entry;
    if (count === 1) {
      const fn = running ? b.active : b.past[0];
      return typeof fn === 'function' ? fn(b.key === 'tool' ? [...tools][0] || '' : file) : fn;
    }
    if (b.key === 'tool' && tools.size === 1) return `used ${esc([...tools][0])} ${count} times`;
    return b.past[1](count);
  });
  const shown = clauses.length > 4 ? [...clauses.slice(0, 3), `${clauses.length - 3} more`] : clauses;
  return shown.length ? toolGroupCap(shown.join(', ')) : `${rows.length} ${rows.length === 1 ? 'step' : 'steps'}`;
}
function toolGroupThumbsHTML(rows, l) {
  const pics = rows.flatMap(r => activityPics(r, l));
  return pics.length ? activityThumbsHTML('group', pics, l, 3) : '';
}
function toolGroup(rows, l, live) {
  const hasRunning = Boolean(live && rows.some(r => r.state === 'running'));
  const hasFailed = rows.some(r => r.state === 'failed');
  const summary = toolGroupSummaryHTML(rows, l, live);
  const thumbs = toolGroupThumbsHTML(rows, l);
  return `<details class="at-group${hasRunning ? ' is-running' : ''}${hasFailed ? ' has-failed' : ''}" data-group="g${rows[0].i}"><summary><span class="at-group-main">${hasRunning ? '<i class="spin" aria-hidden="true"></i>' : ''}<span class="at-group-label">${summary}<span class="at-group-chev" aria-hidden="true">${ic('right', 12)}</span></span></span>${thumbs}</summary><div class="at-group-body">${rows.map(row => toolRow(row, l)).join('')}</div></details>`;
}
// A review is not one of the Line's runs: it is live while its reviewer reads, from when it started, saying what it does now.
const stepLive = (a, s, l = null) => (isOrchReview(s) ? Boolean(s.reviewing) : (a.running || (!a.loaded && Boolean(l?.running))) && s.state === 'active');
const stepStarted = (a, s, l = null) => (isOrchReview(s) ? Date.parse(s.reviewPending?.startedAt || '') || a.started : (a.started || (!a.loaded && l?.running ? (l.lastActivityAt || l.updatedAt || Date.now()) : 0)));
const stepNow = (a, s) => (isOrchReview(s) ? a.reviews?.[s.id] || 'Reviewing' : a.now || 'Working');
function rowsOfStep(a, s) {
  const rows = [...a.rows.values()].filter(row => row.step === s.id && row.kind !== 'me').sort((x, y) => x.i - y.i);
  if (typeof isOrchReview === 'function' && isOrchReview(s) && rows.length) {
    let from = 0;
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      if (rows[i].kind === 'start' && !rows[i].resumed) { from = i; break; }
    }
    if (from > 0) return rows.slice(from);
  }
  return rows;
}
const rowSeqOf = row => (Number.isFinite(Number(row?.seq)) ? Number(row.seq) : Number(row?.i) || 0);
function lastHiddenSay(rows, live, reviewStep) {
  if (live || reviewStep) return null;
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    if (r.kind === 'tool') break;
    if (r.kind === 'say' && !r.thinking) return r;
  }
  return null;
}
// Hints first: a Run that started with hints on shows its full solution folded, even while it is written.
function hintedSay(s, text, render) {
  return s?.hints && typeof hintFoldHTML === 'function' ? hintFoldHTML(text, render, { on:true, live:s.state === 'active' }) : render(text);
}
function nonToolRowHTML(row, reviewStep, s = null, l = null) {
  if (row.kind === 'start') return `<div class="at-start" data-row="${row.i}">${av(row.agent, 20)}<span>${esc(row.via ? `${agentInfo(row.agent).name} in ${row.via}` : `${agentInfo(row.agent).name} ${row.resumed ? 'carried on' : 'started'}`)}</span><time>${esc(shortWhen(row.at))}</time></div>`;
  if (row.kind === 'say') {
    const trimmed = String(row.text || '').trim();
    const isRawJson = reviewStep && /^\{[\s\S]*\}$/.test(trimmed);
    return `<div class="at-say${row.thinking ? ' is-thinking' : ''}" data-row="${row.i}">${isRawJson ? `<pre class="lpp-rv-raw-pre">${esc(trimmed)}</pre>` : hintedSay(s, row.text, t => sayHTML(t))}</div>`;
  }
  if (row.kind === 'error') return `<div class="at-error" role="alert" data-row="${row.i}">${ic('hint', 16)}<span>${esc(row.text)}</span></div>`;
  return noteRowHTML(row, l);
}
function rowsHTML(p, l, a, s, visibleRows = null) {
  const rows = visibleRows || rowsOfStep(a, s), live = stepLive(a, s, l) || (a.running && s.asked), reviewStep = typeof isOrchReview === 'function' && isOrchReview(s);
  const parts = [];
  const lastSay = lastHiddenSay(rows, live, reviewStep);
  let tools = [];
  const endTools = open => { if (tools.length) { parts.push(toolGroup(tools, l, open)); tools = []; } };
  for (const row of rows) {
    if (row.kind === 'tool') { tools.push(row); continue; }
    endTools(false);
    // For a regular Work, the final non-thinking reply after all tools is already shown verbatim above. Intermediate texts and block thinking summaries stay visible between action groups.
    if (row.kind === 'say' && row === lastSay) continue;
    parts.push(nonToolRowHTML(row, reviewStep, s, l));
  }
  endTools(live);
  return parts.join('');
}
const stepHasStartRow = rows => Boolean(rows?.length && rows[0].kind === 'start' && !rows[0].resumed);
function earlierBannerHTML(l, s, hiddenLocal, a, rows = null) {
  const hasClippedRow = Boolean(rows?.some(r => r?.truncated));
  const stepTruncated = Boolean(a.truncated && s?.state !== 'todo' && (!stepHasStartRow(rows) || hasClippedRow));
  if (hiddenLocal <= 0 && !stepTruncated) return '';
  const label = hiddenLocal > 0 ? `Show earlier ${hiddenLocal} ${hiddenLocal === 1 ? 'step' : 'steps'}` : hasClippedRow && stepHasStartRow(rows) ? 'Load full output' : 'Show earlier steps';
  return `<div class="act-earlier"><button type="button" class="btn sm act-earlier-btn" data-act="act-load-earlier" data-line="${esc(l.id)}" data-step="${esc(s.id)}">${esc(label)}</button></div>`;
}
function htmlToEl(html) {
  const holder = document.createElement('div');
  holder.innerHTML = html;
  return holder.firstElementChild;
}
function syncToolGroupHeader(groupEl, l, a, live) {
  if (!groupEl || !groupEl.isConnected) return;
  const body = $('.at-group-body', groupEl);
  const rowEls = body ? [...body.children].filter(el => el.dataset?.row != null) : [];
  const groupRows = rowEls.map(el => a.rows.get(Number(el.dataset.row))).filter(Boolean);
  if (!groupRows.length) { groupEl.remove(); return; }
  const hasRunning = Boolean(live && groupRows.some(r => r.state === 'running'));
  const hasFailed = groupRows.some(r => r.state === 'failed');
  groupEl.dataset.group = `g${groupRows[0].i}`;
  groupEl.classList.toggle('is-running', hasRunning);
  groupEl.classList.toggle('has-failed', hasFailed);
  const summaryEl = [...groupEl.children].find(el => el.tagName === 'SUMMARY');
  if (summaryEl) {
    const summary = toolGroupSummaryHTML(groupRows, l, live);
    const thumbs = toolGroupThumbsHTML(groupRows, l);
    summaryEl.innerHTML = `<span class="at-group-main">${hasRunning ? '<i class="spin" aria-hidden="true"></i>' : ''}<span class="at-group-label">${summary}<span class="at-group-chev" aria-hidden="true">${ic('right', 12)}</span></span></span>${thumbs}`;
  }
}
function syncActBrief(host, nextBriefHTML) {
  const cur = $('.at-brief', host);
  if (!nextBriefHTML) { cur?.remove(); return; }
  const opened = cur ? new Set($$('details[open]', cur).map(d => d.dataset.row || d.dataset.group)) : null;
  const fresh = htmlToEl(nextBriefHTML);
  if (!fresh) return;
  if (opened?.size) $$('details', fresh).forEach(d => { if (opened.has(d.dataset.row || d.dataset.group)) d.open = true; });
  if (cur) cur.replaceWith(fresh);
  else host.insertBefore(fresh, host.firstChild);
}
function syncEarlierBanner(host, l, s, hiddenLocal, a, rows = null) {
  const html = earlierBannerHTML(l, s, hiddenLocal, a, rows);
  const cur = $('.act-earlier', host);
  if (!html) { cur?.remove(); return; }
  if (cur) {
    const next = htmlToEl(html);
    if (next && cur.innerHTML !== next.innerHTML) cur.innerHTML = next.innerHTML;
  } else {
    const actRows = $('.act-rows', host);
    const fresh = htmlToEl(html);
    if (fresh) {
      if (actRows) host.insertBefore(fresh, actRows);
      else host.append(fresh);
    }
  }
}
function syncLiveFooter(host, rows, l, a, s, reviewStep, live, started) {
  const cur = $('.at-live', host);
  if (!live) { cur?.remove(); return; }
  const nowText = liveFooterText(rows, l, a, s, reviewStep);
  const timeText = elapsed(started);
  if (cur) {
    const nowEl = $('.at-now', cur), timeEl = $('.at-time', cur);
    if (nowEl && nowEl.textContent !== nowText) nowEl.textContent = nowText;
    if (timeEl) {
      if (timeEl.textContent !== timeText) timeEl.textContent = timeText;
      timeEl.dataset.started = String(started);
    }
  } else {
    const fresh = htmlToEl(`<div class="at-live"><i class="spin"></i><span class="at-now">${esc(nowText)}</span><time class="at-time" data-started="${started}" title="Total elapsed time">${timeText}</time></div>`);
    if (fresh) host.append(fresh);
  }
}
function indexActRows(actRowsEl) {
  const rowIds = new Map(), rowOrder = [];
  let maxRowI = -1;
  if (actRowsEl) {
    for (const el of $$('[data-row]', actRowsEl)) {
      const id = Number(el.dataset.row);
      if (!Number.isFinite(id)) continue;
      rowIds.set(id, el);
      rowOrder.push(id);
      if (id > maxRowI) maxRowI = id;
    }
  }
  return { rowIds, rowOrder, maxRowI };
}
const elapsed = started => { const s = Math.max(0, Math.round((Date.now() - started) / 1000)); return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`; };
function paintRows(p, l, s) {
  const host = $('#lppRows'); if (!host || S.lineSel?.id !== s.id) return;
  const a = activityOf(p, l), rows = rowsOfStep(a, s), live = stepLive(a, s, l), started = stepStarted(a, s, l), reviewStep = typeof isOrchReview === 'function' && isOrchReview(s);
  const stepKey = `${p.id}:${l.id}:${s.id}`;
  const windowed = !a.windowExpanded && rows.length > ACT_WINDOW_SIZE;
  const visibleRows = windowed ? rows.slice(-ACT_WINDOW_SIZE) : rows;
  const hiddenLocal = rows.length - visibleRows.length;
  const liveInRows = live || (a.running && s.asked);
  const lastSay = lastHiddenSay(visibleRows, liveInRows, reviewStep);
  const lastSayId = lastSay ? lastSay.i : null;
  const sig = `${a.loaded ? 1 : 0}|${a.seq}|${rows.length}|${a.truncated ? 1 : 0}|${a.windowExpanded ? 1 : 0}|${a.total || 0}|${live}|${s.state}|${s.id}`;
  const count = $('#lppCount'), n = rows.filter(row => row.kind === 'tool').length;
  const nonStart = rows.filter(row => row.kind !== 'start').length;
  // The picture of what it is doing, while it runs (live.js).
  const band = $('#lppLive');
  if (band) { if (live && typeof paintLive === 'function') paintLive(band, s.agent && s.agent !== 'you' ? s.agent : (l.runAgent || l.agent || 'claude'), rows, started); else if (band.firstChild) band.innerHTML = ''; }
  paintStepCount(p, l, s);
  if (count) count.textContent = n ? ` · ${n} ${n === 1 ? 'step' : 'steps'}` : reviewStep && nonStart ? ` · ${nonStart} ${nonStart === 1 ? 'entry' : 'entries'}` : '';
  if (host.dataset.sig !== sig) {
    host.dataset.sig = sig;
    // The page scrolls only for the tab on screen.
    const scroller = host.closest('[hidden]') ? null : $('#lppScroll');
    const scrollState = typeof panelRowsScrollState === 'function' ? panelRowsScrollState(scroller) : { scroller, restoring:false, prevTop:scroller ? scroller.scrollTop : 0, stick:Boolean(scroller && scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 120) };
    const prev = host._actState;
    const actRowsEl = $('.act-rows', host);
    let maxSeq = Number(a.seq) || 0;
    for (const row of visibleRows) { const rs = rowSeqOf(row); if (rs > maxSeq) maxSeq = rs; }
    let didIncremental = false;
    if (
      prev && prev.key === stepKey && actRowsEl && rows.length > 0 &&
      prev.live === live && prev.liveInRows === liveInRows &&
      prev.windowExpanded === Boolean(a.windowExpanded) &&
      prev.lastSayId === lastSayId && rows.length >= prev.rowCount
    ) {
      let ordered = true;
      const toApply = [];
      for (const row of visibleRows) {
        if (row === lastSay) continue;
        const exists = prev.rowIds.has(row.i);
        if (!exists && row.i <= prev.maxRowI) { ordered = false; break; }
        if (!exists || rowSeqOf(row) > prev.lastSeq) toApply.push(row);
      }
      if (ordered) {
        didIncremental = true;
        const nextBrief = activityBriefHTML(rows, l, { live });
        if (nextBrief !== prev.briefHTML) {
          syncActBrief(host, nextBrief);
          prev.briefHTML = nextBrief;
        }
        const dirtyGroups = new Set();
        for (const row of toApply) {
          const existing = prev.rowIds.get(row.i);
          if (existing) {
            const html = row.kind === 'tool' ? toolRow(row, l) : nonToolRowHTML(row, reviewStep, s, l);
            const fresh = htmlToEl(html);
            if (fresh) {
              const wasOpen = existing.tagName === 'DETAILS' && existing.open;
              if (existing.tagName === 'DETAILS' && fresh.tagName === 'DETAILS') {
                existing.className = fresh.className;
                existing.innerHTML = fresh.innerHTML;
                existing.open = wasOpen;
              } else {
                if (wasOpen && fresh.tagName === 'DETAILS') fresh.open = true;
                existing.replaceWith(fresh);
                prev.rowIds.set(row.i, fresh);
              }
              const grp = (prev.rowIds.get(row.i) || existing).closest?.('details.at-group');
              if (grp) dirtyGroups.add(grp);
            }
          } else if (row.kind === 'tool') {
            const lastChild = actRowsEl.lastElementChild;
            if (lastChild && lastChild.tagName === 'DETAILS' && lastChild.classList.contains('at-group')) {
              const body = $('.at-group-body', lastChild);
              const fresh = htmlToEl(toolRow(row, l));
              if (body && fresh) {
                body.append(fresh);
                prev.rowIds.set(row.i, fresh);
                prev.rowOrder.push(row.i);
                if (row.i > prev.maxRowI) prev.maxRowI = row.i;
                dirtyGroups.add(lastChild);
              }
            } else {
              const grpEl = htmlToEl(toolGroup([row], l, liveInRows));
              if (grpEl) {
                actRowsEl.append(grpEl);
                const rowEl = $(`[data-row="${row.i}"]`, grpEl);
                if (rowEl) {
                  prev.rowIds.set(row.i, rowEl);
                  prev.rowOrder.push(row.i);
                  if (row.i > prev.maxRowI) prev.maxRowI = row.i;
                }
              }
            }
          } else {
            const lastChild = actRowsEl.lastElementChild;
            if (lastChild && lastChild.tagName === 'DETAILS' && lastChild.classList.contains('at-group') && lastChild.classList.contains('is-running')) {
              dirtyGroups.add(lastChild);
            }
            const fresh = htmlToEl(nonToolRowHTML(row, reviewStep, s, l));
            if (fresh) {
              actRowsEl.append(fresh);
              prev.rowIds.set(row.i, fresh);
              prev.rowOrder.push(row.i);
              if (row.i > prev.maxRowI) prev.maxRowI = row.i;
            }
          }
        }
        if (!a.windowExpanded && prev.rowOrder.length > ACT_WINDOW_SIZE) {
          while (prev.rowOrder.length > ACT_WINDOW_SIZE) {
            const dropId = prev.rowOrder.shift();
            const dropEl = prev.rowIds.get(dropId);
            prev.rowIds.delete(dropId);
            if (dropEl) {
              const grp = dropEl.closest?.('details.at-group');
              dropEl.remove();
              if (grp) dirtyGroups.add(grp);
            }
          }
        }
        for (const grp of dirtyGroups) {
          syncToolGroupHeader(grp, l, a, liveInRows && grp === actRowsEl.lastElementChild);
        }
        syncEarlierBanner(host, l, s, hiddenLocal, a, rows);
        syncLiveFooter(host, rows, l, a, s, reviewStep, live, started);
        prev.lastSeq = maxSeq;
        prev.rowCount = rows.length;
        prev.windowed = windowed;
        if (typeof applyPanelRowsScroll === 'function') applyPanelRowsScroll(scrollState, live);
        else if (live && scrollState.stick) scroller.scrollTop = scroller.scrollHeight;
      }
    }
    if (!didIncremental) {
      // What you opened stays open while new rows arrive.
      const opened = new Set($$('details[open]', host).map(d => d.dataset.row || d.dataset.group));
      // A record from another machine has only the file (or saved review output) to go by.
      const fileMd = !rows.length && s.detail && typeof docById === 'function' ? (docById(s.detail, p)?.md || '') : '';
      const fromFile = fileMd ? mdSection(fileMd, 'How it was done') : '';
      const fileBrief = !rows.length && fileMd ? activityBriefHTML(howRowsFromMd(fileMd, l).rows, l, { synthetic:true }) : '';
      const reviewFallback = !rows.length && reviewStep ? String(s.review?.rawOutput || s.review?.notes || '').trim() : '';
      const briefHTML = rows.length ? activityBriefHTML(rows, l, { live }) : '';
      const earlierHTML = earlierBannerHTML(l, s, hiddenLocal, a, rows);
      host.innerHTML = `${rows.length ? `${briefHTML}${earlierHTML}<div class="act-rows">${rowsHTML(p, l, a, s, visibleRows)}</div>` : `${earlierHTML}${fromFile ? `${fileBrief}<div class="at-say lpp-how">${sayHTML(fromFile)}</div>` : reviewFallback ? `<div class="act-rows"><div class="at-say"><pre class="lpp-rv-raw-pre">${esc(reviewFallback)}</pre></div></div>` : ''}`}${live ? `<div class="at-live"><i class="spin"></i><span class="at-now">${esc(liveFooterText(rows, l, a, s, reviewStep))}</span><time class="at-time" data-started="${started}" title="Total elapsed time">${elapsed(started)}</time></div>` : ''}`;
      $$('details', host).forEach(d => { if (opened.has(d.dataset.row || d.dataset.group)) d.open = true; });
      if (rows.length) {
        const idx = indexActRows($('.act-rows', host));
        host._actState = { key:stepKey, lastSeq:maxSeq, rowCount:rows.length, rowIds:idx.rowIds, rowOrder:idx.rowOrder, maxRowI:idx.maxRowI, windowed, windowExpanded:Boolean(a.windowExpanded), live, liveInRows, lastSayId, briefHTML };
      } else {
        host._actState = null;
        if (a.loaded && needsFullActivityForStep(a, s)) autoFullActivityForStep(p, l, s);
      }
      if (typeof applyPanelRowsScroll === 'function') applyPanelRowsScroll(scrollState, live, { restorePrev:true });
      else if (live && scrollState.stick) scroller.scrollTop = scroller.scrollHeight;
      else if (scroller && scrollState.prevTop) scroller.scrollTop = scrollState.prevTop;
    }
    if (reviewStep && S.reviewPanelMode === 'raw' && typeof orchReviewPanelHTML === 'function') {
      const rvHost = $('#lppOrchReview');
      if (rvHost) { const next = orchReviewPanelHTML(p, l, s); if (rvHost.dataset.h !== next) { rvHost.dataset.h = next; rvHost.innerHTML = next; } }
    }
  } else {
    const time = $('.at-time', host), now = $('.at-now', host); if (time) time.textContent = elapsed(started);
    if (now && live) now.textContent = liveFooterText(rows, l, a, s, reviewStep);
  }
}
// While a Topic is on screen its activity follows the agent closely. Everything else keeps to the slower poll.
if (typeof ACT === 'object' && ACT) {
  ACT['act-load-earlier'] = async el => {
    const p = project();
    const l = p && lineById(p, el?.dataset?.line || S.route?.line);
    const s = l && (el?.dataset?.step ? lineStation(l, el.dataset.step) : S.lineSel);
    if (!p || !l || !s) return;
    const a = activityOf(p, l);
    const allRows = rowsOfStep(a, s);
    const scroller = $('#lppRows')?.closest('[hidden]') ? null : $('#lppScroll');
    const prevHeight = scroller ? scroller.scrollHeight : 0;
    const prevTop = scroller ? scroller.scrollTop : 0;
    const restoreScroll = () => {
      if (!scroller || !allRows.length) return;
      const delta = scroller.scrollHeight - prevHeight;
      scroller.scrollTop = delta > 0 ? prevTop + delta : prevTop;
    };
    if (!a.windowExpanded && allRows.length > ACT_WINDOW_SIZE) {
      if (typeof stopPanelScrollHold === 'function') stopPanelScrollHold();
      a.windowExpanded = true;
      paintRows(p, l, s);
      restoreScroll();
      return;
    }
    if (a.truncated) {
      if (typeof stopPanelScrollHold === 'function') stopPanelScrollHold();
      if (el) el.disabled = true;
      try {
        await loadActivity(p, l, { full:true });
      } finally {
        if (el) el.disabled = false;
      }
      if (S.cur !== p.id || S.route?.line !== l.id) return;
      const curS = S.lineSel && S.lineSel.id === s.id ? S.lineSel : s;
      paintRows(p, l, curS);
      restoreScroll();
    }
  };
  ACT['act-jump'] = async el => {
    const id = el.dataset.row;
    if (!id) return;
    const p = project();
    const l = p && lineById(p, el.dataset.line || S.route?.line);
    const s = l && (el.dataset.step ? lineStation(l, el.dataset.step) : S.lineSel);
    if (el.dataset.line && el.dataset.step && l && s && (S.lineSel?.id !== s.id || $('#lppPane-steps')?.hidden)) {
      LINE_LIFE.wfHelperTab.set(`${l.id}:${s.id}`, { ...wfHelperMem(l, s), tab:'steps', explicit:true });
      pickStep(l, s, { scroll:false });
      syncPanelHelpers(p, l, s);
    }
    const host = $('#lppRows');
    if (!host) return;
    const sel = `.act-rows [data-row="${CSS.escape(id)}"]`;
    let row = $(sel, host);
    if (!row && p && l && s) {
      const a = activityOf(p, l);
      if (!a.windowExpanded && rowsOfStep(a, s).length > ACT_WINDOW_SIZE) {
        a.windowExpanded = true;
        paintRows(p, l, s);
        row = $(sel, host);
      }
      if (!row && a.truncated) {
        try { await loadActivity(p, l, { full:true }); } catch { return; }
        if (S.cur !== p.id || (S.route?.line !== l.id && S.route?.line !== l.slug)) return;
        a.windowExpanded = true;
        paintRows(p, l, S.lineSel && S.lineSel.id === s.id ? S.lineSel : s);
        row = $(sel, $('#lppRows') || host);
      }
    }
    if (!row) return;
    const group = row.closest('details.at-group');
    if (group) group.open = true;
    if (row.tagName === 'DETAILS') row.open = true;
    if (typeof stopPanelScrollHold === 'function') stopPanelScrollHold();
    row.scrollIntoView?.({ block:'center', behavior:reducedMotion() ? 'auto' : 'smooth' });
    row.classList.remove('flash');
    void row.offsetWidth;
    row.classList.add('flash');
    setTimeout(() => row.classList.remove('flash'), 900);
  };
}
async function pollActivity() {
  const r = S.route, p = project(); if (!p || document.hidden || r.view !== 'line' || S.activityBusy) return;
  // A line under an open Canvas is not on screen, and beside one it waits while the pen moves (main.js penBusy).
  if ((typeof underCanvas === 'function' && underCanvas()) || (typeof penBusy === 'function' && penBusy())) return;
  if (S.flying) { S.flyMissed = true; return; }
  const l = lineById(p, r.line); if (!l) return;
  S.activityBusy = true;
  try {
    const changed = await loadActivity(p, l);
    if (S.cur !== p.id || S.route !== r) return;
    const a = activityOf(p, l);
    const s = S.lineSel;
    if (s) paintRows(p, l, s);
    if (changed && typeof lineTasksMode === 'function' && lineTasksMode()) {
      // The words under a running node move now and then; the feed is drawn again only when they do (a running workflow is drawn as before).
      const said = lnProgressSig(p, l), moved = said !== (a.said || '');
      a.said = said;
      if (moved || l.workflow?.state === 'running') paintLineLifecycle(p, l);
    }
    // The agent or a background review just started or stopped, so the rest of the page should say so now.
    const liveReviewing = Object.keys(a.reviews || {}).length > 0;
    const stateReviewing = Boolean(l.stations?.some(x => x.reviewing));
    if (a.loaded && (a.running !== Boolean(l.running) || liveReviewing !== stateReviewing)) poll();
    if (a.running && a.now) $$('.lp-work.w-active').forEach(work => { const now = $('.lp-sum', work), nows = a.nows || {}, said = nows[work.dataset.step] || (Object.keys(nows).length ? '' : a.now); if (now && said) now.innerHTML = inlineSay(said); });
  } catch { /* The main poll reports a lost connection. */ } finally { S.activityBusy = false; }
}
