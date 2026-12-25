"use strict";
// What a finished Run says, cut down for the chat: its opening, the files it made, what it asks the person and what could come next.
// No model reads the result: these are word rules, so a notice costs nothing and arrives with the status change.
const path = require("node:path");
const F = require("../projects/format.js");

// `shown` is how many questions a card opens with; the rest sit behind its "All N questions" button.
const MOST = { summary:700,more:420,links:5,asks:12,next:3,questions:20,shown:4,text:200000,line:4000 };

// Markdown links of one line, in one pass: a result with thousands of unclosed "[" or "](" costs no more than its length.
function linksOf(line) {
  const found = [];
  let open = -1;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "\\") { i++; continue; }
    if (ch === "[") { if (open < 0) open = i; continue; }
    if (ch !== "]") continue;
    const start = open,close = i;
    open = -1;
    if (start < 0 || line[i+1] !== "(") continue;
    let at = i+2, href = "", closed = false;
    if (line[at] === "<") {
      const end = line.indexOf(">",at);
      if (end < 0) { i = line.length; break; }
      href = line.slice(at+1,end);
      closed = line[end+1] === ")";
      at = end+1;
    } else {
      let depth = 1;
      for (; at < line.length; at++) {
        const c = line[at];
        if (c === "(") depth++;
        else if (c === ")" && --depth === 0) { closed = true; break; }
        else if (c === " " || c === "\t") break;
      }
      href = line.slice(i+2,at);
      // [name](file "title")
      if (!closed && line[at+1] === '"') {
        const quote = line.indexOf('"',at+2);
        if (quote > 0 && line[quote+1] === ")") { closed = true; at = quote+1; }
      }
    }
    // What was read is not read again, whether it made a link or not.
    i = at;
    if (!closed || !href) continue;
    const image = line[start-1] === "!";
    found.push({ start:image ? start-1 : start,end:at+1,image,name:line.slice(start+1,close).replace(/\\([\\()[\]])/g,"$1"),href });
  }
  return found;
}
function plain(line) {
  line = String(line || "");
  if (!line.includes("](")) return line;
  let out = "", from = 0;
  for (const link of linksOf(line)) {
    out += line.slice(from,link.start)+(link.image ? "" : link.name);
    from = link.end;
  }
  return out+line.slice(from);
}
const bare = line => plain(line).replace(/^\s*(?:[-*+]|\d+[.)])\s+/,"").replace(/^\[[ xX]\]\s*/,"").replace(/[*_`]/g,"").trim();

// A link written in a Run file points from that file. The page opens files by their path in the project's docs folder.
function linkOf(link,base) {
  const label = String(link.name || "").trim() || String(link.href).split("/").pop();
  if (/^https?:\/\//i.test(link.href)) return { label,url:link.href };
  if (/^[a-z][a-z0-9+.-]*:/i.test(link.href) || link.href.startsWith("#")) return null;
  const file = path.posix.normalize(path.posix.join(base,decodeURI(link.href.split("#")[0])));
  if (!file || file === "." || file.startsWith("..") || file.startsWith("/")) return null;
  return { label,path:file,...(link.image ? { image:true } : {}) };
}

function outsideCode(text) {
  const lines = [];
  let fence = "";
  for (let line of String(text || "").slice(0,MOST.text).split(/\r?\n/)) {
    if (line.length > MOST.line) line = line.slice(0,MOST.line);
    const mark = /^\s*(```+|~~~+)/.exec(line)?.[1];
    if (mark && (!fence || mark.startsWith(fence))) { fence = fence ? "" : mark.slice(0,3); continue; }
    if (!fence) lines.push(line);
  }
  return lines;
}

// The opening of a result is its answer: its first paragraph, and the next ones while they stay short. It ends at the first
// heading or table, and lines that only name a file are left to the file buttons.
function summaryOf(lines) {
  const paragraphs = [];
  let current = [];
  const close = () => { if (current.length) paragraphs.push(current.join("\n")); current = []; };
  for (const line of lines) {
    if (/^\s*(?:#{1,6}\s|\|)/.test(line)) { if (paragraphs.length || current.length) break; continue; }
    if (/^\s*(?:[-*+]\s+)?!?\[[^\]]*\]\([^)]+\)/.test(line)) continue;
    if (!line.trim()) close();
    else current.push(plain(line));
  }
  close();
  let text = "";
  for (const p of paragraphs) {
    if (text && text.length+p.length > MOST.more) break;
    text += (text ? "\n\n" : "")+p;
  }
  // A last line that only announces a list or table says nothing without it.
  text = text.replace(/(?:^|\n\n)[^\n]*[:：]\**\s*$/,"").trim() || text;
  if (text.length <= MOST.summary) return text;
  // One very long paragraph: whole sentences only, never a cut word.
  const sentences = text.match(/[^.!?。！？\n]+[.!?。！？]+|\S[^\n]*$/gm) || [];
  let out = "";
  for (const s of sentences) {
    if (out && out.length+s.length > MOST.summary) break;
    out += s;
  }
  return out.trim();
}

