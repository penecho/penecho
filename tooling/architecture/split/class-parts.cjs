"use strict";
// Cuts a large class into files of one subject each. A part takes every method from the one it starts with up to where the next part
// starts; its text does not change. packages/platform/class-parts.js puts the parts back on the class.
const fs = require("node:fs"), path = require("node:path"), { analyze, requires, relative, shift, ts } = require("./names.cjs");

const titled = name => name.replace(/(?:^|-)(\w)/g, (_all, letter) => letter.toUpperCase());
// parts: [{ name, about, from, also }], in the order the methods stand. keep: methods that stay with the constructor.
function classParts({ root, file, name, folder, parts, keep = [], dry = false }) {
  const from = path.join(root, file), a = analyze(from), info = a.statements.find(one => one.kind === "class" && one.statement.name.text === name);
  if (!info) throw new Error(`${file} has no class ${name}`);
  const members = [...info.statement.members], nameOf = member => ts.isConstructorDeclaration(member) ? "constructor" : member.name.getText(a.source), names = members.map(nameOf);
  const extra = new Map(parts.flatMap(part => (part.also || []).map(one => [one, part]))), stays = new Set(keep), starts = new Map(parts.map(part => [part.from, part])), home = new Map(), problems = [];
  for (const [first] of [...starts, ...extra].map(([key]) => [key])) if (!names.includes(first)) problems.push(`${name} has no ${first}`);
  let current = null;
  for (const member of members) { const own = nameOf(member); if (starts.has(own)) current = starts.get(own); const part = extra.get(own) || (stays.has(own) || own.startsWith("#") ? null : current); if (part) home.set(member, part); }
  const out = new Map(), still = new Set();
  for (const part of parts) {
    const to = path.join(root, folder, `${part.name}.js`), mine = members.filter(member => home.get(member) === part), used = new Set();
    for (const member of mine) {
      for (const one of a.uses(member).used) { used.add(one); if (!a.names.get(one).required) problems.push(`${nameOf(member)} (${part.name}) needs ${one}, which ${file} declares`); }
      if (/#\w+\s*\(|this\.#/.test(member.getText(a.source))) problems.push(`${nameOf(member)} (${part.name}) uses a private member`);
    }
    const { lines } = requires(a, used, to), body = mine.map(member => shift(a.text.slice(member.getFullStart(), member.end), from, to)).join("").replace(/^\s*\n/, "\n");
    // Inside a class its own name hides any import of the same name, so a part never takes one that its methods or the file use.
    const own = a.names.has(titled(part.name)) ? `${titled(part.name)}Part` : titled(part.name);
    out.set(`${folder}/${part.name}.js`, `"use strict";\n// ${part.about}\n${lines.length ? `${lines.join("\n")}\n` : ""}\nmodule.exports = class ${own} {${body}\n};\n`);
  }
  if (problems.length) throw new Error([...new Set(problems)].join("\n"));
  // The class keeps the rest, and the imports nothing here needs any more go.
  for (const one of a.statements) { if (one === info) { for (const member of members) if (!home.has(member)) for (const used of a.uses(member).used) still.add(used); if (info.statement.heritageClauses) for (const clause of info.statement.heritageClauses) for (const used of a.uses(clause).used) still.add(used); } else for (const used of a.uses(one.statement).used) still.add(used); }
  const cuts = [];
  for (const member of home.keys()) cuts.push([member.getFullStart(), member.end, ""]);
  let last = null;
  for (const one of a.statements) if (one.kind === "variables" && one.names.length && one.names.every(key => a.names.get(key).required)) {
    last = one;
    const gone = one.names.filter(key => !still.has(key));
    if (gone.length) cuts.push([one.statement.getStart(a.source), one.end, requires(a, new Set(one.names.filter(key => !gone.includes(key))), from).lines.join("\n")]);
  }
  const back = path.join(root, "packages/platform/class-parts.js");
  cuts.push([last.end, last.end, `\nconst { withParts } = require("${relative(from, back)}");`]);
  cuts.push([info.end, info.end, `\n\n// The rest of the class, by subject. Every part works on the same service.\nwithParts(${name}, [\n${parts.map(part => `  require("${relative(from, path.join(root, folder, `${part.name}.js`))}"),`).join("\n")}\n]);`]);
  cuts.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  let text = "", at = 0;
  for (const [start, end, value] of cuts) { text += a.text.slice(at, start) + value; at = end; }
  out.set(file, (text + a.text.slice(at)).replace(/\n{3,}/g, "\n\n"));
  if (!dry) for (const [one, value] of out) { fs.mkdirSync(path.dirname(path.join(root, one)), { recursive:true }); fs.writeFileSync(path.join(root, one), value); }
  return out;
}

module.exports = { classParts };
