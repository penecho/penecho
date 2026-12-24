// JSON Schema, the part PenEcho uses, compiled once into closures. The same schema describes a capability to
// a model (MCP), to a person's form, and to this check, so it is written one time.
const typeOf = value => value === null ? "null" : Array.isArray(value) ? "array" : typeof value === "number" && Number.isInteger(value) ? "integer" : typeof value;
const isType = (value, type) => { const actual = typeOf(value); return actual === type || (type === "number" && actual === "integer"); };
const KNOWN = new Set(["type", "properties", "required", "additionalProperties", "items", "enum", "const", "minLength", "maxLength", "pattern", "minimum", "maximum",
  "minItems", "maxItems", "anyOf", "default", "title", "description", "examples", "format", "$schema", "$id", "deprecated"]);

export function compileSchema(schema, name = "schema") {
  if (schema === undefined || schema === true) return () => null;
  if (!schema || typeof schema !== "object") throw new TypeError(`${name}: a schema is an object.`);
  for (const key of Object.keys(schema)) if (!KNOWN.has(key)) throw new TypeError(`${name}: "${key}" is not supported.`);
  const types = schema.type === undefined ? null : [schema.type].flat();
  const properties = Object.entries(schema.properties || {}).map(([key, value]) => [key, compileSchema(value, `${name}.${key}`), value]);
  const known = new Set(properties.map(([key]) => key)), required = schema.required || [];
  const extra = schema.additionalProperties && typeof schema.additionalProperties === "object" ? compileSchema(schema.additionalProperties, `${name}.*`) : null;
  const items = schema.items ? compileSchema(schema.items, `${name}[]`) : null;
  const any = schema.anyOf ? schema.anyOf.map((part, index) => compileSchema(part, `${name}|${index}`)) : null;
  const pattern = schema.pattern ? new RegExp(schema.pattern, "u") : null;
  const allowed = schema.enum ? new Set(schema.enum) : null;
  // null when the value fits, else { path, message } for the first thing that does not. `use` fills in defaults.
  return function check(value, path = "") {
    const no = message => ({ path:path || "(value)", message });
    if (types && !types.some(type => isType(value, type))) return no(`must be ${types.join(" or ")}`);
    if (allowed && !allowed.has(value)) return no(`must be one of ${schema.enum.map(String).join(", ")}`);
    if ("const" in schema && value !== schema.const) return no(`must be ${JSON.stringify(schema.const)}`);
    if (any && !any.some(part => part(value, path) === null)) return no("does not match any allowed form");
    if (typeof value === "string") {
      if (schema.minLength !== undefined && value.length < schema.minLength) return no(schema.minLength === 1 ? "must not be empty" : `must have at least ${schema.minLength} characters`);
      if (schema.maxLength !== undefined && value.length > schema.maxLength) return no(`must have at most ${schema.maxLength} characters`);
      if (pattern && !pattern.test(value)) return no("has the wrong form");
    } else if (typeof value === "number") {
      if (schema.minimum !== undefined && value < schema.minimum) return no(`must be at least ${schema.minimum}`);
      if (schema.maximum !== undefined && value > schema.maximum) return no(`must be at most ${schema.maximum}`);
    } else if (Array.isArray(value)) {
      if (schema.minItems !== undefined && value.length < schema.minItems) return no(`must have at least ${schema.minItems} items`);
      if (schema.maxItems !== undefined && value.length > schema.maxItems) return no(`must have at most ${schema.maxItems} items`);
      if (items) for (let index = 0; index < value.length; index++) { const wrong = items(value[index], `${path}[${index}]`); if (wrong) return wrong; }
    } else if (value && typeof value === "object") {
      const at = key => path ? `${path}.${key}` : key;
      for (const [key, , part] of properties) if (value[key] === undefined && part && part.default !== undefined) value[key] = structuredClone(part.default);
      for (const key of required) if (value[key] === undefined) return { path:at(key), message:"is required" };
      for (const [key, part] of properties) if (value[key] !== undefined) { const wrong = part(value[key], at(key)); if (wrong) return wrong; }
      if (schema.additionalProperties === false) { for (const key of Object.keys(value)) if (!known.has(key)) return { path:at(key), message:"is not known here" }; }
      else if (extra) for (const key of Object.keys(value)) if (!known.has(key)) { const wrong = extra(value[key], at(key)); if (wrong) return wrong; }
    }
    return null;
  };
}
