"use strict";
// One Line: everything done to it.
const L = require("../../projects/layout.js");
const fs = require("node:fs");
const path = require("node:path");
const Git = require("../../../packages/platform/git.js");
const { NEXT } = require("./next.js");
const { failure } = require("../../projects/store.js");
const F = require("../../projects/format.js");
const { annotateUsage } = require("../../usage/usage-stats.js");
const { PAGE_TYPES, TYPES } = require("./limits.js");

function addLine(door) {
  // One Line: everything done to it.
  async function topicRoutes(req, res, url, parts, action, method, project) {
    if (action === "topics") {
      if (parts.length === 3 && method === "POST") {
        const made = await door.service.request(project, await door.readJson(req, 512 * 1024));
        if (made.lineCreated === true) annotateUsage(res, "line-new");
        return door.send(res, 200, made);
      }
      const slug = decodeURIComponent(parts[3] || ""), verb = parts[4];
      if (!slug || slug.includes("/")) throw failure("BAD_PATH", "That Topic does not exist.");
      if (verb === "diff" && method === "GET") {
        const doc = F.parseLine(door.store.readText(project, L.linePath(slug)).text), g = door.service.lineGit(project, doc), code = door.service.codePath(g), step = String(url.searchParams.get("step") || "");
        // What one piece of work changed, from the commits its detail file names.
        if (step) {
          const detail = F.detailPath(slug, step);
          if (!code || !/^[\p{L}\p{N}-]+$/u.test(step) || !door.store.exists(project, detail)) return door.send(res, 200, { files:[] });
          const { from, to } = F.splitFront(door.store.readText(project, detail).text).front, commit = /^[0-9a-f]{4,64}$/;
          return door.send(res, 200, commit.test(from || "") && commit.test(to || "") ? await Git.diffFiles(code, from, to) : { files:[] });
        }
        if (!code || !doc.front.branch) return door.send(res, 200, { files:[] });
        return door.send(res, 200, await Git.diffFiles(code, doc.front.base || door.service.trunkOf(g), doc.front.branch));
      }
      // Only files this branch changed can be read this way, so it never exposes the rest of a repository.
      if (verb === "branch-file" && method === "GET") {
        const doc = F.parseLine(door.store.readText(project, L.linePath(slug)).text), g = door.service.lineGit(project, doc), code = door.service.codePath(g), file = String(url.searchParams.get("path") || "");
        if (!code || !doc.front.branch) throw failure("NOT_FOUND", "This Topic has no branch.", 404);
        const changed = await Git.changedPaths(code, doc.front.base || door.service.trunkOf(g), doc.front.branch);
        if (!changed.includes(file)) throw failure("NOT_FOUND", "That file did not change on this branch.", 404);
        const text = await Git.showFile(code, doc.front.branch, file);
        if (text == null) throw failure("NOT_FOUND", "That file is not on this branch.", 404);
        return door.send(res, 200, { path:file, md:text });
      }
      if (verb === "activity" && method === "GET") {
        const tail = Math.max(0, Math.min(4000, Number(url.searchParams.get("tail")) || 0));
        return door.send(res, 200, door.service.activityOf(project, slug, url.searchParams.get("after"), { tail }));
      }
      // A picture an agent read while it worked, kept by name only, so nothing else on the computer can be asked for this way.
      if (verb === "activity-picture" && method === "GET") {
        const file = door.service.activity.pictureFile(project, slug, url.searchParams.get("name"));
        let stat; try { stat = file ? fs.statSync(file) : null; } catch { stat = null; }
        if (!stat?.isFile()) throw failure("NOT_FOUND", "That picture is not kept any more.", 404);
        res.writeHead(200, { "Content-Type":TYPES[path.extname(file)] || "application/octet-stream", "Content-Length":stat.size, "Cache-Control":"private, max-age=86400", "X-Content-Type-Options":"nosniff", "Cross-Origin-Resource-Policy":"same-origin" });
        fs.createReadStream(file).on("error", () => res.destroy()).pipe(res);
        return;
      }
      if (verb === "open-folder" && method === "POST") {
        if (!door.isThisComputer(req)) throw failure("LOCAL_ONLY", "Folders can only be opened on the computer running PenEcho.", 403);
        const topic = door.store.scan(project).topics.find(t => t.slug === slug);
        if (!topic) throw failure("NOT_FOUND", "This Task no longer exists.", 404);
        return door.send(res, 200, await door.folderOpener.open(door.service.lineFrom(project, topic).folder));
      }
      // A page a Work made in the code folder, named by the line itself: the page names the Work and the file, and only an output the line lists opens.
      if (verb === "open-output" && method === "POST") {
        if (!door.isThisComputer(req)) throw failure("LOCAL_ONLY", "This opens on the computer running PenEcho.", 403);
        const body = await door.readJson(req, 8192).catch(() => ({}));
        const topic = door.store.scan(project).topics.find(t => t.slug === slug);
        if (!topic) throw failure("NOT_FOUND", "This Task no longer exists.", 404);
        const station = door.service.lineFrom(project, topic).stations.find(s => s.id === String(body?.step || ""));
        const output = station?.outputs?.find(o => o.code && o.path === String(body?.path || ""));
        if (!output) throw failure("NOT_FOUND", "That is not something this Run made.", 404);
        return door.send(res, 200, await door.folderOpener.openFile(output.path));
      }
      // A Study Task's practice (study-practice.js): due cards, decks and mistakes to fix. Reading writes nothing; changes are POST study.
      if (verb === "study" && method === "GET") return door.send(res, 200, await door.service.studyRead(project, slug));
      // Local-only sandboxed preview of a code-folder HTML page listed in a Work's outputs.
      if (verb === "preview-output" && method === "GET") {
        if (!door.isThisComputer(req)) throw failure("LOCAL_ONLY", "This preview is only available on the computer running PenEcho.", 403);
        const topic = door.store.scan(project).topics.find(t => t.slug === slug);
        if (!topic) throw failure("NOT_FOUND", "This Task no longer exists.", 404);
        const step = String(url.searchParams.get("step") || "");
        const target = String(url.searchParams.get("path") || "");
        const station = door.service.lineFrom(project, topic).stations.find(s => s.id === step);
        const output = station?.outputs?.find(o => o.code && o.kind === "page" && o.path === target);
        if (!output || !/\.html?$/i.test(output.path)) throw failure("NOT_FOUND", "That is not a page this Run made.", 404);
        let stat;
        try { stat = fs.statSync(output.path); } catch { stat = null; }
        if (!stat?.isFile()) throw failure("NOT_FOUND", "That file is not there any more.", 404);
        const ext = path.extname(output.path).toLowerCase();
        const etag = `W/"${stat.mtimeMs}-${stat.size}"`;
        const headers = {
          "ETag":etag,
          "Cache-Control":"no-cache",
          "Content-Security-Policy":"sandbox allow-scripts; default-src 'none'; img-src data: blob: https:; media-src data: blob: https:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; form-action 'none'",
          "X-Content-Type-Options":"nosniff",
          "Referrer-Policy":"no-referrer",
          "Cross-Origin-Resource-Policy":"cross-origin",
        };
        const condition = req.headers?.["if-none-match"];
        if (condition?.trim() === "*" || condition?.match(/"[^"]*"/g)?.includes(etag.slice(2))) {
          res.writeHead(304, headers);
          return res.end();
        }
        res.writeHead(200, {
          ...headers,
          "Content-Type":PAGE_TYPES[ext] || TYPES[ext] || "text/html; charset=utf-8",
          "Content-Length":stat.size,
        });
        fs.createReadStream(output.path).on("error", () => res.destroy()).pipe(res);
        return;
      }
      if (verb === "open-desktop" && method === "POST") {
        if (!door.isThisComputer(req)) throw failure("LOCAL_ONLY", "This opens on the computer running PenEcho. Open the app there.", 403);
        const body = await door.readJson(req, 4096).catch(() => ({}));
        return door.send(res, 200, await door.service.openConversation(project, slug, typeof body?.agent === "string" ? body.agent : "", typeof body?.step === "string" ? body.step : "", body?.forStop === true));
      }
      if (verb === "open-agent" && method === "POST") {
        if (!door.isThisComputer(req)) throw failure("LOCAL_ONLY", "This opens on the computer running PenEcho. Open the app there.", 403);
        const body = await door.readJson(req, 4096).catch(() => ({}));
        return door.send(res, 200, await door.service.openForPaste(project, slug, typeof body?.agent === "string" ? body.agent : ""));
      }
      if (verb === "paste" && method === "POST") return door.send(res, 200, await door.service.pasteUnsent(project, slug, await door.readJson(req, 4096), { local:door.isThisComputer(req) }));
      if (verb === "paste-files" && method === "POST") {
        if (!door.isThisComputer(req)) throw failure("LOCAL_ONLY", "This copies on the computer running PenEcho. Copy the files there.", 403);
        return door.send(res, 200, await door.service.pasteUnsentFiles(project, slug, await door.readJson(req, 4096)));
      }
      // To another project, whole. A Canvas that is on no line yet moves the same way, by its folder's name.
      if (verb === "move" && method === "POST") return door.send(res, 200, await door.service.moveLine(project, slug, await door.readJson(req, 4096)));
      // A copy in another project; this line, its branch and its conversations stay here.
      if (verb === "copy" && method === "POST") return door.send(res, 200, await door.service.copyLine(project, slug, await door.readJson(req, 4096)));
      // Old clients must not mutate a saved split plan or launch its parts.
      if (verb === "parts") throw failure("SPLIT_RETIRED", "Split jobs have been removed. Existing work is still available as separate Tasks.", 410);
      // Nor merge lines into one (PE-459): an old page's line merge or its Undo must not reach the branch Merge below.
      if (verb === "merge" && method === "POST") {
        const body = await door.readJson(req, 512 * 1024);
        if (parts[5] === "undo" || Array.isArray(body?.from)) throw failure("LINE_MERGE_RETIRED", "Merging Tasks has been removed. Tasks on one Topic stay separate Tasks.", 410);
        return door.send(res, 200, await door.service.act(project, slug, verb, body));
      }
      if (verb === "act" && method === "POST") {
        if (parts[5] === "steer" || parts[5] === "answer") return door.send(res, 200, await door.service.act(project, slug, parts[5], await door.readJson(req, 512 * 1024)));
        return false;
      }
      if (verb && method === "POST") return door.send(res, 200, await door.service.act(project, slug, verb, await door.readJson(req, 512 * 1024)));
    }
    return NEXT;
  }
  Object.assign(door, { topicRoutes });
}

module.exports = { addLine };
