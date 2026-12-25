"use strict";

// What an agent is doing right now, in a few plain words: for the task list, the map and the Work's own page.
const clip = (value, max) => { const text = String(value ?? ""); return text.length > max ? `${text.slice(0, max)}…` : text; };
const oneLine = (value, max = 160) => clip(String(value ?? "").replace(/\s+/g, " ").trim(), max);

function stripCdPrefix(command) {
  let text = String(command || "").trim();
  while (/^cd\s+(?:"[^"]*"|'[^']*'|[^\s;&|]+)\s*(?:&&|;)\s*/.test(text)) {
    text = text.replace(/^cd\s+(?:"[^"]*"|'[^']*'|[^\s;&|]+)\s*(?:&&|;)\s*/, "").trim();
  }
  return text;
}
// A command in plain words: which file it reads or writes, or which script or program it runs. Never the whole command.
const SHELL_LISTS = /^(?:ls|find|fd|tree|du|pwd)\b/, SHELL_READS = /^(?:cat|sed\s+-n|head|tail|nl|less|bat|wc)\s/, SHELL_EDITS = /^(?:sed|perl)\s(?:.*\s)?-\w*i/;
const SHELL_WORDS = /^(?:for|while|until|if|case|echo|printf|export|set|source|test|true|false|time|exec|eval|sudo|env)$/, SCRIPT = /\.(?:[cm]?[jt]s|py|sh|rb|pl|php|go|swift)$/i;
function commandWords(command) {
  const first = String(command || "").replace(/^(?:[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|\S*)\s+)+/, "").split(/\s*(?:&&|\|\||[;|\n])\s*/)[0].trim();
  const words = first.split(/\s+/).map(w => w.replace(/^["']|["']$/g, "")), base = w => oneLine(String(w).split(/[\\/]/).pop(), 80);
  const file = () => base(words.slice(1).findLast(w => /[\w-]\.\w+$/.test(w) && !w.startsWith("-")) || ""), about = (verb, name) => `${verb} ${name || "files"}`;
  if (SHELL_LISTS.test(first)) return "Looking through files";
  if (SHELL_EDITS.test(first)) return about("Editing", file());
  if (SHELL_READS.test(first)) { const to = /(?:^|\s)>{1,2}\s*["']?([^\s"'<>&]+)/.exec(first)?.[1]; return to && to !== "/dev/null" ? about("Writing", base(to)) : about("Reading", file()); }
  if (words[0] === "sleep") return "Waiting";
  const script = words.find(w => SCRIPT.test(w)) || (/^(?:npm|pnpm|yarn|bun)$/.test(words[0]) && words[1] === "run" ? words[2] : ""), name = base(script || words[0] || "");
  return !SHELL_WORDS.test(name) && /^[\w.:@+-]{1,60}$/.test(name) ? `Running ${name}` : "Running a command";
}
// A few plain words for the map and the work's detail file: what is it doing right now?
function nowFrom(row) {
  if (row.kind === "retry") return oneLine(row.text, 140);
  if (row.kind === "say") return oneLine(row.text.split("\n")[0], 140);
  if (row.kind !== "tool") return "";
  if (row.summary) return oneLine(row.summary, 120);
  if (row.verb === "Ran" && row.target) {
    const clean = stripCdPrefix(row.target);
    if (/\$(?:env:)?PENECHO_ORCH_HELPER|process\.env\.PENECHO_ORCH_HELPER|orch-call\.js/.test(clean)) return "Updating Orchestrator";
    if (/\$(?:env:)?PENECHO_BROWSER_HELPER|process\.env\.PENECHO_BROWSER_HELPER|browser-call\.js|playwright|chromium/i.test(clean)) return "Checking page in browser";
    if (/node --test|npm (?:run )?test|pytest|jest|vitest|cargo test|go test/.test(clean)) return "Running tests";
    if (/npm run (?:build|check|lint|typecheck)|node --check|\btsc\b/.test(clean)) return "Checking build";
    const git = clean.match(/^git\s+(?:-[Cc]\s+\S+\s+|--[\w-]+(?:=\S+)?\s+)*([a-z][\w-]*)/);
    if (git) return `Checking git ${git[1]}`;
    if (/^(?:rg|grep)\b/.test(clean)) return "Searching code";
    return commandWords(clean);
  }
  const target = row.target ? (row.code ? oneLine(stripCdPrefix(row.target), 80) : oneLine(String(row.target).split(/[\\/]/).pop(), 80)) : "";
  const verb = { Read:"Reading", Wrote:"Writing", Edited:"Editing", Ran:"Running", "Searched for":"Searching for", "Looked for":"Looking for", "Searched the web for":"Searching the web for", Opened:"Opening", "Asked a helper to":"Asking a helper to", "Updated its plan":"Planning" }[row.verb] || row.verb;
  return target ? `${verb} ${target}` : verb;
}

module.exports = { clip, oneLine, stripCdPrefix, nowFrom };
