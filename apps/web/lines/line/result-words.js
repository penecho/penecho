// A result as it reads on the page.
// Strip HTML comments and verification lines/sections that are faithfully preserved in .lt-res-checks
// or superseded by a later substantive step, never dropping unpreserved warnings or failure notes.
function lnStripResultBlocks(raw, {
  stripChecked = false,
  stripNotChecked = false,
  checks = null,
  notChecked = '',
  notCheckedItems = null,
  supersededTestPass = false,
  supersededNotChecked = false,
  stripEmptyNotChecked = false,
} = {}) {
  let clean = String(raw || '').replace(/<!--[\s\S]*?-->/g, '').trim();
  if (!clean) return '';
  const checkSet = new Set(
    (stripChecked && Array.isArray(checks) ? checks : [])
      .map(c => cleanVerificationText(c).toLowerCase())
      .filter(Boolean)
  );
  const rawNcList = Array.isArray(notCheckedItems) && notCheckedItems.length
    ? notCheckedItems
    : (notChecked ? String(notChecked).split(/\s*;\s*/) : []);
  const ncSet = new Set(
    (stripNotChecked ? rawNcList : [])
      .map(c => cleanVerificationText(c).toLowerCase())
      .filter(Boolean)
  );
  if (!checkSet.size && !ncSet.size && !supersededTestPass && !supersededNotChecked && !stripEmptyNotChecked) return clean;

  const hasPartialPassRatio = rawLine => {
    const s = stripInlineMd(String(rawLine || ''));
    const m = /\b(\d[\d,]*)\s*(?:\/|of)\s*(\d[\d,]*)\s+(?:[a-z]+\s+){0,2}(?:tests?\s+)?pass(?:ed|ing)?\b/i.exec(s);
    if (!m) return false;
    const num = Number(m[1].replace(/,/g, '')), den = Number(m[2].replace(/,/g, ''));
    return Number.isFinite(num) && Number.isFinite(den) && den > 0 && num < den;
  };
  const hasFailureCue = rawLine => {
    if (hasPartialPassRatio(rawLine)) return true;
    const s = stripInlineMd(String(rawLine || '').replace(/\S+\.(?:[cm]?[jt]sx?|json|md|css|html|py|go|rs)\b/gi, ' '))
      .replace(/\b(?:0|zero|no|without(?:\s+any)?)\s+(?:test\s+|suite\s+)?(?:fail(?:ed|ures?|ing)?|errors?|regressions?|warnings?|issues?|problems?)\b/gi, ' ');
    return /\b(?:fail(?:ed|s|ure|ures|ing)?|broken|crash(?:ed|es|ing)?|do\s+not\s+deploy|don['’]t\s+deploy|not\s+ready|blocker|blocked|timed?\s*out|unverified)\b|[✗✘❌⚠]/i.test(s);
  };
  const normalizeCheckCandidate = rawItem => cleanVerificationText(
    String(rawItem || '').replace(/^\s*(?:(?:[-*•+]|\d+[.)])\s+|>\s*)*(?:[✓✔]|\[x\])?\s*/i, '')
  );
  const isPureTestPassText = text => {
    const c = normalizeCheckCandidate(text).replace(/^all\s+/i, '').trim();
    if (!c) return false;
    const m = TEST_PASS_RE.exec(c);
    return Boolean(m && m[0].trim().length === c.length);
  };
  const isPreservedCheckSegment = rawSeg => {
    if (!checkSet.size || hasPartialPassRatio(rawSeg)) return false;
    const c = normalizeCheckCandidate(rawSeg);
    if (!c) return false;
    if (checkSet.has(c.toLowerCase())) return true;
    const withoutAll = c.replace(/^all\s+/i, '').trim();
    return Boolean(withoutAll !== c && isPureTestPassText(withoutAll) && checkSet.has(withoutAll.toLowerCase()));
  };
  const isSupersededCheckLine = (rawLine, { inCheckedSection = false } = {}) => {
    if (!supersededTestPass || hasFailureCue(rawLine)) return false;
    const tm = /^\s*(?:[-*•+]\s+)?(?:[✓✔]|\[x\])\s+(.+)/i.exec(rawLine);
    if (tm && TEST_PASS_RE.test(tm[1])) return true;
    if (isPureTestPassText(rawLine)) return true;
    return Boolean(inCheckedSection && TEST_PASS_RE.test(rawLine));
  };
  const isEmptyNotCheckedValue = rawVal => {
    const c = cleanVerificationText(rawVal);
    return Boolean(c) && /^(?:none|nothing|n\/a|not applicable|no gaps?|nothing left(?: unchecked)?|all checked|无|没有|暂无)$/i.test(c);
  };
  const shouldStripNotCheckedValue = rawVal => {
    const cleaned = cleanVerificationText(rawVal);
    if (!cleaned) return false;
    if (stripEmptyNotChecked && isEmptyNotCheckedValue(cleaned)) return true;
    if (trimNonVerificationTail(cleaned) !== cleaned) return false;
    if (supersededNotChecked) return !/\b(?:do\s+not\s+deploy|don['’]t\s+deploy)\b/i.test(cleaned);
    if (!ncSet.size) return false;
    const parts = cleaned.split(/\s*(?:;|\|)\s*/).map(p => cleanVerificationText(p).replace(/^(?:and|or)\s+/i, '').trim()).filter(Boolean);
    return parts.length > 0 && parts.every(part => (stripEmptyNotChecked && isEmptyNotCheckedValue(part)) || ncSet.has(part.toLowerCase()));
  };

  const isCombinedHead = s => /^(?:checked\s*(?:&|and|\/)\s*not checked|verification\s*(?:&|and|\/)\s*(?:not checked|limitations?))$/i.test(s);
  const isCheckedHead = s => /^(?:checked|verification)$/i.test(s);
  const isNotCheckedHead = s => /^not checked(?:\s+(?:live|here|yet|by the agent))?$/i.test(s);
  const isDoneWhenHead = s => /^done when$/i.test(s);
  const CHECKED_LABEL_RE = /^(?:[-*•+]\s+)?(?:(?:\*\*|__)(?:✓\s*)?(?:checked|verification)\s*[:：]?(?:\*\*|__)\s*[:：]?|(?:✓\s*)?(?:checked|verification)\s*[:：])\s*$/i;
  const NOT_CHECKED_BOLD_LABEL_RE = /^(?:[-*•+]\s+)?(?:\*\*|__)not checked(?:\s+(?:live|here|yet|by the agent))?(?:\*\*|__)\s*$/i;
  const CHECKED_INLINE_RE = /^(?:[-*•+]\s+|>\s*)?(?:\*\*|__)?(?:✓\s*)?(?:checked|verification)(?:\*\*|__)?\s*[:：]\s*(.+)$/i;

  const lines = clean.split(/\r?\n/), out = [];
  const stack = [];
  let fence = '';
  const top = () => stack[stack.length - 1] || null;
  const target = () => (stack.length ? stack[stack.length - 1].keptBody : out);
  const markStripped = () => {
    for (const sec of stack) sec.sawStripped = true;
  };
  const flushTop = () => {
    const sec = stack.pop();
    if (!sec) return;
    const hasKeptContent = sec.keptBody.some(l => l.trim() !== '');
    const dest = target();
    if (hasKeptContent || !sec.sawStripped) {
      dest.push(sec.headerLine, ...sec.keptBody);
    } else if (stack.length) {
      stack[stack.length - 1].sawStripped = true;
    }
  };
  const flushFromLevel = lvl => {
    while (stack.length && stack[stack.length - 1].lvl >= lvl) flushTop();
  };
  const pushSection = (lvl, kind, headerLine, { headerIndent = 0, isBulletHeader = false } = {}) => {
    stack.push({
      lvl,
      kind,
      headerLine,
      headerIndent,
      isBulletHeader,
      keptBody:[],
      sawStripped:false,
      seenContent:false,
      afterBlank:false,
      ncBullets:false,
      ncSingleDone:false,
    });
  };

  for (const line of lines) {
    const fm = VERIFY_FENCE_RE.exec(line)?.[1];
    if (fm) {
      if (!fence) fence = fm;
      else if (fm[0] === fence[0] && fm.length >= fence.length) fence = '';
      if (top()) top().seenContent = true;
      target().push(line);
      continue;
    }
    if (fence) {
      if (top()) top().seenContent = true;
      target().push(line);
      continue;
    }

    const trimmed = line.trim();
    if (!trimmed) {
      if (top() && top().seenContent) top().afterBlank = true;
      target().push(line);
      continue;
    }

    const lineIndent = (/^\s*/.exec(line)?.[0] || '').length;
    if (top()?.lvl === 7) {
      if (top().isBulletHeader && lineIndent <= top().headerIndent) {
        flushTop();
      } else if (top().afterBlank && !VERIFY_BULLET_RE.test(line) && lineIndent < 2) {
        flushTop();
      }
    }

    const hm = /^(#{1,6})\s+(.+?)\s*$/.exec(trimmed);
    if (hm) {
      const lvl = hm[1].length;
      const title = stripInlineMd(hm[2].trim()).replace(/[:：]\s*$/, '').trim();
      flushFromLevel(lvl);
      if (isCombinedHead(title)) { pushSection(lvl, 'combined', line); continue; }
      if (isCheckedHead(title)) { pushSection(lvl, 'checked', line); continue; }
      if (isNotCheckedHead(title)) { pushSection(lvl, 'not-checked', line); continue; }
      if (isDoneWhenHead(title)) { pushSection(lvl, 'other-check', line); continue; }
      target().push(line);
      continue;
    }

    const ncLineMatch = NOT_CHECKED_LINE_RE.exec(line);
    const isNcStandaloneLabel = (ncLineMatch && !ncLineMatch[1].trim()) || NOT_CHECKED_BOLD_LABEL_RE.test(trimmed);
    const isCheckedStandaloneLabel = !isNcStandaloneLabel && CHECKED_LABEL_RE.test(trimmed);
    if (isNcStandaloneLabel || isCheckedStandaloneLabel) {
      flushFromLevel(7);
      pushSection(7, isNcStandaloneLabel ? 'not-checked' : 'checked', line, {
        headerIndent:lineIndent,
        isBulletHeader:/^\s*[-*•+]\s+/.test(line),
      });
      continue;
    }

    if (ncLineMatch && ncLineMatch[1].trim()) {
      if (top()) top().seenContent = true;
      if (shouldStripNotCheckedValue(ncLineMatch[1])) {
        markStripped();
        continue;
      }
      target().push(line);
      continue;
    }

    const cm = CHECKED_INLINE_RE.exec(trimmed);
    if (cm && cm[1].trim()) {
      if (top()) top().seenContent = true;
      const segs = cm[1].split(/\s*(?:;|·)\s*/).map(x => x.trim()).filter(Boolean);
      if (segs.length && segs.every(seg => isPreservedCheckSegment(seg) || isSupersededCheckLine(seg, { inCheckedSection:true }))) {
        markStripped();
        continue;
      }
      target().push(line);
      continue;
    }

    const cur = top();
    const activeKind = cur?.kind || '';
    if (activeKind === 'not-checked') {
      const bm = VERIFY_BULLET_RE.exec(line);
      let ncVal = null;
      if (bm && !cur.afterBlank && !cur.ncSingleDone) {
        cur.ncBullets = true;
        ncVal = bm[1];
      } else if (!bm && !cur.ncBullets && !cur.ncSingleDone && !cur.afterBlank) {
        cur.ncSingleDone = true;
        ncVal = trimmed;
      }
      cur.seenContent = true;
      if (ncVal !== null && shouldStripNotCheckedValue(ncVal)) {
        markStripped();
        continue;
      }
      target().push(line);
      continue;
    }

    if (activeKind === 'checked' || activeKind === 'combined') {
      cur.seenContent = true;
      if (isPreservedCheckSegment(line) || isSupersededCheckLine(line, { inCheckedSection:true })) {
        markStripped();
        continue;
      }
      target().push(line);
      continue;
    }

    if (cur) cur.seenContent = true;
    if (supersededTestPass) {
      const dw = DONE_WHEN_LINE_RE.exec(line);
      if (dw && /[✓✔]/.test(dw[1])) {
        const segs = dw[1].split(/\s*·\s*/).map(x => x.trim()).filter(Boolean);
        const keptSegs = segs.filter(seg => !isSupersededCheckLine(seg, { inCheckedSection:false }));
        if (keptSegs.length === 0) {
          markStripped();
          continue;
        }
        if (keptSegs.length < segs.length) {
          const prefixLen = line.length - dw[1].length;
          target().push(`${line.slice(0, prefixLen)}${keptSegs.join(' · ')}`);
          markStripped();
          continue;
        }
      }
    }
    if (isSupersededCheckLine(line, { inCheckedSection:false })) {
      markStripped();
      continue;
    }
    target().push(line);
  }

  flushFromLevel(0);
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// Strip a leading sentence (already shown in .lt-res-head) from a raw Markdown paragraph,
// handling inline Markdown wrappers around or spanning past the lead and optional inline Result:/Summary: prefixes.
function lnStripLeadFromMd(rawText, leadNorm) {
  const norm = x => String(x || '').replace(/\s+/g, ' ').trim();
  let src = String(rawText || '');
  if (!leadNorm || !src) return null;

  const plain0 = norm(stripInlineMd(src));
  if (!plain0.startsWith(leadNorm)) {
    const pm = /^(\s*)((?:\*\*|__|[*_`])?)\s*(?:fixed|changed|built|summary|key points|changes|result|结果|变更|摘要)\s*((?:\*\*|__|[*_`])?)\s*[:：]/i.exec(src);
    if (!pm) return null;
    const open = pm[2], closeBefore = pm[3];
    let rest = src.slice(pm[0].length);
    if (open && closeBefore !== open) {
      if (rest.startsWith(open)) rest = rest.slice(open.length).trimStart();
      else rest = open + rest.trimStart();
    } else {
      rest = rest.trimStart();
    }
    if (!norm(stripInlineMd(rest)).startsWith(leadNorm)) return null;
    src = rest;
  }
  if (norm(stripInlineMd(src)) === leadNorm) return { tail:'', leadMd:src.trim() };

  const stack = [];
  const top = () => stack[stack.length - 1];
  const hasClosing = (tok, from) => {
    if (tok === '`') {
      const nl = src.indexOf('\n', from), close = src.indexOf('`', from);
      return close !== -1 && (nl === -1 || close < nl);
    }
    if (tok === '**' || tok === '__') return src.indexOf(tok, from) !== -1;
    if (tok === '*') {
      for (let k = from; k < src.length; k++) {
        if (src[k] === '*') {
          let end = k;
          while (end < src.length && src[end] === '*') end++;
          if ((end - k) % 2 === 1 && !/\s/.test(src[k - 1] || '')) return true;
          k = end - 1;
        }
      }
      return false;
    }
    if (tok === '_') {
      for (let k = from; k < src.length; k++) {
        if (src[k] === '_') {
          let end = k;
          while (end < src.length && src[end] === '_') end++;
          if ((end - k) % 2 === 1 && !/\s/.test(src[k - 1] || '') && !/\w/.test(src[end] || '')) return true;
          k = end - 1;
        }
      }
      return false;
    }
    return false;
  };

  let i = 0, j = 0;
  while (i < src.length && j < leadNorm.length) {
    if ((j === 0 || leadNorm[j - 1] === ' ') && /\s/.test(src[i])) { i++; continue; }
    if (src[i] === '`') {
      if (top() === '`') { stack.pop(); i++; continue; }
      if (hasClosing('`', i + 1)) stack.push('`');
      i++; continue;
    }
    if (top() !== '`') {
      if (src[i] === '!' && src[i + 1] === '[') {
        const im = /^!\[[^\]]*\]\([^)]*\)/.exec(src.slice(i));
        if (im) {
          i += im[0].length;
          if (leadNorm[j] === ' ') j++;
          continue;
        }
      }
      if (src[i] === '[' && /^\[[^\]]+\]\([^)]*\)/.test(src.slice(i))) { stack.push('['); i++; continue; }
      if (src[i] === ']' && top() === '[') {
        const lm = /^\]\([^)]*\)/.exec(src.slice(i));
        if (lm) { stack.pop(); i += lm[0].length; continue; }
      }
      if (src[i] === '*') {
        if (top() === '**' && src.startsWith('**', i)) { stack.pop(); i += 2; continue; }
        if (top() === '*' && !/\s/.test(src[i - 1] || '')) { stack.pop(); i += 1; continue; }
        if (src.startsWith('**', i)) {
          if (hasClosing('**', i + 2)) stack.push('**');
          i += 2; continue;
        }
        if (!/\s/.test(src[i + 1] || '') && hasClosing('*', i + 1)) stack.push('*');
        i += 1; continue;
      }
      if (src[i] === '_') {
        const prevWord = /\w/.test(src[i - 1] || '');
        const isDbl = src.startsWith('__', i);
        const nextWord = /\w/.test(src[i + (isDbl ? 2 : 1)] || '');
        if (isDbl && top() === '__' && !nextWord) { stack.pop(); i += 2; continue; }
        if (!isDbl && top() === '_' && !nextWord && !/\s/.test(src[i - 1] || '')) { stack.pop(); i += 1; continue; }
        if (isDbl && !prevWord && !/\s/.test(src[i + 2] || '') && hasClosing('__', i + 2)) { stack.push('__'); i += 2; continue; }
        if (!isDbl && !prevWord && !/\s/.test(src[i + 1] || '') && hasClosing('_', i + 1)) { stack.push('_'); i += 1; continue; }
      }
    }
    if (leadNorm[j] === ' ') {
      if (/\s/.test(src[i])) {
        while (i < src.length && /\s/.test(src[i])) i++;
        j++; continue;
      }
      return null;
    }
    if (src[i] === leadNorm[j]) { i++; j++; continue; }
    return null;
  }
  if (j !== leadNorm.length) return null;

  // Consume any closing inline delimiters immediately ending the lead.
  let crossedSpace = false;
  while (stack.length && i < src.length) {
    let k = i;
    while (k < src.length && /[ \t]/.test(src[k])) k++;
    const t = top();
    if (t === '[' && src[k] === ']') {
      const lm = /^\]\([^)]*\)/.exec(src.slice(k));
      if (lm) { if (k > i) crossedSpace = true; stack.pop(); i = k + lm[0].length; continue; }
    }
    if ((t === '**' || t === '__') && src.startsWith(t, k)) { if (k > i) crossedSpace = true; stack.pop(); i = k + 2; continue; }
    if ((t === '*' || t === '_' || t === '`') && src[k] === t) { if (k > i) crossedSpace = true; stack.pop(); i = k + 1; continue; }
    break;
  }

  if (i < src.length && !crossedSpace && !/\s/.test(src[i])) return null;
  const tail = src.slice(i).trim();
  const closeLead = stack.length
    ? [...stack].reverse().map(t => (t === '[' ? (/\]\([^)]*\)/.exec(src.slice(i))?.[0] || '') : t)).join('')
    : '';
  const leadMd = `${src.slice(0, i).trim()}${closeLead}`;
  if (!tail) return { tail:'', leadMd };
  return { tail:stack.length ? `${stack.join('')}${tail}` : tail, leadMd };
}

