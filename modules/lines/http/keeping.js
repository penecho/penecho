"use strict";
// Earlier versions, topics, branches and skills of a project.
const { NEXT } = require("./next.js");
const { failure, clip } = require("../../projects/store.js");

function addKeeping(door) {
  // Earlier versions, topics, branches and skills of a project.
  async function keepingRoutes(req, res, url, parts, action, method, project) {
    // A file both sides changed and could not merge: keep this computer's ("mine"), Cloud's ("theirs") or both.
    if (action === "conflicts" && method === "POST") return door.send(res, 200, await door.requireCloud().settle(project, await door.readJson(req, 16384)));
    if (action === "memory-versions" && method === "GET") return door.send(res, 200, door.service.memoryVersions(project));
    if (action === "memory-restore" && method === "POST") return door.send(res, 200, door.service.restoreMemory(project, await door.readJson(req, 4096)));
    if (action === "topics-versions" && method === "GET") return door.send(res, 200, door.service.topicsVersions(project));
    if (action === "topics-restore" && method === "POST") return door.send(res, 200, door.service.restoreTopics(project, await door.readJson(req, 4096)));
    if (action === "create-knowledge-topic" && method === "POST" && !parts[3]) {
      if (!door.isThisComputer(req)) throw failure("LOCAL_ONLY", "Add Topics on the computer running PenEcho.", 403);
      return door.send(res, 201, door.service.createKnowledgeTopic(project, await door.readJson(req, 4096)));
    }
    if (action === "update-knowledge-topic" && method === "POST" && !parts[3]) {
      if (!door.isThisComputer(req)) throw failure("LOCAL_ONLY", "Rename Topics on the computer running PenEcho.", 403);
      return door.send(res, 200, door.service.updateKnowledgeTopic(project, await door.readJson(req, 4096)));
    }
    if (action === "delete-knowledge-topic" && method === "POST" && !parts[3]) {
      if (!door.isThisComputer(req)) throw failure("LOCAL_ONLY", "Delete Topics on the computer running PenEcho.", 403);
      return door.send(res, 200, door.service.deleteKnowledgeTopic(project, await door.readJson(req, 4096)));
    }
    if (action === "create-topic-area" && method === "POST" && !parts[3]) {
      if (!door.isThisComputer(req)) throw failure("LOCAL_ONLY", "Add Tier 1 topics on the computer running PenEcho.", 403);
      return door.send(res, 201, door.service.createTopicArea(project, await door.readJson(req, 4096)));
    }
    if (action === "update-topic-area" && method === "POST" && !parts[3]) {
      if (!door.isThisComputer(req)) throw failure("LOCAL_ONLY", "Rename Tier 1 topics on the computer running PenEcho.", 403);
      return door.send(res, 200, door.service.updateTopicArea(project, await door.readJson(req, 4096)));
    }
    if (action === "delete-topic-area" && method === "POST" && !parts[3]) {
      if (!door.isThisComputer(req)) throw failure("LOCAL_ONLY", "Delete Tier 1 topics on the computer running PenEcho.", 403);
      return door.send(res, 200, door.service.deleteTopicArea(project, await door.readJson(req, 4096)));
    }
    if (action === "build-topics" && method === "POST") return door.send(res, 200, await door.service.buildTopics(project, await door.readJson(req).catch(() => ({}))));
    if (action === "merge-topics" && method === "POST") return door.send(res, 200, await door.service.mergeTopics(project, await door.readJson(req, 4096)));
    if (action === "restore-line" && method === "POST") return door.send(res, 200, door.service.restoreLine(project, await door.readJson(req)));
    if (action === "branches" && method === "GET") return door.send(res, 200, await door.service.branchChoices(project, clip(url.searchParams.get("folder") || "", 4000)));
    if (action === "track" && method === "POST") { const body = await door.readJson(req, 8192).catch(() => ({})); return door.send(res, 200, await door.service.trackChanges(project, clip(String(body?.folder || ""), 4000))); }
    if (action === "skill" && method === "POST") return door.send(res, 200, await door.service.addSkill(project));
    if (action === "skill" && method === "DELETE") { await door.service.removeSkill(project); return door.send(res, 200, { ok:true }); }
    if (action === "memory-skill" && method === "POST") return door.send(res, 200, await door.service.addMemorySkill(project));
    if (action === "memory-skill" && method === "DELETE") { await door.service.removeMemorySkill(project); return door.send(res, 200, { ok:true }); }
    return NEXT;
  }
  Object.assign(door, { keepingRoutes });
}

module.exports = { addKeeping };
