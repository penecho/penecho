// Doors are how the outside reaches the kernel. Each one works out who is calling and turns answers into its own form;
// what PenEcho can do, and who may do it, stays with the capabilities.
import { KernelError, publicError } from "./errors.mjs";

export class Reply {
  constructor(status, data, headers = {}) { this.status = status; this.data = data; this.headers = headers; }
}
export const reply = (status, data, headers) => new Reply(status, data, headers);

async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new KernelError("too_large", "That is too large to send at once.", { status:413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function send(res, status, data, headers = {}) {
  if (res.headersSent || res.destroyed) return;
  if (data === undefined || status === 204) { res.writeHead(204, headers); res.end(); return; }
  const raw = Buffer.isBuffer(data) || typeof data === "string", body = Buffer.from(raw ? data : JSON.stringify(data));
  res.writeHead(status, { "Content-Type":raw ? "text/plain; charset=utf-8" : "application/json; charset=utf-8", "Cache-Control":"no-store", "X-Content-Type-Options":"nosniff", "Content-Length":body.length, ...headers });
  res.end(body);
}

// The kernel's routes on a node:http server. Answers true when it took the request, so it can sit in front of older code.
// identify(req, route) says who is calling, or null; it throws a KernelError to refuse (a foreign page, a missing CSRF token).
// A caller's own `door` says how they came in: PenEcho's pages ("ui"), the command line ("cli"), an agent ("mcp"). Without one it is "http".
export function createHttpDoor(kernel, { identify = () => null, maxBody = 1024 * 1024 } = {}) {
  return async function handle(req, res, url = new URL(req.url, "http://localhost")) {
    const found = kernel.router.match(req.method, url.pathname);
    if (!found) return false;
    if (found.allow) { send(res, 405, { error:"method_not_allowed", message:"This address does not take that kind of request." }, { Allow:found.allow.join(", ") }); return true; }
    const { route, params } = found, stop = new AbortController();
    res.once("close", () => { if (!res.writableFinished) stop.abort(new KernelError("stopped", "The page went away.", { status:499 })); });
    try {
      const caller = await identify(req, route);
      if (route.access !== "public" && !caller) throw new KernelError("sign_in", "Sign in first.", { status:401 });
      let body;
      if (!["GET", "HEAD", "DELETE"].includes(req.method) && route.body !== "stream") {
        const bytes = await readBody(req, route.maxBody || maxBody);
        if (route.body === "raw") body = bytes;
        else if (bytes.length) {
          if (!/^application\/json\b/i.test(req.headers["content-type"] || "")) throw new KernelError("wrong_type", "Send JSON.", { status:415 });
          try { body = JSON.parse(bytes); } catch { throw new KernelError("invalid_json", "That is not valid JSON.", { status:400 }); }
        }
      }
      const answer = await route.handle({ req, res, url, params, query:url.searchParams, body, caller, signal:stop.signal, get:kernel.get, call:(id, input) => kernel.call(id, input, caller, { door:caller?.door || "http", signal:stop.signal }) });
      if (res.headersSent) return true;
      if (answer instanceof Reply) send(res, answer.status, answer.data, answer.headers);
      else send(res, answer === undefined ? 204 : 200, answer);
    } catch (error) {
      const { status, body } = publicError(error);
      if (status >= 500) kernel.log.error?.({ route:`${route.method} ${route.path}`, owner:route.owner, error }, "request failed");
      send(res, status, body);
    }
    return true;
  };
}

// What every PenEcho server answers the same way, whatever modules it runs.
export const coreRoutes = kernel => [
  { method:"GET", path:"/api/v2/capabilities", access:"public", handle:({ caller }) => ({ capabilities:kernel.capabilities.list({ door:caller?.door || "http", caller }) }) },
  { method:"POST", path:"/api/v2/capabilities/:id", access:"public", handle:async ({ params, body, call }) => ({ result:(await call(params.id, body ?? {})) ?? null }) },
  { method:"GET", path:"/api/v2/events", handle:context => eventStream(kernel, context) },
];

// Public events as a browser EventSource. After a dropped connection the browser names the last event it saw, and gets the rest.
export function eventStream(kernel, { req, res, caller, query }, { allow = () => true, heartbeatMs = 25_000 } = {}) {
  const kinds = new Map(kernel.events.list().map(kind => [kind.name, kind]));
  const wanted = query.get("only"), mayPass = event => kinds.get(event.name)?.visibility === "public" && (!wanted || event.name === wanted || event.name.startsWith(`${wanted}.`)) && allow(event, caller);
  const write = event => { if (mayPass(event)) res.write(`id: ${event.id}\nevent: ${event.name}\ndata: ${JSON.stringify(event.payload)}\n\n`); };
  res.writeHead(200, { "Content-Type":"text/event-stream; charset=utf-8", "Cache-Control":"no-store", "X-Accel-Buffering":"no" });
  res.write("retry: 2000\n\n");
  const seen = Number(req.headers["last-event-id"]);
  if (Number.isSafeInteger(seen) && seen > 0) for (const event of kernel.events.since(seen)) write(event);
  const off = kernel.events.on("*", (_payload, event) => write(event), { owner:"event-stream" });
  // Costs one small write per open page; ends with the page.
  const beat = setInterval(() => res.write(": still here\n\n"), heartbeatMs);
  beat.unref?.();
  res.once("close", () => { off(); clearInterval(beat); });
}

// The same capabilities for agents, over any MCP transport.
export function createMcpDoor(kernel) {
  return {
    list:caller => kernel.capabilities.mcpTools(caller).map(({ capability, ...tool }) => tool),
    async call(name, input, caller) {
      const tool = kernel.capabilities.mcpTools(caller).find(one => one.name === name);
      if (!tool) return { isError:true, content:[{ type:"text", text:`There is no tool "${name}".` }] };
      try {
        const result = await kernel.call(tool.capability, input, caller, { door:"mcp" });
        return { content:[{ type:"text", text:typeof result === "string" ? result : JSON.stringify(result ?? null) }], ...(result && typeof result === "object" && !Array.isArray(result) ? { structuredContent:result } : {}) };
      } catch (error) { return { isError:true, content:[{ type:"text", text:publicError(error).body.message }] }; }
    },
  };
}
