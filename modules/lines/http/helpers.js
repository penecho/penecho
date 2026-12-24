"use strict";
// Helpers together, as one list.
const { NEXT } = require("./next.js");
const { failure, clip } = require("../../projects/store.js");
const LegacyFlags = require("../../projects/legacy-flags.js");

function addHelpers(door) {
  // Helpers together, as one list.
  async function helperRoutes(req, res, url, parts, method) {
    // Local SQLite Helper Matching, Feedback & Optional 27 MB Semantic Pack
    if (parts[0] === "helpers") {
      const sub = parts[1] || "";
      if (sub === "match" && parts.length === 2 && method === "POST") {
        if (!LegacyFlags.helperMatching) return door.send(res, 410, { code:"RETIRED", error:"Helper matching has been retired." });
        const body = await door.readJson(req, 32 * 1024) || {};
        const pb = door.service.playbooks;
        const proj = body.projectId ? door.store.get(body.projectId) : null;
        const text = String(body.text || "");
        const make = body.make || null;
        const files = Array.isArray(body.files) ? body.files : [];
        const mode = body.mode === "suggest" || body.autopilot === false ? "suggest" : "fill";
        const matched = door.service.helperDb
          ? door.service.helperDb.match({
              text,
              make,
              files,
              projectId:proj?.id || "global",
              mode,
              autopilot:body.autopilot !== false,
              lineKind:String(body.lineKind || ""),
              linePlaybook:String(body.linePlaybook || ""),
              chosen:body.chosen && typeof body.chosen === "object" ? body.chosen : null,
              phone:Boolean(body.phone),
              note:Boolean(body.note),
            })
          : pb
            ? {
                ...(mode === "suggest"
                  ? { playbook:{ id:"general", name:"General task", kind:"any", formsLine:false }, stages:[], rules:pb.getRules(), skills:[], challengers:[] }
                  : pb.equipForAsk({ text, make, files, projectId:proj?.id || "global", skills:door.service.skills?.views() || [], challengers:door.service.challengers?.views() || [], autopilot:body.autopilot !== false })),
                mode,
                confidence:"low",
                suggested:{ skills:[], challengers:[] },
                engine:{ sqlite:false, semantic:false, model:"" },
              }
            : { mode, confidence:"none", playbook:{ id:"general", name:"General task", kind:"any", formsLine:false }, stages:[], rules:{ autoEquip:false, selfFix:false, autoFormLines:false, suggestHelpers:false, learnHelperChoices:false, semanticMatch:false }, skills:[], challengers:[], suggested:{ skills:[], challengers:[] }, engine:{ sqlite:false, semantic:false, model:"" } };

        let route;
        if (mode === "suggest" || matched.confidence === "none") {
          route = { mode:matched.playbook?.formsLine ? "new" : "loose", label:matched.playbook?.formsLine ? `Forms new Line · ${matched.playbook.name}` : "Quick task · No Line yet", whyBadge:"auto", whyDetail:"" };
        } else {
          const state = proj ? door.service.stateOf(proj) : null;
          const lines = state ? [...(state.lines || []), ...(state.backlog || [])] : [];
          route = door.service.lineGrouping
            ? door.service.lineGrouping.previewRoute(proj?.id || "global", text, { lines, make, files, classified:matched.classified || null, noJoin:matched.rules?.autoFill === false || matched.rules?.autoJoin === false })
            : { mode:matched.playbook.formsLine ? "new" : "loose", label:matched.playbook.formsLine ? `Forms new Line · ${matched.playbook.name}` : "Quick task · No Line yet", whyBadge:"auto", whyDetail:"" };
        }
        return door.send(res, 200, { ...matched, route });
      }
      if (sub === "search" && parts.length === 2 && method === "GET") {
        const q = clip(url.searchParams.get("q"), 200);
        const type = String(url.searchParams.get("type") || "all").trim().toLowerCase();
        const limit = Math.max(1, Math.min(120, Number(url.searchParams.get("limit")) || 60));
        if (!door.service.helperDb) return door.send(res, 200, { available:false, q, skills:[], challengers:[] });
        return door.send(res, 200, { available:true, ...door.service.helperDb.search({ q, type, limit }) });
      }
      if (sub === "feedback" && parts.length === 2 && method === "POST") {
        if (!LegacyFlags.helperMatching) return door.send(res, 410, { code:"RETIRED", error:"Helper feedback has been retired." });
        if (!door.service.helperDb) throw failure("NO_HELPERS", "Local helper feedback runs in PenEcho on a computer.", 409);
        const body = await door.readJson(req, 8 * 1024) || {};
        const proj = body.projectId ? door.store.get(body.projectId) : null;
        const result = door.service.helperDb.recordFeedback({
          projectId:proj?.id || String(body.projectId || "global"),
          type:String(body.type || ""),
          id:String(body.id || ""),
          action:String(body.action || ""),
          surface:body.surface === "new" ? "new" : "line",
        });
        return door.send(res, 200, { ok:Boolean(result?.ok) });
      }
      if (sub === "feedback" && parts.length === 2 && method === "DELETE") {
        if (!LegacyFlags.helperMatching) return door.send(res, 410, { code:"RETIRED", error:"Helper feedback has been retired." });
        if (!door.service.helperDb) throw failure("NO_HELPERS", "Local helper feedback runs in PenEcho on a computer.", 409);
        const projectId = url.searchParams.get("projectId") || "";
        const result = door.service.helperDb.clearFeedback({ projectId });
        return door.send(res, 200, result);
      }
      if (sub === "semantic" && parts.length === 2 && method === "GET") {
        if (!LegacyFlags.helperMatching) return door.send(res, 410, { code:"RETIRED", error:"Semantic matching has been retired." });
        const enc = door.service.semanticEncoder;
        const status = enc
          ? enc.status()
          : { available:false, state:"not_installed", enabled:false, bytes:0, total:0, dim:256, modelId:"static-similarity-mrl-multilingual-v1", error:"" };
        return door.send(res, 200, status);
      }
      if (sub === "semantic" && parts.length === 2 && method === "POST") {
        if (!LegacyFlags.helperMatching) return door.send(res, 410, { code:"RETIRED", error:"Semantic matching has been retired." });
        const enc = door.service.semanticEncoder;
        if (!enc) throw failure("NO_SEMANTIC", "Local semantic matching runs in PenEcho on a computer.", 409);
        const body = await door.readJson(req, 4096) || {};
        const action = String(body.action || "").trim().toLowerCase();
        if (action === "download") {
          void enc.download().then(() => { door.service.helperDb?.markDirty?.(); door.service.askIntent?.clear?.(); }).catch(() => {});
          return door.send(res, 200, enc.status());
        }
        if (action === "cancel") {
          const st = enc.cancel();
          return door.send(res, 200, st);
        }
        if (action === "remove") {
          const st = enc.remove();
          door.service.helperDb?.markDirty?.();
          door.service.askIntent?.clear?.();
          return door.send(res, 200, st);
        }
        if (action === "enable" || action === "disable") {
          const on = action === "enable";
          const st = enc.setEnabled(on);
          if (door.service.playbooks) door.service.playbooks.setRules({ semanticMatch:on });
          door.service.helperDb?.markDirty?.();
          door.service.askIntent?.clear?.();
          door.service.changedState?.();
          return door.send(res, 200, st);
        }
        throw failure("BAD_ACTION", "Unknown semantic action.", 400);
      }
      return false;
    }
    return NEXT;
  }
  Object.assign(door, { helperRoutes });
}

module.exports = { addHelpers };
