"use strict";
// Making a Line, and the files and pictures it begins with.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const F = require("../../projects/format.js");
const CodeMapImpact = require("../../code-map/impact.js");
const L = require("../../projects/layout.js");
const ImportState = require("../../projects/import-state.js");
const Git = require("../../../packages/platform/git.js");
const { failure, clip } = require("../../projects/store.js");
const Workflows = require("../../workflows/workflows.js");
const { AGENT_STEPS, REVIEW_LIKE, WAITS_FOR_YOU, looksVisual } = require("./steps.js");
const { COUNTED_PICTURES, Personal, keptFile } = require("./names.js");

module.exports = class NewLine {
  // ---------- Topics and notes ----------
  async createTopic(project, { text, title, mapTargets, kinds, path:kindPath, agent, attachments = [], pictures = [], attached = [], start = true, fromNote, conversation = null, at = 0, unsent = false, chosen = {}, plan = false, preset = "", make = null, jobKind = "", challengers = [], skills = [], personal = undefined, workflows = undefined, workflow = "", autoPick = false, manualStep1 = false }, orchestratorFront = null, beforeCreate = null) {
    if (plan === true) throw failure("SPLIT_RETIRED", "Split jobs have been removed. Send a normal Ask instead.", 410);
    const rawWords = clip(text, 200000).trim();
    const slashWf = (!fromNote && !conversation) ? Workflows.parseSlashWorkflow(rawWords) : { matched:false, workflow:"", text:rawWords };
    let words = slashWf.text;
    if (slashWf.matched) {
      workflow = slashWf.workflow;
      workflows = true;
      if (!words && !attachments.length && !pictures.length && !attached.length) {
        throw failure("EMPTY", Workflows.slashEmptyHint(slashWf.workflow));
      }
      if (!words) {
        const allImages = pictures.length > 0 || (attachments.length > 0 && attachments.every(f => String(f?.type || "").startsWith("image/") || /\.(png|jpe?g|gif|webp|svg)$/i.test(f?.name || "")));
        words = allImages ? "See the picture." : "See the attached material.";
      }
    }
    if (!words && !fromNote) throw failure("EMPTY", "Say what you want first.");
    const g = this.inFolder(project, chosen.folder || conversation?.cwd || ""), code = this.codePath(g);
    const list = (Array.isArray(kinds) && kinds.length ? kinds : ["ask", "work"]).filter(k => F.KIND_LABELS[k]).slice(0, 12);
    if (list.includes("merge") && !code) throw failure("NO_CODE", "This project has no code folder. Add one on the Vault page first.");
    // Work in a project with code happens in your folder, on the branch it is on, so you see it at once and there is nothing to merge. A branch of its own only if you chose one.
    const offMain = Boolean(code && chosen.offMain);
    const wantsCode = Boolean(code) && !offMain && !list.includes("sketch") && !conversation && !unsent;
    const name = clip(title, 120).trim() || F.titleFromText(words);
    let slug = fromNote ? path.basename(fromNote, ".md") : F.slugify(name);
    // A new line never takes a name a Canvas folder, a deleted line or another line already has (review finding 4).
    if (!fromNote) slug = conversation
      ? this.conversations.shared.reserve(project, conversation, slug, name => this.freeSlug(project, name) === name)
      : ImportState.claimSlug(project, slug, name => this.freeSlug(project, name) === name);
    if (conversation && this.store.exists(project, L.linePath(slug))) {
      const doc = F.parseLine(this.readDoc(project, slug));
      if (doc.front["import session"] !== `${conversation.agent}:${conversation.id}`) throw failure("IMPORT_CONFLICT", "The reserved conversation Task has changed. Its history has been preserved.", 409);
      return { slug };
    }
    let branch = null, base = null;
    const wantsBranch = Boolean(chosen.branch || chosen.newFrom || list.includes("merge"));
    if (wantsCode) {
      if (wantsBranch) {
        if (!await Git.isRepo(code) || !await Git.hasCommits(code)) {
          throw failure("NOT_GIT", "This folder isn't tracked with Git yet. Click Track changes on Home to use branches, or run without a new branch.", 409);
        }
        base = await Git.currentBranch(code);
        if (!base && !chosen.branch && !chosen.newFrom) throw failure("DETACHED", "The code folder is not on a branch. Switch to one first.");
        if (chosen.branch) branch = chosen.branch;
        if (chosen.newFrom) base = chosen.newFrom;
        if (!base) base = await this.refreshTrunk(g);
      } else base = await this.checkoutBranch(g);
    }
    // A conversation from elsewhere is on whatever branch it is on. PenEcho makes none for it.
    if ((conversation || unsent) && code && !offMain && await Git.isRepo(code)) {
      base = await Git.currentBranch(code) || null;
      if (conversation?.branch && conversation.branch !== base) branch = conversation.branch;
      if (chosen.branch) branch = chosen.branch;
      if (chosen.newFrom) base = chosen.newFrom;
    }
    // The trunk chosen while your folder is on another branch: the line is on the trunk, as one begun there is.
    if (branch && code) await this.watchTrunk(g);
    if (branch && branch === this.trunkOf(g) && this.hasBranches(g)) { base = branch; branch = null; }
    await ImportState.prepareNumbers(project, this.store.watch, this.store.cache);
    beforeCreate?.();
    const files = attachments.slice(0, 20), moves = [], sources = new Set();
    for (const file of files) {
      if (!this.store.exists(project, file.path)) throw Object.assign(failure("MISSING_UPLOAD", "This upload is missing. Start again to upload the file.", 409), { current:file.path });
      const companion = file.path.replace(/\.png$/, ".penecho.json");
      const paths = companion !== file.path && this.store.exists(project, companion) ? [file.path, companion] : [file.path];
      for (const source of paths) {
        if (sources.has(source)) throw failure("DUPLICATE_FILE", "The same attachment was supplied twice.");
        sources.add(source);
      }
    }
    let first, initial;
    try {
      const moved = files.map(file => {
        const to = this.takeFile(project, slug, file, { moves });
        return F.linkMd(path.basename(to), `../${to}`, file.type);
      });
      const strictAttached = !conversation && Array.isArray(attached) && attached.length > 0;
      const attachedLinks = this.attachedRefs(project, slug, attached, { strict:strictAttached });
      if (strictAttached && attachedLinks.length < attached.length) throw failure("ATTACHMENT_COPY_FAILED", "Could not copy all attached files.", 409);
      moved.push(...attachedLinks, ...this.savePictures(project, slug, pictures));
      const mkLine = F.makeLine(make, { uiTemplates:this.uiTemplates, slideTemplates:this.slideTemplates });
      if (mkLine) moved.push(mkLine);
      // The Personal agent (personal.js): design-like work it was not turned off for gets its "Your taste" check.
      // Not on PenEcho's own upkeep (Topics, merges) or an Autopilot sub-line: its coordinator's Line has the check already.
      const ownUpkeep = Boolean(chosen?.offMain || list.includes("merge") || /^Merge\b/.test(name) || orchestratorFront?.["orchestrated by"] || orchestratorFront?.["orchestrated by slug"]);
      const visualClassified = this.askIntent ? this.askIntent.classify(words, { make, semantic:false }) : null;
      if (personal !== false && !conversation && !fromNote && !ownUpkeep && this.personal?.wantsTaste(project.id) && looksVisual({ words, make, jobKind, kindPath, classified:visualClassified })
        && !(Array.isArray(challengers) ? challengers : []).some(n => String(n).toLowerCase() === Personal.TASTE_ID || String(n).toLowerCase() === Personal.TASTE_NAME.toLowerCase())) {
        challengers = [...(Array.isArray(challengers) ? challengers : []), Personal.TASTE_ID].slice(-F.CHALLENGERS_MOST);
      }
      if (this.challengerLine(challengers)) moved.push(this.challengerLine(challengers));
      if (this.skillLine(skills)) moved.push(this.skillLine(skills));
      if (workflow && F.workflowPickMark(workflow)) moved.push(F.workflowPickMark(workflow));
      if (unsent && (preset || jobKind)) moved.push(F.heldLine({ reason:"saved", agent, preset:preset ? `@${preset}` : "", kind:jobKind }));
      const when = F.nowLabel(at ? new Date(at) : undefined);
      const steps = [F.askStep({ words:words || name, refs:moved, when, via:unsent ? F.NOT_SENT : conversation?.via || "", taskMode:"new", autoPick:autoPick && !unsent, manualStep1 }), ...list.filter(kind => kind !== "ask").map(kind => F.workStep({
        kind, who:kind === "merge" || kind === "sketch" ? "you" : conversation?.agent || (autoPick && !agent ? "" : this.chooseAgent(project, kind, REVIEW_LIKE.has(kind) ? "" : agent)), wait:WAITS_FOR_YOU.has(kind),
      }))];
      first = steps.find(s => !s.done);
      const meta = { id:this.store.nextId(project), status:conversation ? "working" : "not-started", who:first?.who, branch, base, newBranchFrom:code && !offMain ? chosen.newFrom : null, git:offMain ? "no" : null, area:wantsCode ? "Code" : "Work", labels:[kindPath === "deck" ? "Slides" : kindPath === "sketch" ? "Canvas" : branch || wantsCode ? "Code" : "Work"], priority:2, created:when, source:conversation?.via || null, code, steps, title:name };
      if (conversation?.importEvent) steps[0].body += `\n\n<!-- penecho-import: ${conversation.importEvent} -->`;
      initial = fromNote ? F.noteToLine(this.readDoc(project, slug), meta) : F.initialLine(meta);
      if (conversation) initial = F.setFront(initial, { "import session":`${conversation.agent}:${conversation.id}` });
      if (orchestratorFront) initial = F.setFront(initial, orchestratorFront);
      if (personal === false) initial = F.setFront(initial, { personal:"off" });
      if (typeof workflows === "boolean") initial = F.setFront(initial, { workflows:workflows ? "on" : "off" });
      if (project.codePaths?.length && String(F.splitFront(initial).front.page).trim().toLowerCase() !== "study" && !this.studyOf(project, slug)) {
        try { initial = F.setFront(initial, CodeMapImpact.taskFront(project, slug, mapTargets ?? CodeMapImpact.requestTargets(project, orchestratorFront))); } catch { /* A map must never block Task creation. */ }
      }
      this.writeDoc(project, slug, initial);
    } catch (error) {
      // A store notification can fail after the atomic Markdown write has committed.
      const committed = initial && this.store.exists(project, L.linePath(slug)) && this.readDoc(project, slug) === initial;
      if (!committed) {
        const kept = [];
        for (const [from, to] of moves.reverse()) {
          try {
            if (fs.existsSync(from)) throw Error("The staging path is in use.");
            fs.renameSync(to, from);
            this.changed(project, [to, from].map(file => path.relative(project.docsPath, file)));
          } catch { kept.push(to); }
        }
        if (kept.length) throw failure("ATTACHMENT_RECOVERY", `The Task could not be saved. Recover these attachments from ${kept.join(", ")}.`, 409);
      }
      throw error;
    }
    this.markSeen(project, slug);
    this.tellOf("task.added", project, slug);
    // A line saved as Not sent is given its status just below, and that syncs. Syncing here as well read every line of the project twice.
    if (!unsent || this.ownerLost()) this.sync(project, { changedLine:slug });
    if (preset && !unsent) this.pickPreset(project, slug, preset);
    if (unsent) await this.setStatus(project, slug, "waiting", { why:F.NOT_SENT });
    else if (start && list.includes("sketch")) { await this.setStatus(project, slug, "waiting", { why:"Draw it on the Canvas" }); }
    else if (start && first && first.who !== "you" && (first.who || (autoPick && AGENT_STEPS.has(first.kind)))) await this.begin(project, slug, { fastAck:true });
    return { slug };
  }
  // A file sent with a request moves into its Topic's folder. A drawing's Canvas goes with its picture, so it can still be opened.
  takeFile(project, slug, file, { copy = false, moves = null } = {}) {
    if (path.posix.dirname(file.path) === `files/${slug}`) return file.path;
    const from = this.store.resolve(project, file.path), to = this.store.uniquePath(project, `files/${slug}`, file.name || path.basename(file.path));
    const pairs = [[from, this.store.resolve(project, to, { forWrite:true })]];
    const canvas = file.path.replace(/\.png$/, ".penecho.json");
    if (canvas !== file.path && this.store.exists(project, canvas)) {
      const target = this.store.resolve(project, to.replace(/\.png$/, ".penecho.json"), { forWrite:true });
      if (fs.existsSync(target)) throw failure("CONFLICT", "A Canvas already occupies this attachment's destination.", 409);
      pairs.push([this.store.resolve(project, canvas), target]);
    }
    fs.mkdirSync(path.dirname(pairs[0][1]), { recursive:true });
    for (const [source, target] of pairs) {
      this.changed(project, (copy ? [target] : [source, target]).map(file => path.relative(project.docsPath, file)));
      if (copy) fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
      else { fs.renameSync(source, target); moves?.push([source, target]); }
    }
    return to;
  }
  // Files named in a pasted message. The agent may still be reading the path it was given, so anything from elsewhere is copied, not moved.
  attachedRefs(project, slug, files = [], { strict = false } = {}) {
    if (strict) {
      for (const file of files) {
        if (typeof file !== "string" || !file) throw failure("ATTACHMENT_COPY_FAILED", "Attached file path is missing.", 409);
        if (path.isAbsolute(file)) {
          if (!keptFile(file)) throw failure("ATTACHMENT_COPY_FAILED", `Attached file could not be copied: ${path.basename(file)}`, 409);
        } else {
          let exists = false;
          try { exists = this.store.exists(project, file); } catch (error) {
            throw error?.code ? error : failure("ATTACHMENT_COPY_FAILED", `Could not access attached file: ${error.message}`, 409);
          }
          if (!exists) throw failure("ATTACHMENT_COPY_FAILED", `Attached file is missing: ${file}`, 409);
        }
      }
    }
    return files.flatMap(file => {
      if (typeof file !== "string" || !file) {
        if (strict) throw failure("ATTACHMENT_COPY_FAILED", "Attached file path is missing.", 409);
        return [];
      }
      if (path.isAbsolute(file)) return this.keepFile(project, slug, file, { strict });
      try {
        if (!this.store.exists(project, file)) {
          if (strict) throw failure("ATTACHMENT_COPY_FAILED", `Attached file is missing: ${file}`, 409);
          return [];
        }
      } catch (error) {
        if (strict) throw error?.code ? error : failure("ATTACHMENT_COPY_FAILED", `Could not access attached file: ${error.message}`, 409);
        return [];
      }
      const to = this.takeFile(project, slug, { path:file, name:path.basename(file) }, { copy:true });
      return [F.linkMd(path.basename(to), `../${to}`)];
    });
  }
  // A file someone attached in another app, from wherever it is: kept with the Topic as a picture is, because a download or a temporary file may not last. Its name keeps no spaces, so the link works in any Markdown viewer.
  keepFile(project, slug, file, { strict = false } = {}) {
    if (!keptFile(file)) {
      if (strict) throw failure("ATTACHMENT_COPY_FAILED", `Attached file could not be copied: ${path.basename(String(file || ""))}`, 409);
      return [];
    }
    try {
      const name = path.basename(file), to = this.store.uniquePath(project, `files/${slug}`, name.replace(/[\s()[\]<>]+/g, "-"));
      const target = this.store.resolve(project, to, { forWrite:true });
      fs.mkdirSync(path.dirname(target), { recursive:true });
      fs.copyFileSync(file, target);
      this.changed(project, [path.relative(project.docsPath, target)]);
      this.fitSoon(project, to);
      return [F.linkMd(name.replace(/[[\]]/g, ""), `../${to}`)];
    } catch (error) {
      if (strict) throw failure("ATTACHMENT_COPY_FAILED", `Could not copy attached file: ${error.message}`, 409);
      return [];
    }
  }
  // What a message from another app attached besides its pictures: the files its app listed, and those named as @"/path". A named picture is left alone when the message carried its pictures already.
  broughtFiles(words, change = {}) {
    const named = F.mentionedFiles(words).map(file => file.replace(/^~(?=\/)/, os.homedir())).filter(file => !(change.pictures?.length && /\.(png|jpe?g|gif|webp|svg)$/i.test(file)));
    return [...new Set([...(change.files || []), ...named])].filter(keptFile).slice(0, 10);
  }
  // Pictures sent in another app arrive as data in its record of the conversation. Here they become ordinary files.
  savePictures(project, slug, pictures = []) {
    return pictures.slice(0, 20).map(pic => {
      const ext = { "image/png":"png", "image/jpeg":"jpg", "image/webp":"webp", "image/gif":"gif" }[pic.type] || "png", to = this.store.uniquePath(project, `files/${slug}`, `picture.${ext}`);
      this.store.writeBytes(project, to, Buffer.from(pic.data, "base64"));
      this.fitSoon(project, to);
      return F.linkMd(path.basename(to), `../${to}`, pic.type);
    });
  }
  // Asks that named a file as @"/path" before such files were kept. Each project is looked over once while PenEcho runs, and an Ask already linking a file of that name is left alone.
  async fillMentionedFiles(project) {
    if (this.mentionsFilled.has(project.id)) return;
    this.mentionsFilled.add(project.id);
    let filled = false;
    const topics = await this.store.scanLinesAsync(project);
    if (this.ownerLost() || !this.store.projects.includes(project)) return;
    for (const t of topics) {
      if (!t.doc.asks.some(a => F.mentionedFiles(a.text).length) || this.store.isDeleted(project, t.slug)) continue;
      let changed = false;
      const md = F.updateSteps(this.readDoc(project, t.slug), steps => {
        for (const s of steps) {
          if (s.kind !== "ask" || F.isUnsent(s)) continue;
          const have = new Set([...s.files, ...s.pictures].map(link => link.name)), wanted = this.broughtFiles(s.text, { pictures:s.pictures }).filter(file => !have.has(path.basename(file).replace(/[[\]]/g, "")));
          const refs = wanted.length ? this.attachedRefs(project, t.slug, wanted) : [];
          if (refs.length) { s.body = [s.body.trim(), ...refs].join("\n\n"); changed = true; }
        }
      });
      if (changed) { this.writeDoc(project, t.slug, md); this.touchLineOutputs(project, t.slug); this.markSeen(project, t.slug); filled = true; }
    }
    if (filled) this.sync(project);
  }
  hasCountedPictures(project, slug) {
    try { return F.parseLine(this.readDoc(project, slug)).asks.some(a => COUNTED_PICTURES.test(a.text)); } catch { return false; }
  }
  // The words are as the app has them now, read the way they were when they arrived. A file it still only names keeps its name.
  fillCountedPictures(project, slug, words, pictures, files = []) {
    const said = F.parseHandoff(words, project.docsPath).words, same = text => String(text).replace(COUNTED_PICTURES, "").replace(/\s+/g, " ").trim(), note = text => String(text).match(COUNTED_PICTURES)?.[0].trim() || "";
    const md = this.readDoc(project, slug), wanted = same(F.safeWords(said)), still = note(said);
    // An Ask whose note already says no more than that has its pictures.
    const doc = F.parseLine(md), at = doc.steps.findIndex(s => s.kind === "ask" && COUNTED_PICTURES.test(s.text) && note(s.text) !== still && same(s.text) === wanted);
    if (at < 0) return;
    const refs = [...this.savePictures(project, slug, pictures), ...this.attachedRefs(project, slug, files)];
    const newNote = body => { const notes = [...body.matchAll(/\s*\[(?:\d+ pictures?|Attached: [^\]\n]+)\][ \t]*$/gm)], last = notes[notes.length - 1]; return last ? body.slice(0, last.index) + (still ? `\n\n${still}` : "") + body.slice(last.index + last[0].length) : body; };
    this.writeDoc(project, slug, F.updateSteps(md, steps => { const s = steps[at]; s.body = [newNote(s.body).trim(), ...refs].filter(Boolean).join("\n\n"); }));
    this.markSeen(project, slug);
    this.sync(project);
  }
};
