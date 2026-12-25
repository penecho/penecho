"use strict";
require("../helpers/safety.js");
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createAgents } = require("../../modules/agents/agents.js");
const { createAdapterCatalog } = require("../../packages/agent-core/adapter-catalog.js");
const builtins = require("../../modules/agents/adapters/index.js");

test("each built-in launcher conforms and only the selected adapter is loaded", () => {
  const loads = [];
  const { adapters, failure } = createAdapterCatalog(builtins.map(m => ({ ...m, load() { loads.push(m.id); return m.load(); } })));
  assert.deepEqual(loads, []);
  assert.equal(adapters.codex.name, "Codex");
  assert.equal(adapters.codex.name, "Codex");
  assert.deepEqual(loads, ["codex"]);
  for (const { id } of builtins) {
    assert.ok(adapters[id], failure(id)?.message);
    assert.equal(typeof adapters[id].resolve, "function");
  }
  assert.equal(loads.length, builtins.length);
  assert.equal(adapters.constructor, undefined);
});

test("an independent adapter selects its model, effort and transport through the host", () => {
  let loads = 0;
  const demo = { id:"fixture", version:1, load() {
    loads++;
    return {
      name:"Fixture", resolve:() => ({ command:"fixture", prefixArgs:[] }),
      modelInfo:() => ({ name:"next", effortsFor:{ next:["small","large"] } }),
      reportsEfforts:true, needsDefaultModel:true, chooseEffort:() => "small",
      normalizeTransport:raw => raw === "local" ? raw : "",
      command:({ command }, { defaultModel, effort, transport }) => ({ command, args:[defaultModel, effort, transport] }),
      choose:({ command }, { effort }) => ({ command, args:[effort] }),
    };
  } };
  const host = createAgents({ env:{ PATH:"" }, adapters:[demo] });
  assert.equal(loads,0);
  assert.equal(host.pickTransport("fixture","unsupported"),false);
  assert.equal(host.pickTransport("fixture","local"),true);
  const cmd = host.command("fixture",{ effort:"large" });
  assert.deepEqual(cmd.args,["next","large","local"]);
  assert.equal(typeof cmd.prepareEnv,"function");
  assert.deepEqual(host.chooser("fixture").args,["small"]);
  assert.throws(()=>host.command("fixture",{ effort:"wrong" }),{ code:"BAD_EFFORT" });
  assert.equal(loads,1);
});

test("incompatible or duplicate registrations fail before launch, and a broken loader cannot poison its peers", () => {
  let attempts = 0;
  const broken = { id:"unavailable", version:1, load() { attempts++; throw Error("Unavailable"); } };
  assert.throws(()=>createAdapterCatalog([broken,broken]),/Duplicate/);
  assert.throws(()=>createAdapterCatalog([{ ...broken, version:2 }]),/Unsupported/);
  const catalog = createAdapterCatalog([...builtins, broken]);
  assert.equal(catalog.adapters.unavailable,null);
  assert.equal(catalog.adapters.unavailable,null);
  assert.equal(attempts,1);
  assert.ok(catalog.adapters.claude);
  assert.match(catalog.failure("unavailable").message,/Unavailable/);
  catalog.reset();
  assert.equal(catalog.adapters.unavailable,null);
  assert.equal(attempts,2);
});
