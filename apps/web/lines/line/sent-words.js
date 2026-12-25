// Words sent into a Run: yours, or an answer given for you. A long one shows its start and "…" until you open it. A row written before
// PenEcho kept them whole has only its first 300 characters, so it ends in "…" and the whole of it is with your Ask.
const SENT_SHOWN = 300, SENT_LINES = 8, SENT_CUT = /^(?:You (?:steered|replied|decided|answered)|Your Personal agent answered|Answered by the Orchestrator(?: with your answer)?): [\s\S]{300}$/;
const wholeEnd = text => text.replace(/[\uD800-\uDBFF]$/, '').trimEnd();
function sentStart(text) {
  const lines = text.split('\n'), head = lines.length > SENT_LINES + 2 ? lines.slice(0, SENT_LINES).join('\n') : text;
  return head.length > SENT_SHOWN + 60 ? wholeEnd(head.slice(0, SENT_SHOWN)) : wholeEnd(head);
}
const sentRowKey = (l, row) => `${l?.id || ''}:${row.i}`;
function sentRowHTML(row, l) {
  const text = String(row.text || '').trim(), start = sentStart(text);
  if (start === text) return `<p class="at-note is-sent" data-row="${row.i}" data-no-i18n>${esc(text)}</p>`;
  const open = Boolean(S.openSent?.has(sentRowKey(l, row)));
  return `<div class="at-note is-sent" data-row="${row.i}"><span data-no-i18n>${esc(open ? text : `${start}…`)}</span> <button type="button" class="link at-note-more" data-act="sent-more" data-line="${esc(l?.id || '')}" aria-expanded="${open}">${open ? 'Show less' : 'Show all'}</button></div>`;
}
// A note in Steps, one of those words or anything else.
function noteRowHTML(row, l) {
  if (row.sent) return sentRowHTML(row, l);
  return `<p class="at-note" data-row="${row.i}">${esc(SENT_CUT.test(row.text) ? `${wholeEnd(row.text)}…` : row.text)}</p>`;
}
// Changed in place: the row stays the one paintRows knows, and the button keeps the focus.
ACT['sent-more'] = el => {
  const p = project(), l = p && lineById(p, el.dataset.line), host = el.closest('[data-row]'), row = l && host && activityOf(p, l).rows.get(Number(host.dataset.row));
  if (!row) return;
  const set = S.openSent ||= new Set(), key = sentRowKey(l, row), open = !set.has(key), text = String(row.text || '').trim();
  if (open) set.add(key); else set.delete(key);
  $('span', host).textContent = open ? text : `${sentStart(text)}…`;
  el.textContent = open ? 'Show less' : 'Show all';
  el.setAttribute('aria-expanded', String(open));
  if (!open) host.scrollIntoView({ block:'nearest' });
};
