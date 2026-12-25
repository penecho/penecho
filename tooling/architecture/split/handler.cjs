"use strict";
// Cuts one long request handler into functions, one for each group of addresses. A group that does not answer returns NEXT, and the next
// one is asked. Statements keep their order and their text.
const fs = require("node:fs"), { analyze, ts } = require("./names.cjs");

// groups: [{ name, about, take:[first, last, …] }]: the statements by number, one number or [from, to]. Groups are asked in the order given.
function cutHandler({ file, within, groups, params = ["req", "res", "url"], keepFirst = 0, dry = false }) {
  const a = analyze(file), info = a.statements.find(one => one.names.includes(within)) || a.statements.find(one => a.text.slice(one.start, one.end).includes(within));
  let handler = null;
  const find = node => { if (handler) return; if (ts.isArrowFunction(node) && ts.isBlock(node.body) && node.body.statements.length > 20) { handler = node; return; } ts.forEachChild(node, find); };
  find(info.statement);
  const all = [...handler.body.statements], rest = all.slice(keepFirst), taken = new Set();
  const made = groups.map(group => ({ ...group, statements:group.take.flatMap(one => { const [from, to] = Array.isArray(one) ? one : [one, one]; return all.slice(from, to + 1).map((statement, i) => { if (taken.has(from + i) || from + i < keepFirst) throw new Error(`Statement ${from + i} is taken twice`); taken.add(from + i); return statement; }); }) }));
  if (taken.size !== rest.length) throw new Error(`Left out: ${all.map((_one, i) => i).filter(i => i >= keepFirst && !taken.has(i)).join(", ")}`);
  // A name made in one group and used in another would be lost.
  const owner = new Map(), problems = [];
  const names = binding => ts.isIdentifier(binding) ? [binding] : binding.elements.flatMap(one => ts.isOmittedExpression(one) ? [] : names(one.name));
  const declare = (statement, group) => { if (ts.isVariableStatement(statement)) for (const one of statement.declarationList.declarations) for (const name of names(one.name)) owner.set(a.checker.getSymbolAtLocation(name), { group, name:name.text }); else if (ts.isFunctionDeclaration(statement)) owner.set(a.checker.getSymbolAtLocation(statement.name), { group, name:statement.name.text }); };
  all.slice(0, keepFirst).forEach(statement => declare(statement, "(first)"));
  for (const group of made) for (const statement of group.statements) declare(statement, group.name);
  for (const group of made) for (const statement of group.statements) { const visit = node => { if (ts.isIdentifier(node)) { const known = owner.get(ts.isShorthandPropertyAssignment(node.parent) ? a.checker.getShorthandAssignmentValueSymbol(node.parent) : a.checker.getSymbolAtLocation(node)); if (known && known.group !== group.name && !(known.group === "(first)" && params.includes(known.name))) problems.push(`${group.name} uses ${known.name} of ${known.group}`); } ts.forEachChild(node, visit); }; visit(statement); }
  if (problems.length) throw new Error([...new Set(problems)].join("\n"));
  const functions = made.map(group => `// ${group.about}\nasync function ${group.name}(${params.join(", ")}) {${group.statements.map(statement => a.text.slice(statement.getFullStart(), statement.end)).join("")}\n  return NEXT;\n}`).join("\n\n");
  const chain = made.map(group => group.name).join(", "), first = rest[0].getFullStart(), last = rest.at(-1).end;
  const text = `${a.text.slice(0, info.start)}\n${functions}\n${a.text.slice(info.start, first)}\n  for (const routes of [${chain}]) if (await routes(${params.join(", ")}) !== NEXT) return;${a.text.slice(last)}`;
  if (!dry) fs.writeFileSync(file, text);
  return made.map(group => [group.name, group.statements.length, group.statements.length ? a.text.slice(group.statements[0].getFullStart(), group.statements.at(-1).end).split("\n").length : 0]);
}

module.exports = { cutHandler };
