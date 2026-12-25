// Drawing on a person's Canvases, for agents, the command line and plugins.
import { defineModule } from "../../packages/kernel/kernel.mjs";

const ALL = ["http", "mcp", "cli", "ui", "plugin"], NAME = { type:"string", minLength:1, maxLength:1024 };
const PLACE = { project:{ ...NAME, description:"A project's id, or my-canvases." }, folder:{ ...NAME, description:"Or the folder you work in; its project gets the Canvas." }, canvas:{ ...NAME, description:"The name an earlier answer gave." } };

export default defineModule({
  id:"canvas", title:"Canvases", needs:["drawing"],
  setup({ services:{ drawing }, capability }) {
    const read = { effect:"read", scopes:["canvas:read"], doors:ALL }, write = { effect:"write", scopes:["canvas:write"], doors:ALL };
    capability({ id:"canvas.list", title:"List Canvases", description:"The Canvases of a project, newest first, each with a picture and an address to open it.", ...read, input:{ type:"object", properties:{ project:PLACE.project, folder:PLACE.folder }, additionalProperties:false }, run:input => drawing.look(input) });
    capability({ id:"canvas.read", title:"Look at a Canvas", description:"One Canvas: its picture, its Widgets with the file behind each, and where the person drew.", ...read, input:{ type:"object", required:["canvas"], properties:PLACE, additionalProperties:false }, run:input => drawing.look(input) });
    capability({
      id:"canvas.draw", title:"Draw on a Canvas", ...write, timeoutMs:180_000,
      description:"Puts one picture on a Canvas the person can see and change. The name says what it is: <name>.diagram.json (boxes and arrows), <name>.explorer.html (an interactive page), <name>.note.json (a note) or <name>.slide-1.html (a slide). The same name replaces the picture made before.",
      input:{ type:"object", required:["name", "text"], additionalProperties:false, properties:{ ...PLACE, name:{ type:"string", minLength:5, maxLength:200 }, text:{ type:"string", minLength:1, maxLength:4_000_000 }, title:{ type:"string", maxLength:120 }, line:{ ...NAME, description:"A Task to put it on." }, fresh:{ type:"boolean", description:"On a new Canvas." }, x:{ type:"number" }, y:{ type:"number" }, w:{ type:"number" } } },
      run:input => drawing.draw(input),
    });
  },
});
