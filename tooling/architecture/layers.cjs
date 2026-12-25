"use strict";
// The order of the parts. A part uses parts of earlier rows, and packages; never one of its own row or of a later one.
// test/platform/architecture.test.js holds every import to this, so moving a part to another row is a decision made here, not by accident.
const PACKAGES = ["platform", "language", "shared", "diagrams", "kernel", "plugin-sdk", "providers", "agent-core"];
const MODULES = [
  ["access", "browser", "documents", "plugins"],                        // the computer it runs on
  ["design", "models", "ratings", "usage"],                             // what a model is, does and costs
  ["projects"],                                                         // folders, Lines and Works on disk
  ["agents", "mcp", "meetcue", "personal", "schedules", "skills", "study"],
  ["canvas", "code-map", "workflows"],
  ["canvas-agent", "cloud", "insights"],
  ["bots", "orchestration"],
  ["lines"],                                                            // Lines at work: everything above, running
];
const APPS = [["mobile", "web"], ["server"], ["cli"], ["desktop"]];

const row = (rows, name) => rows.findIndex(one => one.includes(name));
const HOMES = { packages:[PACKAGES], modules:MODULES, apps:APPS };
const known = part => { const [kind, name] = part.split("/"); return kind === "plugins" || Boolean(HOMES[kind] && row(HOMES[kind], name) >= 0); };

// May a file of `from` import a file of `into`? Both are parts as graph.cjs names them ("modules/canvas").
function mayUse(from, into) {
  if (from === into || into === "package.json") return true;            // its own files, and the program's name and version
  const [kind, name] = from.split("/"), [other, target] = into.split("/");
  if (kind === "packages") return other === "packages";
  if (kind === "plugins") return into === "packages/plugin-sdk";        // like everybody else's
  if (kind === "modules") return other === "packages" || other === "modules" && row(MODULES, target) < row(MODULES, name);
  if (kind === "apps") return other === "packages" || other === "modules" || other === "apps" && row(APPS, target) < row(APPS, name);
  return false;
}

module.exports = { PACKAGES, MODULES, APPS, known, mayUse };
