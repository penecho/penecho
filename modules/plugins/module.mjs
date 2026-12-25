// Plugins, as a part of PenEcho.
import { fail } from "../../packages/kernel/errors.mjs";
import { defineModule } from "../../packages/kernel/kernel.mjs";
import { createPluginHost } from "./host.mjs";

const ID = { type:"string", minLength:1, maxLength:40, pattern:"^[a-z][a-z0-9-]*$" }, OWN = ["ui", "cli"];   // a plugin or an agent never decides about plugins

export default defineModule({
  id:"plugins", title:"Plugins", needs:["skills?"], provides:["plugins"], optional:true,
  events:{ "plugins.changed":{ visibility:"public", description:"A plugin was added, removed, or turned on or off.", schema:{ type:"object", properties:{} } } },
  async setup({ config, services, call, capability, on, emit, log }) {
    const host = await createPluginHost({ ...config, call, define:capability, listen:(pattern, handler) => on(pattern, handler), lend:services.skills?.lend, log:entry => log.info?.(entry), changed:() => emit("plugins.changed", {}) });
    const one = (id, title, properties, run, effect = "write", required = ["id"]) => capability({ id, title, description:title, effect, scopes:effect === "read" ? [] : ["plugins:manage"], doors:OWN, input:{ type:"object", properties, required, additionalProperties:false }, run });
    one("plugins.list", "List the plugins", {}, async () => ({ plugins:await host.list() }), "read", []);
    one("plugins.switch", "Turn a plugin on or off", { id:ID, on:{ type:"boolean" }, allow:{ type:"array", items:{ type:"string" }, maxItems:20 } }, ({ id, on:to, allow }) => to ? host.switchOn(id, allow) : host.switchOff(id), "write", ["id", "on"]);
    one("plugins.fill", "Fill in a plugin's settings", { id:ID, settings:{ type:"object", properties:{} } }, ({ id, settings }) => host.fill(id, settings), "write", ["id", "settings"]);
    one("plugins.add", "Add a plugin", { text:{ type:"string", maxLength:7 * 1024 * 1024 }, folder:{ type:"string", maxLength:2000 } }, ({ text, folder }, { door }) => {
      if (folder && door !== "cli") fail("not_allowed", "A folder is linked from the command line.", { status:403 });
      if (!text === !folder) fail("invalid_input", "Give the plugin's file or its folder.", { status:400 });
      return host.add({ text, from:folder });
    }, "write", []);
    one("plugins.remove", "Remove a plugin", { id:ID }, ({ id }) => host.remove(id), "danger");
    return { services:{ plugins:host }, stop:() => host.stop() };
  },
});
