// What a plugin may ask for, in the words a person reads before saying yes. A plugin gets nothing it did not name.
export const PERMISSIONS = Object.freeze({
  "projects:read":"See your projects, tasks and their results",
  "projects:write":"Add tasks and notes to your projects",
  "agents:run":"Start AI agents, which uses your accounts with them",
  "canvas:read":"See your Canvases",
  "canvas:write":"Draw on your Canvases",
  "network":"Reach the internet addresses it names",
  "storage":"Keep its own settings on this computer",
});

export const isPermission = value => Object.hasOwn(PERMISSIONS, value);
// Those that can change something or cost something are shown first and in full.
export const isStrong = value => /:(?:write|run)$/.test(value) || value === "network";
