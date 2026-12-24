"use strict";
// Opens one giant closure, function createX(…) { …hundreds of inner functions… }, into parts. The inner functions move, in groups, into
// files that each hold one installer: module.exports = function install(x) { … Object.assign(x, { what others need }); }. What the parts
// share lives on one object. Names are resolved by the TypeScript checker; an inner name of a part stays a plain name inside it.
const fs = require("node:fs"), path = require("node:path"), { analyze, requires, relative, ts } = require("./names.cjs");

const bound = binding => ts.isIdentifier(binding) ? [binding] : binding.elements.flatMap(one => ts.isOmittedExpression(one) ? [] : bound(one.name));
const isAssigned = node => {
  const parent = node.parent;
  if (ts.isBinaryExpression(parent) && parent.left === node && parent.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && parent.operatorToken.kind <= ts.SyntaxKind.LastAssignment) return true;
  return (ts.isPrefixUnaryExpression(parent) || ts.isPostfixUnaryExpression(parent)) && [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(parent.operator);
};
const isFunction = node => ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) || ts.isMethodDeclaration(node) || ts.isAccessor(node) || ts.isClassLike(node);

// parts: [{ name, about, from, also:[…], not:[…] }]: a part takes what can move from the statement that declares `from` up to the next part's.
function openClosure({ root, file, within, shared, folder, parts, dry = false }) {
  const a = analyze(path.join(root, file)), info = a.statements.find(one => one.names.includes(within)), fn = info.statement, checker = a.checker;
  if (!ts.isFunctionDeclaration(fn)) throw new Error(`${within} is no function`);
  const statements = [...fn.body.statements], symbols = new Map(), problems = [];
  const know = (identifier, one) => symbols.set(checker.getSymbolAtLocation(identifier), { name:identifier.text, ...one, mutable:false, users:new Set() });
  for (const parameter of fn.parameters) for (const one of bound(parameter.name)) know(one, { param:true });
  const kept = statements.map(statement => {
    const row = { statement, names:[], part:null };
    if (ts.isFunctionDeclaration(statement)) { row.names = [statement.name.text]; know(statement.name, { row, fn:true }); }
    else if (ts.isVariableStatement(statement)) for (const declaration of statement.declarationList.declarations) for (const one of bound(declaration.name)) { row.names.push(one.text); know(one, { row }); }
    return row;
  });
  const symbolAt = node => checker.getSymbolAtLocation(node) && ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node ? checker.getShorthandAssignmentValueSymbol(node.parent) : checker.getSymbolAtLocation(node);
  // Every use of a shared name: where, and whether it happens while the closure is being made or later.
  const usesOf = node => { const found = []; const visit = (at, later) => { if (ts.isIdentifier(at)) { const known = symbols.get(symbolAt(at)); if (known) found.push({ node:at, known, later }); } const deeper = later || isFunction(at); ts.forEachChild(at, child => visit(child, deeper)); }; ts.forEachChild(node, child => visit(child, isFunction(node))); return found; };
  for (const row of kept) { row.uses = usesOf(row.statement); for (const use of row.uses) if (isAssigned(use.node)) use.known.mutable = true; }
  // What may move: functions, and constants that are made without running anything of the closure.
  const movable = row => ts.isFunctionDeclaration(row.statement) || (ts.isVariableStatement(row.statement) && row.uses.every(use => use.later || row.names.includes(use.known.name)));
  const at = name => { const i = kept.findIndex(row => row.names.includes(name)); if (i < 0) throw new Error(`${within} has no ${name}`); return i; };
  const starts = parts.map(part => part.from ? at(part.from) : -1);
  parts.forEach((part, i) => {
    const later = starts.filter(start => start > starts[i]), end = Math.min(kept.length, ...later), not = new Set(part.not || []);
    if (part.from) for (let k = starts[i]; k < end; k++) if (!kept[k].part && !kept[k].names.some(name => not.has(name)) && movable(kept[k])) kept[k].part = part;
  });
  for (const part of parts) for (const name of part.also || []) { const row = kept[at(name)]; if (!movable(row)) problems.push(`${name} runs while the closure is made; it cannot move`); row.part = part; }
  const partOf = known => known.param ? null : known.row.part;
  for (const row of kept) for (const use of row.uses) use.known.users.add(row.part);
  const outside = known => [...known.users].some(part => part !== partOf(known));
  // A changing name that more than one place uses becomes a property; any other keeps its name where it is made.
  const property = known => known.mutable && outside(known);
  const refer = (known, part) => property(known) || partOf(known) !== part;
  const rename = (row, part, from, to) => {
    const edits = [];
    for (const { node, known } of row.uses) {
      if (node.getStart(a.source) < from || node.end > to) continue;
      const declares = ts.isVariableDeclaration(node.parent) && node.parent.name === node || ts.isBindingElement(node.parent) && node.parent.name === node || ts.isFunctionDeclaration(node.parent) && node.parent.name === node;
      if (declares) continue;
      const inMain = part === null, far = inMain ? property(known) : refer(known, part);
      if (!far) continue;
      const value = `${shared}.${known.name}`;
      edits.push([node.getStart(a.source), node.end, ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node ? `${node.text}:${value}` : value]);
    }
    return edits;
  };
  const apply = (from, to, edits) => { let out = "", last = from; for (const [start, end, value] of edits.sort((x, y) => x[0] - y[0])) { out += a.text.slice(last, start) + value; last = end; } return out + a.text.slice(last, to); };
  // The text of a statement in its new place: a changing name used elsewhere is set on the shared object instead of declared.
  const textOf = (row, part) => {
    const { statement } = row, from = statement.getFullStart(), edits = rename(row, part, from, statement.end);
    const shares = row.names.map(name => [...symbols.values()].find(one => one.row === row && one.name === name)).filter(property);
    if (shares.length) {
      const list = statement.declarationList.declarations;
      if (list.some(one => !ts.isIdentifier(one.name))) { problems.push(`${row.names.join(", ")}: a changing name in a pattern`); return ""; }
      const start = statement.getStart(a.source), pieces = list.map(one => {
        const known = [...symbols.values()].find(x => x.row === row && x.name === one.name.text), value = one.initializer ? apply(one.initializer.getStart(a.source), one.initializer.end, rename(row, part, one.initializer.getStart(a.source), one.initializer.end)) : "undefined";
        return property(known) ? `${shared}.${known.name} = ${value};` : `let ${known.name}${one.initializer ? ` = ${value}` : ""};`;
      });
      return a.text.slice(from, start) + pieces.join(" ");
    }
    return apply(from, statement.end, edits);
  };
  const files = new Map(), installs = [], installed = [];
  for (const part of parts) {
    const rows = kept.filter(row => row.part === part), target = `${folder}/${part.name}.js`, to = path.join(root, target);
    if (!rows.length) { problems.push(`${part.name} takes nothing`); continue; }
    const wanted = new Set(); for (const row of rows) for (const name of a.uses(row.statement).used) wanted.add(name);
    for (const row of rows) for (const word of a.here(row.statement)) if (word !== "require") problems.push(`${part.name}: ${row.names.join(", ")} uses ${word}`);
    const { lines, seen } = requires(a, wanted, to);
    for (const name of wanted) if (!seen.has(name)) problems.push(`${part.name} needs ${name}, which is made in ${file}`);
    const gives = [...symbols.values()].filter(known => known.row?.part === part && outside(known) && !property(known)).map(known => known.name);
    const install = `add${part.name.replace(/(?:^|-)(\w)/g, (_all, letter) => letter.toUpperCase())}`;
    let body = rows.map(row => textOf(row, part)).join("").replace(/^\n+/, "");
    body = body.replace(/((?:require|import)\(\s*)(["'])(\.{1,2}\/[^"']+)\2/g, (_all, head, quote, spec) => `${head}${quote}${relative(to, path.resolve(path.dirname(a.file), spec))}${quote}`);
    files.set(target, `"use strict";\n// ${part.about}\n${lines.length ? `${lines.join("\n")}\n` : ""}\nfunction ${install}(${shared}) {\n${body}\n${gives.length ? `  Object.assign(${shared}, { ${gives.join(", ")} });\n` : ""}}\n\nmodule.exports = { ${install} };\n`);
    installs.push(`const { ${install} } = require("${relative(a.file, to)}");`); installed.push({ install, gives });
  }
  // The closure that stays: it makes the shared object, lets the parts add to it, and then does what runs once.
  const mainRows = kept.filter(row => !row.part), mainUses = new Set(mainRows.flatMap(row => row.uses.filter(use => partOf(use.known) && !property(use.known)).map(use => use.known.name)));
  const params = [...symbols.values()].filter(known => known.param && (outside(known) || property(known))).map(known => known.name);
  const hoisted = [...symbols.values()].filter(known => known.fn && !known.row.part && outside(known)).map(known => known.name);
  const open = `\n  const ${shared} = { ${[...params, ...hoisted].join(", ")} };\n  ${installed.map(one => `${one.install}(${shared});`).join(" ")}\n${mainUses.size ? `  const { ${[...mainUses].join(", ")} } = ${shared};\n` : ""}`;
  const main = mainRows.map(row => {
    const give = row.names.map(name => [...symbols.values()].find(one => one.row === row && one.name === name)).filter(known => known && !known.fn && outside(known) && !property(known)).map(known => known.name);
    return textOf(row, null) + (give.length ? `\n  ${give.length === 1 ? `${shared}.${give[0]} = ${give[0]};` : `Object.assign(${shared}, { ${give.join(", ")} });`}` : "");
  }).join("");
  if (problems.length) throw new Error([...new Set(problems)].join("\n"));
  const firstUse = Math.min(...a.statements.filter(one => one.kind !== "other" && !one.names.every(name => a.names.get(name).required)).map(one => one.start));
  const head = a.text.slice(0, firstUse).trimEnd() + "\n" + installs.join("\n") + a.text.slice(firstUse, fn.body.getStart(a.source) + 1);
  files.set(file, head + open + main + a.text.slice(statements.at(-1).end));
  if (!dry) for (const [name, value] of files) { fs.mkdirSync(path.dirname(path.join(root, name)), { recursive:true }); fs.writeFileSync(path.join(root, name), value); }
  return { files, left:mainRows.filter(row => row.names.length).map(row => row.names.join(",")) };
}

module.exports = { openClosure };
