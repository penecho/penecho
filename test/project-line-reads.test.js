"use strict";
require('./helpers/safety.js');
// What has been read (PE-1494): one record per docs folder that every window and server on this computer shares (line-reads.js),
// and an Orchestrator review that does not make a read Line unread again (service.js lineFrom).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Service } = require('../src/server/project-lines/service.js');
const { createLineReads, UNREAD, FILE } = require('../src/server/project-lines/line-reads.js');
const F = require('../src/server/project-lines/format.js');
const agents = { available:() => [], desktop:() => null, terminal:(_, id) => `codex resume ${id}` };

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'line-reads-'));
  const directory = path.join(root, 'state'); fs.mkdirSync(directory);
  const service = new Service({ directory, agents, autoWatch:false });
  const project = service.store.create({ name:'Reads', docsPath:path.join(root, 'Docs') });
  project.follow = false; service.store.save();
  service.writeDoc(project, 'one', F.initialLine({ title:'one', status:'ready', steps:[F.askStep({ words:'Please help' }), { ...F.workStep({ who:'codex' }), done:true, out:'A finished result' }] }));
  service.sync(project);
  const line = slug => { const s = service.stateOf(project); return [...s.lines, ...s.landed, ...s.backlog].find(l => l.id === slug); };
  t.after(() => { service.close(); fs.rmSync(root, { recursive:true, force:true }); });
  return { root, directory, service, project, line };
}
const review = (s, p, done, summary = '') => {
  s.store.writeText(p, 'works/one/work-1--review.md', `---\nstep: Orchestrator review\nkind: orch-review\nreview of: work-1\nstate: ${done ? 'done' : 'reviewing'}\n---\n\n# Review\n\n## Result\n\n${summary || 'Reviewing'}\n`);
  s.writeDoc(p, 'one', F.upsertOrchReviewStep(s.readDoc(p, 'one'), { workId:'work-1', who:'claude', done, took:done ? '1 min' : '', summary, slug:'one' }));
};

