"use strict";
// Moves top-level declarations (or class methods) of a CommonJS file into new files, with exactly the imports they need.
// Names are resolved by the TypeScript checker, so a local variable with the same name as an import is never confused with it.
const fs = require("node:fs"), path = require("node:path"), ts = require("typescript");

function analyze(file, text = fs.readFileSync(file, "utf8")) {
  const host = ts.createCompilerHost({}), plain = host.getSourceFile.bind(host);
  host.getSourceFile = (name, target) => name === file ? ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS) : name.includes("node_modules") || name.startsWith("lib.") || name.includes("/lib.") ? undefined : plain(name, target);
  const program = ts.createProgram([file], { allowJs:true, checkJs:false, noResolve:true, noLib:true, target:ts.ScriptTarget.Latest, module:ts.ModuleKind.CommonJS, moduleDetection:ts.ModuleDetectionKind.Force }, host);
  const checker = program.getTypeChecker(), source = program.getSourceFile(file);
  // Every top-level name: what it is and where it is declared.
  const names = new Map(), statements = [];
  const add = (name, info) => { if (names.has(name)) throw new Error(`${name} is declared twice`); names.set(name, info); };
  const bind = (binding, info) => { if (ts.isIdentifier(binding)) add(binding.text, { ...info, node:binding }); else for (const element of binding.elements) if (!ts.isOmittedExpression(element)) bind(element.name, { ...info, element, pattern:true }); };
  for (const statement of source.statements) {
    const info = { statement, start:statement.getFullStart(), end:statement.getEnd(), names:[], kind:"other" };
    if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) { info.kind = ts.isClassDeclaration(statement) ? "class" : "function"; add(statement.name.text, { info, node:statement.name }); info.names.push(statement.name.text); }
    else if (ts.isVariableStatement(statement)) {
      info.kind = "variables";
      info.mutable = !(statement.declarationList.flags & ts.NodeFlags.Const);
      for (const declaration of statement.declarationList.declarations) {
        const call = declaration.initializer, member = call && ts.isPropertyAccessExpression(call) ? call.expression : call;
        const required = member && ts.isCallExpression(member) && member.expression.getText(source) === "require" && ts.isStringLiteralLike(member.arguments[0]) ? member.arguments[0].text : null;
        const before = names.size;
        bind(declaration.name, { info, declaration, required });
        info.names.push(...[...names.keys()].slice(before));
      }
    }
    statements.push(info);
  }
  const top = new Map([...names].map(([name, one]) => [checker.getSymbolAtLocation(one.node), name]));
  // The top-level names a piece of code uses, and which of them it assigns.
  function uses(node) {
    const used = new Set(), assigned = new Set();
    const visit = at => {
      if (ts.isIdentifier(at)) {
        let symbol = checker.getSymbolAtLocation(at);
        if (at.parent && ts.isShorthandPropertyAssignment(at.parent)) symbol = checker.getShorthandAssignmentValueSymbol(at.parent) || symbol;
        const name = symbol && top.get(symbol);
        if (name && names.get(name).node !== at) {
          used.add(name);
          const parent = at.parent;
          if (ts.isBinaryExpression(parent) && parent.left === at && parent.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && parent.operatorToken.kind <= ts.SyntaxKind.LastAssignment || (ts.isPrefixUnaryExpression(parent) || ts.isPostfixUnaryExpression(parent)) && [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(parent.operator)) assigned.add(name);
        }
      }
      ts.forEachChild(at, visit);
    };
    visit(node);
    return { used, assigned };
  }
  const calls = new Set(["__dirname", "__filename", "require", "module", "exports"]);
  function here(node) { const found = new Set(); const visit = at => { if (ts.isIdentifier(at) && calls.has(at.text) && !checker.getSymbolAtLocation(at)?.valueDeclaration && !(ts.isPropertyAccessExpression(at.parent) && at.parent.name === at) && !(ts.isPropertyAssignment(at.parent) && at.parent.name === at)) found.add(at.text); ts.forEachChild(at, visit); }; visit(node); return found; }
  return { file, text, source, checker, names, statements, uses, here };
}

const relative = (from, to) => { const value = path.relative(path.dirname(from), to).split(path.sep).join("/"); return value.startsWith(".") ? value : `./${value}`; };
// require("./x") in code that moves to another folder keeps meaning the same file.
function shift(text, from, to) {
  if (path.dirname(from) === path.dirname(to)) return text;
  return text.replace(/(require(?:\.resolve)?\(\s*|import\(\s*)(["'])(\.{1,2}\/[^"']+)\2/g, (_all, head, quote, spec) => `${head}${quote}${relative(to, path.resolve(path.dirname(from), spec))}${quote}`)
    .replace(/(path\.(?:join|resolve)\(__dirname,\s*)(["'])(\.{0,2}[^"']*)\2/g, (_all, head, quote, spec) => `${head}${quote}${path.relative(path.dirname(to), path.resolve(path.dirname(from), spec)).split(path.sep).join("/") || "."}${quote}`);
}

// The require lines a new file needs for these names, in the order the old file had them.
function requires(a, wanted, to) {
  const lines = [], seen = new Set();
  for (const info of a.statements) if (info.kind === "variables") for (const declaration of info.statement.declarationList.declarations) {
    const mine = info.names.filter(name => a.names.get(name).declaration === declaration && wanted.has(name));
    if (!mine.length || !a.names.get(mine[0]).required) continue;
    const call = shift(declaration.initializer.getText(a.source), a.file, to);
    const left = ts.isIdentifier(declaration.name) ? declaration.name.text : `{ ${declaration.name.elements.filter(e => mine.includes(e.name.getText(a.source))).map(e => e.getText(a.source)).join(", ")} }`;
    lines.push(`const ${left} = ${call};`);
    mine.forEach(name => seen.add(name));
  }
  return { lines, seen };
}

module.exports = { analyze, requires, relative, shift, ts };
