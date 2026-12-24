"use strict";
// What goes into the npm package and into the desktop app, asked of the lists that decide it.
const fs = require("node:fs"), path = require("node:path");
const ROOT = path.resolve(__dirname, "../..");

// package.json "files", in the forms this project uses: a file, a folder/, a simple * and an exception that starts with !.
function inPackage(file, patterns = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).files) {
  const fits = pattern => pattern.endsWith("/") ? file.startsWith(pattern)
    : new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*")}$`).test(file);
  let ships = false;
  for (const pattern of patterns) { if (pattern.startsWith("!")) { if (fits(pattern.slice(1))) ships = false; } else if (fits(pattern)) ships = true; }
  return ships;
}

// The packager asks for every folder on the way first: a file is in the app when none of them is left out.
function inDesktopApp(file, ignore = desktopIgnore()) {
  const parts = file.split("/");
  return parts.every((_, at) => { const here = `/${parts.slice(0, at + 1).join("/")}`; return !ignore.some(pattern => pattern.test(here)); });
}
function desktopIgnore() {
  const vm = require("node:vm"), text = fs.readFileSync(path.join(ROOT, "forge.config.js"), "utf8"), module = { exports:{} };
  const need = Object.assign(name => name.startsWith("./") ? require(path.join(ROOT, name)) : require(name), { resolve:name => name });
  vm.runInThisContext(`(function(require,module,__dirname,process){${text}\n})`, { filename:path.join(ROOT, "forge.config.js") })(need, module, ROOT, { env:{} });
  return module.exports.packagerConfig.ignore;
}

module.exports = { inPackage, inDesktopApp, desktopIgnore };
