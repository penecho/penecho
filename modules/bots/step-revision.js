"use strict";
const crypto = require("node:crypto");

function normalizeFiles(list) {
  if (!Array.isArray(list) || !list.length) return [];
  return list.map((f) => [String(f?.name || ""), String(f?.path || "")]);
}

function normalizePictures(list) {
  if (!Array.isArray(list) || !list.length) return [];
  return list.map((p) => [String(p?.title || ""), String(p?.path || "")]);
}

function normalizeOutputs(list) {
  if (!Array.isArray(list) || !list.length) return [];
  return list.map((o) => [
    String(o?.kind || ""),
    String(o?.path || ""),
    String(o?.url || ""),
    String(o?.line || ""),
    String(o?.title || o?.label || o?.name || ""),
  ]);
}

function stepRevision(station) {
  if (!station || typeof station !== "object") return "";
  const payload = [
    String(station.id || ""),
    String(station.kind || ""),
    String(station.label || ""),
    Boolean(station.wait),
    String(station.why || ""),
    String(station.out || ""),
    String(station.text || ""),
    String(station.took || ""),
    String(station.when || ""),
    Number(station.startedAt) || 0,
    Number(station.endedAt) || 0,
    String(station.detail || ""),
    String(station.launchId || ""),
    String(station.questionRev || ""),
    normalizeFiles(station.files),
    normalizePictures(station.pictures),
    normalizeOutputs(station.outputs),
  ];
  return crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 16);
}

module.exports = { stepRevision };