test('an Orchestrator review starting, finishing or going away leaves the Line read; a new Ask does not', t => {
  const { service:s, project:p, line } = setup(t);
  const read = line('one').readRevision, updated = line('one').updatedAt;
  review(s, p, false);
  assert.match(s.readDoc(p, 'one'), /## \[ \] Orchestrator review/);
  assert.equal(line('one').readRevision, read, 'a review running is not news on the Line');
  review(s, p, true, 'Ready · 4.8/5 — Did what was asked.');
  assert.match(s.readDoc(p, 'one'), /## \[x\] Orchestrator review · @claude/);
  assert.equal(line('one').readRevision, read, 'a review finished is not news on the Line');
  assert.equal(line('one').updatedAt, updated);
  assert.equal(line('one').readAlso, undefined);
  s.writeDoc(p, 'one', F.removeOrchReviewStep(s.readDoc(p, 'one'), 'work-1'));
  assert.equal(line('one').readRevision, read);
  s.writeDoc(p, 'one', `${s.readDoc(p, 'one').trimEnd()}\n\n## Ask · 2026-12-02 03:00\n\nOne more thing\n`);
  assert.notEqual(line('one').readRevision, read, 'an Ask is news');
});

test('a Line read at the version that counted its review stays read until it next changes', t => {
  let { service:s, project:p, directory } = setup(t);
  const line = slug => { const st = s.stateOf(p); return [...st.lines, ...st.landed, ...st.backlog].find(l => l.id === slug); };
  review(s, p, true, 'Ready · 5/5 — Done.');
  const now = line('one'), key = s.key(p, 'one');
  // The version this Line had while reviews counted: its whole file and every Work's result, its review's among them.
  const md = s.readDoc(p, 'one'), doc = F.parseLine(md);
  const content = F.splitFront(md).body.replace(/<!-- status: PenEcho keeps this current -->[\s\S]*?<!-- \/status -->/g, '').replace(/^(## \[[ xX]\] .+?) · (?:\d+ min|\d{4}-\d\d-\d\d[^\n]*)$/gm, '$1').trim();
  const texts = now.stations.filter(st => st.detail).map(st => s.detailOf(p, st.detail).result.text);
  const old = F.hashText(JSON.stringify([content, doc.status, doc.front.why || '', texts, []]));
  assert.notEqual(old, now.readRevision);
  // PenEcho starts again over the record an older PenEcho left.
  const restart = revision => {
    s.close();
    fs.writeFileSync(s.updatesFile, JSON.stringify({ ...s.updates, [key]:{ revision, updatedAt:123 } }));
    s = new Service({ directory, agents, autoWatch:false });
    t.after(() => s.close());
    return line('one');
  };
  const migrated = restart(old);
  assert.equal(migrated.readRevision, now.readRevision);
  assert.equal(migrated.readAlso, old, 'a mark of the old version still reads it');
  assert.equal(migrated.updatedAt, 123, 'the Line did not move in Recent');
  assert.deepEqual(s.readVersionsOf(p, 'one'), [now.readRevision, old]);
  assert.equal(JSON.parse(fs.readFileSync(s.updatesFile, 'utf8'))[key].readAlso, old, 'kept across a restart');
  // Some other version was never this Line's: nothing reads it.
  assert.equal(restart('someone-else').readAlso, undefined);
  // Once the Line really changes, only its new version reads it.
  assert.equal(restart(old).readAlso, old);
  s.writeDoc(p, 'one', `${s.readDoc(p, 'one').trimEnd()}\n\n## Ask · 2026-12-02 03:00\n\nOne more thing\n`);
  assert.equal(line('one').readAlso, undefined);
});

test('read marks are one file per docs folder that two servers share, and a late or stale mark never undoes a read', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'line-reads-file-'));
  t.after(() => fs.rmSync(root, { recursive:true, force:true }));
  const project = { id:'p1', docsPath:root }, other = { id:'p2-on-the-other-server', docsPath:root };
  const a = createLineReads(), b = createLineReads();
  assert.deepEqual(a.read(project), { stamp:'', marks:{}, kept:false });
  const versions = { one:['r2', 'r1-old'], two:['t1'] };
  const current = slug => versions[slug] || [];
  // A window's own marks fill the folder once.
  let kept = a.write(project, { seed:{ one:'r1-old', two:'t0', three:UNREAD } }, current);
  assert.deepEqual(kept.marks, { one:'r1-old', two:'t0', three:UNREAD });
  assert.ok(fs.existsSync(path.join(root, FILE)));
  // The other server, under its own project id, reads the same marks.
  assert.deepEqual(b.read(other).marks, kept.marks);
  // Another window's seed makes a Line read where this one had an old version, and fills nothing it already has.
  kept = b.write(other, { seed:{ two:'t1', three:'x' } }, current);
  assert.equal(kept.marks.two, 't1');
  assert.equal(kept.marks.three, UNREAD);
  // An old version seeded late does not undo a current read.
  kept = a.write(project, { seed:{ two:'t0' } }, current);
  assert.equal(kept.marks.two, 't1');
  // A read of the current version from one window shows in the other at once.
  a.write(project, { set:{ one:'r2' } }, current);
  assert.equal(b.read(other).marks.one, 'r2');
  // A stale read sent late from a window still on the old version does not put the Line back to unread; Mark unread does.
  b.write(other, { set:{ one:'r0' } }, current);
  assert.equal(a.read(project).marks.one, 'r2');
  b.write(other, { set:{ one:UNREAD } }, current);
  assert.equal(a.read(project).marks.one, UNREAD);
  a.write(project, { set:{ one:null } }, current);
  assert.equal(b.read(other).marks.one, undefined);
  // Nothing outside the shape is kept.
  kept = a.write(project, { set:{ '../x':'r', ok:'bad mark!', fine:'r9' } }, current);
  assert.equal(kept.marks.fine, 'r9');
  assert.equal(Object.hasOwn(kept.marks, '../x'), false);
  assert.equal(Object.hasOwn(kept.marks, 'ok'), false);
  // The same stamp is answered from memory; a write by anyone gives a new one.
  const before = a.read(project).stamp;
  assert.equal(a.read(project).stamp, before);
  fs.writeFileSync(path.join(root, FILE), JSON.stringify({ v:1, lines:{ fine:'r10' } }));
  assert.deepEqual(a.read(project).marks, { fine:'r10' });
});
