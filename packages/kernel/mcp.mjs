// The Model Context Protocol's own conversation, for a door that has a list of tools and a way to call them. One message in,
// one answer out (or none), so it fits a pipe and an HTTP request alike.
const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

export async function answerMcp(message, { name = "penecho", version = "1.0.0", instructions = "", list, call }) {
  const { id, method, params = {} } = message && typeof message === "object" ? message : {};
  const ok = result => ({ jsonrpc:"2.0", id, result }), no = (code, text) => ({ jsonrpc:"2.0", id:id ?? null, error:{ code, message:text } });
  if (typeof method !== "string") return id === undefined ? no(-32600, "That is not a request.") : null;
  if (id === undefined) return null;                                     // a notification: nothing to answer
  try {
    if (method === "initialize") return ok({ protocolVersion:VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : VERSIONS[0], capabilities:{ tools:{} }, serverInfo:{ name, version }, ...(instructions ? { instructions } : {}) });
    if (method === "ping") return ok({});
    if (method === "tools/list") return ok({ tools:await list() });
    if (method === "tools/call") return typeof params.name === "string" ? ok(await call(params.name, params.arguments ?? {})) : no(-32602, "Name the tool.");
    return no(-32601, `There is no "${method}" here.`);
  } catch (error) { return no(-32603, String(error?.message || "Something went wrong.").slice(0, 500)); }
}
