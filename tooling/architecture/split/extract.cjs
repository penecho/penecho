"use strict";
// node extract.cjs plan.json — { file, root, parts:{ "new/file.js":{ head:"// words", names:[...] } } }
const fs = require("node:fs"), path = require("node:path"), { analyze, requires, relative, shift } = require("./names.cjs");
function extract({ root, file, parts, dry = false, reexport = true }) {
  const from = path.join(root, file), a = analyze(from), home = new Map();
  for (const [part, { names }] of Object.entries(parts)) for (const name of names) { if (!a.names.has(name)) throw new Error(`${file} has no top-level ${name}`); home.set(name, part); }
  // A statement moves as a whole, so every name it declares must go to the same place.
  // A statement that only runs (no name) moves when its text begins with one of the part's `runs`.
  const unnamed = new Map();
  for (const info of a.statements) if (!info.names.length) for (const [part, { runs = [] }] of Object.entries(parts)) if (runs.some(text => info.statement.getText(a.source).startsWith(text))) unnamed.set(info, part);
  // Names declared together move together: naming one is enough.
  for (const info of a.statements) { const part = info.names.map(name => home.get(name)).find(Boolean); if (part) for (const name of info.names) if (!home.has(name)) { home.set(name, part); parts[part].names.push(name); } }
  const problems = [], moving = a.statements.filter(info => unnamed.has(info) || info.names.some(name => home.has(name)));
  for (const info of moving) { const target = new Set(info.names.map(name => home.get(name) || "(stays)")); if (target.size > 1) problems.push(`declared together: ${info.names.join(", ")} → ${[...target].join(" / ")}`); }
  const out = new Map(), needed = new Map(Object.keys(parts).map(part => [part, new Set()]));
  for (const info of moving) for (const name of a.uses(info.statement).used) {
    const part = unnamed.get(info) || home.get(info.names[0]), target = home.get(name), known = a.names.get(name);
    if (target === part) continue;
    if (target) needed.get(part).add(name);
    else if (known.required) needed.get(part).add(name);
    else problems.push(`${info.names[0] || "a statement"} (${part}) needs ${name}, which stays in ${file}`);
    if (target && known.info.mutable) problems.push(`${info.names[0]} (${part}) uses ${name}, a let of ${target}`);
    if (!target && !known.required && known.info.mutable) problems.push(`  and ${name} is a let`);
  }
  if (problems.length) throw new Error([...new Set(problems)].join("\n"));
  for (const [part, { head = "", names }] of Object.entries(parts)) {
    const to = path.join(root, part), want = needed.get(part), { lines } = requires(a, new Set([...want].filter(name => !home.has(name))), to);
    for (const other of Object.keys(parts)) { const mine = [...want].filter(name => home.get(name) === other); if (mine.length) lines.push(`const { ${mine.sort().join(", ")} } = require("${relative(to, path.join(root, other))}");`); }
    const body = a.statements.filter(info => unnamed.get(info) === part || info.names.some(name => home.get(name) === part)).map(info => shift(a.text.slice(info.start, info.end), from, to).replace(/^\s*\n+/, "\n")).join("");
    out.set(part, `"use strict";\n${head ? `${head}\n` : ""}${lines.length ? `${lines.join("\n")}\n` : ""}${body.startsWith("\n") ? "" : "\n"}${body}\n\nmodule.exports = { ${[...names].filter(name => a.names.has(name)).join(", ")} };\n`);
  }
  // What stays: imports it no longer uses go, and the moved names it still uses come back as imports.
  const stays = a.statements.filter(info => !moving.includes(info)), still = new Set();
  for (const info of stays) for (const name of a.uses(info.statement).used) { still.add(name); if (home.has(name) && a.names.get(name).info.mutable) problems.push(`${file} still uses ${name}, a let of ${home.get(name)}`); }
  if (problems.length) throw new Error([...new Set(problems)].join("\n"));
  const back = Object.keys(parts).map(part => [part, [...still].filter(name => home.get(name) === part).sort()]).filter(([, names]) => names.length).map(([part, names]) => `const { ${names.join(", ")} } = require("${relative(from, path.join(root, part))}");`);
  let text = "", at = 0, lastRequire = null;
  const cuts = [];
  for (const info of moving) cuts.push([info.start, info.end, ""]);
  const used = new Set(); for (const info of a.statements) for (const name of a.uses(info.statement).used) used.add(name);
  for (const info of stays) if (info.kind === "variables" && info.names.length && info.names.every(name => a.names.get(name).required)) {
    lastRequire = info;
    const gone = info.names.filter(name => used.has(name) && !still.has(name));
    if (!gone.length) continue;
    const { lines } = requires(a, new Set(info.names.filter(name => !gone.includes(name))), from);
    cuts.push([info.statement.getStart(a.source), info.end, lines.join("\n")]);
  }
  // The moved names come back as imports before the first statement that stays and needs one.
  const needs = stays.find(info => !(info.kind === "variables" && info.names.every(name => a.names.get(name).required)) && [...a.uses(info.statement).used].some(name => home.has(name)));
  const above = needs && stays.filter(info => info.start < needs.start && info.kind === "variables" && info.names.length && info.names.every(name => a.names.get(name).required)).at(-1);
  const anchor = above?.end ?? lastRequire?.end ?? a.statements[0]?.end ?? 0;
  cuts.push([anchor, anchor, back.length ? `\n${back.join("\n")}` : ""]);
  cuts.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  for (const [start, end, value] of cuts) { text += a.text.slice(at, start) + value; at = end; }
  text += a.text.slice(at);
  out.set(file, text.replace(/\n{3,}/g, "\n\n"));
  if (!dry) for (const [name, value] of out) { fs.mkdirSync(path.dirname(path.join(root, name)), { recursive:true }); fs.writeFileSync(path.join(root, name), value); }
  return out;
}
module.exports = { extract };
if (require.main === module) { const out = extract(JSON.parse(fs.readFileSync(process.argv[2], "utf8"))); for (const [name, text] of out) console.log(name, text.split("\n").length); }
