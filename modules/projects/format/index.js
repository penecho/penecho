"use strict";
// The list of Lines in a project's README.
const L = require("../layout.js");
const { FINISHED } = require("./words.js");
const { formatFrontLine } = require("./front.js");
const { pictureHelp } = require("./pictures.js");

// ---------- Project index ----------
function readmeIndex({ name, code, topics, notes, whole, stateText, hrefOf = t => L.linePath(t.slug), hasQuestions = t => t.doc.questions.some(q => !q.ticked), statusOf = t => t.doc.status }) {
  const row = t => `| [${t.title}](${hrefOf(t)}) | ${stateText(t)} |`;
  const table = list => `| Line | Status |\n| --- | --- |\n${list.map(row).join("\n")}`;
  const groups = { need:[], run:[], later:[], finished:[], landed:[] };
  for (const t of topics) {
    const s = statusOf(t);
    if (!L.ARCHIVED.has(s) && hasQuestions(t)) groups.need.push(t);
    else if (FINISHED.has(s)) groups.landed.push(t);
    else if (s === "not-started") groups.later.push(t);
    else if (["waiting", "stopped"].includes(s)) groups.need.push(t);
    else if (s === "ready") groups.finished.push(t);
    else groups.run.push(t);
  }
  const parts = [`---\n${formatFrontLine("project", name)}\n${formatFrontLine("code", code || "none")}\n---\n\n# ${name}\n\nStart here. \`understanding.md\` says what the project is and where it stands; each Topic in topics/ is what is known about one subject. Each Line in lines/ is one task: what was asked, word for word, and what was done, in order. Each Work has a detail file in works/, for when you need the whole of it. Archived Lines are in archive/.\n\nConversations with agents in this project's folders are filed here under their Line, and what you write in a Line goes back to them.`];
  if (whole) parts.push(`## Whole picture\n\n![Whole picture](${whole})`);
  if (groups.need.length) parts.push(`## Needs you\n\n${table(groups.need)}`);
  if (groups.run.length) parts.push(`## In progress\n\n${table(groups.run)}`);
  if (groups.finished.length) parts.push(`## Finished, not merged\n\n${table(groups.finished)}`);
  if (groups.later.length) parts.push(`## Not started\n\n${table(groups.later)}`);
  if (notes.length) parts.push(`## Notes\n\n${notes.map(n => `- [${n.title}](${n.path})`).join("\n")}`);
  if (groups.landed.length) parts.push(`## Landed\n\n${table(groups.landed.slice(-8).reverse())}`);
  parts.push(`## For agents\n\n- Read only what your work needs: search \`lines/\` and \`topics/\` for its words rather than reading whole files. [MEMORY.md](MEMORY.md) holds rules for the whole project and tool traps; change it only with its memory command, as its \"Keeping this file\" part says.\n- PenEcho keeps the Topics and \`understanding.md\`: leave them alone unless the person asks about them. Follow a Details link only if you need it.\n- The \`status\` at the top of a Task and its steps say where things stand. PenEcho keeps them current.\n- Never rewrite the words under an "Ask" heading.\n- This folder is for reading. Never put builds, installers, archives, packages, dependencies (node_modules, venv), caches, logs, scratch scripts or run data in it.\n- ${pictureHelp("files/<line>/", ".penecho/ppt-slides.md").replace(/\n/g, "\n  ")}`);
  return `${parts.join("\n\n")}\n`;
}
// MEMORY.md and its rules live in memory.js.
const initialMemory = (name, prefix) => require("../memory.js").initialMemory(name, prefix);

module.exports = { readmeIndex, initialMemory };
