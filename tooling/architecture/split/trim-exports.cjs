"use strict";
// Takes names nobody imports out of the exports of the files given. node trim-exports.cjs <file…>
const fs = require("node:fs"), path = require("node:path"), root = path.resolve(__dirname, "../../..");
const skip = /(?:^|\/)(?:node_modules|vendor|\.git|build)(?:\/|$)/, walk = folder => fs.readdirSync(path.join(root, folder), { withFileTypes:true }).flatMap(one => { const at = `${folder}/${one.name}`; return skip.test(at) && at !== "tooling/build" ? [] : one.isDirectory() ? walk(at) : /\.[cm]?js$/.test(one.name) ? [at] : []; });
const all = ["apps", "modules", "packages", "tooling", "test"].flatMap(walk).concat("cli.js", "server.js"), texts = new Map(all.map(file => [file, fs.readFileSync(path.join(root, file), "utf8")]));
for (const file of process.argv.slice(2)) {
  const at = path.join(root, file), text = fs.readFileSync(at, "utf8"), found = /\nmodule\.exports = \{ ([^}]*) \};\n$/.exec(text);
  if (!found) { console.log(`${file}: no plain list of exports`); continue; }
  const names = found[1].split(", "), base = path.basename(file).replace(/\.js$/, ""), users = [...texts].filter(([other, body]) => other !== file && body.includes(`${base}`)).map(([, body]) => body);
  const wanted = names.filter(name => { const word = new RegExp(`\\b${name.split(":")[0].replace("$", "\\$")}\\b`); return users.some(body => word.test(body)); });
  if (wanted.length !== names.length) fs.writeFileSync(at, text.replace(found[0], `\nmodule.exports = { ${wanted.join(", ")} };\n`));
  console.log(`${file}: ${wanted.length} of ${names.length}`);
}
