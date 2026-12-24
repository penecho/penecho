"use strict";
// Pictures, and the skill an agent draws with.
const { formatFrontLine } = require("./front.js");

// ---------- Files and pictures ----------
// How any agent asks for a real Canvas picture: one small file, and PenEcho does the rest.
function pictureFormats(slideRules = "ppt-slides.md in this skill's folder", prototypeRules = "") {
  const protoRules = prototypeRules || String(slideRules).replace(/ppt-slides\.md\b/, "design-prototype.md");
  return [
    '- name.diagram.json for a diagram, one of: {"type":"architecture","title":"T","nodes":[{"id":"a","label":"A","type":"frontend"},{"id":"b","label":"B","type":"backend"}],"edges":[{"from":"a","to":"b","label":"calls"}]} or {"type":"workflow","title":"T","nodes":[{"id":"s","label":"Start","type":"start"},{"id":"d","label":"Ready?","type":"decision"},{"id":"e","label":"Done","type":"end"}],"edges":[{"from":"s","to":"d"},{"from":"d","to":"e","label":"yes"}]} or {"type":"sequence","title":"T","participants":[{"id":"a","label":"A"},{"id":"b","label":"B"}],"messages":[{"id":"m1","from":"a","to":"b","label":"Request"}]}.',
    "  Architecture node types are only frontend, backend, database, cloud, security, messagebus and external, and a node may have no type. Workflow node types are only start, process, decision, fork, join and end. Edge kinds are only call, data, config, optional and return.",
    `- name.explorer.html for a Visual Explorer: one self-contained HTML page with no network requests, that explains something or lets it be tried. For ordinary Explorers, the Canvas gives every page a large default text size on html and body, after the page's own styles, so a body font-size is overridden: put the layout and sizes in px on your own wrapper element. For a UI prototype or mockup explicitly requested on Canvas, read ${protoRules} first (marked <html data-penecho-prototype> pages preserve normal typography and backgrounds).`,
    '- name.note.json for note cards (a knowledge card, flashcards or a work note): {"title":"T","style":"card","blocks":[{"type":"markdown","text":"…"}]} ("style":"note" for a work note), or {"cards":[…]} for several cards side by side, such as flashcards with {"type":"qa","question","answer"} blocks. Block types: markdown, formula, keypoints, callout, qa, checklist, code, quote, table, divider. PenEcho draws each card; never write HTML for it.',
    `- name.slide-01.html, name.slide-02.html, … for slides (a deck, PPT, a presentation, a report made from data such as an Excel table): one 1280x720 HTML page per slide, all with the same name. Read ${slideRules} first: it has the page format, the templates, the chart library and the size limit (200,000 characters per slide, inline base64 pictures included). PenEcho puts the slides on one Canvas, where they can be downloaded as PowerPoint.`,
  ].join("\n");
}
function pictureHelp(dir, slideRules = "ppt-slides.md in this skill's folder", prototypeRules = "") {
  return [
    `For an explanatory diagram, Visual Explorer, note card, slide deck, or requested Canvas picture, ask PenEcho's Canvas for it by writing one file in ${dir}. PenEcho turns it into an editable Canvas and a picture linked from the Task (do not draw those Canvas formats another way or link them yourself). For standalone raster artwork, photos, or illustrations when Canvas was not asked for, use your own image generator or tools and save the image in ${dir}.`,
    pictureFormats(slideRules, prototypeRules),
  ].join("\n");
}
// What an agent reads, in its own app, when it is asked to draw. The user copy has a distinct name so PenEcho
// Cloud's penecho-canvas skill can coexist with the local desktop Canvas skill. The project form remains only
// for reading and migrating copies made by older PenEcho versions.
const SKILL_NAME = "penecho-canvas", LOCAL_SKILL_NAME = "penecho-local-canvas", SKILL_MARK = "<!-- Written by PenEcho.";
function drawingSkill({ name = "", drop = "", user = false } = {}) {
  const skillName = user ? LOCAL_SKILL_NAME : SKILL_NAME;
  const description = user
    ? "Use when asked to draw, diagram or sketch something, show an interactive explorer or explanation, or make note cards, slides, a deck or a PPT (画图, 架构图, 流程图, 幻灯片, 演示文稿). Makes editable work on the local PenEcho desktop Canvas for this computer's local projects. For UI designs, prototypes and mockups, use this skill only when asked to make or edit them on Canvas (画布)."
    : "Use when asked to draw, diagram or sketch something, show an interactive explanation, or make slides, a deck or a PPT (画图, 架构图, 流程图, 幻灯片, 演示文稿). Makes editable work on this project's PenEcho Canvas. For UI designs, prototypes and mockups, use this skill only when asked to make or edit them on Canvas (画布).";
  const where = user ? "PenEcho installed this local desktop skill for its projects on this computer. Manage it in each project's settings or PenEcho's Agent setup." : `Remove it in the settings of the project "${String(name).replace(/\s+/g, " ")}" in PenEcho.`;
  const fallback = user
    ? "If `~/.penecho/draw.json` is missing or the call cannot connect, PenEcho is not running. Tell the person to start PenEcho. Do not write a drop file into a project or Git repository, and do not draw it another way."
    : `If \`~/.penecho/draw.json\` is missing or the call cannot connect, PenEcho is not running: write the file in ${drop} instead. PenEcho takes it from there and shows it on this conversation's Topic. Wait about five seconds (for example \`sleep 5\`), then look in that folder: the file is gone when it has worked. If a file with the same name and \`.error.txt\` added is there instead, fix what that says and write the file again. To change that picture, write the same file name again.`;
  const filePlace = user
    ? "Name it for what it shows, and write it in the system's temporary folder, not in a project or Git repository:"
    : "Name it for what it shows, and write it outside \`.penecho/drawings/\` (for example in the system's temporary folder):";
  return `---
${formatFrontLine("name", skillName)}
${formatFrontLine("description", description)}
---

${SKILL_MARK} ${where} -->

# Draw on PenEcho's Canvas

Work directly on the pages for page-only UI designs, mockups and prototypes. Use this workflow for them only when the person asks to make or edit them on Canvas.

If a picture is asked for or would explain this better than words, make it on PenEcho's Canvas: write one file, send it to PenEcho, and PenEcho makes an editable Canvas and a picture of it. Do not draw it any other way or link it yourself.

## The file

${filePlace}

${pictureFormats()}

## Send it

1. Read \`~/.penecho/draw.json\`. It holds \`port\` and \`token\`.
2. Send the file with the absolute path of the folder you work in:

   \`\`\`
   curl -s http://127.0.0.1:PORT/api/draw -H "x-penecho-token: TOKEN" -F folder="$PWD" -F file=@/tmp/name.diagram.json
   \`\`\`

   On Windows, use \`curl.exe\` with a temporary file in the system temp folder:

   - PowerShell: \`curl.exe -s http://127.0.0.1:PORT/api/draw -H "x-penecho-token: TOKEN" -F "folder=$($PWD.Path)" -F "file=@$env:TEMP\\name.diagram.json"\`
   - cmd.exe: \`curl.exe -s http://127.0.0.1:PORT/api/draw -H "x-penecho-token: TOKEN" -F "folder=%CD%" -F "file=@%TEMP%\\name.diagram.json"\`
3. The answer is JSON: \`{ "project", "canvas", "line", "url", "png" }\`. \`png\` is the absolute path of the picture: look at it to check it. \`url\` opens the Canvas in PenEcho: give it to the person.
4. An answer with \`error\` says what is wrong with the file. Fix it and send it again.

Sending a file with the same name again updates that picture and keeps everything the person drew. To put a file on a Canvas you were given (or the next slides of a deck), add \`-F canvas=CANVAS\` with its \`canvas\` name. \`-F line=LINE\` puts a new picture on that Task of the project. \`-F title="Title"\` names a new Canvas.

## See what the person drew

\`\`\`
curl -s -G http://127.0.0.1:PORT/api/draw -H "x-penecho-token: TOKEN" --data-urlencode folder="$PWD" --data-urlencode canvas=CANVAS
\`\`\`

On Windows:

- PowerShell: \`curl.exe -s -G http://127.0.0.1:PORT/api/draw -H "x-penecho-token: TOKEN" --data-urlencode "folder=$($PWD.Path)" --data-urlencode "canvas=CANVAS"\`
- cmd.exe: \`curl.exe -s -G http://127.0.0.1:PORT/api/draw -H "x-penecho-token: TOKEN" --data-urlencode "folder=%CD%" --data-urlencode "canvas=CANVAS"\`

The answer's \`png\` is the Canvas as last saved, with the person's ink on it: look at it. Its \`widgets\` list what is on it, each with the \`file\` it is drawn from: to change one, edit that file and send it with \`-F canvas=CANVAS\`, and it changes in place. \`ink\` is the box around the person's drawing: to put a new picture on it, add \`-F x=… -F y=… -F w=…\` (top-left and width, in Canvas units); left out, it goes beside what is there. Never edit a \`.penecho.json\` file by hand: the open Canvas saves over it. Without \`canvas\` the answer lists the project's Canvases, newest first.

## If PenEcho cannot be reached

${fallback}

Tell the person it is on their Canvas in PenEcho. There is nothing else to open, render or link.
`;
}

module.exports = { pictureFormats, pictureHelp, SKILL_NAME, LOCAL_SKILL_NAME, SKILL_MARK, drawingSkill };
