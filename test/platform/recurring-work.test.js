"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

// One description per setInterval site in source order. Some are conditional,
// run per child or page, or schedule multiple providers. For recursive timers
// and actual idle work see docs/performance.md and the behavior tests.
const registered = {
  "apps/desktop/embedded-browser.js":["browser maintenance"],
  "apps/desktop/server-entry.js":["parent liveness"],
  "apps/desktop/update-manager.js":["update check"],
  "apps/web/access/access.js":["access cooldown"],
  "apps/web/lines/cloud.js":["sign-in","transfer progress","account"],
  "apps/web/lines/code-map.js":["active generation elapsed and status"],
  "apps/web/access/devices.js":["visible devices"],
  "apps/web/lines/find.js":["asking clock"],
  "apps/web/lines/line/page.js":["elapsed display"],
  "apps/web/lines/main/start.js":["runtime recovery","state","telemetry","choosing","activity","home clock"],
  "apps/web/lines/make/paste.js":["composer monitor"],
  "apps/web/lines/meetcue.js":["meeting status"],
  "apps/web/lines/pages/home.js":["temporary page poll"],
  "apps/web/lines/prices.js":["price lookup"],
  "apps/web/canvas/kit/remote-canvas.js":["renew session"],
  "apps/web/canvas/app/canvas-documents/list.js":["flush drafts"],
  "apps/web/canvas/app/example-canvases.js":["watch","saved","done","coach"],
  "apps/web/canvas/app/folder-project.js":["folder refresh"],
  "apps/web/canvas/app/note-cards/capture.js":["wait for note"],
  "apps/web/canvas/app/project-lines-bridge/save.js":["saved indicator"],
  "apps/web/canvas/app/project-lines-bridge/switch.js":["autosave","pull","reconnect autosave","reconnect pull"],
  "packages/providers/kimi-acp.js":["request keepalive"],
  "packages/agent-core/model-proxy.js":["stream keepalive","sweep"],
  "modules/browser/browser.js":["announce retry","publish retry"],
  "modules/cloud/cloud-connector.js":["account refresh"],
  "modules/canvas/cloud-live-bridge.js":["live bridge"],
  "modules/canvas/draw.js":["announce retry"],
  "apps/server/main.js":["notes sync"],
  "apps/server/reply.js":["heartbeat"],
  "modules/mcp/direct-http-service.js":["refresh and prune"],
  "modules/mcp/lan-discovery.js":["multicast refresh","discovery retry"],
  "modules/mcp/service.js":["heartbeat"],
  "modules/mcp/session-client.js":["idle release"],
  "modules/agents/agent-keeper.js":["control files"],
  "modules/agents/agent-quotas.js":["provider quotas"],
  "modules/browser/browser-auth-handoff.js":["handoff progress"],
  "modules/cloud/cloud-share.js":["background sync"],
  "packages/platform/event-bus.js":["SSE heartbeat"],
  "packages/kernel/doors.mjs":["SSE heartbeat, one for each open event stream"],
  "modules/lines/http.js":["owner retry"],
  "modules/agents/kept-child.js":["output and exit fallback"],
  "modules/agents/penecho-runner.mjs":["runner watch"],
  "modules/schedules/schedules.js":["due schedules"],
  "modules/lines/service.js":["project watches","tracked contracts"],
  "modules/lines/service/launch.js":["cancel choice","cancel routing","lease"],
  "modules/lines/service/sending.js":["attached lease"],
};
test("registered recurring jobs cover runtime interval sites",()=>{
  const root = path.resolve(__dirname,"../.."), actual = {};
  function visit(rel) {
    if (rel.startsWith("public/build") || rel === "apps/mobile" || rel === "apps/desktop/packaging") return;
    if (/(?:^|\/)(?:vendor|node_modules|ui-templates|\.git)(?:\/|$)|\.min\.js$/.test(rel)) return;
    const file = path.join(root,rel);
    if (/\.[cm]?js$/.test(rel)) {
      const count = fs.readFileSync(file,"utf8").match(/\bsetInterval\s*\(/g)?.length;
      if (count) actual[rel] = count;
      return;
    }
    for (const item of fs.readdirSync(file,{withFileTypes:true})) {
      if (item.isDirectory() || (item.isFile() && /\.[cm]?js$/.test(item.name))) visit(rel+"/"+item.name);
    }
  }
  for (const rel of ["cli.js","server.js","apps","modules","packages","public"]) visit(rel);
  assert.deepEqual(actual,Object.fromEntries(Object.entries(registered).map(([file,jobs])=>[file,jobs.length])),
    "Review interval additions and removals with docs/performance.md. Record scope, idle cost, overlap, stop and fallback behavior.");
});
