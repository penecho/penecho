#!/usr/bin/env node
"use strict";
// Builds what the pages load, from apps/web and packages/shared into public/build/. That folder is not committed.
//   npm run build               builds what changed
//   npm run build -- --force    builds everything again
//   npm run build -- --check    only says whether every page file can be built
// Starting the server in a checkout builds first when a source changed (apps/server/pages.js), so a page is never older than its source.
// A page names its files plainly (build/lines.js); the server adds each file's hash to the address (apps/server/static-response.js).

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "../..");
const OUT = path.join(ROOT, "public", "build");
const STAMP = path.join(OUT, "built.json");
const { OUTPUTS, PERSONAL_AGENT, VERBATIM, partsOf } = require("../../apps/web/outputs.cjs");
// Text put before the first file of a built file.
const STARTS = { "canvas-file-patch":() => require("./build-canvas-file-patch.js").canvasFilePatchBundle() };

const read = file => fs.readFileSync(path.join(ROOT, file), "utf8");
function personalAgentOn() {
  delete require.cache[require.resolve("../../modules/projects/legacy-flags.js")];
  return require("../../modules/projects/legacy-flags.js").personalAgent === true;
}
const filesOf = (name, personalAgent = personalAgentOn()) => personalAgent ? OUTPUTS[name].files : OUTPUTS[name].files.filter(file => !PERSONAL_AGENT.has(file));

// ---------- Where each built line came from ----------

const DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function vlq(value) {
  let rest = value < 0 ? (-value << 1) | 1 : value << 1, out = "";
  do { let digit = rest & 31; rest >>>= 5; if (rest) digit |= 32; out += DIGITS[digit]; } while (rest);
  return out;
}

// A text put together from whole lines of files, with the map that says which line is whose.
function joiner() {
  const chunks = [], sources = [], contents = [], mappings = [];
  let sourceBefore = 0, lineBefore = 0;
  return {
    text(value) { chunks.push(value); for (let i = value.split("\n").length; i > 0; i--) mappings.push(""); },
    file(name, value) {
      const at = sources.push(name) - 1, count = value.split("\n").length;
      contents.push(value); chunks.push(value);
      for (let line = 0; line < count; line++) {
        mappings.push(`${vlq(0)}${vlq(at - sourceBefore)}${vlq(line - lineBefore)}${vlq(0)}`);
        sourceBefore = at; lineBefore = line;
      }
    },
    done() {
      const map = { version:3, sources:sources.map(name => `penecho:///${name}`), sourcesContent:contents, names:[], mappings:mappings.join(";") };
      return { code:chunks.join("\n") + "\n", map };
    },
  };
}

