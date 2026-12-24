"use strict";
// penecho plugin: make a plugin, check it, pack it, and add it to the PenEcho on this computer.
const fs = require("node:fs/promises");
const path = require("node:path");
const { callCapability, runningServer } = require("./server-call.js");

const HELP = `Usage: penecho plugin <command>

  list                     the plugins of this PenEcho
  new <name>               a folder with a plugin that works, to start from
  check [folder]           says what is wrong with a plugin, or that it is fine
  pack [folder]            one file to hand on: <name>-<version>.penecho-plugin
  add <folder|file>        adds it here. A folder is used where it is, so your changes count at once
  on <name> | off <name>   on asks first, unless you add --yes
  remove <name>

How to write one: https://github.com/penecho/penecho/blob/main/docs/architecture/plugins.md
`;

const FIRST = name => ({
  "penecho.plugin.json":`${JSON.stringify({
    api:1, id:name, name:name.replace(/-/g, " ").replace(/^./, one => one.toUpperCase()), version:"0.1.0", description:"Counts the Tasks that wait for you.", main:"main.mjs", permissions:["projects:read"],
    contributes:{ capabilities:[{ id:`${name}.count`, title:"Count waiting Tasks", description:"How many Tasks of each project wait for the person.", input:{ type:"object", properties:{} }, button:"Count" }] },
  }, null, 2)}\n`,
  "main.mjs":`import { definePlugin } from "@penecho/plugin-sdk";

export default definePlugin({
  capabilities:{
    "${name}.count":async (_input, { call }) => {
      const { projects } = await call("projects.list");
      return { text:projects.map(one => \`\${one.name}: \${one.tasks["needs-you"] || 0}\`).join("\\n") };
    },
  },
});
`,
});

async function plugin(argv, { output = process.stdout, errorOutput = process.stderr, input = process.stdin } = {}) {
  const say = text => output.write(`${text}\n`), rest = [], flags = new Map();
  for (let i = 0; i < argv.length; i++) if (argv[i] === "--port") flags.set("port", argv[++i]); else if (/^-/.test(argv[i])) flags.set(argv[i].replace(/^-+/, ""), true); else rest.push(argv[i]);
  const [command = "", what = ""] = rest, server = () => runningServer(flags.get("port") ?? null), need = () => { if (!what) throw new Error(`Say which: penecho plugin ${command} <name>`); return what; };
  if (!command || flags.has("help") || flags.has("h")) { output.write(HELP); return 0; }
  const Files = () => import("../../modules/plugins/files.mjs");
  if (command === "new") {
    if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(need())) throw new Error('A name looks like "task-report".');
    const folder = path.resolve(what);
    await fs.mkdir(folder);
    for (const [name, text] of Object.entries(FIRST(what))) await fs.writeFile(path.join(folder, name), text, { flag:"wx" });
    say(`Made ${folder}\nTry it: penecho plugin add ${what}`);
    return 0;
  }
  if (command === "check" || command === "pack") {
    const folder = path.resolve(what || ".");
    let packed;
    try { packed = await (await Files()).pack(folder); }
    catch (error) { errorOutput.write(`${(error.details?.problems || [error.message]).map(one => `- ${one}`).join("\n")}\n`); return 1; }
    const { manifest, text, digest } = packed;
    if (command === "check") { say(`${manifest.name} ${manifest.version} is fine.`); return 0; }
    const file = path.resolve(`${manifest.id}-${manifest.version}.penecho-plugin`);
    await fs.writeFile(file, text);
    say(`${file}\n${digest}`);
    return 0;
  }
  if (command === "list") {
    const { plugins } = await callCapability(server(), "plugins.list");
    for (const one of plugins) say(`${one.on ? "on " : "off"}  ${one.id}  ${one.version || ""}${one.problem ? `  ${one.problem}` : ""}`);
    return 0;
  }
  if (command === "add") {
    const place = path.resolve(need()), folder = (await fs.stat(place)).isDirectory(), added = await callCapability(server(), "plugins.add", folder ? { folder:place } : { text:await fs.readFile(place, "utf8") });
    say(`${added.name} ${added.version} is here, ${added.on ? "on" : `off. Turn it on: penecho plugin on ${added.id}`}`);
    return 0;
  }
  if (command === "on") {
    const one = (await callCapability(server(), "plugins.list")).plugins.find(item => item.id === need());
    if (!one) throw new Error(`There is no plugin "${what}" here.`);
    if (one.permissions?.length && !flags.has("yes")) {
      say(`${one.name} would be able to:\n${one.permissions.map(item => `- ${item.words}${item.id === "network" && one.hosts.length ? `: ${one.hosts.join(", ")}` : ""}`).join("\n")}`);
      const lines = require("node:readline/promises").createInterface({ input, output });
      const said = await lines.question("Turn it on? [y/N] "); lines.close();
      if (!/^y(?:es)?$/i.test(said.trim())) { say("Left off."); return 1; }
    }
    await callCapability(server(), "plugins.switch", { id:what, on:true, allow:(one.permissions || []).map(item => item.id) });
    say(`${one.name} is on.`);
    return 0;
  }
  if (command === "off") { await callCapability(server(), "plugins.switch", { id:need(), on:false }); say("Off."); return 0; }
  if (command === "remove") { await callCapability(server(), "plugins.remove", { id:need() }); say("Removed."); return 0; }
  throw new Error(`Unknown command: ${command}. Run \`penecho plugin\` for the list.`);
}

module.exports = { plugin };
