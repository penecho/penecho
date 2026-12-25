// A plugin's files: read from its folder, packed into one file to hand on, and unpacked again.
import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { MANIFEST, checkManifest, inside } from "../../packages/plugin-sdk/manifest.mjs";
import { KernelError } from "../../packages/kernel/errors.mjs";

export const FORMAT = "penecho-plugin/1";
const FILES_MOST = 200, BYTES_MOST = 4 * 1024 * 1024, LEFT_OUT = new Set(["node_modules", ".git", ".DS_Store", "test", "tests"]);
const no = (code, message, status = 400, details) => new KernelError(code, message, { status, details });

export async function readManifest(folder) {
  let raw;
  try { raw = JSON.parse(await readFile(path.join(folder, MANIFEST), "utf8")); }
  catch (error) { throw no("no_manifest", error.code === "ENOENT" ? `There is no ${MANIFEST} in that folder.` : `${MANIFEST} cannot be read: ${error.message}`); }
  const { manifest, problems } = checkManifest(raw);
  if (!manifest) throw no("wrong_manifest", problems.join(". "), 400, { problems });
  return manifest;
}

// Every file of the plugin, by its path. Links are left out: a plugin is only what is in its own folder.
export async function readFiles(folder) {
  const files = new Map();
  let bytes = 0;
  const walk = async (dir, base) => {
    for (const entry of (await readdir(dir, { withFileTypes:true })).sort((a, b) => a.name < b.name ? -1 : 1)) {
      if (LEFT_OUT.has(entry.name)) continue;
      const rel = base ? `${base}/${entry.name}` : entry.name, full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full, rel);
      else if (entry.isFile()) {
        bytes += (await lstat(full)).size;
        if (files.size >= FILES_MOST || bytes > BYTES_MOST) throw no("too_large", `A plugin has at most ${FILES_MOST} files and ${BYTES_MOST / 1024 / 1024} MB.`, 413);
        files.set(rel, await readFile(full));
      }
    }
  };
  await walk(folder, "");
  return files;
}

// One number for exactly these files. What a person allowed is these files, not whatever stands in the folder later.
export function digestOf(files) {
  const all = createHash("sha256");
  for (const [name, bytes] of [...files].sort(([a], [b]) => a < b ? -1 : 1)) all.update(`${name}\0${createHash("sha256").update(bytes).digest("hex")}\n`);
  return all.digest("hex");
}

export async function pack(folder) {
  const manifest = await readManifest(folder), files = await readFiles(folder);
  for (const wanted of [manifest.main, manifest.icon, ...manifest.contributes.skills]) if (wanted && !files.has(wanted)) throw no("missing_file", `The manifest names "${wanted}", which is not there.`);
  return { manifest, digest:digestOf(files), text:JSON.stringify({ format:FORMAT, id:manifest.id, version:manifest.version, files:Object.fromEntries([...files].map(([name, bytes]) => [name, bytes.toString("base64")])) }) };
}

// → { manifest, files, digest }. Nothing is written, and every path is checked, before anybody sees it.
export function unpack(text) {
  if (Buffer.byteLength(text) > BYTES_MOST * 1.5) throw no("too_large", "That plugin is too large.", 413);
  let raw;
  try { raw = JSON.parse(text); } catch { throw no("not_a_plugin", "That file is not a PenEcho plugin."); }
  const names = raw?.format === FORMAT && raw.files && typeof raw.files === "object" ? Object.keys(raw.files) : [];
  if (!names.length || names.length > FILES_MOST) throw no("not_a_plugin", "That file is not a PenEcho plugin.");
  const files = new Map();
  for (const name of names) {
    if (!inside(name) || typeof raw.files[name] !== "string") throw no("not_a_plugin", `"${name.slice(0, 80)}" is not a file of a plugin.`);
    files.set(name, Buffer.from(raw.files[name], "base64"));
  }
  let own;
  try { own = JSON.parse(files.get(MANIFEST)?.toString("utf8") || ""); } catch { throw no("no_manifest", `There is no ${MANIFEST} in that file.`); }
  const { manifest, problems } = checkManifest(own);
  if (!manifest) throw no("wrong_manifest", problems.join(". "), 400, { problems });
  for (const wanted of [manifest.main, manifest.icon, ...manifest.contributes.skills]) if (wanted && !files.has(wanted)) throw no("missing_file", `The manifest names "${wanted}", which is not there.`);
  return { manifest, files, digest:digestOf(files) };
}

// Written beside its place and moved in at the end, so a stop halfway leaves the old version whole.
export async function place(files, folder) {
  const next = `${folder}.new-${process.pid}`, old = `${folder}.old-${process.pid}`;
  await rm(next, { recursive:true, force:true });
  for (const [name, bytes] of files) {
    const file = path.join(next, name);
    await mkdir(path.dirname(file), { recursive:true, mode:0o700 });
    await writeFile(file, bytes, { mode:0o600 });
  }
  await rename(folder, old).catch(error => { if (error.code !== "ENOENT") throw error; });
  await rename(next, folder);
  await rm(old, { recursive:true, force:true });
}