const STRICT = /^(?:\s*(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/)\s*)*["']use strict["'];?/;

// The readable text of one built file. adapt changes a source file, or the whole built file, before it is built (the iPad app does).
function joined(name, { adapt = {}, personalAgent } = {}) {
  const output = OUTPUTS[name], out = joiner();
  const source = file => { const text = read(file).trimEnd(); return adapt[file] ? adapt[file](text) : text; };
  if (output.start) out.text(STARTS[output.start]());
  for (const file of filesOf(name, personalAgent)) {
    const text = source(file);
    if (output.kind !== "apart") {
      if (file === output.closure?.[0]) out.text("(() => {");
      out.file(file, text);
      if (file === output.closure?.[1]) out.text("})();");
      if (output.kind === "joined") out.text(";");
      continue;
    }
    out.text(`try { (() => {${STRICT.test(text) ? ' "use strict";' : ""}`);
    out.file(file, text);
    out.text("})(); } catch (error) { reportError(error); }");
  }
  const made = out.done();
  return adapt[name] ? { code:adapt[name](made.code), map:null } : made;
}

// ---------- Building ----------

async function build(name, { readable = false, maps = false, adapt } = {}) {
  const esbuild = require("esbuild"), output = OUTPUTS[name], style = output.kind === "style";
  const options = { loader:style ? "css" : "js", minify:true, legalComments:"inline", ...(style ? {} : { target:"es2022" }) };
  const make = async ({ code, map }) => {
    const link = maps && map ? `\n${style ? "/*" : "//"}# sourceMappingURL=data:application/json;base64,${Buffer.from(JSON.stringify(map)).toString("base64")}${style ? " */" : ""}` : "";
    return esbuild.transform(code + link, { ...options, sourcemap:link ? "external" : false, sourcefile:name });
  };
  const whole = joined(name, { adapt });
  if (readable) return { code:whole.code };
  // Files used by their own text stay as they are, between the minified ones.
  const kept = filesOf(name).some(file => VERBATIM.has(file));
  if (!kept) {
    const { code, map } = await make(whole);
    return { code, map:maps ? map : "" };
  }
  const parts = await Promise.all(filesOf(name).map(async file => {
    const out = joiner(), text = adapt?.[file] ? adapt[file](read(file).trimEnd()) : read(file).trimEnd();
    out.text(`try { (() => {${STRICT.test(text) ? ' "use strict";' : ""}`); out.file(file, text); out.text("})(); } catch (error) { reportError(error); }");
    const one = out.done();
    return VERBATIM.has(file) ? one.code : (await make(one)).code;
  }));
  return { code:parts.join(""), map:"" };
}

// What the outputs were made from: cheap enough to ask at every start.
function stampOf() {
  const inputs = [...new Set([
    ...Object.keys(OUTPUTS).flatMap(name => OUTPUTS[name].files), "packages/shared/canvas-file-patch.js", "modules/projects/legacy-flags.js",
    "tooling/build/build-canvas-file-patch.js", "tooling/build/web.cjs", "apps/web/outputs.cjs",
  ])];
  const hash = crypto.createHash("sha256");
  for (const file of inputs) {
    const stat = fs.statSync(path.join(ROOT, file), { throwIfNoEntry:false });
    hash.update(`${file}\0${stat ? `${stat.size}:${stat.mtimeMs}` : "gone"}\n`);
  }
  return hash.digest("hex");
}
function readStamp() { try { return JSON.parse(fs.readFileSync(STAMP, "utf8")); } catch { return {}; } }
const isBuilt = () => readStamp().from === stampOf() && Object.keys(OUTPUTS).every(name => fs.existsSync(path.join(OUT, name)));

function writeWhole(file, content) {
  const beside = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}`;
  fs.writeFileSync(beside, content);
  fs.renameSync(beside, file);
}

async function main(argv = process.argv.slice(2)) {
  const check = argv.includes("--check"), release = argv.includes("--release"), started = process.hrtime.bigint();
  if (!check && !release && !argv.includes("--force") && isBuilt()) return 0;
  const from = stampOf(), made = new Map();
  await Promise.all(Object.keys(OUTPUTS).map(async name => { made.set(name, await build(name, { maps:!check && !release })); }));
  if (check) { console.log(`Every page file can be built (${made.size}).`); return 0; }
  fs.mkdirSync(OUT, { recursive:true });
  for (const [name, { code, map }] of made) {
    const link = map ? (name.endsWith(".css") ? `/*# sourceMappingURL=${name}.map */\n` : `//# sourceMappingURL=${name}.map\n`) : "";
    writeWhole(path.join(OUT, name), code + link);
    if (map) writeWhole(path.join(OUT, `${name}.map`), map); else fs.rmSync(path.join(OUT, `${name}.map`), { force:true });
  }
  writeWhole(STAMP, JSON.stringify({ from, release }));
  const kb = [...made.values()].reduce((sum, { code }) => sum + code.length, 0) / 1024;
  console.log(`Built ${made.size} page files, ${Math.round(kb)} KB, in ${Math.round(Number(process.hrtime.bigint() - started) / 1e6)} ms.`);
  return 0;
}

// The readable text of a built file, for a check that adds to it or looks for something in it.
const readable = name => joined(name).code;
// The same by the file's place on disk; any other file is only read.
function readPageFile(file) {
  const name = path.relative(OUT, path.resolve(String(file)));
  return OUTPUTS[name] ? readable(name) : fs.readFileSync(file, "utf8");
}

if (require.main === module) main().then(code => { process.exitCode = code; }, error => { console.error(error.message || error); process.exitCode = 1; });

module.exports = { OUT, OUTPUTS, PERSONAL_AGENT, VERBATIM, build, filesOf, isBuilt, joined, main, partsOf, readPageFile, readable };
