"use strict";
// What models cost.
const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
const { concreteModel, priceModelOf, priceFor, estimate } = require("../../../packages/shared/work-pricing.js");
const { failure, clip } = require("../../projects/store.js");
const { isWork } = require("./words.js");
const { num } = require("./scores.js");
const { readJson, writeAtomic } = require("./files.js");

function addPrices(orch) {
  // ---------- Prices ----------
  function prices() { return (readJson(orch.pricesFile, { models:[] }).models || []).filter(m => m && m.model); }
  // The prices as the sidebar weighs each Line's cost with, read again only when the file changes (an agent may edit it too).
  let pricesMemo = null;
  function pricesKept() {
    let key = "none"; try { const st = fs.statSync(orch.pricesFile); key = `${st.mtimeMs}:${st.size}`; } catch {}
    if (pricesMemo?.key !== key) pricesMemo = { key, list:prices() };
    return pricesMemo;
  }
  // What all of a Line's Works cost, each at the saved price of the model it ran (the sidebar card). Works with no measured tokens are left out,
  // those measured on a model with no price are counted apart. Null when nothing was measured.
  function lineCost(project, slug, stations) {
    const { list } = pricesKept();
    let usd = 0, priced = 0, unpriced = 0;
    for (const s of stations || []) {
      if (!isWork(s) || s.tokens?.inputTokens == null || s.tokens.outputTokens == null || s.tokens.coverage === "unavailable") continue;
      const model = priceModelOf(s) || (!s.selected ? orch.loadRecords().findLast(r => r.project === project.id && r.line === slug && r.work === s.id)?.model : "");
      const each = estimate(s.tokens, priceFor(model, list));
      if (each == null) unpriced++; else { usd += each; priced++; }
    }
    return priced || unpriced ? { usd:Math.round(usd * 10000) / 10000, ...(unpriced ? { unpriced } : {}) } : null;
  }
  const writePrices = list => { orch.recordsVersion++; writeAtomic(orch.pricesFile, JSON.stringify({ models:list }, null, 2)); };
  function priceEntry(body) {
    const model = clip(String(body?.model || "").trim(), 120);
    if (!model) throw failure("BAD_PRICE", "Name the model first.");
    const input = num(body.input), output = num(body.output);
    if (input === null || output === null) throw failure("BAD_PRICE", "Input and output prices are US$ per million tokens, 0 or more.");
    const entry = { model, input, output, updated:new Date().toISOString().slice(0, 10) };
    for (const field of ["cached", "cacheWrite"]) {
      if (body[field] == null || body[field] === "") continue;
      const value = num(body[field]);
      if (value === null) throw failure("BAD_PRICE", "Cache prices are US$ per million tokens, 0 or more.");
      entry[field] = value;
    }
    if (body.source) entry.source = clip(String(body.source), 300);
    return entry;
  }
  // One price, its removal, or several at once ({ models:[…] }, an AI's pasted answer): all are saved or none.
  function setPrice(body = {}) {
    const several = Array.isArray(body?.models), given = several ? body.models : [body];
    if (several && (!given.length || given.length > 200)) throw failure("BAD_PRICE", "Send 1 to 200 prices.");
    const gone = !several && body?.remove === true ? clip(String(body.model || "").trim(), 120) : "";
    if (!several && body?.remove === true && !gone) throw failure("BAD_PRICE", "Name the model first.");
    const entries = gone ? [] : given.map(priceEntry), keys = new Set([gone, ...entries.map(m => m.model)].map(m => m.toLowerCase()));
    const list = prices().filter(m => !keys.has(m.model.toLowerCase()));
    // A model named twice keeps its last price.
    if (entries.length) list.push(...new Map(entries.map(m => [m.model.toLowerCase(), m])).values());
    writePrices(list.sort((a, b) => a.model.localeCompare(b.model)));
    // Each Line's cost on the sidebar is worked out again at the new prices.
    orch.service.changedState?.();
    return { models:list };
  }
  // The model a saved agent runs: the one it names, else its app's own default, else the one its app last ran with nobody naming one.
  // A name with no price of its own ("opus") has that of the version it last ran, as when its cost is judged.
  function presetPrice(preset, list, records) {
    const ran = test => records.findLast(r => r.agent === preset.agent && concreteModel(r.model) && test(r))?.model || "";
    const model = concreteModel(preset.model) || concreteModel(orch.service.agents?.configuredModel?.(preset.agent) || "") || concreteModel(ran(r => r.selectedModel === ""));
    const named = concreteModel(preset.model) ? preset.model : model, version = ran(r => r.model.toLowerCase() !== model.toLowerCase() && orch.sameModel(r.model, model));
    return { model, priced:Boolean(priceFor(named, list) || priceFor(version, list)) };
  }
  function takeInbox() {
    let text = "";
    try { if (fs.statSync(orch.inboxFile).size > 262144) throw failure("BAD_PRICE", "The file is too large."); text = fs.readFileSync(orch.inboxFile, "utf8"); }
    catch (error) { return error.code === "ENOENT" ? { taken:0 } : { taken:0, error:`Could not read ${orch.inboxFile}: ${error.message}` }; }
    try {
      const read = JSON.parse(text.replace(/^\uFEFF/, "")), models = Array.isArray(read) ? read : read?.models;
      if (!Array.isArray(models)) throw failure("BAD_PRICE", "it has no list of models.");
      setPrice({ models });
      fs.rmSync(orch.inboxFile, { force:true });
      return { taken:models.length };
    } catch (error) { return { taken:0, error:`Could not read ${orch.inboxFile}: ${error.message}` }; }
  }
  // Every price on this computer, the saved agents whose model has none, and the other models its recent Works ran that have none.
  function modelPrices() {
    const inbox = takeInbox(), list = prices(), records = orch.loadRecords(), agents = {}, missing = new Map(), known = new Set();
    const lacking = model => { const key = model.toLowerCase(); if (!missing.has(key)) missing.set(key, { model, agents:[] }); return missing.get(key); };
    for (const preset of orch.service.presets?.list().presets || []) {
      if (!preset.available) continue;
      const { model, priced } = presetPrice(preset, list, records);
      if (!model) continue;
      agents[preset.id] = { model, priced };
      if (priced) known.add(model.toLowerCase());
      else lacking(model).agents.push({ id:preset.id, name:preset.name, agent:preset.agent });
    }
    const since = Date.now() - orch.ROUTE_DAYS * 86400000;
    for (const r of records) {
      const model = concreteModel(r.model || "");
      if (model && !known.has(model.toLowerCase()) && Date.parse(r.at) > since && !priceFor(r.model, list)) lacking(model);
    }
    const rows = [...missing.values()].sort((a, b) => Boolean(b.agents.length) - Boolean(a.agents.length) || a.model.localeCompare(b.model));
    return { models:list, agents, missing:rows, sync:orch.reviews.settings().sync, inbox:{ file:orch.inboxFile, ...inbox } };
  }
  // Each saved key has its own price. Model variants and provider aliases can cost different amounts.
  function costOf(tokens, price) {
    const usd = estimate(tokens, price);
    return usd == null ? null : Math.round(usd * 10000) / 10000;
  }

  // ---------- Records: who was given which job, and how it went ----------
  function record(fields) {
    if ("model" in fields) fields = { ...fields, model:concreteModel(fields.model) };
    const list = orch.loadRecords(), at = list.findIndex(r => r.project === fields.project && r.line === fields.line && r.work && r.work === fields.work);
    if (at >= 0) { list[at] = { ...list[at], ...fields, id:list[at].id }; orch.saveRecords(); return list[at]; }
    const made = { id:randomUUID().slice(0, 8), at:new Date().toISOString(), ...fields };
    list.push(made); orch.saveRecords();
    return made;
  }
  Object.assign(orch, { prices, pricesKept, lineCost, writePrices, setPrice, modelPrices, costOf, record });
}

module.exports = { addPrices };
