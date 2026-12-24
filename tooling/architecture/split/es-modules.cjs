"use strict";
// The same cuts for an ES module (.mjs): top-level declarations go to files by subject, and a large class is written in parts.
// Names are resolved by the TypeScript checker. Anything that would change what the code does is refused, never guessed.
const fs = require("node:fs"), path = require("node:path"), { relative, shift, ts } = require("./names.cjs");

const titled = name => name.replace(/(?:^|-)(\w)/g, (_all, letter) => letter.toUpperCase());

function analyzeModule(file) {
  const text = fs.readFileSync(file, "utf8"), host = ts.createCompilerHost({});
  host.getSourceFile = (name, target) => name === file ? ts.createSourceFile(name, text, target, true, ts.ScriptKind.JS) : undefined;
  const program = ts.createProgram([file], { allowJs:true, checkJs:false, noResolve:true, noLib:true, target:ts.ScriptTarget.Latest, module:ts.ModuleKind.ESNext }, host);
  const checker = program.getTypeChecker(), source = program.getSourceFile(file), names = new Map(), statements = [];
  const add = (name, one) => { if (names.has(name)) throw new Error(`${name} is declared twice`); names.set(name, one); };
  const bind = (binding, one) => { if (ts.isIdentifier(binding)) add(binding.text, { ...one, node:binding }); else for (const element of binding.elements) if (!ts.isOmittedExpression(element)) bind(element.name, one); };
  for (const statement of source.statements) {
    const info = { statement, start:statement.getFullStart(), end:statement.end, names:[], kind:"other", exported:Boolean(statement.modifiers?.some(one => one.kind === ts.SyntaxKind.ExportKeyword)) }, before = names.size;
    if (ts.isImportDeclaration(statement)) {
      info.kind = "import";
      const from = statement.moduleSpecifier.text, clause = statement.importClause;
      if (clause?.name) add(clause.name.text, { info, node:clause.name, brought:{ from, how:"default" } });
      const named = clause?.namedBindings;
      if (named && ts.isNamespaceImport(named)) add(named.name.text, { info, node:named.name, brought:{ from, how:"all" } });
      else if (named) for (const one of named.elements) add(one.name.text, { info, node:one.name, brought:{ from, how:"named", text:one.getText(source) } });
    }
    else if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) { info.kind = ts.isClassDeclaration(statement) ? "class" : "function"; add(statement.name.text, { info, node:statement.name }); }
    else if (ts.isVariableStatement(statement)) {
      info.kind = "variables"; info.mutable = !(statement.declarationList.flags & ts.NodeFlags.Const);
      for (const declaration of statement.declarationList.declarations) {
        const call = declaration.initializer, member = call && ts.isPropertyAccessExpression(call) ? call.expression : call;
        const required = member && ts.isCallExpression(member) && ts.isIdentifier(member.expression) && member.expression.text === "require" && ts.isStringLiteralLike(member.arguments[0]);
        bind(declaration.name, { info, declaration, required, maker:ts.isIdentifier(declaration.name) && declaration.name.text === "require" });
      }
    }
    else if (ts.isExportDeclaration(statement) && !statement.moduleSpecifier) info.kind = "exports";
    info.names = [...names.keys()].slice(before); statements.push(info);
  }
  const top = new Map([...names].map(([name, one]) => [checker.getSymbolAtLocation(one.node), name]));
  function uses(node) {
    const used = new Set();
    if (ts.isExportDeclaration(node)) { if (!node.moduleSpecifier) for (const one of node.exportClause.elements) used.add((one.propertyName || one.name).text); return used; }
    const visit = at => {
      if (ts.isIdentifier(at)) {
        let symbol = checker.getSymbolAtLocation(at);
        if (at.parent && ts.isShorthandPropertyAssignment(at.parent)) symbol = checker.getShorthandAssignmentValueSymbol(at.parent) || symbol;
        const name = symbol && top.get(symbol);
        if (name && names.get(name).node !== at) used.add(name);
      }
      ts.forEachChild(at, visit);
    };
    visit(node);
    return used;
  }
  const brought = name => { const one = names.get(name); return Boolean(one.brought || one.required || one.maker); };
  return { file, text, source, names, statements, uses, brought };
}

