"use strict";
// What was given to whom, kept in one file, and small memories of what was worked out from it.
const { RECORDS_MOST } = require("./words.js");
const { readJson, writeAtomic } = require("./files.js");

function addRecords(orch) {
  const trackBounded = (set, key, max = 2000) => {
    set.delete(key);
    set.add(key);
    while (set.size > max) set.delete(set.values().next().value);
  };
  const WAIT_GRACE_MS = 90_000;
  function pruneWaitGrace(now = Date.now()) {
    for (const [k, at] of orch.lastWaitAt) if (now - at >= WAIT_GRACE_MS) orch.lastWaitAt.delete(k);
  }
  let records = null;
  orch.recordsVersion = 0;
  const STATS_MEMO_MAX = 64;
  const statsMemo = new Map();
  const agentRecordMemo = new Map();
  const requestIndex = new Map();
  const memoGet = (map, key) => {
    if (!key || !map.has(key)) return undefined;
    const hit = map.get(key);
    map.delete(key);
    map.set(key, hit);
    return hit;
  };
  const memoSet = (map, key, value) => {
    if (!key) return value;
    map.delete(key);
    map.set(key, value);
    while (map.size > STATS_MEMO_MAX) map.delete(map.keys().next().value);
    return value;
  };
  const localTodayKey = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const loadRecords = () => (records ||= (readJson(orch.recordsFile, { records:[] }).records || []).filter(r => r && r.id));
  const saveRecords = () => { orch.recordsVersion++; writeAtomic(orch.recordsFile, JSON.stringify({ records:loadRecords().slice(-RECORDS_MOST) })); };
  function reload() {
    orch.loadPasses({ strict:true });
    orch.loadOps({ strict:true });
    records = null;
    orch.recordsVersion++;
    orch.indexCache = null;
    orch.expMemo = null;
    statsMemo.clear();
    agentRecordMemo.clear();
    requestIndex.clear();
  }
  Object.assign(orch, { trackBounded, WAIT_GRACE_MS, pruneWaitGrace, statsMemo, agentRecordMemo, requestIndex, memoGet, memoSet, localTodayKey, loadRecords, saveRecords, reload });
}

module.exports = { addRecords };
