"use strict";
// The short guides PenEcho keeps in a project's .penecho folder for the agents that work there.
const path = require("node:path");
const Memory = require("../memory.js");

function installToolDocs(docs, { skipMemory = false, uiTemplates = null, slideTemplates = null } = {}) {
  const dir = path.join(docs, Memory.TOOL_DIR);
  for (const run of [
    ...(skipMemory ? [] : [() => Memory.installTool(docs)]),
    () => require("../../design/slides.js").installSlideRules(dir),
    () => require("../../design/slide-templates-catalog.js").installSlideTemplateRules(dir, slideTemplates),
    () => require("../../design/prototype-rules.js").installPrototypeRules(dir),
    () => require("../../design/ui-templates.js").installUiTemplateRules(dir, uiTemplates),
    () => require("../agent-help.js").install(dir),
  ]) {
    try { run(); } catch { /* Optional or unwritable docs are skipped individually. */ }
  }
}

module.exports = { installToolDocs };
