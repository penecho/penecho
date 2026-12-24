"use strict";
// What an agent reads only when its work needs it: making a picture, seeing the open Canvas, a headless browser check.
// It stays out of every run's instructions, so a Work that needs none of it pays nothing for it (PE-916).
// PenEcho puts it in the docs folder's .penecho folder, beside ppt-slides.md and design-prototype.md.
const fs = require("fs");
const path = require("path");
const F = require("./format.js");
const DesktopLink = require("../../packages/platform/desktop-link.js");

const NAME = "agent-help.md";
const CLI_NAME = "agent-help-cli.md";
function nameFor({ embeddedBrowser = Boolean(DesktopLink.active()) } = {}) {
  return embeddedBrowser ? NAME : CLI_NAME;
}
function browserSection(embeddedBrowser) {
  if (!embeddedBrowser) {
    return `## Browser checks

When the person says they opened Chrome, Edge or another browser for you, or asks for computer use, Playwright or CDP, use your own tools as asked. Never refuse it or use PenEcho's headless browser instead. If your own environment can run Playwright or control Chrome/Edge and that fits the task, PenEcho does not block it.

When the person did not ask to use their own open browser (do not disturb their Chrome/Edge window unasked) and you need a headless check (a screenshot, console or page errors, DOM text, layout, or using a local HTML file, static folder, localhost app or URL), especially in a sandbox where Chrome crashes or listen is blocked, use PenEcho's hosted browser: \`node "$PENECHO_BROWSER_HELPER" '{...}'\` (on Windows PowerShell: \`'{...}' | node "$env:PENECHO_BROWSER_HELPER"\`, as it drops the quotes of JSON given as an argument; preferred because it survives restarts and port changes) or \`curl -s "$PENECHO_BROWSER_URL" -H "x-penecho-token: $PENECHO_BROWSER_PASS" -H "content-type: application/json" -d '{...}'\`. Without those variables, read url and token from \`$PENECHO_BROWSER_FILE\` (or \`~/.penecho/browser.json\`). The JSON names one of url, file, html or dir (a folder with an index.html), such as {"dir":"/absolute/folder"}; {"action":"help"} lists the rest. The answer names the screenshot. Headless checks preserve \`#hash\` URLs and support \`{"op":"screenshot"}\` steps, \`viewports\`, \`tiles\`, and \`"layoutCheck":true\` on any page.`;
  }
  return `## Browser & Embedded Browser

When the person says they opened Chrome, Edge or another browser for you, or asks for computer use, Playwright or CDP, use your own tools as asked. Never refuse it or use PenEcho's headless browser instead. If your own environment can run Playwright or control Chrome/Edge and that fits the task, PenEcho does not block it.

Use PenEcho's browser helper: \`node "$PENECHO_BROWSER_HELPER" '{...}'\` (Windows PowerShell: \`'{...}' | node "$env:PENECHO_BROWSER_HELPER"\`, as it drops JSON quotes; or \`curl -s "$PENECHO_BROWSER_URL" -H "x-penecho-token: $PENECHO_BROWSER_PASS" -H "content-type: application/json" -d '{...}'\`; without those vars, read \`$PENECHO_BROWSER_FILE\` or \`~/.penecho/browser.json\`). Send \`{"action":"help"}\` to load all actions and parameters on demand.

- **Embedded browser (per-conversation, shared logins):** automatically targets this Task's window without overwriting others. Core loop: \`{"action":"open","url":"http://127.0.0.1:3000"}\` (\`"incognito":true\` for ephemeral 无痕) → \`{"action":"snapshot"}\` (\`[ref=e1]\` handles) → \`click\` / \`fill\` / \`press\` / \`screenshot\`. Use \`{"action":"wait_for_user","reason":"..."}\` for login/2FA/CAPTCHA, \`{"action":"close_window"}\` to close, or \`{"action":"open_incognito","browser":"chrome"|"edge"}\` for native Chrome/Edge 无痕.
- **Drafting:** When \`PENECHO_BROWSER_DRAFT=1\`, prepare the text in the embedded tab, then call \`{"action":"hand_over","message":"..."}\`. The tab stays open for the person to review and post. The call returns immediately.
- **Silent headless checks:** when the person did not ask to use their own open browser (do not disturb their Chrome/Edge window unasked) and you only need a background screenshot, DOM text, errors, or layout probe without opening the embedded pane, omit \`action\` and pass \`file\`, \`dir\`, \`html\`, or \`url\` (e.g. \`{"file":"/absolute/page.html"}\`). The answer names the screenshot. Headless checks preserve \`#hash\` URLs and support \`{"op":"screenshot"}\` steps, \`viewports\`, \`tiles\`, and \`"layoutCheck":true\` on any page.`;
}
function text({ embeddedBrowser = Boolean(DesktopLink.active()) } = {}) {
  return `# PenEcho help for agents

<!-- PenEcho puts this file here and replaces it when it updates. -->

Read only the part your work needs.

## Page designs and prototypes

${F.PAGE_DESIGN_ROUTING} For a chosen UI template, see ui-templates.md next to this file.

## Pictures, cards, slides and Canvas prototypes

${F.pictureHelp("the Task's files folder (files/<line>/ in the docs folder)", "ppt-slides.md next to this file", "design-prototype.md next to this file")}

Check the <name>.png PenEcho writes beside the file a few seconds after you write it.

## The Canvas the person has open

Run \`curl -s "$PENECHO_DRAW_URL?view=1" -H "x-penecho-token: $PENECHO_DRAW_PASS"\` (on Windows PowerShell: \`curl.exe -s "$env:PENECHO_DRAW_URL?view=1" -H "x-penecho-token: $env:PENECHO_DRAW_PASS"\`): its png is a picture of what is on their screen, with Canvas coordinates on a grid. Read that picture; no browser or image code is needed. Without those variables, take url and token from ~/.penecho/draw.json.

When PenEcho MCP or Canvas functions are available, discover them lazily (list functions first, read only the detail/guidance you need, then call): prefer native drawing (\`draw_primitives\` / \`penecho_draw\`) for simple shapes or sketches rather than wrapping them in an HTML widget, \`create_diagram\` for architecture/sequence/workflow diagrams, \`create_note\` for note cards/flashcards, \`plot_function\` / \`penecho_plot\` for math graphs, and Visual Explorer / HTML widgets only when rich interactive layout is needed. A picture of boxes joined by arrows (architecture, flow, steps, sequence), including a copy of one, goes to the diagram route first (\`create_diagram\`, or \`penecho_present_widget\` with architecture/sequence/workflow); use native drawing only when a diagram cannot express it.

## Routines & Schedules (manual or timed runs)

When the person asks to save a repeatable Routine (manual one-click or on a schedule like every morning, weekdays at 8:30, once tomorrow), make a PenEcho Routine instead of a cron job: each run is a new Task in the project, with nobody watching. Send \`curl -fsS "$PENECHO_SCHEDULE_URL" -H "x-penecho-token: $PENECHO_SCHEDULE_PASS" -d '{"do":"create","name":"Bug sweep","instructions":"What each run does","when":{"every":"manual"}}'\` (Windows: \`curl.exe\` and \`$env:\` variables, with the body in a file passed as \`-d "@file.json"\`). \`when\` is one of \`{"every":"manual"}\` (one-click on demand, no clock), \`{"every":"hour","minute":15}\`, \`{"every":"day","time":"08:30"}\`, \`{"every":"weekly","days":[1,4],"time":"18:15"}\` (0 = Sunday), \`{"every":"interval","minutes":90}\` or \`{"every":"once","at":"2026-12-05T09:00"}\` (local time). It runs in this project unless you pass \`"project":"quick-lines"\`; give a short, clear \`name\` (or leave it out and the first run names it). Other calls: \`{"do":"list"}\`, \`{"do":"get","id":"…"}\` (its instructions and every setting), \`{"do":"update","id":"…", ...}\` (name only what changes: instructions, name, when, project, preset, browser, mode, notify, paused; the next run uses them), \`{"do":"pause","id":"…"}\`, \`{"do":"resume","id":"…"}\`, \`{"do":"run","id":"…"}\`. The routine shows as a card in this Task, where the person can run, pause or open it.

When turning a finished Task into a Routine (or updating one):
- **Grill if needed**: Check this Task's history and any fields the person filled in (\`Trigger\`, \`Scope\`, \`Extra rules\`). If anything important is genuinely ambiguous and would meaningfully change how the Routine runs (for example: fix issues directly vs. report only, which branch/folder to inspect, external/destructive actions, or an unclear trigger), ask 1–3 short, high-signal clarifying questions using PenEcho's Grill format (\`<!-- penecho: ask="Question? | Option A (Recommended) | Option B" -->\`) and wait for the person's reply before saving. If the intent and defaults are already clear, skip grilling and save right away.
- **Generalize, don't replay**: Distill the repeatable method, checks, and guardrails that worked in this Task; remove one-off file names, bug IDs, or transient specifics unless the person's \`Scope\` pins them.
- **Fresh Task each run**: Default to \`"mode":"new"\` (each run receives summaries of recent runs automatically) unless the person asks to continue one Task.
- **Update, don't duplicate**: When an Ask ends with a \`> Schedule to change: … id sch_…\` quote, names \`Routine: … (id sch_…)\`, or follows up on a Routine already created in this Task, read it with \`get\` and send only what changes with \`update\`. Do not create a second routine.

## Challengers (a saved second pair of eyes)

When the person asks to add or change a Challenger (a saved brief that looks at a Run once, after it is done), do it here, not in a note or a file: send \`curl -fsS "$PENECHO_CHALLENGER_URL" -H "x-penecho-token: $PENECHO_CHALLENGER_PASS" -d '{"do":"create","name":"UI design","brief":"What it checks and what counts as a problem"}'\` (Windows: \`curl.exe\` and \`$env:\` variables). Other calls: \`{"do":"list"}\`, \`{"do":"get","id":"…"}\` (or \`"name"\`; its whole brief), \`{"do":"update","id":"…"}\` with any of name, brief, runBy, \`{"do":"remove","id":"…"}\`. A scheduled run may read them but not change them; suggest the change to the person instead. A Challenger shows on the Challengers page, and in + → Challenger in every box.

## Skills (the words an agent is told)

When the person asks for a Skill (a name and the words that go into a conversation, picked for one Ask or always on), make a PenEcho Skill: send \`curl -fsS "$PENECHO_SKILL_URL" -H "x-penecho-token: $PENECHO_SKILL_PASS" -d '{"do":"create","name":"Plain words","text":"How the agent should write"}'\` (Windows: \`curl.exe\` and \`$env:\` variables). Other calls: \`{"do":"list"}\`, \`{"do":"get","id":"…"}\` (or \`"name"\`; all its words), \`{"do":"update","id":"…"}\` with any of name, text, always, \`{"do":"remove","id":"…"}\`. \`"always":true\` puts it in every new conversation; otherwise the person picks it in + → Skill. A scheduled run may read them but not change them; suggest the change to the person instead. A Skill shows on the Skills page, and in + → Skill in every box.

## Workflows (steps PenEcho runs for a kind of request)

When the person asks to add or change a Workflow (a workflow.md of two to five steps that an agent chooses by its description), make it here, not as a loose file: send \`curl -fsS "$PENECHO_WORKFLOW_URL" -H "x-penecho-token: $PENECHO_WORKFLOW_PASS" -d @body.json\` (Windows: \`curl.exe\` and \`$env:\` variables; write the JSON to a file first). Calls: \`{"do":"list"}\` (workflows, and the Skills and Challengers a step may name by id), \`{"do":"get","id":"…"}\` (its files), \`{"do":"create","markdown":"<the whole workflow.md>"}\`, \`{"do":"update","id":"…","markdown":"…"}\` (what you send replaces that file, the rest stay; a default workflow becomes the person's own copy), \`{"do":"remove","id":"…"}\`. Add helpers of its own with \`"skills":{"id":"text"}\` or \`"challengers":{"id":"text"}\`. A save that is not valid is refused with the errors, and nothing is saved. A scheduled run may read them but not change them. The format: PenEcho gives it to the agent of a Task that starts from New workflow; otherwise copy a default one (\`get\`) and change it.

${browserSection(embeddedBrowser)}
`;
}
// A copy is read and compared only when its file is not as PenEcho last left it, or the text changed: every project's 3-second look read
// each copy again (slides.js, prototype-rules.js and agent-help.js keep their copies the same way, each on its own for PenEcho Cloud's copy).
const versionOf = stat => (stat ? `${stat.dev}:${stat.ino}:${stat.ctimeMs}:${stat.mtimeMs}:${stat.size}` : "");
const copies = new Map();
function keepCopy(file, text) {
  const before = versionOf(fs.statSync(file, { throwIfNoEntry:false })), known = copies.get(file);
  if (before && known?.version === before && known.text === text) return false;
  let now = null;
  try { now = fs.readFileSync(file, "utf8"); } catch { /* Not there yet. */ }
  const write = now !== text;
  if (write) { fs.mkdirSync(path.dirname(file), { recursive:true }); fs.writeFileSync(file, text); copies.delete(file); return true; }
  // Remembered only once it was read holding the text and did not change while read; a copy just written is read at the next look.
  const after = versionOf(fs.statSync(file, { throwIfNoEntry:false }));
  if (after && after === before) { if (copies.size > 2000) copies.clear(); copies.set(file, { version:after, text }); } else copies.delete(file);
  return false;
}
function install(dir, options = {}) {
  const embeddedBrowser = options.embeddedBrowser === undefined ? Boolean(DesktopLink.active()) : Boolean(options.embeddedBrowser);
  return keepCopy(path.join(dir, nameFor({ embeddedBrowser })), text({ embeddedBrowser }));
}

module.exports = { NAME, CLI_NAME, nameFor, text, install };
