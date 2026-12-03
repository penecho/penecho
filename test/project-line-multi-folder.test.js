"use strict";
require("./helpers/safety.js");
// A project with more than one code folder: each folder keeps its own trunk, branches and lines, and a new line goes to the folder chosen.
const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const F = require("../src/server/project-lines/format.js");
const { Service } = require("../src/server/project-lines/service.js");

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-multi-folder-"));
test.after(() => fs.rmSync(temp, { recursive:true, force:true }));
const gitIn = (cwd, ...args) => execFileSync("git", args, { cwd, encoding:"utf8", stdio:["ignore", "pipe", "pipe"] }).trim();
let n = 0;
function repo(first) {
  const code = path.join(temp, `code-${++n}`);
  fs.mkdirSync(code, { recursive:true });
  gitIn(code, "init", "-q", "-b", first); gitIn(code, "config", "user.name", "Test"); gitIn(code, "config", "user.email", "test@example.com");
  fs.writeFileSync(path.join(code, "README.md"), "hello\n"); gitIn(code, "add", "-A"); gitIn(code, "commit", "-q", "-m", "first");
  return code;
}
function setup() {
  const app = repo("main"), api = repo("develop"), docs = path.join(temp, `docs-${n}`), directory = path.join(temp, `state-${n}`);
  fs.mkdirSync(directory, { recursive:true });
  const service = new Service({ directory, agents:{ list:() => [] }, autoWatch:false });
  const project = service.store.create({ name:"Demo", docsPath:docs, codePath:app });
  fs.mkdirSync(path.join(docs, "lines"), { recursive:true });
  const line = (slug, front) => fs.writeFileSync(path.join(docs, "lines", `${slug}.md`), `---\n${Object.entries(front).map(([k, v]) => `${k}: ${v}`).join("\n")}\n---\n\n# ${slug}\n\n## Ask · 2026-11-08 10:00\n\nDo ${slug}.\n\n## [x] Work 1 · @fake\n\nDid ${slug}.\n`);
  const state = async () => { await service.resetCodeFolder(project); service.changed(project); return service.stateOf(project); };
  return { service, project, app, api, docs, line, state };
}

test("a second code folder is added, refused twice, and removed", async () => {
  const { service, project, app, api } = setup();
  service.store.update(project.id, { addCodePath:api });
  assert.deepEqual(project.codePaths, [app, api]);
  assert.throws(() => service.store.update(project.id, { addCodePath:api }), e => e.code === "CODE_FOLDER_IN_USE");
  assert.throws(() => service.store.update(project.id, { addCodePath:app }), e => e.code === "CODE_FOLDER_IN_USE");
  // A folder another project has can be added here too.
  const shared = repo("main");
  service.store.create({ name:"Elsewhere", docsPath:path.join(temp, `docs-shared-${n}`), codePath:shared });
  service.store.update(project.id, { addCodePath:shared });
  assert.deepEqual(project.codePaths, [app, api, shared]);
  service.store.update(project.id, { removeCodePath:shared });
  // Changing the first folder keeps the others.
  const other = repo("main");
  service.store.update(project.id, { codePath:other });
  assert.deepEqual(project.codePaths, [other, api]);
  service.store.update(project.id, { removeCodePath:api });
  assert.deepEqual(project.codePaths, [other]);
  service.close();
});

