"use strict";
// The state as each page needs it, and only what changed since the one it has.
const { filesKeyOf } = require("./state-inputs.js");

// ?for=rail and ?for=home: the state with less in it. What each leaves out is listed in docs/design/one-penecho/reports/S1-server.md.
const WORDS_KEPT = 240;
const firstWords = text => { const t = String(text ?? ""); return t.length > WORDS_KEPT ? `${t.slice(0, WORDS_KEPT).replace(/\s+\S*$/, "")}…` : t; };
// A result keeps its last paragraph: the page looks there for a question the agent ended on.
const lastParagraph = text => { const t = String(text ?? "").trim(), last = t.split(/\n\s*\n/).pop() || ""; return last.length > WORDS_KEPT * 2 ? `…${last.slice(-WORDS_KEPT * 2)}` : last === t ? t : `…\n\n${last}`; };
const shortWords = text => { const t = String(text ?? ""); return t.length > WORDS_KEPT ? { text:firstWords(t), clipped:true } : { text:t }; };
const RAIL_LINE = ["id", "slug", "code", "title", "parent", "parts", "orchestratorRef", "orchestratorRequest", "orchWorks", "orchestratedBy", "orchOwned", "asksYou", "schedule", "status", "landed", "closed", "archived", "archivedAt", "outdated", "todo", "queued", "running", "elsewhere", "branch", "codeFolder", "touched", "mergeOf", "commit", "readRevision", "readAlso", "createdAt", "updatedAt", "statusAt", "landedAt", "topicPath", "lastActivityAt", "pinned", "size"];
// How long the line's conversation is: the input of the last request its latest measured Work made. Null until a Work was measured.
// What the line's Works cost by the saved prices, for the sidebar card.
const lineCostOf = (service, project, slug, stations) => { const cost = service.orchestrator?.lineCost?.(project, slug, stations); return cost ? { cost } : {}; };
const conversationSize = stations => { for (let i = stations.length - 1; i >= 0; i--) { const input = stations[i].tokens?.lastRequest?.input; if (Number.isFinite(input) && input > 0) return input; } return null; };
// A line as the rail needs it: what it is called, where it stands, and the marks of its steps. An archived line has no steps here.
const railLine = l => ({ ...Object.fromEntries(RAIL_LINE.filter(k => l[k] !== undefined).map(k => [k, l[k]])), questions:l.questions.map(q => ({ ...q, text:firstWords(q.text) })),
  asking:l.asking ? { kind:l.asking.kind, agent:l.asking.agent, step:l.asking.step, since:l.asking.since, questions:l.asking.questions.slice(0, 1).map(q => ({ text:firstWords(q.text), options:[] })) } : null,
  stations:l.archived ? [] : l.stations.map(s => ({ id:s.id, index:s.index, kind:s.kind, state:s.state, ...(s.off ? { off:s.off } : {}), ...(s.reviewing ? { reviewing:true } : {}), unsent:s.unsent, finishedAsk:s.finishedAsk, reviewed:s.reviewed, ...(s.passed ? { passed:true } : {}), asked:s.asked, agent:s.agent })) });
const STATE_VIEWS = {
  rail(state) {
    return { format:2, view:"rail", rev:state.rev, project:state.project, deletionWarnings:state.deletionWarnings, lines:state.lines.map(railLine), landed:state.landed.map(railLine), backlog:state.backlog.map(railLine) };
  },
  home(state) {
    const station = s => { const text = shortWords(s.text), out = shortWords(s.out); return { ...s, text:text.text, out:out.text, ...(text.clipped || out.clipped ? { clipped:true } : {}) }; };
    const ask = a => ({ ...a, text:firstWords(a.text) });
    const line = ({ route:_r, routeWhy:_rw, routeParts:_rp, ...l }) => ({ ...l, stations:l.stations.map(station), ask:{ ...ask(l.ask), later:(l.ask.later || []).map(ask) }, result:{ ...l.result, text:lastParagraph(l.result.text) },
      ...(l.asking ? { asking:{ ...l.asking, questions:l.asking.questions.map(q => ({ ...q, text:firstWords(q.text) })) } } : {}) });
    const { files, artifacts, ...rest } = state;
    // Home draws no archived line: those come as the rail has them, enough to count and name them.
    // Canvases & files keeps only its count here, for its tab (N3).
    return { ...rest, view:"home", filesShown:files.filter(f => f.kind).length + artifacts.length, lines:state.lines.map(line), landed:state.landed.map(railLine), backlog:state.backlog.map(line) };
  },
  // A line's page (PE-559): that line whole, and the others as the rail has them, with what the page still reads of an open one: its
  // result's last paragraph, where the sidebar looks for a question, and which Works are turned off. Of the token counts, everything
  // but each Work's own record; of what was deleted, the lines.
  // The folder's files stay, for the line's files and its links; filesSince sends a page that has them only the ones that changed.
  line(state, { line } = {}) {
    const open = l => l.id === line || l.slug === line;
    const glance = l => { if (open(l)) return l; const r = railLine(l); return { ...r, stations:r.stations.map((s, i) => ({ ...s, off:l.stations[i].off })), result:{ text:lastParagraph(l.result?.text), files:[] } }; };
    const { records, ...tokens } = state.tokens || {}, deleted = state.deleted || {};
    return { ...state, view:"line", openLine:String(line || ""), tokens:state.tokens ? tokens : state.tokens, deleted:{ lines:deleted.lines || [], days:deleted.days },
      lines:state.lines.map(glance), landed:state.landed.map(l => (open(l) ? l : railLine(l))), backlog:state.backlog.map(glance) };
  },
};
// While agents work a file changes every few seconds, but which files there are seldom does. A page that has the list named `key`, with
// its newest file changed at `since`, is sent only the files changed since then (PE-559). A file put back with an older time is seen when the page next takes the whole list.
function filesSince(state, key, since) {
  if (!Array.isArray(state.files)) return state;
  const now = filesKeyOf(state.files);
  if (key !== now || !Number.isFinite(since)) return { ...state, filesKey:now };
  const { files, ...rest } = state;
  return { ...rest, filesKey:now, filesSince:files.filter(f => f.mtime >= since) };
}
module.exports = { lineCostOf, conversationSize, STATE_VIEWS, filesSince };
