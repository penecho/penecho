require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const FileSources = require("../../modules/lines/service/summaries.js");
const { projectFiles } = require("../../modules/lines/service/file-table.js");
const { shelfFacetsOf, shelfFilesSig, LINKED, REVIEW_DEADLINE } = require("../../modules/lines/service/state-inputs.js");
const { shelfOf, latestFilesOf } = require("../../modules/projects/project-files.js");
const { shelfViewFromState } = require("../../modules/projects/shelf-view.js");

const project = { id:"fixture" };
const file = (path, gen = "1", mtime = 10) => ({ path, gen, size:23, mtime });
const task = (slug, stations = []) => ({ slug, id:slug, title:slug, pictures:[], stations });
const topic = (slug, steps = []) => ({ slug, path:`lines/${slug}.md`, doc:{ steps } });
const timeOf = s => s.endedAt || s.startedAt || 0;
const resultOf = s => s.result || null;
const work = (slug, links = [], text = "") => ({
  id:"w", kind:"work", agent:"bot", detail:`works/${slug}/work-1.md`, startedAt:2,
  result:{ links:links.map(href => ({ href })), text },
});

function fixture() {
  const texts = new Map(), shelves = new Map(), deleted = {};
  const work = { results:0, reads:0, lookups:0, yields:0 };
  const reset = () => { for (const key in work) work[key] = 0; };
  const service = new FileSources({
    read(_, path) { work.reads++; return { text:texts.get(path) || "" }; },
    stationResult:(_, s) => { work.results++; return resultOf(s); },
    memo:new class extends Map {
      get(key) { work.lookups++; return super.get(key); }
    }(),
  });
  const inputs = { deleted, shelves, stationResult:service.stationResult,
    fileReferencesAsync:service.fileReferencesAsync.bind(service), shelfKeyAsync:service.shelfKeyAsync.bind(service),
    canvasMeta:() => ({}), sourceFiles:() => [] };
  async function run({ files, lines, topics, notes = [], ...options }) {
    reset();
    const snapshot = { project, scan:{ files, topics, notes }, lines:lines.slice(), landed:[], backlog:[],
      maybeYield:async () => { work.yields++; }, kept:{ fresh:new WeakSet() }, ...options };
    const out = await projectFiles(inputs, snapshot);
    return { ...out, snapshot, counts:{ ...work }, memo:shelves.get(project.id) };
  }

  // Independent synchronous readers, no prior shelf or reference memo.
  function parity(out) {
    const { snapshot:{ scan }, everyLine:lines, pictures, classifiedFiles } = out;
    const fresh = new FileSources({
      read:(_, path) => ({ text:texts.get(path) || "" }),
      stationResult:(_, s) => resultOf(s), memo:new Map(),
    });
    const references = fresh.fileReferences(project, scan);
    const deletedLines = Object.values(deleted).filter(r => r.phase === "completed").map(r => r.slug);
    const key = fresh.shelfKey(project, scan, pictures, lines, references, deletedLines, timeOf);
    const names = new Set(scan.files.map(f => f.path));
    const canvasParts = new Map(pictures.map(c => [c.source, [c.source, c.path].filter(p => names.has(p))]));
    const expected = shelfOf({ ...scan, lines, pictures, canvasParts, references, deletedLines, timeOf, resultOf });
    assert.deepEqual([...out.shelf.files], [...expected.files]);
    assert.deepEqual(out.shelf.artifacts, expected.artifacts);
    assert.equal(out.facets, shelfFacetsOf(key, references, pictures));
    assert.equal(out.memo.filesSig, shelfFilesSig(scan.files));
    const rows = scan.files.map(f => ({ path:f.path, size:f.size, mtime:f.mtime, ...expected.files.get(f.path) }));
    assert.deepEqual(classifiedFiles, rows);
    assert.deepEqual(classifiedFiles.map(f => f.gen), scan.files.map(f => f.gen));
    assert.deepEqual(latestFilesOf(classifiedFiles, pictures), latestFilesOf(rows, pictures));
    const view = files => shelfViewFromState({ files, pictures, lines, artifacts:expected.artifacts }, { by:"kind" });
    assert.deepEqual(view(classifiedFiles), view(rows));
  }
  return { run, parity, service, texts, deleted, shelves, inputs };
}

function newRows(before, after) {
  const old = new Set(before);
  return after.filter(row => !old.has(row)).length;
}

