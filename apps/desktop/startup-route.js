"use strict";

const fs = require("node:fs");
const path = require("node:path");

// Reads PenEcho's own registry inside Electron's userData directory without ever
// touching user project folders (e.g. ~/Documents), preserving PE-940 startup guarantees.
function hasOwnProjects(stateDir) {
  if (!stateDir || typeof stateDir !== "string") return false;
  try {
    const file = path.join(stateDir, "project-lines", "projects.json");
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    const projects = Array.isArray(saved?.projects) ? saved.projects : [];
    return projects.some(p => p && !p.example && !p.myCanvases && !p.archived);
  } catch {
    return false;
  }
}

// Boot directly into the persistent Projects shell at / (served as projects.html).
// New vs returning landing (My Canvases new canvas vs last stay page) is resolved
// inside the shell without ever touching ~/Documents on first launch (PE-940).
function initialDesktopUrl(baseUrl, { desktopLaunch = "" } = {}) {
  const url = new URL(baseUrl);
  url.pathname = "/";
  if (desktopLaunch) url.searchParams.set("desktopLaunch", desktopLaunch);
  return url.href;
}

module.exports = { hasOwnProjects, initialDesktopUrl };
