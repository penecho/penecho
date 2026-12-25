// penecho.plugin.json, read and checked. The same check runs in the host, in the market and in `penecho plugin check`,
// so an author never meets a rule for the first time after publishing.
import { isPermission } from "./permissions.mjs";

export const MANIFEST = "penecho.plugin.json", API = 1;
export const ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, NAME = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/;
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9a-z.-]+)?$/i, HOST = /^(?:\*\.)?(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i, EVENT = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*(?:\.\*)?$/;
const FIELDS = new Set(["$schema", "api", "id", "name", "version", "description", "author", "homepage", "license", "icon", "main", "permissions", "hosts", "settings", "contributes", "names"]);
const LIMIT = { capabilities:40, events:20, skills:40 };
const text = (value, most) => typeof value === "string" && value.trim().length > 0 && value.length <= most;
// A file inside the plugin's own folder: never up, never absolute, never a drive.
export const inside = value => typeof value === "string" && value.length <= 200 && !/^[\\/]|^[a-z]:|\\|\0/i.test(value) && value.split("/").every(part => part && part !== "." && part !== "..");

// → { manifest, problems }. manifest is null when anything is wrong; every problem names the field.
export function checkManifest(raw) {
  const problems = [], no = (field, message) => problems.push(`${field} ${message}`);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { manifest:null, problems:[`${MANIFEST} is not an object`] };
  for (const key of Object.keys(raw)) if (!FIELDS.has(key)) no(key, "is not a field of a plugin");
  if (raw.api !== API) no("api", `must be ${API}`);
  if (!ID.test(raw.id || "") || raw.id.length > 40) no("id", 'must look like "task-report"');
  if (!text(raw.name, 60)) no("name", "needs 1 to 60 characters");
  if (!VERSION.test(raw.version || "")) no("version", 'must look like "1.0.0"');
  if (!text(raw.description, 280)) no("description", "needs 1 to 280 characters");
  if (raw.main !== undefined && !(inside(raw.main) && /\.m?js$/.test(raw.main))) no("main", "must be a .js or .mjs file in the plugin's folder");
  if (raw.icon !== undefined && !(inside(raw.icon) && /\.(?:svg|png)$/.test(raw.icon))) no("icon", "must be an .svg or .png file in the plugin's folder");
  if (raw.homepage !== undefined && !/^https:\/\/\S+$/.test(raw.homepage)) no("homepage", "must start with https://");
  const permissions = raw.permissions ?? [], hosts = raw.hosts ?? [], gives = raw.contributes ?? {};
  if (!Array.isArray(permissions)) no("permissions", "must be a list");
  else for (const one of permissions) if (!isPermission(one)) no("permissions", `has no "${one}"`);
  if (!Array.isArray(hosts) || hosts.length > 20) no("hosts", "must be a list of at most 20 names");
  else {
    for (const one of hosts) if (!HOST.test(one)) no("hosts", `"${one}" is not a host name`);
    if (hosts.length && !permissions.includes?.("network")) no("hosts", 'need the permission "network"');
    if (!hosts.length && permissions.includes?.("network") && !Object.values(raw.settings || {}).some(one => one?.type === "address")) no("network", 'needs the names in "hosts", or a setting of type "address"');
  }
  for (const [key, one] of Object.entries(raw.settings ?? {})) {
    if (!/^[a-z][a-zA-Z0-9]{0,30}$/.test(key)) no(`settings.${key}`, "is not a plain name");
    if (!["text", "address", "secret", "yes-no"].includes(one?.type)) no(`settings.${key}`, "is text, address, secret or yes-no");
    if (!text(one?.title, 60)) no(`settings.${key}`, "needs a title");
  }
  for (const [kind, list] of Object.entries(gives)) {
    if (!Object.hasOwn(LIMIT, kind)) { no(`contributes.${kind}`, "is not something a plugin can add"); continue; }
    if (!Array.isArray(list) || list.length > LIMIT[kind]) { no(`contributes.${kind}`, `must be a list of at most ${LIMIT[kind]}`); continue; }
    const seen = new Set();
    for (const one of list) {
      const own = typeof one === "string" ? one : one?.id || "";
      if (seen.has(own)) no(`contributes.${kind}`, `lists "${own}" twice`);
      seen.add(own);
      if (kind === "events") { if (!EVENT.test(one)) no("contributes.events", `"${one}" is not an event name`); }
      else if (kind === "skills") { if (!inside(one) || !/\.md$/.test(one)) no("contributes.skills", `"${one}" is not an .md file of the plugin`); }
      else {
        if (!NAME.test(one?.id || "") || one.id.split(".")[0] !== raw.id) no("contributes.capabilities", `"${one?.id}" must start with "${raw.id}."`);
        if (!text(one?.title, 60) || !text(one?.description, 600)) no(`contributes.capabilities ${one?.id || ""}`.trim(), "needs a title and a description");
        if (one?.effect !== undefined && !["read", "write", "danger"].includes(one.effect)) no(`contributes.capabilities ${one.id}`, "effect is read, write or danger");
        if (one?.button !== undefined && !text(one.button, 24)) no(`contributes.capabilities ${one.id}`, "button is 1 to 24 characters");
      }
    }
  }
  if ((gives.capabilities?.length || gives.events?.length) && !raw.main) no("main", "is needed to answer a capability or an event");
  if (gives.events?.length && !permissions.includes?.("projects:read")) no("contributes.events", 'need the permission "projects:read"');
  if (problems.length) return { manifest:null, problems };
  return { problems, manifest:Object.freeze({
    api:API, id:raw.id, name:raw.name.trim(), version:raw.version, description:raw.description.trim(), author:String(raw.author || "").slice(0, 80), homepage:raw.homepage || "", license:String(raw.license || "").slice(0, 40),
    icon:raw.icon || "", main:raw.main || "", permissions:[...new Set(permissions)], hosts:[...new Set(hosts)], settings:raw.settings || {}, names:raw.names || {},
    contributes:Object.freeze({ capabilities:[], events:[], skills:[], ...gives }),
  }) };
}

// Its name and description in the reader's language ("zh"), when the author wrote them.
export const saidIn = (manifest, language) => ({ name:manifest.names?.[language]?.name || manifest.name, description:manifest.names?.[language]?.description || manifest.description });
