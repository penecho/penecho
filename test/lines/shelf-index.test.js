require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { DatabaseSync } = require("node:sqlite");
const { buildBaseShelf, shelfViewFromState, normalizeShelfQuery } = require("../../modules/projects/shelf-view.js");
const { shelfOf, shelfItemForFile, buildFileDirIndex } = require("../../modules/projects/project-files.js");
const { createShelfIndex, SHELF_INDEX_SCHEMA_VERSION } = require("../../modules/projects/shelf-index.js");

function setup(t, cloudOnly = false) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "shelf-"));
  const index = createShelfIndex({ directory, cloudOnly });
  t.after(() => { index.close(); fs.rmSync(directory, { recursive:true, force:true }); });
  return { directory, index, file:path.join(directory, "shelf-index.sqlite") };
}

test("lazy-open", t => {
  const { index, directory, file } = setup(t);
  assert.equal(SHELF_INDEX_SCHEMA_VERSION, 1);
  assert.equal(index.isOpen(), false);
  assert.deepEqual(fs.readdirSync(directory), []);
  assert.equal(index.queryShelf("p", {}), null);
  assert.ok(index.isOpen() && fs.existsSync(file));
  index.close();
  assert.equal(index.isOpen(), false);
  assert.equal(normalizeShelfQuery({ limit:999 }).limit, 500);
  for (const offset of [Infinity, NaN, -1]) assert.ok(Number.isSafeInteger(normalizeShelfQuery({ offset }).offset));
});

function fixture() {
  const files = [], pictures = [], artifacts = [];
  for (let i = 0; i < 2000; i++) {
    const kind = ["canvas","page","document","picture","artifact","file","picture","data"][i % 8];
    const name = (i % 7 ? "Example" : "Needle") + i;
    const item = { kind, path:"files/" + name, title:name, line:"l" + (i % 3), mtime:1700000000000 - Math.floor(i / 3) * 3600000,
      by:i % 3 ? "you" : "bot", size:i % 31, usage:i % 5 ? "active" : i % 2 ? "unused" : "unlinked" };
    if (kind === "artifact") { artifacts.push({ ...item, path:"https://claude.ai/artifact/" + name }); continue; }
    if (kind === "canvas") {
      pictures.push({ source:item.path, title:name, path:item.path + ".png", hasPicture:true, group:"Charts", mtime:item.mtime });
      files.push({ path:item.path + ".png", mtime:item.mtime + 4 });
    }
    files.push(item);
  }
  return { files, pictures, artifacts, rev:"r", lines:[{ id:"l1", title:"First" }], project:{ myCanvases:true, favoriteFiles:["files/Needle0"] } };
}