// Render the full unfolded Markdown body of a result (paragraphs, lists, nested lists, code, tables, headings)
// after the leading sentence, keeping relative links clickable and avoiding duplicate preview figures.
function lnRenderFullMarkdown(p, l, s, rawText, lead, previewPaths, {
  stripChecked = false,
  stripNotChecked = false,
  checks = null,
  notChecked = '',
  notCheckedItems = null,
  supersededTestPass = false,
  supersededNotChecked = false,
  stripEmptyNotChecked = false,
  alreadyStripped = false,
  leadOut = null,
} = {}) {
  if (typeof parseMd !== 'function' || typeof blockHTML !== 'function' || typeof texPrep !== 'function') return null;
  let src = rawText;
  if (Array.isArray(s.tasks) && s.tasks.length && typeof withoutTaskSection === 'function') src = withoutTaskSection(src);
  if (!alreadyStripped) {
    src = lnStripResultBlocks(src, {
      stripChecked,
      stripNotChecked,
      checks,
      notChecked,
      notCheckedItems,
      supersededTestPass,
      supersededNotChecked,
      stripEmptyNotChecked,
    });
  }
  if (!src) return '';
  const prevDoc = typeof MDC !== 'undefined' ? MDC.doc : null;
  const prevSec = typeof MDC !== 'undefined' ? MDC.section : '';
  const prevPreview = typeof MDC !== 'undefined' ? MDC.previewLinks : false;
  const prevInter = typeof MDC !== 'undefined' ? MDC.interactive : false;
  try {
    if (typeof MDC !== 'undefined') {
      MDC.doc = s.detail ? { path:s.detail, kind:'detail' } : null;
      MDC.section = 'Result';
      MDC.previewLinks = false;
      MDC.interactive = false;
      MDC.taskIndex = 0;
      MDC.aboveSteps = false;
      MDC.questionText = '';
    }
    const norm = x => String(x || '').replace(/\s+/g, ' ').trim();
    const leadNorm = norm(lead);
    const setLeadHtml = md => {
      if (!leadOut || typeof inlineMd !== 'function' || !md) return;
      if (!/(?:^|[^!])\[[^\]]+\]\([^)]+\)/.test(String(md).replace(/`[^`\n]+`/g, 'x'))) return;
      const html = inlineMd(md, p);
      if (/<(?:a|button)\b/i.test(html)) leadOut.html = html;
    };
    let droppedLead = false;
    // Hints first folds the full solution; each piece outside and inside the fold renders as before.
    const renderChunk = chunk => {
      const blocks = parseMd(texPrep(chunk).replace(/^---\n/, '\n'), { breaks:true });
      const htmlParts = [];
      for (const b of blocks) {
        if (b.t === 'meta') continue;
        if (b.t === 'figure' && previewPaths.size) {
          const resolved = typeof mdPath === 'function' ? mdPath(b.src) : b.src;
          if (previewPaths.has(resolved) || previewPaths.has(b.src)) continue;
        }
        if (!droppedLead && leadNorm && b.t === 'p') {
          const stripped = lnStripLeadFromMd(b.text, leadNorm);
          if (stripped !== null) {
            droppedLead = true;
            setLeadHtml(stripped.leadMd);
            if (!stripped.tail) continue;
            htmlParts.push(blockHTML({ ...b, text:stripped.tail }, p));
            continue;
          }
          const isBoldResultLabel = /^(?:\*\*|__)(?:fixed|changed|built|summary|key points|changes|result|结果|变更|摘要)[:：]?(?:\*\*|__)[:：]?\s*$/i.test(b.text.trim());
          if (!isBoldResultLabel) droppedLead = true;
        } else if (!droppedLead && leadNorm && b.t === 'list' && Array.isArray(b.items) && b.items.length) {
          droppedLead = true;
          if (norm(stripInlineMd(b.items[0].text)) === leadNorm) {
            setLeadHtml(b.items[0].text);
            const rest = b.items.slice(1);
            if (!rest.length) continue;
            htmlParts.push(blockHTML({ ...b, items:rest }, p));
            continue;
          }
        }
        if (b.t === 'h') {
          const inner = typeof inlineMd === 'function' ? inlineMd(b.text, p) : esc(b.text);
          htmlParts.push(`<h4 class="lt-md-h" data-no-i18n>${inner}</h4>`);
        } else {
          htmlParts.push(blockHTML(b, p));
        }
      }
      return htmlParts.filter(Boolean).join('');
    };
    return hintedSay(s, src, renderChunk);
  } finally {
    if (typeof MDC !== 'undefined') {
      MDC.doc = prevDoc;
      MDC.section = prevSec;
      MDC.previewLinks = prevPreview;
      MDC.interactive = prevInter;
    }
  }
}

const LT_FB_CHIPS = ['Missed part of ask', 'Wrong detail', 'Too verbose', 'Layout issue'];

// ---------- Memory & project doc recall bar (reads-v2 design) ----------
const RC_DOC_PATH_RE = /^(?:docs\/(?:[^/.][^/]*\/)?|runbooks\/)[^/]+\.md$/i;
const RC_ENDING_RE = /\s*\((?:([A-Za-z0-9]+-\d+(?:\/\d+)*(?:[,;]\s*[A-Za-z0-9]+-\d+(?:\/\d+)*)*),\s*)?(\d{4}-\d{2}-\d{2})\)\s*$/;
const RC_IC_ECHO = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="4.1" cy="7.1" r="1.75" fill="currentColor"/><path d="M5.8 7.4c0 1.9-.9 3.1-2.5 3.7" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path class="arc" d="M8.6 4.6a4.6 4.6 0 0 1 0 6.8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path class="arc arc2" d="M11.2 2.6a7.4 7.4 0 0 1 0 10.8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" opacity=".55"/></svg>';
const RC_IC_DOC = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.2 1.9h5L12.6 5.3v8.1a.8.8 0 0 1-.8.8H4.2a.8.8 0 0 1-.8-.8V2.7a.8.8 0 0 1 .8-.8Z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M9 2v3.5h3.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M5.8 8.6h4.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M5.8 11.2h2.6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" opacity=".5"/></svg>';
const RC_IC_CHEV = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const RC_IC_LOCAL = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="3" width="12" height="8" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.5 13.5h5M8 11v2.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><path d="m5.8 7 1.5 1.5 3-3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const RC_IC_TRASH = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.8 4.3h10.4M6.4 4.3V2.9a.7.7 0 0 1 .7-.7h1.8a.7.7 0 0 1 .7.7v1.4M4.2 4.3l.6 8.6a1 1 0 0 0 1 .9h4.4a1 1 0 0 0 1-.9l.6-8.6M6.7 6.9v4.3M9.3 6.9v4.3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const RC_IC_X = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4.5 4.5 7 7m0-7-7 7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
