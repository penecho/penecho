"use strict";
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { CloudConnector } = require("../../modules/cloud/cloud-connector.js");
const { createPenEchoSource } = require("../../packages/agent-core/penecho-source.js");
const { createBotStore } = require("../../modules/bots/store.js");

async function measure(directory,source,label,count=5) {
  const { createBotEngine } = await import("../../modules/bots/engine.mjs");
  const store = createBotStore({ directory:path.join(directory,label) });
  store.list([]);
  const engine = createBotEngine({ store,service:{ store:{ projects:[] } },penechoSource:source });
  const times = [];
  const requests = require("node:diagnostics_channel").channel("undici:request:create");
  let sent;
  const observe = ({ request }) => {
    if (/\/(chat\/completions|messages)(?:\?|$)/.test(request.path)) sent = performance.now();
  };
  requests.subscribe(observe);
  global.gc?.();
  const before = process.memoryUsage().heapUsed;
  try {
    for (let i=1;i<=count;i++) {
      sent = undefined;
      const start = performance.now();
      let first;
      await engine.send("penecho",{ text:"Reply with just the words Hello "+i+"." },{
        signal:AbortSignal.timeout(30000),
        onEvent(name) { if (name === "delta") first ??= performance.now()-start; }
      });
      if (first == null) throw Error("Missing delta");
      times.push(first);
      console.log(label,i,Math.round(first),"ms",sent ? "including "+Math.round(first-(sent-start))+" ms from inference request to delta" : "");
    }
  } finally { requests.unsubscribe(observe); }
  global.gc?.();
  console.log(label,"median",Math.round(times.sort((a,b) => a-b)[Math.floor(count/2)]),"ms");
  if (count >= 50) console.log("Heap change (MiB)",((process.memoryUsage().heapUsed-before)/1048576).toFixed(1));
}
async function fake(directory) {
  const cloud = await require("../../test/helpers/fake-model-cloud.js").startFakeModelCloud();
  try {
    await measure(directory,{ signedIn:() => true,connection:async () => ({
      id:"fake",apiUrl:cloud.origin,apiKey:"fake",apiModel:"fake",apiFormat:"openai",hosted:true
    }) },"fake",process.argv.includes("--stress") ? 50 : 5);
  } finally { await cloud.close(); }
}
async function main() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"bot-latency-"));
  let connector,source;
  try {
    if (process.argv.includes("--stress")) return await fake(directory);
    try {
      const file = "cloud-device.json";
      fs.copyFileSync(path.join(os.homedir(),".penecho",file),path.join(directory,file));
      connector = new CloudConnector({ stateDir:directory });
      source = createPenEchoSource({ cloud:() => connector,stateDir:directory,publishEndpoint:false });
      await source.listening;
      if (!source.signedIn()) throw Error(source.notSetUp);
      await measure(directory,source,"hosted");
    } catch (error) {
      console.error("Hosted measurement failed",error.code,error.message,error.cause?.code || "");
      await fake(directory);
    }
  } finally {
    await source?.close();
    connector?.close();
    fs.rmSync(directory,{ recursive:true,force:true });
  }
}
main().catch(error => { console.error(error.message); process.exitCode=1; });