test("each folder has its own trunk and branches, and a line stays in its folder", async () => {
  const { service, project, app, api, line, state } = setup();
  service.store.update(project.id, { addCodePath:api });
  // The same branch name in both folders stays two branches.
  const commitOn = (code, branch, file) => { gitIn(code, "checkout", "-q", "-b", branch); fs.writeFileSync(path.join(code, file), `${file}\n`); gitIn(code, "add", "-A"); gitIn(code, "commit", "-q", "-m", file); gitIn(code, "checkout", "-q", "-"); };
  commitOn(app, "feature", "a.txt"); commitOn(api, "feature", "b.txt"); commitOn(api, "api-only", "c.txt");
  line("app-main", { code:app, status:"done", base:"main" });
  line("app-feature", { code:app, status:"ready", branch:"feature", base:"main" });
  line("api-develop", { code:api, status:"done", base:"develop" });
  line("api-feature", { code:api, status:"ready", branch:"feature", base:"develop" });
  line("api-only", { code:api, status:"ready", branch:"api-only", base:"develop" });
  const s = await state();
  assert.equal(s.project.trunk, "main");
  assert.deepEqual(s.project.folders.map(f => [f.path, f.name, f.trunk, f.git]), [[app, path.basename(app), "main", true], [api, path.basename(api), "develop", true]]);
  const of = Object.fromEntries(s.lines.map(l => [l.slug, [l.codeFolder, l.branch || ""]]));
  assert.deepEqual(of, {
    "app-main":[app, "main"], "app-feature":[app, "feature"],
    "api-develop":[api, "develop"], "api-feature":[api, "feature"], "api-only":[api, "api-only"],
  });
  // The base names the folder's own branches: "develop" is a branch only in the second folder.
  const apiView = service.inFolder(project, api);
  assert.equal(service.trunkOf(apiView), "develop");
  assert.equal(service.inFolder(project, app), project, "the first folder is the project itself");
  assert.equal(service.inFolder(project, path.join(api, "src")), apiView, "a folder inside a code folder belongs to it");
  // Branch choices for the box come from the folder asked for.
  assert.deepEqual((await service.branchChoices(project, api)).branches.map(b => b.name || b).sort(), ["api-only", "feature"]);
  assert.equal((await service.branchChoices(project, api)).trunk, "develop");
  assert.equal((await service.branchChoices(project)).trunk, "main");
  // Branch trees are worked out per folder.
  service.refreshBranches(project, s.lines);
  await service.branchesSettled(project);
  service.changed(project);
  const again = service.stateOf(project);
  assert.ok("api-only" in again.project.folders[1].branches, "the second folder's tree has its branch");
  assert.ok(!("api-only" in again.branches), "the first folder's tree does not");
  service.close();
});

test("a new line goes to the folder chosen in the box, on that folder's branches", async () => {
  const { service, project, api, docs } = setup();
  service.store.update(project.id, { addCodePath:api });
  await service.resetCodeFolder(project);
  const chosen = await service.placeChosen(project, { folder:api, newFrom:"develop" });
  assert.deepEqual(chosen, { newFrom:"develop", folder:api });
  const { slug } = await service.createTopic(project, { text:"Add an endpoint", kinds:["ask"], start:false, unsent:true, chosen });
  const doc = F.parseLine(fs.readFileSync(path.join(docs, "lines", `${slug}.md`), "utf8"));
  assert.equal(doc.front.code, api);
  assert.equal(doc.front["new branch from"], "develop");
  // A branch only the first folder has is refused for the second.
  await assert.rejects(service.placeChosen(project, { folder:api, branch:"main" }), e => e.code === "NO_BRANCH");
  await assert.rejects(service.placeChosen(project, { folder:path.join(temp, "elsewhere") }), e => e.code === "NO_FOLDER");
  // A line's work runs in its own folder.
  assert.equal(service.workdirOf(project, slug, doc, null), api);
  service.close();
});

test("branch work, merges and readiness in the second folder use that folder's own repository", async () => {
  const { service, project, app, api, line, docs } = setup();
  service.store.update(project.id, { addCodePath:api });
  await service.resetCodeFolder(project);
  gitIn(api, "checkout", "-q", "-b", "feature"); fs.writeFileSync(path.join(api, "b.txt"), "b\n"); gitIn(api, "add", "-A"); gitIn(api, "commit", "-q", "-m", "b");
  gitIn(api, "checkout", "-q", "develop");
  line("api-feature", { code:api, status:"ready", branch:"feature" });
  const doc = F.parseLine(fs.readFileSync(path.join(docs, "lines", "api-feature.md"), "utf8"));
  const g = service.lineGit(project, doc);
  assert.notEqual(g, project);
  // Ahead of the second folder's own trunk, not the first folder's: "main" does not exist in that repo.
  assert.deepEqual(await service.branchReadyState(project, doc), { ready:true, unknown:false, why:null });
  // The branch's checkout is made in the second folder's repository.
  const made = await service.checkoutOf(g, "feature", "develop", service.worktreeFor(project, "api-feature"));
  assert.equal(made.ok, true);
  assert.match(gitIn(api, "worktree", "list"), /api-feature/);
  assert.doesNotMatch(gitIn(app, "worktree", "list"), /api-feature/);
  // The merge target is looked for in the same repository.
  const merge = await service.mergeFolder(g, "develop");
  assert.equal(fs.realpathSync(merge.dir), fs.realpathSync(api));
  assert.notEqual(fs.realpathSync((await service.mergeFolder(project, "main")).dir), fs.realpathSync(api));
  service.close();
});

