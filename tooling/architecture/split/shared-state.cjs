"use strict";
// Turns top-level variables that change, or that are made late, into properties of one shared object, so the code that uses them can live
// in another file and still see the value of now. `let MODEL = x` becomes `current.MODEL = x`, and every use of MODEL becomes current.MODEL.
const fs = require("node:fs"), { analyze, ts } = require("./names.cjs");

// objects: { current:["MODEL", …], app:["server", …] }
function shareState({ file, objects, dry = false }) {
  const a = analyze(file), home = new Map(Object.entries(objects).flatMap(([object, names]) => names.map(name => [name, object]))), cuts = [];
  for (const name of home.keys()) if (!a.names.has(name)) throw new Error(`No top-level ${name}`);
  const symbols = new Map([...home.keys()].map(name => [name, a.names.get(name).node]));
  for (const info of a.statements) if (info.kind === "variables" && info.names.some(name => home.has(name))) {
    const list = info.statement.declarationList;
    if (!info.names.every(name => home.has(name)) || list.declarations.some(one => !ts.isIdentifier(one.name))) throw new Error(`Declared with others: ${info.names.join(", ")}`);
    cuts.push([info.statement.getStart(a.source), list.declarations[0].name.getStart(a.source), ""]);
    list.declarations.forEach((one, i) => {
      const at = one.name.getStart(a.source), value = one.initializer ? "" : " = undefined";
      cuts.push([at, one.name.end, `${home.get(one.name.text)}.${one.name.text}${value}`]);
      if (i) { const before = list.declarations[i - 1].end; cuts.push([before, before + a.text.slice(before, at).indexOf(",") + 1, ";"]); }
    });
  }
  const visit = node => {
    if (ts.isIdentifier(node) && home.has(node.text) && symbols.get(node.text) !== node) {
      const shorthand = ts.isShorthandPropertyAssignment(node.parent), symbol = shorthand ? a.checker.getShorthandAssignmentValueSymbol(node.parent) : a.checker.getSymbolAtLocation(node);
      if (symbol?.valueDeclaration?.name === symbols.get(node.text)) cuts.push([node.getStart(a.source), node.end, `${shorthand ? `${node.text}:` : ""}${home.get(node.text)}.${node.text}`]);
    }
    ts.forEachChild(node, visit);
  };
  visit(a.source);
  cuts.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  let text = "", at = 0;
  for (const [start, end, value] of cuts) { if (start < at) throw new Error(`Two changes at ${start}`); text += a.text.slice(at, start) + value; at = end; }
  text += a.text.slice(at);
  if (!dry) fs.writeFileSync(file, text);
  return { text, changes:cuts.length };
}

module.exports = { shareState };
