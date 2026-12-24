"use strict";
// penecho call: anything PenEcho can do, from a terminal or a script.
const { callCapability, listCapabilities, runningServer } = require("./server-call.js");

const HELP = `Usage: penecho call [<what> [name=value …]] [--json JSON] [--port PORT]

  penecho call                                       what can be called
  penecho call tasks.list project=p1 state=needs-you
  penecho call tasks.add --json '{"project":"p1","text":"Fix the login page"}'

The answer is JSON. Agents reach the same list with \`penecho mcp tasks\`.
`;

// name=value, read as the kind of value the capability asks for.
function inputOf(pairs, schema = {}) {
  const input = {};
  for (const pair of pairs) {
    const at = pair.indexOf("=");
    if (at < 1) throw new Error(`"${pair}" is not name=value.`);
    const name = pair.slice(0, at), text = pair.slice(at + 1), type = [schema.properties?.[name]?.type].flat()[0];
    if (type === "boolean") { if (!/^(?:true|false|yes|no)$/i.test(text)) throw new Error(`${name} is yes or no.`); input[name] = /^(?:true|yes)$/i.test(text); }
    else if (type === "integer" || type === "number") { if (!text.trim() || !Number.isFinite(Number(text))) throw new Error(`${name} is a number.`); input[name] = Number(text); }
    else if (type === "array" || type === "object") { try { input[name] = JSON.parse(text); } catch { if (type === "object") throw new Error(`${name} is JSON.`); input[name] = text.split(",").map(one => one.trim()).filter(Boolean); } }
    else input[name] = text;
  }
  return input;
}

async function call(argv, { output = process.stdout, errorOutput = process.stderr } = {}) {
  const rest = [];
  let json = null, port = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--help" || argv[i] === "-h") { output.write(HELP); return 0; }
    if (argv[i] === "--json" || argv[i] === "--port") { if (argv[i + 1] === undefined) throw new Error(`${argv[i]} needs a value.`); if (argv[i] === "--json") json = argv[++i]; else port = argv[++i]; }
    else if (/^--/.test(argv[i])) throw new Error(`Unknown option: ${argv[i]}`);
    else rest.push(argv[i]);
  }
  const server = runningServer(port), all = await listCapabilities(server), [id, ...pairs] = rest;
  if (!id) {
    const wide = Math.max(...all.map(one => one.id.length));
    for (const one of all) output.write(`${one.id.padEnd(wide)}  ${one.title}\n`);
    return 0;
  }
  const one = all.find(item => item.id === id);
  if (!one) throw new Error(`PenEcho cannot "${id}". Run \`penecho call\` for the list.`);
  let input = {};
  if (json !== null) { try { input = JSON.parse(json); } catch { throw new Error("--json is not valid JSON."); } }
  Object.assign(input, inputOf(pairs, one.input));
  try { output.write(`${JSON.stringify(await callCapability(server, id, input), null, 2)}\n`); return 0; }
  catch (error) {
    errorOutput.write(`PenEcho: ${error.message}\n`);
    const takes = Object.entries(one.input.properties || {}).map(([name, about]) => `  ${name}${(one.input.required || []).includes(name) ? "" : "?"}  ${about.description || [about.type].flat().join(" or ") || (about.enum || []).join(", ")}`);
    if (error.code === "invalid_input" && takes.length) errorOutput.write(`${id} takes:\n${takes.join("\n")}\n`);
    return 1;
  }
}

module.exports = { call, inputOf };
