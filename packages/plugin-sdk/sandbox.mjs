// What a plugin's process may load: the plugin's own files, this kit, and the parts of Node that only compute. Files, the
// network, other programs and other processes are reached by asking PenEcho, which holds the person's permissions.
// The process also runs under Node's own --permission. Together they keep an honest plugin honest and stop a careless one;
// they are not a wall against somebody who found a hole in Node, so the market shows who made a plugin.
import { isBuiltin, registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const COMPUTE = new Set(["assert", "assert/strict", "buffer", "crypto", "events", "path", "path/posix", "path/win32", "querystring", "stream", "stream/promises", "string_decoder", "timers", "timers/promises", "url", "util", "zlib"]);
const KIT = new URL("./index.mjs", import.meta.url).href;
const refuse = text => { throw Object.assign(new Error(text), { code:"not_allowed" }); };

// "@penecho/plugin-sdk" is always the kit that came with PenEcho. folder: where the plugin's files are; without it only the name is found.
export function findKit(folder = "") {
  const home = folder ? pathToFileURL(folder.endsWith("/") || folder.endsWith("\\") ? folder : `${folder}/`).href : "";
  registerHooks({ resolve(specifier, context, next) {
    if (specifier === "@penecho/plugin-sdk") return { url:KIT, format:"module", shortCircuit:true };
    if (!home) return next(specifier, context);
    if (isBuiltin(specifier)) return COMPUTE.has(specifier.replace(/^node:/, "")) ? next(specifier, context) : refuse(`A plugin cannot use "${specifier}". Ask PenEcho with call() or fetch().`);
    const found = next(specifier, context);
    if (found.url.startsWith(home) || found.url === KIT || found.url.startsWith(new URL("./", KIT).href)) return found;
    return refuse(`"${specifier}" is not a file of this plugin (${fileURLToPath(found.url)}).`);
  } });
}

export function closeOff(folder) {
  findKit(folder);
  for (const name of ["fetch", "WebSocket", "EventSource", "Storage", "localStorage", "sessionStorage"]) try { delete globalThis[name]; } catch { /* Not in this Node. */ }
  for (const name of ["getBuiltinModule", "binding", "_linkedBinding", "dlopen", "kill", "chdir", "setuid", "setgid", "_debugProcess", "_startProfilerIdleNotifier"]) try { Object.defineProperty(process, name, { value:undefined, configurable:false }); } catch { /* Not in this Node. */ }
}
