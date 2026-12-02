require("./helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { parseHTML } = require("./helpers/dom.js");

const setup = fs.readFileSync(require.resolve("../public/lines/setup.js"), "utf8");
function agent(overrides = {}) {
  return {
    id: "antigravity", name: "Antigravity", state: "ready", problems: [],
    transport: {
      current: "acp", picked: "", default: "acp", acpSupported: true, envOverride: "",
      choices: [
        { id: "acp", label: "ACP", note: "Real mid-turn steering & live thoughts", supported: true },
        { id: "stream-json", label: "stream-json", note: "Classic NDJSON stream", supported: true },
      ],
    },
    ...overrides,
  };
}

function mount(provider, api, thisComputer = true) {
  const { document, window } = parseHTML("<html><body></body></html>");
  const S = { agentCheck: { agents: [provider] }, thisComputer, shelfPage: "setup" };
  const messages = [];
  const render = () => { document.body.innerHTML = ctx.setupRowHTML(S.agentCheck.agents[0]); };
  const ctx = vm.createContext({ document, S, ACT: {}, api, render, toast: msg => messages.push(msg), esc: String, ic: () => "" });
  vm.runInContext(setup, ctx);
  render();
  const select = () => document.querySelector("select[data-setup-transport]");
  const note = () => document.querySelector(".setup-transport-note").textContent;
  const change = () => {
    select().querySelector('option[value="stream-json"]').selected = true;
    select().dispatchEvent(new window.Event("change", { bubbles: true }));
  };
  return { document, S, select, note, change, messages };
}

test("Antigravity shows both protocols, with ACP selected and marked as default", () => {
  const { select, note } = mount(agent());
  assert.equal(select().getAttribute("aria-label"), "Antigravity protocol");
  assert.equal(select().dataset.agent, "antigravity");
  assert.equal(select().disabled, false);
  assert.equal(select().value, "acp");
  assert.deepEqual([...select().options].map(o => o.textContent), ["ACP (default)", "stream-json"]);
  assert.equal(note(), "Real mid-turn steering & live thoughts");
});

test("changing the protocol posts the choice and renders the refreshed agent check", async () => {
  const requests = [];
  let complete;
  const h = mount(agent(), (path, options) => {
    requests.push({ path, method: options.method, body: JSON.parse(JSON.stringify(options.body)) });
    return new Promise(resolve => { complete = resolve; });
  });
  h.change();
  assert.deepEqual(requests, [{ path: "/agents/transport/antigravity", method: "POST", body: { transport: "stream-json" } }]);
  assert.equal(h.select().disabled, true);
  assert.ok(h.S.setupTransportSaving.has("antigravity"));
  const updated = agent();
  updated.transport.picked = updated.transport.current = "stream-json";
  const result = { agents: [updated] };
  complete(result);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.S.agentCheck, result);
  assert.equal(h.S.setupTransportSaving.size, 0);
  assert.equal(h.select().disabled, false);
  assert.equal(h.select().value, "stream-json");
  assert.equal(h.note(), "Classic NDJSON stream");
  assert.deepEqual(h.messages, ["Antigravity uses stream-json from now on."]);
});

test("environment override locks the current protocol and explains why", () => {
  const provider = agent();
  provider.transport.current = provider.transport.envOverride = "stream-json";
  const h = mount(provider);
  assert.equal(h.select().value, "stream-json");
  assert.equal(h.select().disabled, true);
  assert.equal(h.note(), "Controlled by environment variable.");
});

test("an older CLI shows ACP as requiring an update", () => {
  const provider = agent();
  provider.transport.acpSupported = provider.transport.choices[0].supported = false;
  provider.transport.default = provider.transport.current = "stream-json";
  const { select } = mount(provider);
  const [acp, stream] = select().options;
  assert.equal(acp.hasAttribute("disabled"), true);
  assert.equal(acp.textContent, "ACP (update required)");
  assert.equal(stream.hasAttribute("disabled"), false);
  assert.equal(stream.textContent, "stream-json (default)");
  assert.equal(select().value, "stream-json");
});

test("providers without transport choices and missing providers omit the strip", () => {
  for (const overrides of [{ transport: undefined }, { transport: null }, { transport: { choices: [] } }, { state: "missing" }]) {
    assert.equal(mount(agent(overrides)).document.querySelector(".setup-transport"), null);
  }
});

test("a remote viewer can read the protocol but cannot change it", () => {
  const h = mount(agent(), undefined, false);
  assert.equal(h.select().disabled, true);
  assert.equal(h.select().value, "acp");
});

test("a rejected save restores the previous selection and displays the server error", async () => {
  const h = mount(agent(), async () => { throw new Error("Update the CLI first."); });
  h.change();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.select().value, "acp");
  assert.equal(h.select().disabled, false);
  assert.deepEqual(h.messages, ["Update the CLI first."]);
});