test("a background project's summary keeps each line's own code folder, so its sidebar hover card stays right", async () => {
  const { service, project, app, api, line, state } = setup();
  service.store.update(project.id, { addCodePath:api });
  line("app-line", { code:app, status:"ready" });
  line("api-line", { code:api, status:"ready" });
  const summary = service.summaryFrom(project, await state());
  const rows = Object.fromEntries(summary.lines.map(l => [l.id, l.codeFolder]));
  assert.deepEqual(rows, { "app-line":app, "api-line":api });
  service.close();
});

test("a new line sent with a folder keeps the branch chosen beside it", async () => {
  const { service, project, api, docs } = setup();
  service.store.update(project.id, { addCodePath:api });
  await service.resetCodeFolder(project);
  gitIn(api, "branch", "api-only");
  const made = await service.request(project, { text:"Add an endpoint", kinds:["ask"], unsent:true, folder:api, branch:"api-only" });
  const doc = F.parseLine(fs.readFileSync(path.join(docs, "lines", `${made.slug}.md`), "utf8"));
  assert.equal(doc.front.code, api);
  assert.equal(doc.front.branch, "api-only");
  service.close();
});

test("saving a code folder asks Git about every folder at once, and each one's trunk is known after", async () => {
  const { service, project, api } = setup(), third = repo("trunk");
  service.store.update(project.id, { addCodePath:api });
  service.store.update(project.id, { addCodePath:third });
  let running = 0, most = 0;
  const refresh = service.refreshTrunk.bind(service);
  service.refreshTrunk = async view => { running++; most = Math.max(most, running); try { await new Promise(resolve => setTimeout(resolve, 30)); return await refresh(view); } finally { running--; } };
  const name = await service.resetCodeFolder(project);
  assert.equal(most, 3, "the three folders were not looked at together");
  assert.equal(name, "main");
  assert.deepEqual(service.foldersOf(project).folders.map(f => [f.trunk, f.git]), [["main", true], ["develop", true], ["trunk", true]]);
  service.close();
});

test("a line whose Work wrote in another folder's code is said to touch that folder", async () => {
  const { service, project, app, api, docs, line, state } = setup();
  service.store.update(project.id, { addCodePath:api });
  const work = (slug, how) => { fs.mkdirSync(path.join(docs, "works", slug), { recursive:true }); fs.writeFileSync(path.join(docs, "works", slug, "work-1.md"), `---\nline: ../../lines/${slug}.md\nstep: Work 1\nwho: "@fake"\n---\n\n# Work 1\n\n## Result\n\nDone.\n\n## How it was done\n\n${how.map(x => `- ${x}`).join("\n")}\n`); };
  line("both", { code:app, status:"done", base:"main" });
  work("both", [`Read \`${path.join(api, "README.md")}\``, `Edited \`${path.join(app, "README.md")}\``, `Wrote \`${path.join(api, "src", "new.js")}\``, `Edited \`${path.join(docs, "files", "note.md")}\``, "Edited `relative/file.js`"]);
  line("only-read", { code:app, status:"done", base:"main" });
  work("only-read", [`Read \`${path.join(api, "README.md")}\``, `Ran \`cat ${path.join(api, "README.md")}\``, `Edited \`${path.join(api, "README.md")}\` (failed)`]);
  line("home-only", { code:api, status:"done", base:"develop" });
  work("home-only", [`Edited \`${path.join(api, "README.md")}\``]);
  let s = await state();
  const touched = () => Object.fromEntries(s.lines.map(l => [l.slug, l.touched || []]));
  assert.deepEqual(touched(), { both:[api], "only-read":[], "home-only":[] });
  assert.equal(s.lines.find(l => l.slug === "both").codeFolder, app);
  // The folder taken off the project is no longer one of its folders, so nothing points at it.
  service.store.update(project.id, { removeCodePath:api });
  s = await state();
  assert.deepEqual(s.lines.find(l => l.slug === "both").touched || [], []);
  service.close();
});
