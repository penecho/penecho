"use strict";
// Widgets kept as favorites on this computer.
const fsp = require("fs/promises");
const path = require("path");
const { FAVORITES_FILE } = require("../../packages/platform/places.js");

async function readLocalFavorites() {
  if (!FAVORITES_FILE) return [];
  try {
    const parsed = JSON.parse(await fsp.readFile(FAVORITES_FILE, "utf8"));
    return Array.isArray(parsed?.favorites) ? parsed.favorites : [];
  } catch { return []; }
}
async function writeLocalFavorites(list) {
  if (!FAVORITES_FILE) throw new Error("Local favorites storage is unavailable in this mode.");
  await fsp.mkdir(path.dirname(FAVORITES_FILE), { recursive: true });
  const temporary = `${FAVORITES_FILE}.tmp`;
  await fsp.writeFile(temporary, JSON.stringify({ favorites: list }));
  await fsp.rename(temporary, FAVORITES_FILE);
}
let localFavoritesMutation = Promise.resolve();
function mutateLocalFavorites(mutator) {
  const operation = localFavoritesMutation.then(async () => {
    const result = await mutator(await readLocalFavorites());
    if (Array.isArray(result?.favorites)) await writeLocalFavorites(result.favorites);
    return result?.value;
  });
  localFavoritesMutation = operation.catch(() => {});
  return operation;
}
function localFavoriteRecord(entry) {
  return {
    id: String(entry.id),
    name: String(entry.name || "Untitled Widget").slice(0, 160),
    artifactSha256: String(entry.artifactSha256),
    artifact: entry.artifact,
    thumbnail: String(entry.thumbnail || ""),
    sourceItemId: entry.sourceItemId || null,
    sourceWidgetId: /^[0-9a-f-]{36}$/i.test(String(entry.sourceWidgetId || "")) ? String(entry.sourceWidgetId).toLowerCase() : null,
    cloudId: entry.cloudId || null,
    createdAt: Number(entry.createdAt) || Date.now(),
  };
}

module.exports = { readLocalFavorites, mutateLocalFavorites, localFavoriteRecord };