for (const cloudOnly of [false, true]) {
  test(cloudOnly ? "cloudOnly-fallback parity" : "parity", t => {
    const { index, directory } = setup(t, cloudOnly);
    const state = fixture(), base = buildBaseShelf(state);
    assert.equal(base.items.length, 2000);
    index.replaceProject("p", { meta:{ stateRev:"r", canvasGroups:base.canvasGroups, ...state.project }, items:base.items, artifacts:state.artifacts });
    const options = { shelfRev:"s", warming:true };
    function compare(query) {
      const expected = shelfViewFromState(state, query, options);
      const actual = index.queryShelf("p", query, options);
      assert.ok(JSON.stringify(actual) === JSON.stringify(expected), JSON.stringify(query));
      return actual;
    }
    for (const kind of ["all","picture","page","canvas","doc"]) for (const filter of ["all","unused"])
      for (const by of ["date","size","name","kind"]) for (const stack of ["0","1"]) {
        const query = { kind, filter, by, stack, limit:120 };
        for (const offset of [0,120,Infinity]) compare({ ...query, offset });
        compare({ ...query, q:" NeEdle ", line:"l1" });
        compare({ ...query, keysOnly:"1" });
      }
    for (const query of [{ fav:true }, { group:"Charts" }, { who:"ai", size:10 }, { usage:"review" }, { by:"kind", openPlace:"page" }]) compare(query);
    assert.equal(compare({ by:"kind", stack:false }).sections[0].items.length, 60);
    assert.equal(compare({ offset:Infinity }).items.length, 0);
    assert.ok(compare({ keysOnly:true }).keys.length > 120);
    assert.ok(compare({ kind:"canvas" }).items[0].picMtime);
    assert.ok(compare({ filter:"unused" }).shownTotal < 2000);
    if (cloudOnly) assert.deepEqual(fs.readdirSync(directory), []);
  });

  test("incremental-patch " + (cloudOnly ? "cloudOnly" : "sqlite"), t => {
    const { index, directory } = setup(t, cloudOnly);
    const make = (key, size) => ({ key, path:key, title:key, size, mtime:size, kind:"page" });
    index.replaceProject("p", { items:[make("files/a",1),make("files/b",2),make("files/c",3)] });
    index.patchItems("p", { upsert:[make("files/a",5),make("files/x/y/new",4)], removePaths:["files/b"], metaPatch:{ shelfRev:"s" } });
    assert.deepEqual(index.queryShelf("p", {}).items, [make("files/a",5),make("files/x/y/new",4),make("files/c",3)]);
    assert.equal(index.getMeta("p").counts.page, 3);
    index.patchItems("p", { removePaths:["files/a"] });
    assert.equal(index.getMeta("p").totalCount, 2);
    assert.equal(index.getMeta("p").shelfRev, "s");
    if (cloudOnly) assert.deepEqual(fs.readdirSync(directory), []);
  });
}

test("persisted-refs-and-canvas-meta", t => {
  const { index, directory } = setup(t);
  const stat = { mtime:1.25, size:3 }, refs = { ...stat, paths:["files/a"] }, canvas = { ...stat, info:{ title:"Hi" } };
  index.saveFileRefs("p", [{ relPath:"a.md", ...refs }]);
  index.saveCanvasMetas("p", [{ relPath:"c.penecho.json", ...canvas }]);
  index.close();
  const next = createShelfIndex({ directory });
  t.after(() => next.close());
  assert.deepEqual(next.loadFileRefs("p"), new Map([["a.md", refs]]));
  assert.deepEqual(next.loadCanvasMetas("p"), new Map([["c.penecho.json", canvas]]));
  next.saveFileRefs("p", [], ["a.md"]);
  assert.equal(next.loadFileRefs("p").size, 0);
  next.deleteProject("p");
  assert.equal(next.loadCanvasMetas("p").size, 0);
});

test("corrupt-recovery and schema mismatch", t => {
  const { index, file } = setup(t);
  for (const garbage of ["garbage", "", null]) {
    index.replaceProject("p", { items:[] });
    index.close();
    if (garbage === null) {
      const db = new DatabaseSync(file);
      db.exec("PRAGMA user_version=99");
      db.close();
    } else fs.writeFileSync(file, garbage);
    assert.equal(index.getMeta("p"), null);
    assert.ok(index.isOpen());
    const db = new DatabaseSync(file);
    assert.equal(db.prepare("PRAGMA user_version").get().user_version, 1);
    db.close();
  }
});

test("bad JSON is skipped and invalidates completeness", t => {
  const { index, file } = setup(t);
  index.replaceProject("p", { meta:{ complete:1 }, items:[{ key:"files/a", path:"files/a", kind:"file" }] });
  index.saveFileRefs("p", [{ relPath:"a.md", mtime:1, size:1, paths:[] }]);
  const db = new DatabaseSync(file);
  db.exec("UPDATE shelf_items SET payload_json='bad'; UPDATE shelf_file_refs SET paths_json='bad'");
  db.close();
  assert.deepEqual(index.queryShelf("p", {}).items, []);
  assert.equal(index.getMeta("p").complete, 0);
  index.patchItems("p", { metaPatch:{ complete:1 } });
  assert.equal(index.loadFileRefs("p").size, 0);
  assert.equal(index.getMeta("p").complete, 0);
});