test("2,000 Tasks: one Task, attachment and running row reuse unrelated rows with and without hints", async t => {
  const { run, parity, texts } = fixture();
  const lines = [], topics = [], files = [];
  for (let i = 0; i < 2000; i++) {
    const slug = "task-" + i, station = work(slug, [`../../files/${slug}/output.pdf`]);
    lines.push(task(slug, [station]));
    topics.push(topic(slug, [{ id:"w", body:"" }]));
    files.push(file(topics[i].path), file(station.detail), file(`files/${slug}/output.pdf`));
    texts.set(station.detail, `files/${slug}/output.pdf`);
  }
  const cold = await run({ lines, topics, files });
  parity(cold);
  assert.equal(cold.counts.lookups, 4000);
  assert.ok(cold.counts.results >= 4000);
  const more = { lines:[task("extra"), ...lines], topics:[...topics, topic("extra")], files:[...files, file("lines/extra.md")] };
  const added = await run({ ...more, changes:{ paths:["lines/extra.md"], slugs:["extra"], previousFiles:files } });
  parity(added);
  assert.equal(added.shelf, cold.shelf);
  assert.equal(newRows(cold.classifiedFiles, added.classifiedFiles), 1);
  assert.equal(added.counts.lookups, 1);
  assert.equal(added.counts.results, 0);
  assert.ok(added.counts.yields < 10);
  const path = "files/task-925/new.pdf";
  const withAttachment = { ...more, files:[...more.files.slice(0, 413), file(path), ...more.files.slice(413)] };
  const attachment = await run(withAttachment);
  parity(attachment);
  assert.equal(newRows(added.classifiedFiles, attachment.classifiedFiles), 1);
  assert.equal(attachment.counts.lookups, 0);
  assert.ok(attachment.counts.results <= 1);
  assert.equal(attachment.shelf.files.get(path).by, "bot");
  const next = withAttachment.lines.slice();
  next[10] = { ...next[10], running:true };
  const active = await run({ ...withAttachment, lines:next });
  parity(active);
  assert.equal(active.facets, attachment.facets);
  assert.equal(active.classifiedFiles, attachment.classifiedFiles);
  assert.ok(active.counts.results <= 2);
  assert.equal(active.counts.lookups, 0);
  t.diagnostic(JSON.stringify({ full:cold.counts, task:added.counts, attachment:attachment.counts, run:active.counts }));
});

test("late linked output, result retarget, competing claims, artifact titles and order match a full build", async () => {
  const { run, parity } = fixture();
  const a = "files/shared/a b.pdf", b = "files/shared/c.pdf";
  const url = "https://claude.ai/artifact/abcdef";
  const topics = [topic("x", [{ id:"w" }]), topic("y", [{ id:"w", body:`[Title](${url})` }])];
  const x = task("x", [work("x", ["../../files/shared/a%20b.pdf?download#p"], url)]);
  const y = task("y", [work("y", ["../../files/shared/a%20b.pdf"])]);
  const base = [file("lines/x.md"), file("lines/y.md"), file(b)], files = [...base, file(a)];
  const first = await run({ lines:[x, y], topics, files:base });
  const linked = await run({ lines:[x, y], topics, files, changes:{ previousFiles:[], paths:[], slugs:[] } });
  parity(linked);
  assert.equal(linked.shelf.files.get(a).line, "x");
  assert.equal(first.shelf.files.has(a), false);
  const reversed = await run({ lines:[y, x], topics, files });
  parity(reversed);
  assert.equal(reversed.shelf.files.get(a).line, "y");
  const z = task("x", [work("x", ["../../files/shared/c.pdf"], `[New](${url})`)]);
  const retarget = await run({ lines:[y, z], topics, files });
  parity(retarget);
  assert.equal(retarget.shelf.artifacts[0].title, "New");
  assert.equal(retarget.shelf.files.get(b).line, "x");
  parity(await run({ lines:[y, z], topics:topics.slice().reverse(), files:base }));
  assert.equal(linked.shelf.files.get(a).line, "x");
});

test("same-size Markdown replacements, folder references, archive, membership and recovery", async () => {
  const { run, parity, texts, deleted } = fixture();
  const a = "files/lost/one.md", b = "files/lost/sub/two.md", md = "works/old/work-1.md";
  let files = [file(a), file(b), file(md), file("MEMORY.md")];
  const lines = [task("old")], topics = [topic("old")];
  texts.set(md, a);
  const first = await run({ files, lines, topics });
  parity(first);
  texts.set(md, "files/lost/");
  files = [files[0], files[1], file(md, "2"), files[3]];
  const second = await run({ files, lines, topics });
  parity(second);
  assert.equal(second.counts.reads, 1);
  assert.equal(second.shelf.files.get(b).usage, "active");
  const archived = await run({ files, lines:[], landed:[{ ...lines[0], archived:true }], topics });
  parity(archived);
  assert.equal(archived.shelf.files.get(b).usage, "archived");
  deleted.old = { projectId:project.id, phase:"completed", slug:"old" };
  const gone = await run({ files, lines:[], topics:[] });
  parity(gone);
  assert.equal(gone.shelf.files.get(a).usage, "deleted");
  delete deleted.old;
  const restored = await run({ files, lines, topics });
  parity(restored);
  texts.set("MEMORY.md", b);
  files = [file("MEMORY.md","2"), files[0], files[1]];
  const wide = await run({ files, lines:[], topics:[] });
  parity(wide);
  assert.equal(wide.shelf.files.get(a).usage, "unlinked");
  assert.equal(wide.shelf.files.get(b).usage, "active");
  assert.equal(first.shelf.files.get(b).usage, "unlinked");
});

