"use strict";
// Cuts a page file into files that the page build joins again in the same order (apps/web/outputs.cjs), so the built page does not change.
//   node tooling/architecture/split/in-order.cjs            cuts every file of page-files.cjs that is still whole
//   node tooling/architecture/split/in-order.cjs --dry      only says what it would write
//   node tooling/architecture/split/in-order.cjs --around   shows what stands on each side of every cut
// A piece is [name, where it begins, what it is about]. Where: a name the statement declares, the text it starts with, or the heading above it.
const fs = require("node:fs"), path = require("node:path"), ts = require("typescript");
const ROOT = path.resolve(__dirname, "../../..");

const comment = line => /^\s*(?:\/\/|\/\*|\*)/.test(line);
const heading = line => /^\s*(?:\/\/|\/\*)\s*[-─—=═]{3,}/.test(line);

// The places where a piece may begin: each top-level statement or style rule, its first line, its names and its first words.
function places(file, text) {
  const lines = text.split("\n"), found = [];
  if (file.endsWith(".css")) {
    let depth = 0, inside = false, open = true;
    lines.forEach((line, i) => {
      if (open && !inside && depth === 0 && line.trim() && !/^\s/.test(line)) found.push({ line:i + 1, names:[], text:line });
      for (let at = 0; at < line.length; at++) {
        if (inside) { if (line.startsWith("*/", at)) { inside = false; at++; } }
        else if (line.startsWith("/*", at)) { inside = true; at++; }
        else if (line[at] === "{") depth++; else if (line[at] === "}") depth--;
      }
      const end = line.trim(); open = !inside && depth === 0 && (end === "" || /(?:\}|\*\/|;)$/.test(end));
    });
    return found;
  }
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const named = name => ts.isIdentifier(name) ? [name.text] : name.elements.flatMap(one => one.name ? named(one.name) : []);
  for (const statement of source.statements) {
    const from = statement.getStart(source), names = ts.isVariableStatement(statement) ? statement.declarationList.declarations.flatMap(one => named(one.name)) : statement.name ? [statement.name.text] : [];
    found.push({ line:source.getLineAndCharacterOfPosition(from).line + 1, names, text:text.slice(from, from + 160) });
  }
  return found;
}

function cutInOrder({ root = ROOT, file, pieces, dry = false, around = false }) {
  const text = fs.readFileSync(path.join(root, file), "utf8"), lines = text.split("\n"), ext = path.extname(file), folder = file.slice(0, -ext.length), style = ext === ".css", may = places(file, text), out = new Map();
  const froms = pieces.map(([name, where], i) => {
    if (i === 0) return 1;
    const named = may.filter(place => place.names.includes(where)), titled = where.startsWith("//") ? lines.findIndex(line => line.startsWith(where)) + 1 : 0;
    const fits = titled ? [may.find(place => place.line > titled)] : named.length ? named : may.filter(place => place.text.startsWith(where));
    if (fits.length !== 1) throw new Error(`${file} (${name}): ${fits.length} places begin with ${JSON.stringify(where)}`);
    // The comments right above belong to what follows, and so does the heading of a section.
    let at = fits[0].line;
    for (;;) {
      if (at > 1 && comment(lines[at - 2]) && (!style || /^\/\*.*\*\/\s*$/.test(lines[at - 2]))) at--;
      else if (at > 2 && !lines[at - 2].trim() && heading(lines[at - 3])) at -= 2;
      else break;
    }
    if (around) { const k = may.indexOf(fits[0]), say = place => place ? place.names[0] || place.text.split("\n")[0].slice(0, 44) : ""; console.log(`  ${may.slice(Math.max(0, k - 4), k).map(say).join(" · ")}  ▸${name}◂  ${may.slice(k, k + 3).map(say).join(" · ")}`); }
    return at;
  });
  pieces.forEach(([name, , about], i) => {
    const to = i + 1 < froms.length ? froms[i + 1] - 1 : lines.length;
    if (to < froms[i]) throw new Error(`${file} (${name}) is empty or out of order`);
    const head = style ? `/* ${about} */\n` : `// ${about}\n`, body = lines.slice(froms[i] - 1, to).join("\n");
    out.set(`${folder}/${name}${ext}`, `${body.startsWith('"use strict";\n') ? `"use strict";\n${head}${body.slice(14)}` : head + body}${body.endsWith("\n") || i === froms.length - 1 ? "" : "\n"}`);
  });
  if (!dry) {
    for (const [name, value] of out) { fs.mkdirSync(path.dirname(path.join(root, name)), { recursive:true }); fs.writeFileSync(path.join(root, name), value); }
    fs.rmSync(path.join(root, file));
  }
  return out;
}

module.exports = { cutInOrder, places };
if (require.main === module) {
  const dry = process.argv.includes("--dry"), around = process.argv.includes("--around"), only = process.argv.slice(2).find(arg => !arg.startsWith("--"));
  for (const [file, pieces] of Object.entries(require("./page-files.cjs"))) {
    if (only && !file.includes(only)) continue;
    if (!fs.existsSync(path.join(ROOT, file))) { console.log(`${file}: already cut`); continue; }
    if (around) console.log(file);
    let out;
    try { out = cutInOrder({ file, pieces, dry:dry || around, around }); } catch (error) { console.error(error.message); process.exitCode = 1; continue; }
    if (!around) console.log(`${file}: ${[...out].map(([name, value]) => `${path.basename(name).replace(/\.\w+$/, "")} ${value.split("\n").length}`).join(", ")}`);
  }
}
