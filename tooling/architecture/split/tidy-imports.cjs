"use strict";
// Takes imports a file no longer uses out of it, after its code moved to other files. node tidy-imports.cjs <file…>
const fs = require("node:fs"), path = require("node:path"), { analyze, ts } = require("./names.cjs");

function tidyImports(file, { dry = false } = {}) {
  const a = analyze(path.resolve(file)), used = new Set(), gone = [];
  for (const info of a.statements) for (const name of a.uses(info.statement).used) used.add(name);
  let out = "", last = 0;
  for (const info of a.statements) {
    if (info.kind !== "variables" || !info.names.length || !info.names.every(name => a.names.get(name).required) || info.names.every(name => used.has(name))) continue;
    const list = info.statement.declarationList.declarations, keep = [];
    for (const declaration of list) {
      if (ts.isIdentifier(declaration.name)) { if (used.has(declaration.name.text)) keep.push(declaration.getText(a.source)); else gone.push(declaration.name.text); continue; }
      if (!ts.isObjectBindingPattern(declaration.name)) { keep.push(declaration.getText(a.source)); continue; }
      const stay = declaration.name.elements.filter(one => !ts.isIdentifier(one.name) || used.has(one.name.text) || (gone.push(one.name.text), false));
      if (stay.length) keep.push(`{ ${stay.map(one => one.getText(a.source)).join(", ")} } = ${declaration.initializer.getText(a.source)}`);
    }
    const from = info.statement.getStart(a.source);
    out += a.text.slice(last, from); last = info.end;
    if (keep.length) out += `const ${keep.join(", ")};`; else if (a.text[last] === "\n") last++;
  }
  out += a.text.slice(last);
  if (gone.length && !dry) fs.writeFileSync(path.resolve(file), out);
  return gone;
}

module.exports = { tidyImports };
if (require.main === module) for (const file of process.argv.slice(2)) { const gone = tidyImports(file); if (gone.length) console.log(`${file}: ${gone.join(", ")}`); }
