"use strict";
// Challengers, the personal agent and skills.
const { NEXT } = require("./next.js");
const { failure } = require("../../projects/store.js");

function addReviewers(door) {
  // Challengers, the personal agent and skills.
  async function reviewerRoutes(req, res, url, parts, method) {
    // Challengers (challengers.js): list, CRUD, restore, helpfulness feedback, and dry-run try.
    if (parts[0] === "challengers") {
      const list = door.service.challengers, id = parts[1] || "", sub = parts[2] || "";
      if (parts.length === 1 && method === "GET") return door.send(res, 200, list ? { challengers:list.views(), missing:list.missing(), canRun:true } : { challengers:[], missing:0, canRun:false });
      if (!list) throw failure("NO_CHALLENGERS", "Challengers run in PenEcho on a computer.", 409);
      const done = body => { door.service.helperDb?.markDirty?.(); door.service.askIntent?.clear?.(); door.service.changedState?.(); return door.send(res, 200, { ...body, challengers:list.views(), missing:list.missing() }); };
      if (parts.length === 1 && method === "POST") return done({ challenger:list.view(list.create(await door.readJson(req, 64 * 1024) || {})) });
      if (parts.length === 2 && id === "restore" && method === "POST") { list.restore(); return done({ ok:true }); }
      if (parts.length === 3 && sub === "feedback" && method === "POST") {
        const body = await door.readJson(req, 4096) || {};
        return done({ challenger:list.view(list.feedback(id, { helpful:body.helpful !== false })) });
      }
      if (parts.length === 3 && sub === "try" && method === "POST") {
        const item = list.get(id);
        if (!item) throw failure("NOT_FOUND", "That Challenger is gone.", 404);
        const body = await door.readJson(req, 8192) || {};
        const proj = body.projectId ? door.store.get(body.projectId) : (door.store.projects.find(p => !p.myCanvases && !p.archived) || null);
        const state = proj ? door.service.stateOf(proj) : null;
        const lines = state ? [...(state.lines || []), ...(state.backlog || [])] : [];
        const targetLine = (body.lineId && lines.find(l => l.id === body.lineId)) || lines[0] || null;
        const firstAsk = targetLine?.stations?.find(s => s.kind === "ask" && !s.challenge);
        const pb = door.service.askIntent?.classify(firstAsk?.text || targetLine?.title || "", { make:firstAsk?.make, semantic:false })
          || door.service.playbooks?.classifyPlaybook(firstAsk?.text || targetLine?.title || "")
          || { id:"general", name:"General" };
        const view = list.view(item);
        const applies = view.kinds.includes("any") || view.kinds.includes(pb.kind) || view.kinds.includes(pb.baseKind);
        return door.send(res, 200, {
          ok:true,
          challenger:view,
          line:targetLine ? { id:targetLine.id, title:targetLine.title || targetLine.id } : null,
          playbook:pb.name,
          applicable:applies,
          summary:applies
            ? (view.example || `Applies to "${targetLine?.title || pb.name}" (${view.applies || view.stage}).`)
            : `Not triggered on "${targetLine?.title || pb.name}" (${pb.name}) — kept quiet to avoid false alarms.`,
        });
      }
      if (parts.length === 2 && method === "PATCH") return done({ challenger:list.view(list.update(id, await door.readJson(req, 64 * 1024) || {})) });
      if (parts.length === 2 && method === "DELETE") {
        if (!list.remove(id)) throw failure("NOT_FOUND", "That Challenger was removed already.", 404);
        return done({ ok:true });
      }
      return false;
    }
    // The Personal agent (personal.js): the person's rules, level, Always yours, what it learned, what it answered, and the first-run setup.
    if (parts[0] === "personal") {
      const P = door.service.personal, sub = parts[1] || "", id = parts[2] || "", more = parts[3] || "";
      if (!P) return door.send(res, 200, { available:false });
      const body = ["POST", "PUT", "PATCH"].includes(method) ? (await door.readJson(req, 64 * 1024).catch(() => null)) || {} : {};
      const done = () => { door.service.changedState?.(); return door.send(res, 200, door.service.personalView()); };
      if (!sub && method === "GET") return door.send(res, 200, door.service.personalView());
      if (!sub && method === "PUT") { P.settings(body); return done(); }
      if (sub === "rules" && !id && method === "POST") { P.addRule({ facet:body.facet, text:body.text, project:typeof body.project === "string" ? body.project : "" }); return done(); }
      if (sub === "rules" && id && !more && method === "PATCH") { P.updateRule(id, body); return done(); }
      if (sub === "rules" && id && !more && method === "DELETE") { P.removeRule(id); return done(); }
      if (sub === "rules" && id && more === "answers" && method === "GET") {
        const rule = P.rule(id);
        if (!rule) throw failure("NOT_FOUND", "That rule is gone.", 404);
        return door.send(res, 200, { rule, answers:P.ruleAnswers(id) });
      }
      if (sub === "always" && !id && method === "POST") { P.addAlways(body.text); return done(); }
      if (sub === "always" && id && method === "DELETE") { P.removeAlways(id); return done(); }
      if (sub === "pending" && id && method === "POST") { P.decide(id, body.action); return done(); }
      if (sub === "setup" && !id && method === "GET") return door.send(res, 200, P.setup());
      if (sub === "setup" && !id && method === "POST") { P.applySetup(body); return done(); }
      throw failure("NOT_FOUND", "No such Personal agent call.", 404);
    }
    // Skills (skills.js): list, CRUD, restore, helpfulness feedback. Always-on ones go to every new conversation.
    if (parts[0] === "skills") {
      const list = door.service.skills, id = parts[1] || "", sub = parts[2] || "";
      if (parts.length === 1 && method === "GET") return door.send(res, 200, list ? { skills:list.views(), missing:list.missing(), canRun:true } : { skills:[], missing:0, canRun:false });
      if (!list) throw failure("NO_SKILLS", "Skills work in PenEcho on a computer.", 409);
      const done = body => { door.service.helperDb?.markDirty?.(); door.service.askIntent?.clear?.(); door.service.changedState?.(); return door.send(res, 200, { ...body, skills:list.views(), missing:list.missing() }); };
      if (parts.length === 1 && method === "POST") return done({ skill:list.view(list.create(await door.readJson(req, 64 * 1024) || {})) });
      if (parts.length === 2 && id === "restore" && method === "POST") { list.restore(); return done({ ok:true }); }
      if (parts.length === 3 && sub === "feedback" && method === "POST") {
        const body = await door.readJson(req, 4096) || {};
        return done({ skill:list.view(list.feedback(id, { helpful:body.helpful !== false })) });
      }
      if (parts.length === 2 && method === "PATCH") return done({ skill:list.view(list.update(id, await door.readJson(req, 64 * 1024) || {})) });
      if (parts.length === 2 && method === "DELETE") {
        if (!list.remove(id)) throw failure("NOT_FOUND", "That Skill was removed already.", 404);
        return done({ ok:true });
      }
      return false;
    }
    return NEXT;
  }
  Object.assign(door, { reviewerRoutes });
}

module.exports = { addReviewers };