// Text that moves to another folder keeps naming the same files, new URL("./x", import.meta.url) included.
const moved = (text, from, to) => path.dirname(from) === path.dirname(to) ? text : shift(text, from, to)
  .replace(/(new URL\(\s*)(["'])(\.{1,2}\/[^"']+)\2(\s*,\s*import\.meta\.url)/g, (_all, head, quote, spec, tail) => `${head}${quote}${relative(to, path.resolve(path.dirname(from), spec))}${quote}${tail}`);

// The import lines a file needs for these names, in the order the old file had them.
function importLines(a, wanted, to) {
  const lines = [], consts = [], place = spec => spec.startsWith(".") ? relative(to, path.resolve(path.dirname(a.file), spec)) : spec;
  let maker = false;
  for (const info of a.statements) {
    const mine = info.names.filter(name => wanted.has(name));
    if (info.kind === "import" && mine.length) {
      const list = mine.map(name => a.names.get(name).brought), one = how => mine.find(name => a.names.get(name).brought.how === how), named = list.filter(item => item.how === "named").map(item => item.text);
      lines.push(`import ${[one("default"), one("all") && `* as ${one("all")}`, named.length && `{ ${named.join(", ")} }`].filter(Boolean).join(", ")} from '${place(list[0].from)}'`);
    }
    else if (info.kind === "variables") for (const declaration of info.statement.declarationList.declarations) {
      const own = mine.filter(name => a.names.get(name).declaration === declaration);
      if (!own.length) continue;
      if (a.names.get(own[0]).maker) { maker = true; continue; }
      if (!a.names.get(own[0]).required) continue;
      maker = true;
      const left = ts.isIdentifier(declaration.name) ? declaration.name.text : `{ ${declaration.name.elements.filter(one => own.includes(one.name.getText(a.source))).map(one => one.getText(a.source)).join(", ")} }`;
      consts.push(`const ${left} = ${moved(declaration.initializer.getText(a.source), a.file, to)}`);
    }
  }
  if (maker && !lines.some(line => /\bcreateRequire\b/.test(line))) lines.unshift("import { createRequire } from 'node:module'");
  return [...lines, ...(maker ? ["", "const require = createRequire(import.meta.url)", ...consts] : [])];
}

// parts: { "new/file.mjs":{ about, names:[…] } }; classes: [{ name, folder, keep:[…], parts:[{ name, about, from, also }] }]
function cutModule({ root, file, parts = {}, classes = [], dry = false }) {
  const from = path.join(root, file), a = analyzeModule(from), home = new Map(), problems = [], out = new Map();
  for (const [part, { names }] of Object.entries(parts)) for (const name of names) { if (!a.names.has(name)) problems.push(`${file} has no top-level ${name}`); else home.set(name, part); }
  for (const info of a.statements) { const part = info.names.map(name => home.get(name)).find(Boolean); if (part) for (const name of info.names) if ((home.get(name) || part) !== part) problems.push(`declared together: ${info.names.join(", ")}`); else home.set(name, part); }
  if (problems.length) throw new Error([...new Set(problems)].join("\n"));
  const moving = a.statements.filter(info => info.names.some(name => home.has(name))), stays = a.statements.filter(info => !moving.includes(info));

  // Which parts of the classes move out, and what each of them uses.
  const members = new Map();
  for (const one of classes) {
    const info = stays.find(item => item.kind === "class" && item.statement.name.text === one.name);
    if (!info) throw new Error(`${file} keeps no class ${one.name}`);
    const nameOf = member => ts.isConstructorDeclaration(member) ? "constructor" : member.name.getText(a.source), all = info.statement.members.map(nameOf), keep = new Set(["constructor", ...(one.keep || [])]);
    const extra = new Map(one.parts.flatMap(part => (part.also || []).map(name => [name, part]))), starts = new Map(one.parts.map(part => [part.from, part]));
    for (const name of [...extra.keys(), ...starts.keys(), ...keep]) if (!all.includes(name) && name !== "constructor") problems.push(`${one.name} has no ${name}`);
    let current = null;
    for (const member of info.statement.members) {
      const own = nameOf(member); if (starts.has(own)) current = starts.get(own);
      const part = extra.get(own) || (keep.has(own) || own.startsWith("#") ? null : current);
      if (!part) continue;
      if (/#\w+\s*\(|this\.#/.test(member.getText(a.source))) problems.push(`${one.name}.${own} uses a private member`);
      members.set(member, { one, part, file:`${one.folder}/${part.name}.mjs` });
    }
  }
  const users = new Map();                                              // name → the files that use it, apart from its own
  const note = (names, where) => { for (const name of names) if (home.get(name) !== where) { if (!users.has(name)) users.set(name, new Set()); users.get(name).add(where); } };
  const need = new Map(Object.keys(parts).map(part => [part, new Set()])), still = new Set();
  for (const info of moving) { const part = home.get(info.names[0]), used = a.uses(info.statement); for (const name of used) need.get(part).add(name); note(used, part); }
  for (const { file:own } of members.values()) if (!need.has(own)) need.set(own, new Set());
  for (const [member, { file:own }] of members) { const used = a.uses(member); for (const name of used) need.get(own).add(name); note(used, own); }
  for (const info of stays) {
    const held = info.kind === "class" && [...members.keys()].some(member => member.parent === info.statement);
    const used = held ? new Set([...info.statement.members.filter(member => !members.has(member)), ...(info.statement.heritageClauses || [])].flatMap(node => [...a.uses(node)])) : a.uses(info.statement);
    if (info.kind === "import" || info.kind === "variables" && info.names.length && info.names.every(a.brought)) continue;
    for (const name of used) still.add(name); note(used, file);
  }
  for (const [name, where] of users) {
    const one = a.names.get(name), own = home.get(name) || file;
    if (a.brought(name)) continue;
    if (one.info.mutable && [...where].some(at => at !== own)) problems.push(`${name} is a let of ${own}, used by ${[...where].join(", ")}`);
    if (!home.has(name) && [...where].some(at => at !== file)) problems.push(`${[...where].filter(at => at !== file).join(", ")} needs ${name}, which stays in ${file}`);
  }
  if (problems.length) throw new Error([...new Set(problems)].join("\n"));

  const fromParts = (names, to) => Object.keys(parts).filter(part => part !== to).map(part => [part, [...names].filter(name => home.get(name) === part).sort()]).filter(([, list]) => list.length)
    .map(([part, list]) => `import { ${list.join(", ")} } from '${relative(path.join(root, to), path.join(root, part))}'`);
  const lines = (names, to) => { const own = importLines(a, new Set([...names].filter(name => a.brought(name))), path.join(root, to)), cut = own.indexOf(""), head = cut < 0 ? own : own.slice(0, cut), tail = cut < 0 ? [] : own.slice(cut); return [...head, ...fromParts(names, to), ...tail].join("\n"); };
  for (const [part, { about }] of Object.entries(parts)) {
    const to = path.join(root, part), body = moving.filter(info => home.get(info.names[0]) === part).map(info => {
      const lead = a.text.slice(info.start, info.statement.getStart(a.source)).replace(/^\s*\n+/, "\n"), code = moved(info.statement.getText(a.source), from, to), out = info.exported || info.names.some(name => users.has(name));
      return `${lead}${out && !info.exported ? "export " : ""}${code}`;
    }).join("");
    out.set(part, `// ${about}\n${lines(need.get(part), part)}${body.startsWith("\n") ? "\n" : "\n\n"}${body}\n`);
  }
  for (const one of classes) for (const part of one.parts) {
    const own = `${one.folder}/${part.name}.mjs`, mine = [...members].filter(([, item]) => item.one === one && item.part === part).map(([member]) => member);
    const head = lines(need.get(own), own), name = a.names.has(titled(part.name)) ? `${titled(part.name)}Part` : titled(part.name);
    out.set(own, `// ${part.about}\n${head ? `${head}\n\n` : "\n"}export default class ${name} {${mine.map(member => moved(a.text.slice(member.getFullStart(), member.end), from, path.join(root, own))).join("").replace(/^\s*\n/, "\n")}\n}\n`);
  }

  // What stays keeps its place; the imports it no longer needs go, and what moved comes back by name.
  const cuts = moving.map(info => [info.start, info.end, ""]), imports = a.statements.filter(info => info.kind === "import");
  for (const member of members.keys()) cuts.push([member.getFullStart(), member.end, ""]);
  const required = stays.filter(info => info.kind === "variables" && info.names.length && info.names.every(a.brought));
  for (const info of [...imports, ...required]) cuts.push([info.start, info.end, ""]);
  const back = [...lines(still, file).split("\n")], again = Object.keys(parts).map(part => [part, moving.filter(info => info.exported && home.get(info.names[0]) === part).flatMap(info => info.names)]).filter(([, names]) => names.length);
  const cut = back.indexOf(""), first = cut < 0 ? back : back.slice(0, cut), rest = cut < 0 ? [] : back.slice(cut);
  if (classes.length) first.push(`import { withParts } from '${relative(from, path.join(root, "packages/platform/class-parts.js"))}'`, ...classes.flatMap(one => one.parts.map(part => `import ${titled(part.name)}Part from '${relative(from, path.join(root, one.folder, `${part.name}.mjs`))}'`)));
  const top = [...first, ...rest, ...(again.length ? ["", ...again.map(([part, names]) => `export { ${names.join(", ")} } from '${relative(from, path.join(root, part))}'`)] : [])].filter((line, at) => at || line).join("\n");
  for (const one of classes) { const info = stays.find(item => item.names[0] === one.name); cuts.push([info.end, info.end, `\n\n// The rest of the class, by subject. Every part works on the same object.\nwithParts(${one.name}, [${one.parts.map(part => `${titled(part.name)}Part`).join(", ")}])`]); }
  cuts.push([0, 0, top]); cuts.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  let text = "", at = 0;
  for (const [start, end, value] of cuts) { text += a.text.slice(at, start) + value; at = end; }
  out.set(file, (text + a.text.slice(at)).replace(/\n{3,}/g, "\n\n").replace(/\{\n\n/g, "{\n"));
  if (!dry) for (const [one, value] of out) { fs.mkdirSync(path.dirname(path.join(root, one)), { recursive:true }); fs.writeFileSync(path.join(root, one), value); }
  return out;
}

module.exports = { analyzeModule, cutModule };