// What the person is asked, whatever the Run's status says: a sentence ending in a question mark, and each item under a
// heading that hands the decision to them ("Yours to decide", "待你决定").
const DECIDE = /^(?:(?:it'?s |these are |still )?yours? to (?:decide|choose|answer|confirm)|(?:your|open|pending) (?:decisions?|questions?|call)|decisions? (?:for you|needed|you need to make)|(?:needs?|waiting (?:for|on)) your (?:decision|answer|reply|input|call)s?|questions? for you|(?:待|等|需要?|请|由)(?:你|您)(?:来)?(?:决定|确认|回复|回答|选择|拍板)|待(?:决定|确认|回复)(?:事项|的事项|的问题)?|(?:未决|待定)(?:问题|事项))[:：]?$/i;
const CJK = /[㐀-鿿]/;
function asksOf(lines) {
  const asks = [];
  let deciding = false;
  for (const line of lines) {
    if (/^\s*(?:>|\|)/.test(line)) continue;
    const head = /^\s*#{1,6}\s+(.*)$/.exec(line) || /^\s*\*\*([^*]+)\*\*\s*$/.exec(line);
    if (head) { deciding = DECIDE.test(bare(head[1])); continue; }
    let text = bare(line);
    if (!text || asks.includes(text)) continue;
    const item = deciding && /^\s*(?:[-*+]|\d+[.)])\s+/.test(line);
    if (item) {
      // A long decision keeps its opening sentences.
      if (text.length > 300) text = (text.slice(0,300).match(/^.*[.!?。！？]/s)?.[0] || text.slice(0,300)).trim();
    } else if (text.length < (CJK.test(text) ? 3 : 8) || text.length > 300 || !/[?？]\)?$/.test(text)) continue;
    if (asks.includes(text)) continue;
    asks.push(text);
    if (asks.length === MOST.asks) break;
  }
  return asks;
}

function presentResult({ text = "",next = [],base = "" } = {}) {
  const meta = F.takeMeta(text), lines = outsideCode(meta.text);
  const links = [];
  for (const link of lines.flatMap(line => line.includes("](") ? linksOf(line) : [])) {
    let item = null;
    try { item = linkOf(link,base); } catch { /* A broken link is left out. */ }
    if (!item || links.some(l => (l.path || l.url) === (item.path || item.url))) continue;
    links.push(item);
    if (links.length === MOST.links) break;
  }
  const steps = [...(Array.isArray(next) ? next : []),...(meta.next || [])]
    .filter(n => n?.label && n?.ask).map(n => ({ label:String(n.label).slice(0,60),ask:String(n.ask).slice(0,2000) }));
  return { summary:summaryOf(lines),links,asks:asksOf(lines),
    next:steps.filter((n,i) => steps.findIndex(x => x.label === n.label) === i).slice(0,MOST.next) };
}

// The Run whose result is the Task's answer: the newest finished one that is not a review of another Run.
function resultOfTask(service,project,slug,doc) {
  const done = doc.steps.filter(s => F.AGENT_LIKE(s) && s.done && !s.off).reverse();
  const reviews = s => Boolean(s.reviewOf) || F.challengeOf(doc.steps,s)?.role === "brief" ||
    /^(?:review|verify|check)/.test(F.workflowOf(doc.steps,s)?.step || "");
  // The newest few only: a Task with hundreds of Runs costs a notice no more than a short one.
  for (const step of [...done.filter(s => !reviews(s)).slice(0,3),...done.filter(reviews).slice(0,1)]) {
    const rel = service.stepDetail(project,slug,step);
    if (!service.store.exists(project,rel)) continue;
    const detail = service.detailOf(project,rel);
    if (!detail.result?.text) continue;
    let next = [];
    try { next = JSON.parse(detail.front?.next || "[]"); } catch { /* Old or hand-edited front matter. */ }
    return { work:step.id,...presentResult({ text:detail.result.text,next,base:path.posix.dirname(rel) }) };
  }
  return null;
}
module.exports = { presentResult,resultOfTask,MOST };
