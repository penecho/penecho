"use strict";
// Canvas plugins on this computer: the list, a person's own, and what the Canvas agent may use of them.
const fs = require("fs");
const path = require("path");
const PLUGIN_FORMAT = require("../../packages/shared/plugins.js");
const { PLUGIN_DIRECTORY, PRIVATE_PLUGIN_DIRECTORY } = require("../../packages/platform/places.js");
const { MAX_ENABLED_PLUGINS, MAX_PLUGIN_DOCUMENT_BYTES } = require("../../modules/canvas/command/limits.js");
const { BUILTIN_PLUGIN_IDS, MAX_CANVAS_AGENT_PRIVATE_PLUGIN_TOTAL_BYTES, MAX_LOCAL_PLUGINS, PLUGIN_ID_PATTERN } = require("./limits.js");

function saveLocalPluginDocument(document, styles = "") {
  const manifest = PLUGIN_FORMAT.parse(document, styles);
  if (BUILTIN_PLUGIN_IDS.has(manifest.id)) throw Object.assign(new Error("That plugin id is reserved."), { status:409 });
  if (localPluginCatalog().filter(item => !item.builtIn && !item.error).length >= MAX_LOCAL_PLUGINS) throw Object.assign(new Error(`The local plugin limit is ${MAX_LOCAL_PLUGINS}.`), { status:409 });
  fs.mkdirSync(PRIVATE_PLUGIN_DIRECTORY, { recursive:true, mode:0o700 });
  const directory = path.join(PRIVATE_PLUGIN_DIRECTORY, manifest.id),
    legacyFile = path.join(PRIVATE_PLUGIN_DIRECTORY, `${manifest.id}.md`);
  if (fs.existsSync(legacyFile)) throw Object.assign(new Error("A legacy plugin with that id already exists. Choose another id."), { status:409 });
  let created = false;
  try {
    fs.mkdirSync(directory, { recursive:false, mode:0o700 });
    created = true;
    fs.writeFileSync(path.join(directory, "plugin.md"), `${manifest.document}\n`, { encoding:"utf8", flag:"wx", mode:0o600 });
    if (manifest.styles) fs.writeFileSync(path.join(directory, "styles.css"), `${manifest.styles}\n`, { encoding:"utf8", flag:"wx", mode:0o600 });
  }
  catch (error) {
    if (created) try { fs.rmSync(directory, { recursive:true, force:true }); } catch {}
    if (error.code === "EEXIST") throw Object.assign(new Error("A plugin with that id already exists. Choose another id."), { status:409 });
    throw error;
  }
  return { id:manifest.id, path:`plugins/private/${manifest.id}/plugin.md`, stylePath:manifest.styles ? `plugins/private/${manifest.id}/styles.css` : null, bytes:Buffer.byteLength(manifest.document,"utf8"), styleBytes:Buffer.byteLength(manifest.styles,"utf8") };
}
function deleteLocalPlugin(id) {
  if (typeof id !== "string" || !PLUGIN_ID_PATTERN.test(id) || id.length > 64) throw Object.assign(new Error("Invalid plugin id."), { status:400 });
  if (BUILTIN_PLUGIN_IDS.has(id)) throw Object.assign(new Error("Built-in plugins cannot be deleted."), { status:409 });
  const directory = path.join(PRIVATE_PLUGIN_DIRECTORY, id),
    legacyFile = path.join(PRIVATE_PLUGIN_DIRECTORY, `${id}.md`),
    targets = [directory, legacyFile].filter(file => fs.existsSync(file));
  if (!targets.length) throw Object.assign(new Error("Local plugin was not found."), { status:404 });
  if (targets.length > 1) throw Object.assign(new Error("The plugin has conflicting legacy and directory entries."), { status:409 });
  try {
    const stat = fs.lstatSync(targets[0]);
    if (stat.isDirectory()) fs.rmSync(targets[0], { recursive:true });
    else if (stat.isFile()) fs.unlinkSync(targets[0]);
    else throw Error("Unsupported plugin entry");
  } catch (error) {
    throw Object.assign(new Error("Unable to delete the local plugin."), { status:500, cause:error });
  }
  return { id };
}
function localPluginCatalog(scope = "all") {
  try {
    const directories = [
      { directory:PRIVATE_PLUGIN_DIRECTORY, prefix:"plugins/private", builtIn:false },
      { directory:PLUGIN_DIRECTORY, prefix:"plugins", builtIn:true },
    ].filter(({ builtIn }) => scope !== "private" || !builtIn);
    return directories.flatMap(({ directory, prefix, builtIn }) => {
      let entries;
      try { entries = fs.readdirSync(directory, { withFileTypes:true }); } catch { return []; }
      const legacy = new Map(), bundles = new Map();
      for (const entry of entries) {
        if (entry.isFile() && /^[a-z0-9][a-z0-9-]{0,63}\.md$/.test(entry.name)) {
          const id = entry.name.slice(0, -3);
          if (!builtIn || BUILTIN_PLUGIN_IDS.has(id)) legacy.set(id, entry);
        } else if (entry.isDirectory() && /^[a-z0-9][a-z0-9-]{0,63}$/.test(entry.name) && (!builtIn || BUILTIN_PLUGIN_IDS.has(entry.name))) bundles.set(entry.name, entry);
      }
      const ids = new Set([...legacy.keys(), ...bundles.keys()]);
      return [...ids].map(id => {
        if (legacy.has(id) && bundles.has(id)) return { id, path:`${prefix}/${id}/plugin.md`, builtIn, error:"Plugin exists as both a legacy Markdown file and a directory bundle" };
        if (legacy.has(id)) {
          const file = path.join(directory, `${id}.md`), stat = fs.statSync(file);
          return { id, file:`${id}.md`, path:`${prefix}/${id}.md`, stylePath:null, bytes:stat.size, styleBytes:0, modifiedAt:Math.round(stat.mtimeMs), builtIn, legacy:true };
        }
        const bundle = path.join(directory, id), documentFile = path.join(bundle, "plugin.md"), styleFile = path.join(bundle, "styles.css");
        let stat;
        try { stat = fs.statSync(documentFile); } catch { return { id, path:`${prefix}/${id}/plugin.md`, builtIn, error:"Plugin bundle is missing plugin.md" }; }
        if (!stat.isFile()) return { id, path:`${prefix}/${id}/plugin.md`, builtIn, error:"Plugin bundle plugin.md is not a file" };
        let styleStat = null;
        try { styleStat = fs.statSync(styleFile); } catch {}
        if (styleStat && !styleStat.isFile()) return { id, path:`${prefix}/${id}/styles.css`, builtIn, error:"Plugin bundle styles.css is not a file" };
        return { id, file:"plugin.md", path:`${prefix}/${id}/plugin.md`, stylePath:styleStat ? `${prefix}/${id}/styles.css` : null, bytes:stat.size, styleBytes:styleStat?.size || 0, modifiedAt:Math.round(Math.max(stat.mtimeMs, styleStat?.mtimeMs || 0)), builtIn, legacy:false };
      });
    })
      .sort((a, b) => Number(a.builtIn) - Number(b.builtIn) || a.path.localeCompare(b.path))
      .slice(0, MAX_LOCAL_PLUGINS + BUILTIN_PLUGIN_IDS.size)
  } catch {
    return [];
  }
}
function canvasAgentPrivateHtmlOneShot(document) {
  const source=String(document||""),heading=/^##[ \t]+One-shot example[ \t]*\r?$/im.exec(source);
  if(!heading)return false;
  const tail=source.slice(heading.index+heading[0].length),next=/^##[ \t]+/m.exec(tail),oneShot=next?tail.slice(0,next.index):tail;
  return /\bhtml_widget\b/i.test(oneShot)&&!/\bdiagram_source\b/i.test(oneShot);
}
function resolveCanvasAgentWidgetCapabilities(value = {}) {
  const catalog = localPluginCatalog(), builtIns = new Set(catalog.filter(item=>item.builtIn!==false&&!item.error).map(item=>item.id)),
    requestedIds = Array.isArray(value?.privatePluginIds) ? value.privatePluginIds : [];
  if ((value?.version!==undefined&&value.version!==1)||(value?.professionalEnabled===true||requestedIds.length)&&value?.version!==1
    ||requestedIds.length>MAX_ENABLED_PLUGINS||requestedIds.some(id=>typeof id!=="string"||!PLUGIN_ID_PATTERN.test(id)||id.length>64)||new Set(requestedIds).size!==requestedIds.length) {
    throw new Error("PenEcho Agent private plugin capabilities are invalid.");
  }
  const privateCatalog = new Map(catalog.filter(item=>item.builtIn===false&&!item.error).map(item=>[item.id,item])), privatePlugins=[];let totalBytes=0;
  for (const id of requestedIds) {
    const entry=privateCatalog.get(id);
    if(!entry||BUILTIN_PLUGIN_IDS.has(id)||builtIns.has(id))throw new Error(`PenEcho Agent private plugin ${id} is unavailable.`);
    const file=entry.legacy?path.join(PRIVATE_PLUGIN_DIRECTORY,`${id}.md`):path.join(PRIVATE_PLUGIN_DIRECTORY,id,"plugin.md");
    let stat,document;
    try { stat=fs.lstatSync(file);if(!stat.isFile()||stat.size>MAX_PLUGIN_DOCUMENT_BYTES)throw new Error();document=fs.readFileSync(file,"utf8"); }
    catch { throw new Error(`PenEcho Agent private plugin ${id} cannot be read.`); }
    let manifest;
    try { manifest=PLUGIN_FORMAT.parse(document); } catch { throw new Error(`PenEcho Agent private plugin ${id} is invalid.`); }
    totalBytes+=Buffer.byteLength(manifest.document,"utf8");
    if(manifest.id!==id||!canvasAgentPrivateHtmlOneShot(manifest.document)||totalBytes>MAX_CANVAS_AGENT_PRIVATE_PLUGIN_TOTAL_BYTES)throw new Error(`PenEcho Agent private HTML plugin ${id} is invalid or exceeds the session budget.`);
    privatePlugins.push({
      id:manifest.id,name:manifest.name,version:manifest.version,connect:[...manifest.connect],
      recommendedRefreshSeconds:manifest.recommendedRefreshSeconds,document:manifest.document,
    });
  }
  return {
    professionalEnabled:value?.professionalEnabled===true&&builtIns.has("flowchart"),
    privatePlugins,
  };
}

module.exports = { saveLocalPluginDocument, deleteLocalPlugin, localPluginCatalog, resolveCanvasAgentWidgetCapabilities };
