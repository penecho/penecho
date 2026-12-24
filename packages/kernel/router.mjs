// Every address PenEcho answers, as data. A module lists its routes; nothing is found by falling through an if-chain.
const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);
const node = () => ({ fixed:new Map(), param:null, rest:null, routes:new Map() });

export function createRouter() {
  const exact = new Map(), tree = node(), all = [];

  function add({ method = "GET", path, handle, owner = "", ...rest }) {
    if (!path?.startsWith("/")) throw new TypeError(`Route "${path}" starts with "/".`);
    if (typeof handle !== "function") throw new TypeError(`Route ${method} ${path} needs handle().`);
    for (const verb of [method].flat()) {
      if (!METHODS.has(verb)) throw new TypeError(`Route ${path}: "${verb}" is not a method.`);
      const route = Object.freeze({ method:verb, path, handle, owner, ...rest });
      let routes, names = [];
      if (!/[:*]/.test(path)) { if (!exact.has(path)) exact.set(path, new Map()); routes = exact.get(path); }
      else {
        let at = tree;
        for (const part of path.slice(1).split("/")) {
          if (part.startsWith("*")) { names.push(part.slice(1) || "rest"); at = at.rest ||= node(); break; }
          if (part.startsWith(":")) { names.push(part.slice(1)); at = at.param ||= node(); }
          else { if (!at.fixed.has(part)) at.fixed.set(part, node()); at = at.fixed.get(part); }
        }
        routes = at.routes;
      }
      if (routes.has(verb)) throw new Error(`${verb} ${path} is already answered by ${routes.get(verb).route.owner || "another module"}.`);
      routes.set(verb, { route, names });
      all.push(route);
    }
  }

  function walk(at, parts, index, values) {
    if (index === parts.length) return at.routes.size ? { at, values } : null;
    const part = parts[index], fixed = at.fixed.get(part), hit = fixed && walk(fixed, parts, index + 1, values);
    if (hit) return hit;
    if (at.param && part !== "") { const found = walk(at.param, parts, index + 1, [...values, part]); if (found) return found; }
    return at.rest?.routes.size ? { at:at.rest, values:[...values, parts.slice(index).join("/")] } : null;
  }

  // { route, params }, or { allow } when the address exists for other methods, or null.
  function match(method, path) {
    let routes = exact.get(path), values = [];
    if (!routes) {
      const hit = walk(tree, path.slice(1).split("/"), 0, []);
      if (!hit) return null;
      routes = hit.at.routes;
      try { values = hit.values.map(decodeURIComponent); } catch { return null; }
    }
    const found = routes.get(method) || (method === "HEAD" ? routes.get("GET") : null);
    if (!found) return { allow:[...routes.keys()] };
    const params = {};
    found.names.forEach((name, index) => { params[name] = values[index]; });
    return { route:found.route, params };
  }

  return { add, match, list:() => all.map(({ handle, ...route }) => route) };
}