test("referencesPending and incremental classification", () => {
  const files = ["files/l/a.md","files/b.png","files/c.penecho.json","files/c.png"].map((path,i) => ({ path, size:i, mtime:i+1 }));
  const input = { files, lines:[{ slug:"l", id:"l" }], pictures:[{ source:files[2].path, path:files[3].path, hasPicture:true, title:"C" }] };
  const result = shelfOf(input, { referencesPending:true });
  assert.equal(result.files.get(files[1].path).usage, "pending");
  assert.equal(result.files.get(files[0].path).usage, "active");
  const state = { ...input, files:files.map(f => ({ ...f, ...result.files.get(f.path) })) };
  for (const item of buildBaseShelf(state).items) {
    const classified = shelfItemForFile(files.find(f => f.path === item.path), { ...input, referencesPending:true });
    assert.deepEqual(classified, { ...item, group:item.kind });
  }
});

test("dir-index resolves the same siblings as a disk scan", t => {
  const { directory } = setup(t);
  const files = ["files/l/a.penecho.json","files/l/a.diagram.json","files/l/a+1.note.json","files/l/sub/a.note.json","files/k/a.note.json"].map(path => ({ path }));
  for (const f of files) {
    const name = path.join(directory, f.path);
    fs.mkdirSync(path.dirname(name), { recursive:true });
    fs.writeFileSync(name, "");
  }
  const names = fs.readdirSync(path.join(directory,"files/l"), { withFileTypes:true }).filter(e => e.isFile()).map(e => e.name).sort();
  assert.deepEqual(buildFileDirIndex(files).get("files/l").map(f => path.basename(f.path)).sort(), names);
});

test("unusable directory falls back without modifying the existing file", t => {
  const { file } = setup(t);
  fs.writeFileSync(file, "preserve");
  const fallback = createShelfIndex({ directory:file });
  fallback.replaceProject("p", { items:[] });
  assert.equal(fallback.queryShelf("p", {}).total, 0);
  assert.equal(fs.readFileSync(file,"utf8"), "preserve");
  fallback.close();
});

test("failed writes roll back and project deletion stays scoped", t => {
  const { index } = setup(t);
  const good = { key:"files/good", path:"files/good", kind:"page" };
  const bad = { ...good, key:"files/bad", value:1n };
  for (const id of ["a","b"]) index.replaceProject(id, { items:[good] });
  assert.throws(() => index.patchItems("a", { removePaths:[good.path], upsert:[bad] }));
  assert.throws(() => index.replaceProject("a", { items:[bad] }));
  index.close();
  assert.deepEqual(index.queryShelf("a", {}).items, [good]);
  index.deleteProject("a");
  assert.equal(index.getMeta("a"), null);
  assert.deepEqual(index.queryShelf("b", {}).items, [good]);
});

for (const cloudOnly of [false, true]) {
  test("explicit usage takes precedence over unused for pages and keys " + (cloudOnly ? "memory" : "sqlite"), t => {
    const { index } = setup(t, cloudOnly);
    const state = { files:["archived","deleted","unlinked","unused","active"].map((usage, i) =>
      ({ path:"files/" + usage, kind:"document", usage, mtime:10 - i })) };
    index.replaceProject("p", { items:buildBaseShelf(state).items });
    for (const [usage, expected] of [
      ["review", ["archived","deleted","unlinked"]],
      ["active", ["active"]],
      ["deleted", ["deleted"]],
      [undefined, ["unlinked","unused"]],
      ["invalid", ["unlinked","unused"]],
    ]) {
      const query = { filter:"unused", usage, limit:2 };
      for (const offset of [0, 2]) {
        const page = { ...query, offset };
        const result = index.queryShelf("p", page);
        assert.deepEqual(result.items.map(it => it.usage), expected.slice(offset, offset + 2));
        assert.equal(result.shownTotal, expected.length);
        assert.equal(JSON.stringify(result), JSON.stringify(shelfViewFromState(state, page)));
      }
      const keys = { ...query, keysOnly:"1", offset:2 };
      const result = index.queryShelf("p", keys);
      assert.deepEqual(result.keys, expected.map(name => "files/" + name));
      assert.deepEqual(result, shelfViewFromState(state, keys));
    }
  });
}