test("groups, same-size attachment generation, Canvas linking and incomplete projections", async () => {
  const { run, parity, shelves } = fixture();
  const pic = "files/t/image.png", source = "files/t/image.penecho.json";
  const l = { ...task("t"), pictures:[{ path:pic, title:"Drawing" }] };
  const topics = [topic("t")], lines = [l];
  LINKED.set(l, [file(pic)]);
  REVIEW_DEADLINE.set(l, 123);
  let files = [file(pic), file("files/t/image.webp"), file("files/t/web/a.txt"), file("files/t/deck.slide-02.html")];
  const cold = await run({ lines, files, topics });
  const same = await run({ lines, files:[file(pic, "2"), ...files.slice(1)], topics });
  parity(same);
  assert.notEqual(same.memo.filesSig, cold.memo.filesSig);
  assert.equal(newRows(cold.classifiedFiles, same.classifiedFiles), 1);
  files = [...files, file("files/t/deck.slide-01.html"), file("files/t/web/index.html")];
  parity(await run({ lines, files, topics }));
  files = [...files, file(source)];
  const canvas = await run({ lines, files, topics });
  parity(canvas);
  assert.equal(canvas.everyLine[0].pictures[0].source, source);
  assert.equal(l.pictures[0].source, undefined);
  assert.equal(LINKED.get(canvas.everyLine[0]), LINKED.get(l));
  assert.equal(REVIEW_DEADLINE.get(canvas.everyLine[0]), 123);
  const saved = shelves.get(project.id);
  for (const options of [{ pending:true }, { startup:{} }, { scan:{ files, topics:[], notes:[], incomplete:true } }]) {
    await run({ files, topics, lines, ...options });
    assert.equal(shelves.get(project.id), saved);
  }
  parity(await run({ lines, topics, files:files.slice(1, -1), fresh:true }));
});

test("complete SQLite publications write only changed cards and repair ties or a foreign write", async t => {
  const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
  const { DatabaseSync } = require("node:sqlite");
  const { createShelfIndex } = require("../../modules/projects/shelf-index.js");
  const { buildBaseShelf } = require("../../modules/projects/shelf-view.js");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "file-table-"));
  const index = createShelfIndex({ directory });
  index.getMeta(project.id);
  const observer = new DatabaseSync(path.join(directory, "shelf-index.sqlite"));
  t.after(() => {
    index.close();
    observer.close();
    fs.rmSync(directory, { recursive:true, force:true });
  });
  observer.exec(`CREATE TABLE writes(action TEXT);
    CREATE TRIGGER creates AFTER INSERT ON shelf_items BEGIN INSERT INTO writes VALUES ('insert'); END;
    CREATE TRIGGER edits AFTER UPDATE ON shelf_items BEGIN INSERT INTO writes VALUES ('update'); END;
    CREATE TRIGGER drops AFTER DELETE ON shelf_items BEGIN INSERT INTO writes VALUES ('delete'); END;`);
  const count = observer.prepare("SELECT count(*) n FROM writes");
  const { run } = fixture();
  const topics = [topic("t")], lines = [task("t")];
  const files = Array.from({ length:2000 }, (_, i) => file("files/t/" + i + ".pdf"));
  const snapshots = []; // Hold the same live state as the service while testing weak caches.
  const publish = async (files, rows = lines) => {
    const projection = await run({ files, lines:rows, topics });
    const state = { files:projection.classifiedFiles, lines:rows, pictures:projection.pictures, artifacts:projection.shelf.artifacts };
    const base = buildBaseShelf(state);
    snapshots.push({ projection, state, base });
    const n = count.get().n;
    index.replaceProject(project.id, { items:base.items, meta:{ complete:1, stateRev:String(snapshots.length) } });
    const writes = count.get().n - n;
    const query = { stack:false, keysOnly:true };
    assert.deepEqual(index.queryShelf(project.id, query).keys, base.items.map(it => it.key));
    assert.equal(index.getMeta(project.id).stateRev, String(snapshots.length));
    return writes;
  };
  const initial = await publish(files);
  const unchanged = await publish(files, [{ ...lines[0], running:true }]);
  const modified = files.slice();
  modified[888] = { ...files[888], gen:"2", size:41 };
  const replacement = await publish(modified);
  const appended = [...modified, file("files/t/later.pdf")];
  const addition = await publish(appended);
  assert.deepEqual([initial, unchanged, replacement, addition], [2000, 0, 1, 1]);
  t.diagnostic(JSON.stringify({ initial, unchanged, replacement, addition }));
  assert.equal(index.queryShelf(project.id, { offset:888, limit:1, stack:false }).items[0].size, 41);
  const tied = [appended.at(-1), ...modified];
  await publish(tied);
  observer.prepare("DELETE FROM shelf_items WHERE project_id=? AND path=?").run(project.id, tied[13].path);
  assert.ok(await publish(tied) >= 2000);
  index.patchItems(project.id, { removePaths:[tied[12].path], metaPatch:{ complete:0 } });
  await publish(tied);
  index.close();
  await publish(tied);
  const renamed = [{ ...lines[0], title:"Changed" }];
  await publish(tied, renamed);
  assert.equal(index.queryShelf(project.id, { q:"Changed" }).shownTotal, tied.length);
});

