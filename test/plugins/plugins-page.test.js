"use strict";
require("../helpers/safety.js");
// Settings → Plugins (apps/web/lines/settings/plugins.js): what a person sees before a plugin is turned on, and what is sent when they agree.
const assert = require("node:assert/strict"), test = require("node:test"), vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js"), source = require("node:fs").readFileSync(require("node:path").join(__dirname, "../../apps/web/lines/settings/plugins.js"), "utf8");

const PLUGIN = { id:"helper", name:"Helper <b>", description:"Helps.", names:{ zh:{ name:"帮手", description:"帮忙。" } }, builtIn:true, on:false, hosts:["api.example.com"], problem:"",
  permissions:[{ id:"projects:read", words:"See your projects", strong:false, allowed:false }, { id:"network", words:"Reach the internet addresses it names", strong:true, allowed:false }],
  settings:[{ key:"address", type:"address", title:"Address", hint:"https://…", value:"" }, { key:"token", type:"secret", title:"Token", hint:"", filled:true }], gives:{ capabilities:[{ id:"helper.run", title:"Run", button:"Try it" }], events:[], skills:0 } };

function page({ zh = false, thisComputer = true } = {}) {
  const { document } = parseHTML('<!doctype html><html><body><div id="page"></div></body></html>'), asked = [], ACT = {}, plugin = structuredClone(PLUGIN);
  const answers = { "plugins.list":() => ({ plugins:[plugin] }), "plugins.switch":({ on }) => { plugin.on = on; return plugin; }, "helper.run":() => ({ text:"It <works>" }) };
  const ctx = vm.createContext({
    document:{ addEventListener() {}, getElementById:() => null }, ACT, S:{ shelfPage:"settings", thisComputer }, SET:{ tab:"plugins" }, linesIsZh:() => zh, linesT:text => text, window:{}, toast() {}, queueMicrotask, Map, structuredClone, confirm:() => true,
    esc:text => String(text ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"), ic:name => `<svg data-ic="${name}"></svg>`, settingsRender:() => draw(),
    fetch:async (url, { body }) => { const id = url.split("/").pop(), input = JSON.parse(body); asked.push([id, input]); return { ok:true, json:async () => ({ result:answers[id](input) }) }; },
  });
  vm.runInContext(source, ctx);
  const draw = () => { document.querySelector("#page").innerHTML = vm.runInContext("pluginsSettingsHTML()", ctx); };
  const press = async selector => { const el = document.querySelector(selector); assert.ok(el, `${selector} is not on the page`); ACT[el.getAttribute("data-act")]({ dataset:{ id:el.getAttribute("data-id"), run:el.getAttribute("data-run") } }); for (let i = 0; i < 12; i++) await Promise.resolve(); await new Promise(done => setImmediate(done)); };
  return { document, asked, draw, press, text:() => document.querySelector("#page").textContent };
}
const settled = () => new Promise(done => setImmediate(done));

test("a plugin says what it may do first, and is turned on with exactly that", async () => {
  const { document, asked, draw, press, text } = page();
  draw(); await settled();
  assert.match(text(), /Helper <b>/);
  assert.equal(document.querySelector(".plug-may"), null);
  await press("#plugSwitch-helper");
  assert.deepEqual([...document.querySelectorAll(".plug-may li")].map(one => one.textContent), ["Reach the internet addresses it names: api.example.com", "See your projects"], "the strongest permission is not said first");
  assert.equal(asked.some(([id]) => id === "plugins.switch"), false, "it is turned on before the person agreed");
  await press('[data-act="plugin-allow"]');
  assert.deepEqual(asked.find(([id]) => id === "plugins.switch")[1], { id:"helper", on:true, allow:["projects:read", "network"] });
  assert.equal(document.querySelector("#plugSwitch-helper").getAttribute("aria-checked"), "true");
  assert.equal(document.querySelector('[data-key="token"]').getAttribute("value"), "", "a secret is on the page");
  await press('[data-act="plugin-run"]');
  assert.equal(document.querySelector(".plug-said pre").textContent, "It <works>");
});

test("Chinese names, and no switching from another device", async () => {
  const { document, draw, text } = page({ zh:true, thisComputer:false });
  draw(); await settled();
  assert.match(text(), /帮手/);
  assert.equal(document.querySelector("#plugSwitch-helper").hasAttribute("disabled"), true);
  assert.equal(document.querySelector('[data-act="plugin-add"]'), null);
});
