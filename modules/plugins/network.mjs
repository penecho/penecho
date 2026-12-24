// A plugin's fetch(). It reaches the hosts its manifest names, over https and only on the public internet, and the addresses the
// person typed in themselves. A redirect is given back, not followed, so nobody is led somewhere else.
import http from "node:http";
import https from "node:https";
import PublicFetch from "../../packages/platform/public-fetch.js";
import { KernelError } from "../../packages/kernel/errors.mjs";

const MOST = 2 * 1024 * 1024, WAIT_MS = 20_000, KEPT_BACK = new Set(["host", "connection", "content-length", "transfer-encoding", "upgrade", "proxy-authorization", "expect"]);
const no = (code, message, status = 403) => new KernelError(code, message, { status });
const named = (host, wanted) => wanted.startsWith("*.") ? host.endsWith(wanted.slice(1).toLowerCase()) && host.length > wanted.length - 1 : host === wanted.toLowerCase();

export function mayReach(url, manifest, settings) {
  if (url.protocol === "https:" && !url.port && manifest.hosts.some(one => named(url.hostname, one))) return "named";
  for (const [key, one] of Object.entries(manifest.settings)) {
    if (one.type !== "address" || typeof settings[key] !== "string") continue;
    try { if (new URL(settings[key]).origin === url.origin) return "typed"; } catch { /* Not filled in yet. */ }
  }
  return "";
}

export async function pluginFetch({ manifest, settings, signal }, { url:text, method = "GET", headers = {}, body }) {
  let url;
  try { url = new URL(text); } catch { throw no("bad_address", "That is not an internet address.", 400); }
  if (!manifest.permissions.includes("network")) throw no("not_allowed", `${manifest.name} may not use the internet.`);
  const why = mayReach(url, manifest, settings);
  if (!why || url.username || url.password) throw no("not_allowed", `${manifest.name} may not reach ${url.host}.`);
  if (!/^(?:GET|HEAD|POST|PUT|PATCH|DELETE)$/.test(method)) throw no("bad_method", "That is not a kind of request a plugin can make.", 400);
  // A name in the manifest must lead to the public internet, now and for this very connection.
  const target = why === "named" ? await PublicFetch.resolvedPublicFetchTarget(url.href) : null;
  const sent = Object.fromEntries(Object.entries(headers).filter(([name, value]) => !KEPT_BACK.has(name.toLowerCase()) && typeof value === "string")), bytes = body === undefined ? null : Buffer.from(body);
  if (bytes && bytes.length > MOST) throw no("too_large", "That is too large to send.", 413);
  const until = AbortSignal.any([AbortSignal.timeout(WAIT_MS), ...(signal ? [signal] : [])]);
  return new Promise((resolve, reject) => {
    const request = (url.protocol === "https:" ? https : http).request(url, {
      method, signal:until, headers:{ "user-agent":`PenEcho-plugin/${manifest.id}`, ...sent, ...(bytes ? { "content-length":bytes.length } : {}) },
      ...(target ? { lookup:(_host, options, done) => options?.all ? done(null, [{ address:target.address, family:target.family }]) : done(null, target.address, target.family) } : {}),
    }, response => {
      const chunks = [];
      let size = 0;
      response.on("data", chunk => { size += chunk.length; if (size > MOST) response.destroy(no("too_large", "The answer is too large.", 502)); else chunks.push(chunk); });
      response.on("error", reject);
      response.on("end", () => resolve({ status:response.statusCode, headers:Object.fromEntries(Object.entries(response.headers).filter(([name]) => name !== "set-cookie").map(([name, value]) => [name, String(value)])), text:Buffer.concat(chunks).toString("utf8") }));
    });
    request.on("error", error => reject(error instanceof KernelError ? error : no("unreachable", until.aborted ? `${url.host} did not answer in time.` : `${url.host} could not be reached.`, 502)));
    request.end(bytes || undefined);
  });
}
