"use strict";
// The lines at the top of a file between --- and ---.

// A Line that is an Autopilot/Orchestrator Line ("orchestrator: yes" only).
const isAutopilotLine = front => /^(?:yes|true)$/i.test(String(front?.orchestrator || ""));
// A Line that can have sub-lines: an Orchestrator Line, or a regular Line where one Work was sent to the Orchestrator ("orchestrator works").
const ORCH_WORKS = "orchestrator works";
const orchestratorHost = front => isAutopilotLine(front) || /^(?:yes|true)$/i.test(String(front?.[ORCH_WORKS] || ""));
function orchestratorParents(fronts) {
  const byId = new Map(), parents = new Map();
  for (const [slug, front] of fronts) {
    if (front.id) byId.set(front.id, byId.has(front.id) ? "" : slug);
  }
  for (const [slug, front] of fronts) {
    const parent = front["orchestrated by slug"] || byId.get(front["orchestrated by"]);
    if (parent && orchestratorHost(fronts.get(parent))) parents.set(slug, parent);
  }
  return parents;
}
// ---------- Front matter ----------
// YAML 1.2 single-line scalar quoting: quote values that start with a reserved/indicator character
// (such as @ in "@claude"), contain ": " or " #", end with ":", have outer whitespace, or contain control/line chars.
const YAML_UNSAFE_START = /^[,[\]{}#&*!|>'"%@`]|^[-?:](?:\s|$)|^(?:---|\.\.\.)(?:\s|$)/;
const YAML_UNSAFE_BODY = /:(?:\s|$)|\s#|[\r\n\t\x00-\x1f\x7f\u0085\u2028\u2029]|^\s|\s$/;
function formatFrontValue(value) {
  const s = String(value);
  if (!s) return '""';
  if (YAML_UNSAFE_START.test(s) || YAML_UNSAFE_BODY.test(s)) {
    return JSON.stringify(s).replace(/\u0085/g, "\\u0085").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  }
  return s;
}
function formatFrontLine(key, value) {
  return `${key}: ${formatFrontValue(value)}`;
}
function parseFrontValue(raw) {
  const s = String(raw || "").trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    try { return JSON.parse(s); } catch {
      if (/^"(?:[^"\\]|\\.)*"$/.test(s)) return s.slice(1, -1).replace(/\\(["\\])/g, "$1");
      return s;
    }
  }
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  return s;
}
// Break V8 SlicedString parent pointers when extracting short metadata from large Markdown files (50–250 KB),
// so cached Line/station objects never pin evicted raw file contents in memory.
function detachString(s) {
  return typeof s === "string" && s.length >= 13 ? Buffer.from(s, "utf8").toString("utf8") : s;
}
function splitFront(md) {
  const text = String(md || "");
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { front:{}, order:[], body:text };
  const detach = text.length > 1024;
  const front = {}, order = [];
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([\w][\w -]*):\s*(.*)$/);
    if (kv) {
      const k = detach ? detachString(kv[1]) : kv[1];
      const v = parseFrontValue(kv[2]);
      front[k] = detach ? detachString(v) : v;
      order.push(k);
    }
  }
  return { front, order, body:text.slice(m[0].length) };
}
function setFront(md, patch) {
  const { front, order, body } = splitFront(md);
  for (const [key, value] of Object.entries(patch)) {
    if (value === null || value === undefined || value === "") { delete front[key]; const i = order.indexOf(key); if (i >= 0) order.splice(i, 1); }
    else { if (!(key in front)) order.push(key); front[key] = String(value); }
  }
  const lines = order.map(key => formatFrontLine(key, front[key]));
  return `${lines.length ? `---\n${lines.join("\n")}\n---\n\n` : ""}${body.replace(/^\n+/, "")}`;
}

module.exports = { isAutopilotLine, ORCH_WORKS, orchestratorHost, orchestratorParents, YAML_UNSAFE_START, YAML_UNSAFE_BODY, formatFrontValue, formatFrontLine, parseFrontValue, splitFront, setFront };