test("interruption never installs a partial table, and a divergent reader can recover", async () => {
  const { run, shelves, parity } = fixture();
  const files = [file("files/t/report.pdf")], topics = [topic("t")], lines = [task("t")];
  const cold = await run({ files, topics, lines });
  const claimed = [task("t", [work("t", ["../../files/t/report.pdf"])])];
  await assert.rejects(run({ files, topics, lines:claimed, maybeYield:async () => { throw Error("cancelled"); } }), /cancelled/);
  assert.equal(shelves.get(project.id), cold.memo);
  const repaired = await run({ files, topics, lines });
  parity(repaired);
  const [one, two] = await Promise.all([
    run({ files, topics, lines:claimed }),
    run({ files, topics, lines:[{ ...lines[0], archived:true }] }),
  ]);
  assert.equal(one.shelf.files.get(files[0].path).step, "w");
  assert.equal(two.shelf.files.get(files[0].path).usage, "archived");
  parity(await run({ files, topics, lines:claimed }));
  assert.equal(cold.shelf.files.get(files[0].path).step, "");
});

test("loose Canvas, Task adoption, group splits, note ownership and full relists converge", async () => {
  const { run, parity, texts, inputs } = fixture();
  let canvasReads = 0;
  inputs.canvasMeta = () => { canvasReads++; return {}; };
  const notes = [{ path:"lines/guide.md" }];
  const guide = file(notes[0].path), page = file("files/web/index.html"), asset = file("files/web/a.png");
  const canvas = file("files/design/canvas.penecho.json"), preview = file("files/design/canvas.png");
  texts.set(guide.path, asset.path);
  const files = [guide, page, asset, canvas, preview, file("files/misc/doc.txt")];
  const cold = await run({ files, lines:[], topics:[], notes });
  parity(cold);
  assert.equal(cold.pictures[0].loose, true);
  const added = await run({ files:[...files, file("files/misc/new.csv")], lines:[], topics:[], notes });
  parity(added);
  assert.equal(canvasReads, 1);
  assert.equal(added.pictures, cold.pictures);
  const lines = [task("design"), task("web")], topics = [topic("design"), topic("web")];
  const adopted = await run({ files, lines, topics, notes });
  parity(adopted);
  assert.equal(adopted.pictures[0].topic, "design");
  assert.equal(adopted.shelf.files.get(asset.path).kind, "picture");
  assert.equal(cold.shelf.files.has(asset.path), false);
  const retracted = await run({ files, lines:[], topics:[], notes:[] });
  parity(retracted);
  assert.equal(retracted.shelf.files.get(page.path).usage, "unlinked");
  const split = await run({ files:files.filter(f => f !== page), lines:[], topics:[], notes });
  parity(split);
  assert.equal(split.shelf.files.get(asset.path).usage, "active");
  const walk = Array.from({ length:150 }, (_, i) => file("files/shared/" + i + ".pdf"));
  const repaired = await run({ files:walk, lines, topics, changes:{ previousFiles:files, paths:[], slugs:[] } });
  parity(repaired);
  const next = await run({ files:[...walk, file("files/shared/new.txt")], lines, topics });
  parity(next);
  assert.equal(newRows(repaired.classifiedFiles, next.classifiedFiles), 1);
});
