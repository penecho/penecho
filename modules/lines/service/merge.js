"use strict";
// Merging a Line's branch.
const path = require("node:path");
const F = require("../../projects/format.js");
const L = require("../../projects/layout.js");
const Git = require("../../../packages/platform/git.js");
const { failure } = require("../../projects/store.js");

module.exports = class Merge {
  // ---------- Merging ----------
  // PenEcho never runs a merge. Your click starts a new line, on the branch being merged, whose first Ask, Not sent, holds the whole merge in its words: you run it or paste it like any other, the agent merges as a piece of work, and both lines say Merged only once Git shows it.
  async merge(project, slug, { to, scope, ink } = {}) {
    const doc = F.parseLine(this.readDoc(project, slug)), g = this.lineGit(project, doc), code = this.codePath(g), branch = doc.front.branch;
    if (!["ready", "done", "stopped"].includes(doc.status)) throw failure("NOT_READY", doc.status === "working" ? "The agent is still working on this Topic." : "This Topic is not ready to merge.", 409);
    if (!code || !branch) throw failure("NO_BRANCH", "This Topic has no branch to merge.", 409);
    // A merge Ask from before merges started their own line is taken off, so a second click never leaves two.
    const waiting = doc.front["merge ask"] && doc.steps.find(s => s.id === doc.front["merge ask"] && F.isUnsent(s));
    if (waiting) this.cutUnsent(project, slug, doc, waiting.id);
    const trunk = await this.refreshTrunk(g), line = to && to !== trunk ? String(to) : null;
    if (!this.hasBranches(g)) throw failure("NOT_GIT", "This folder isn't tracked with Git yet. Click Track changes on Home to use branches.", 409);
    let into = doc.front.base || trunk;
    if (line) {
      const other = F.parseLine(this.readDoc(project, line));
      if (!other.front.branch) throw failure("NO_BRANCH", "That Topic has no branch to merge into.", 409);
      into = other.front.branch;
    }
    const only = scope === "topic", via = only ? this.topicBranch(slug) : branch;
    const words = only
      ? `Merge only the changes of the Topic "${doc.title}" (${L.linePath(slug)}) into \`${into}\`. Put them on a new branch \`${via}\` from \`${into}\` first, then merge that branch into \`${into}\`.`
      : `Merge the whole branch \`${branch}\` into \`${into}\`.`;
    const text = `${words}\n\n${await this.mergeNote(g, { branch, into, via, only, slug })}`;
    const arrow = this.saveArrow(project, slug, ink);
    const front = { "merge into":into, "merge from":via, "merge line":line };
    // A merge line whose Ask has not gone anywhere yet is used again, with the new words.
    const before = this.openMergeLine(project, doc.front["merge by"]);
    let mergeSlug, step;
    if (before) {
      mergeSlug = before.slug; step = before.step;
      this.writeDoc(project, mergeSlug, F.setFront(F.updateSteps(this.readDoc(project, mergeSlug), steps => { const s = steps.find(x => x.id === step); if (s) s.body = F.askStep({ words:text, via:F.NOT_SENT }).body; }), front));
      this.markSeen(project, mergeSlug);
    } else {
      ({ slug:mergeSlug } = await this.createTopic(project, { text, title:only ? `Merge only "${doc.title}" into ${into}` : `Merge ${branch} into ${into}`, kinds:["ask"], start:false, unsent:true, chosen:{ branch, ...(g.folderKey ? { folder:g.folderKey } : {}) } }));
      step = F.parseLine(this.readDoc(project, mergeSlug)).steps.find(F.isUnsent)?.id || "";
      const who = doc.front.who?.replace(/^@/, "");
      this.writeDoc(project, mergeSlug, F.setFront(this.readDoc(project, mergeSlug), { ...front, "merge of":slug, base:doc.front.base || trunk, ...(who ? { who:`@${who}` } : {}) }));
    }
    this.writeDoc(project, slug, F.setFront(this.readDoc(project, slug), { ...front, "merge by":mergeSlug, "merge ask":null, ...(arrow ? { arrow } : {}) }));
    this.sync(project);
    return { ok:true, into, slug:mergeSlug, step };
  }
  // The merge line a Topic asked for, if its Ask is still all it holds and has not been sent.
  openMergeLine(project, slug) {
    if (!slug || !this.isLine(project, slug) || this.store.isDeleted(project, slug)) return null;
    const doc = F.parseLine(this.readDoc(project, slug));
    return doc.steps.length === 1 && F.isUnsent(doc.steps[0]) && doc.status === "waiting" ? { slug, step:doc.steps[0].id } : null;
  }
  // The merge Ask thrown away before it went anywhere: nothing is waiting to be merged any more. Taken back to the box to change, the merge still stands for what you send.
  dropMerge(project, slug, step, { keep = false } = {}) {
    const doc = F.parseLine(this.readDoc(project, slug)), clear = { "merge into":null, "merge from":null, "merge line":null, "merge ask":null };
    if (doc.front["merge ask"] === step) this.writeDoc(project, slug, F.setFront(this.readDoc(project, slug), keep ? { "merge ask":null } : clear));
    // A merge line gone before its Ask was sent: the Topic it was for no longer waits on it.
    const of = doc.front["merge of"];
    if (!keep && of && this.isLine(project, of) && F.parseLine(this.readDoc(project, of)).front["merge by"] === slug) {
      const waited = /^Not merged into /.test(F.parseLine(this.readDoc(project, of)).front.why || "");
      this.writeDoc(project, of, F.setFront(this.readDoc(project, of), { ...clear, "merge by":null, ...(waited ? { why:null } : {}) }));
    }
  }
  topicBranch(slug) { return `penecho/only-${slug.replace(/[^a-z0-9-]/gi, "").slice(0, 40) || "topic"}`; }
  // How to merge without losing anything. It goes with the Ask, so even a conversation that started before this rule hears it.
  // Where the target branch is checked out, or where the agent may check it out. Either is a folder the agent is allowed to write in.
  async mergeFolder(project, into) {
    const held = await Git.worktreeOf(this.codePath(project), into);
    return held ? { dir:held, held:true } : { dir:path.join(this.directory, "worktrees", project.id, `merge-${project.folderKey ? `${F.hashText(project.folderKey).slice(0, 6)}-` : ""}${into.replace(/[^a-z0-9-]/gi, "-").slice(0, 40)}`), held:false };
  }
  async mergeNote(project, { branch, into, via, only, slug }) {
    const where = await this.mergeFolder(project, into);
    return [
      where.held ? `\`${into}\` is checked out in ${where.dir}. Merge there.` : `\`${into}\` is not checked out in any folder. Check it out with \`git worktree add ${where.dir} ${into}\`, and merge there.`,
      only ? `That Topic shares \`${branch}\` with other work. Take only the commits and changes it made, as ${L.linePath(slug)} and its Work details record them. If you cannot tell them apart, stop and ask.` : "",
      "Never throw work away: no `git reset --hard`, `git checkout --`, `git restore`, `git clean`, `git stash drop`, `git branch -D`, force push or rebase of a shared branch.",
      "The person's own uncommitted edits never stop the merge, and never commit them. Merge with `git merge --autostash`: Git puts them aside and back afterwards, still uncommitted. If putting them back conflicts, fix the conflict markers in those files keeping both sides, and leave the autostash in `git stash list`.",
      "If there is a conflict, resolve it as part of the merge and say what you kept from each side. If what either side meant is unclear, stop and ask.",
      `Run the tests after merging. Do not push, and keep the branch \`${via}\`: PenEcho reads from it that the merge is done. When it is done, say the merge commit. PenEcho marks this line and the Topic it merges Merged once \`${via}\` is in \`${into}\`${only ? "" : `, and every Finished line on \`${branch}\` too`}.`,
    ].filter(Boolean).join("\n");
  }
  // Merged is what Git says, not what the agent says.
  async checkMerged(project, slug) {
    if (this.ownerLost()) return false;
    let md = this.readDoc(project, slug);
    const doc = F.parseLine(md), code = this.codePath(this.lineGit(project, doc)), into = doc.front["merge into"], via = doc.front["merge from"];
    if (!code || !into || !via || !await Git.isMergedInto(code, via, into)) return false;
    if (this.ownerLost()) return false;
    const commit = await Git.mergeCommitOf(code, via, into), line = doc.front["merge line"] || null;
    if (this.ownerLost()) return false;
    await this.land(project, slug, { commit, line, into });
    return true;
  }
  // A branch Git shows in the trunk, merged by anyone and anywhere: every Finished line on it is marked Merged and stays on the home until you archive it (PE-1526). Lines still working, waiting or not sent stay untouched. Git is asked again only once the branch or the trunk has moved.
  // The trunk is the main branch, so a checkout never makes another branch look merged. Only a repository with no main follows the folder, and there only lines started from the trunk count.
  async landMergedBranches(project, topics, one = false) {
    if (this.ownerLost()) return false;
    if (!one && (project.codePaths || []).length > 1) {
      let landed = false;
      for (const g of this.folderGits(project)) landed = await this.landMergedBranches(g, this.topicsIn(g, topics), true) || landed;
      return landed;
    }
    const code = this.codePath(project), trunk = this.trunkOf(project), fixed = Boolean(project.trunkCache?.fixed);
    if (!code || !this.hasBranches(project)) return false;
    const finished = topics.filter(t => ["ready", "done"].includes(t.doc.status) && !t.doc.front.commit && !t.doc.front["combined into"] && t.doc.front.branch && t.doc.front.branch !== trunk && (fixed || (t.doc.front.base || trunk) === trunk) && !this.runs.has(this.key(project, t.slug)));
    if (!finished.length) return false;
    const tips = await this.watchedTips(project);
    if (this.ownerLost()) return false;
    let landed = false;
    for (const branch of new Set(finished.map(t => t.doc.front.branch))) {
      if (this.ownerLost()) return landed;
      const key = `${this.gitId(project)}\0${branch}`, sig = `${tips.get(trunk)}...${tips.get(branch)}`;
      if (!tips.has(branch) || !tips.has(trunk) || this.branchLanded.get(key) === sig) continue;
      if (!await Git.landedOn(code, branch, trunk)) { this.branchLanded.set(key, sig); continue; }
      if (this.ownerLost()) return landed;
      const commit = await Git.mergeCommitOf(code, branch, trunk);
      if (this.ownerLost()) return landed;
      const out = `Merged into ${trunk} as ${commit}`;
      for (const t of finished.filter(x => x.doc.front.branch === branch)) {
        if (this.ownerLost()) return landed;
        if (!t.doc.steps.some(x => x.kind === "merge" && !x.done) && t.doc.steps.some(x => x.kind === "merge" && x.done && String(x.out || x.body || "").trim() === out)) continue;
        await this.land(project, t.slug, { commit, into:trunk }).catch(() => {});
        landed = true;
      }
      this.branchLanded.set(key, sig);
    }
    return landed;
  }
  // The line records the merge and stays active on the home until you manually archive it (PE-1526).
  async land(project, slug, { commit, line = null, into }) {
    if (this.ownerLost()) return;
    let md = this.readDoc(project, slug);
    const doc = F.parseLine(md), g = this.lineGit(project, doc), code = this.codePath(g);
    const out = line ? `Combined into ${into}` : `Merged into ${into} as ${commit}`;
    const own = !line && !doc.front["merge of"];
    // The folder goes before the Topic says Merged, so work asked for once it says so never starts in a folder about to go. Git refuses to remove a worktree with uncommitted changes, so nothing there is lost.
    if (own) { await Git.removeWorktree(code, this.worktreeFor(project, slug)); if (this.ownerLost()) return; md = this.readDoc(project, slug); }
    if (this.ownerLost()) return;
    const latest = F.parseLine(md);
    const openMerge = latest.steps.find(x => x.kind === "merge" && !x.done);
    const alreadyRecorded = !openMerge && latest.steps.some(x => x.kind === "merge" && x.done && String(x.out || x.body || "").trim() === out);
    if (alreadyRecorded && latest.status === "done" && (line ? latest.front["combined into"] === line : latest.front.commit === commit) && !latest.front["merge into"] && !latest.front["merge from"] && !latest.front["merge line"] && !latest.front["merge ask"] && !latest.front["merge by"]) return;
    if (!alreadyRecorded) {
      md = F.updateSteps(md, steps => {
        const open = steps.find(x => x.kind === "merge" && !x.done);
        if (open) { open.done = true; open.took = F.nowLabel(); open.body = out; }
        else steps.push(F.workStep({ kind:"merge", who:"you", done:true, took:F.nowLabel(), body:out }));
      });
    }
    md = F.setFront(md, { status:"done", why:null, commit:line ? null : commit, "combined into":line, landed:alreadyRecorded && latest.front.landed ? latest.front.landed : F.nowLabel(), "merge into":null, "merge from":null, "merge line":null, "merge ask":null, "merge by":null });
    this.writeDoc(project, slug, md);
    if (!alreadyRecorded) this.activity.add(project, slug, { kind:"note", text:out, step:this.currentStep(project, slug) });
    this.branchCache.delete(this.gitId(g));
    // The Topic this line was started to merge is merged by the same commit.
    const of = doc.front["merge of"];
    if (of && this.isLine(project, of) && F.parseLine(this.readDoc(project, of)).front["merge by"] === slug) await this.checkMerged(project, of).catch(() => false);
    if (!this.ownerLost()) this.sync(project);
  }
};
