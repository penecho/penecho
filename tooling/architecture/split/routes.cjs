"use strict";
// Cuts a long function that asks "is it this address? is it that one?" into functions for each group of addresses, asked in the same
// order. A group that has no answer returns NEXT. Works on a function anywhere in the file, by its name.
const fs = require("node:fs"), { analyze, ts } = require("./names.cjs");
const bound = binding => ts.isIdentifier(binding) ? [binding] : binding.elements.flatMap(one => ts.isOmittedExpression(one) ? [] : bound(one.name));

function functionNamed(a, name) {
  let found = null;
  const visit = node => { if (!found) { if (ts.isFunctionDeclaration(node) && node.name?.text === name) found = node; else ts.forEachChild(node, visit); } };
  visit(a.source);
  if (!found) throw new Error(`No function ${name}`);
  return found;
}
// What the function consists of: number, first line, lines, and how it begins.
function listStatements(file, name) {
  const a = analyze(file), fn = functionNamed(a, name), line = at => a.source.getLineAndCharacterOfPosition(at).line + 1;
  return [...fn.body.statements].map((one, i) => ({ i, line:line(one.getStart(a.source)), lines:line(one.end) - line(one.getStart(a.source)) + 1, text:one.getText(a.source).split("\n")[0] }));
}
// groups: [{ name, about, from, to }] by statement number, in order and without overlap. Statements in no group stay where they are.
function cutRoutes({ file, name, groups, next = "NEXT", dry = false }) {
  const a = analyze(file), fn = functionNamed(a, name), all = [...fn.body.statements], params = fn.parameters.map(one => one.getText(a.source)), made = [], problems = [];
  const owner = new Map();
  all.forEach((statement, i) => {
    const group = groups.find(one => i >= one.from && i <= one.to) || null;
    if (ts.isVariableStatement(statement)) for (const declaration of statement.declarationList.declarations) for (const one of bound(declaration.name)) owner.set(a.checker.getSymbolAtLocation(one), { name:one.text, group, fixed:Boolean(statement.declarationList.flags & ts.NodeFlags.Const) });
    if (ts.isFunctionDeclaration(statement)) owner.set(a.checker.getSymbolAtLocation(statement.name), { name:statement.name.text, group, fixed:true });
  });
  for (const group of groups) {
    const extra = new Set(), rows = all.slice(group.from, group.to + 1);
    for (const row of rows) { const visit = node => { if (ts.isIdentifier(node)) { const known = owner.get(node.parent && ts.isShorthandPropertyAssignment(node.parent) ? a.checker.getShorthandAssignmentValueSymbol(node.parent) : a.checker.getSymbolAtLocation(node)); if (known && known.group !== group) { if (known.group || !known.fixed) problems.push(`${group.name} uses ${known.name}`); else extra.add(known.name); } } ts.forEachChild(node, visit); }; visit(row); }
    made.push({ ...group, rows, takes:[...params, ...extra] });
  }
  if (problems.length) throw new Error([...new Set(problems)].join("\n"));
  const text = made.map(one => `  // ${one.about}\n  async function ${one.name}(${one.takes.join(", ")}) {\n${a.text.slice(one.rows[0].getFullStart(), one.rows.at(-1).end).replace(/^\n+/, "")}\n    return ${next};\n  }\n`).join("");
  let body = "", last = fn.body.getStart(a.source) + 1;
  // Groups that follow each other are asked in one line.
  for (let i = 0; i < made.length; i++) {
    const start = made[i].rows[0].getFullStart();
    let j = i; while (j + 1 < made.length && made[j + 1].from === made[j].to + 1) j++;
    const run = made.slice(i, j + 1);
    body += a.text.slice(last, start) + run.map(one => `\n    { const answer = await ${one.name}(${one.takes.join(", ")}); if (answer !== ${next}) return answer; }`).join("");
    last = run.at(-1).rows.at(-1).end; i = j;
  }
  const at = fn.getStart(a.source), out = a.text.slice(0, at).replace(/[ \t]*$/, "") + text + "  " + a.text.slice(at, fn.body.getStart(a.source) + 1) + body + a.text.slice(last);
  if (!dry) fs.writeFileSync(file, out);
  return made.map(one => `${one.name}(${one.takes.join(", ")}) ${a.text.slice(one.rows[0].getStart(a.source), one.rows.at(-1).end).split("\n").length}`);
}

module.exports = { cutRoutes, listStatements };
