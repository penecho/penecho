require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const F = require("../../modules/projects/format.js");
const { makePicture, checkPicture, validBundle } = require("../../modules/projects/canvas-file.js");

const CLASS_DOCS = path.join(__dirname, "../../modules/projects/examples/class/docs");

function assertBalancedLatex(text, label) {
  // Strip fenced code blocks and inline code first.
  const cleaned = String(text).replace(/```[\s\S]*?```/g, "").replace(/`[^`]*`/g, "");
  // Check display math $$...$$ count is even.
  const displayMatches = cleaned.match(/\$\$/g) || [];
  assert.equal(displayMatches.length % 2, 0, `${label}: unbalanced $$ display math delimiters`);
  const withoutDisplay = cleaned.replace(/\$\$[\s\S]*?\$\$/g, "");
  // Check inline math $...$ (excluding escaped \$).
  const inlineMatches = withoutDisplay.match(/(?<!\\)\$/g) || [];
  assert.equal(inlineMatches.length % 2, 0, `${label}: unbalanced $ inline math delimiters`);
  assert.ok(displayMatches.length + inlineMatches.length >= 4, `${label}: expected LaTeX formulas`);
}

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
}

test("legacy v2 Calculus class notes files and folders are removed", () => {
  const legacyPaths = [
    "lines/class-1-limits.md",
    "lines/class-2-derivatives.md",
    "works/class-1-limits",
    "works/class-2-derivatives",
    "files/class-1-limits",
    "files/class-2-derivatives",
  ];
  for (const rel of legacyPaths) {
    assert.equal(fs.existsSync(path.join(CLASS_DOCS, rel)), false, `legacy path still exists: ${rel}`);
  }
});

test("Task 1 (MATH 201) parses cleanly with study@1.0.0 workflow, flashcards make choice, and balanced LaTeX", () => {
  const linePath = path.join(CLASS_DOCS, "lines/math-201-multivariable-calculus.md");
  assert.equal(fs.existsSync(linePath), true, "missing math-201-multivariable-calculus.md");
  const md = fs.readFileSync(linePath, "utf8");
  const doc = F.parseLine(md);

  assert.equal(doc.isLine, true);
  assert.equal(doc.front.id, "{{id 1}}");
  assert.equal(doc.front.status, "done");
  assert.equal(doc.front.workflow, "study@1.0.0");
  assert.equal(doc.front["workflow run"], "1");
  assert.equal(doc.front["workflow state"], "done");
  assert.equal(doc.front.who, "@claude");

  const canvasSteps = doc.steps.filter(s => s.kind === "canvas");
  assert.equal(canvasSteps.length, 1);
  assert.match(canvasSteps[0].body, /\.\.\/files\/math-201-multivariable-calculus\/math-201-lecture\.png/);

  assert.equal(doc.asks.length, 2);
  const [ask1, ask2] = doc.asks;
  assert.equal(ask1.canvas?.path, "files/math-201-multivariable-calculus/math-201-lecture.penecho.json");
  assert.equal(ask1.make?.kind, "card");
  assert.equal(ask1.make?.sub, "flashcards");

  assert.equal(ask2.via, "Workflow");
  assert.deepEqual(ask2.workflow, { run: 1, step: "review" });

  const works = doc.steps.filter(s => s.kind === "work");
  assert.equal(works.length, 2);
  assert.equal(works[0].who, "dsh");
  assert.equal(works[0].took, "5 min");
  assert.match(works[0].body, /\\nabla f/);
  assert.match(works[0].body, /D_\{\\mathbf\{u\}\}f/);
  assert.match(works[0].body, /4 - x\^2 - 2y\^2/);
  assert.match(works[0].body, /\.\.\/files\/math-201-multivariable-calculus\/multivariable-notes\.md/);
  assert.match(works[0].body, /\.\.\/files\/math-201-multivariable-calculus\/math-201-flashcards\.png/);

  assert.equal(works[1].who, "claude");
  assert.equal(works[1].took, "3 min");
  assert.match(works[1].body, /\\\|\\mathbf\{u\}\\\|\s*=\s*1/);

  assertBalancedLatex(md, "math-201-multivariable-calculus.md");

  const w1 = F.splitFront(fs.readFileSync(path.join(CLASS_DOCS, "works/math-201-multivariable-calculus/work-1.md"), "utf8"));
  assert.equal(w1.front.who, "@dsh");
  assert.equal(w1.front.took, "5 min");
  assert.equal(w1.front["workflow step"], "teach");
  assert.equal(w1.front.reviewed, "{{when -4 11:45}}");

  const w2 = F.splitFront(fs.readFileSync(path.join(CLASS_DOCS, "works/math-201-multivariable-calculus/work-2.md"), "utf8"));
  assert.equal(w2.front.who, "@claude");
  assert.equal(w2.front.took, "3 min");
  assert.equal(w2.front.review, "P0=0 P1=0 P2=1 P3=0");
  assert.equal(w2.front.reviewed, undefined, "Work 2 must remain unreviewed so Task 1 stays visible on Home");
  assert.match(w2.body, /learner-test/i);
  assert.match(w2.body, /Challenger/);

  const notes = fs.readFileSync(path.join(CLASS_DOCS, "files/math-201-multivariable-calculus/multivariable-notes.md"), "utf8");
  assertBalancedLatex(notes, "multivariable-notes.md");
  assert.match(notes, /4 - x\^2 - 2y\^2/);
  assert.match(notes, /\\\|\\mathbf\{u\}\\\|\s*=\s*1/);
});

test("math-201-flashcards.note.json has 6 valid cards and builds cleanly via makePicture into a temp dir", async () => {
  const notePath = path.join(CLASS_DOCS, "files/math-201-multivariable-calculus/math-201-flashcards.note.json");
  assert.equal(fs.existsSync(notePath), true, "missing math-201-flashcards.note.json");
  const text = fs.readFileSync(notePath, "utf8");
  const parsed = JSON.parse(text);

  assert.ok(Array.isArray(parsed.cards), "note.json must have a cards array");
  assert.equal(parsed.cards.length, 6, "expected 6 flashcards");
  for (const [idx, card] of parsed.cards.entries()) {
    assert.equal(card.style, "card", `card ${idx + 1} must have style "card"`);
    assert.ok(Array.isArray(card.blocks) && card.blocks.length >= 1, `card ${idx + 1} must have blocks`);
    const types = new Set(card.blocks.map(b => b.type));
    assert.ok(types.has("qa") || types.has("formula"), `card ${idx + 1} must include qa or formula block`);
  }
  assert.ok(parsed.cards.every(c => c.blocks.some(b => b.type === "qa")), "every flashcard should include a qa block");

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-class-note-"));
  try {
    const made = await makePicture({
      source: "files/math-201-multivariable-calculus/math-201-flashcards.note.json",
      text,
      existing: null,
      name: "math-201-flashcards.note.json",
      renderPage: async () => null,
    });
    assert.equal(validBundle(made.bundle), true, "makePicture must return a valid Canvas bundle");
    const widgets = made.bundle.assets.filter(a => a.kind === "widget");
    assert.equal(widgets.length, 6, "expected 6 card widgets in generated bundle");
    assert.ok(Buffer.isBuffer(made.png) && made.png.length > 0, "expected fallback PNG buffer");

    const outJson = path.join(tmpDir, "math-201-flashcards.penecho.json");
    const outPng = path.join(tmpDir, "math-201-flashcards.png");
    fs.writeFileSync(outJson, JSON.stringify(made.bundle));
    fs.writeFileSync(outPng, made.png);
    assert.ok(fs.statSync(outJson).size > 0);
    assert.ok(fs.statSync(outPng).size > 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Task 2 (PHYS 102) parses cleanly with cross-task reference, damped oscillator equations, and regime table", () => {
  const linePath = path.join(CLASS_DOCS, "lines/phys-102-damped-oscillations.md");
  assert.equal(fs.existsSync(linePath), true, "missing phys-102-damped-oscillations.md");
  const md = fs.readFileSync(linePath, "utf8");
  const doc = F.parseLine(md);

  assert.equal(doc.isLine, true);
  assert.equal(doc.front.id, "{{id 2}}");
  assert.equal(doc.front.status, "done");
  assert.equal(doc.front.who, "@antigravity");

  const canvasSteps = doc.steps.filter(s => s.kind === "canvas");
  assert.equal(canvasSteps.length, 1);
  assert.match(canvasSteps[0].body, /\.\.\/files\/phys-102-damped-oscillations\/phys-102-lecture\.png/);

  assert.equal(doc.asks.length, 2);
  const [ask1] = doc.asks;
  assert.equal(ask1.canvas?.path, "files/phys-102-damped-oscillations/phys-102-lecture.penecho.json");
  assert.ok(
    ask1.refers.some(r => r.href === "../works/math-201-multivariable-calculus/work-1.md"),
    "Ask 1 must refer to MATH 201 Work 1"
  );

  const works = doc.steps.filter(s => s.kind === "work");
  assert.equal(works.length, 2);
  assert.equal(works[0].who, "dsh");
  assert.equal(works[0].took, "4 min");
  assert.match(works[0].body, /m\\ddot\{x\}/);
  assert.match(works[0].body, /\\omega_0/);
  assert.match(works[0].body, /\\zeta\s*<\s*1/);
  assert.match(works[0].body, /\\zeta\s*=\s*1/);
  assert.match(works[0].body, /\\zeta\s*>\s*1/);
  assert.match(works[0].body, /\.\.\/files\/phys-102-damped-oscillations\/oscillations-notes\.md/);

  assert.equal(works[1].who, "antigravity");
  assert.equal(works[1].took, "7 min");
  assert.match(works[1].body, /\.\.\/files\/phys-102-damped-oscillations\/midterm-practice\.png/);

  assertBalancedLatex(md, "phys-102-damped-oscillations.md");

  const w1 = F.splitFront(fs.readFileSync(path.join(CLASS_DOCS, "works/phys-102-damped-oscillations/work-1.md"), "utf8"));
  assert.equal(w1.front.who, "@dsh");
  assert.equal(w1.front.took, "4 min");
  assert.equal(w1.front.reviewed, "{{when -1 15:30}}");

  const w2 = F.splitFront(fs.readFileSync(path.join(CLASS_DOCS, "works/phys-102-damped-oscillations/work-2.md"), "utf8"));
  assert.equal(w2.front.who, "@antigravity");
  assert.equal(w2.front.took, "7 min");
  assert.equal(w2.front.reviewed, undefined, "Work 2 must remain unreviewed so Task 2 stays visible on Home");

  const notes = fs.readFileSync(path.join(CLASS_DOCS, "files/phys-102-damped-oscillations/oscillations-notes.md"), "utf8");
  assertBalancedLatex(notes, "oscillations-notes.md");
  assert.match(notes, /m\\ddot\{x\}/);
  assert.match(notes, /Q\s*=\s*\\frac\{\\omega_0\}\{2\\gamma\}/);
});

test("midterm-practice.explorer.html has 6 problems (3 MATH 201, 3 PHYS 102), filters, toggles, progress counter, px sizing, and zero external URLs", () => {
  const htmlPath = path.join(CLASS_DOCS, "files/phys-102-damped-oscillations/midterm-practice.explorer.html");
  assert.equal(fs.existsSync(htmlPath), true, "missing midterm-practice.explorer.html");
  const html = fs.readFileSync(htmlPath, "utf8");

  // Passes PenEcho's picture check
  checkPicture("files/phys-102-damped-oscillations/midterm-practice.explorer.html", html);

  // Zero external URLs
  assert.equal(/https?:\/\//i.test(html), false, "midterm-practice.explorer.html must contain zero external http(s):// URLs");

  // 6 problems: 3 MATH 201 + 3 PHYS 102
  const mathCards = html.match(/data-course="math-201"/g) || [];
  const physCards = html.match(/data-course="phys-102"/g) || [];
  assert.equal(mathCards.length, 3, "expected 3 MATH 201 problem cards");
  assert.equal(physCards.length, 3, "expected 3 PHYS 102 problem cards");

  // Filter pills
  assert.match(html, /All 6/);
  assert.match(html, /MATH 201/);
  assert.match(html, /PHYS 102/);

  // Hint + step-by-step derivation toggles & progress counter
  assert.match(html, /data-action="hint"/);
  assert.match(html, /data-action="solution"/);
  assert.match(html, /data-action="solved"/);
  assert.match(html, /id="progressCount"/);

  // Wrapper sizing in px (not rem/em)
  assert.match(html, /\.ex\s*\{[^}]*width:\s*1200px/s);
  assert.equal(/\bborder-left\s*:/i.test(html), false, "avoid decorative border-left accent bars");
  assert.equal(/text-decoration\s*:\s*underline/i.test(html), false, "avoid text-decoration: underline");
});

test("class template text sources never use 'Second opinion'", () => {
  const allFiles = walkFiles(CLASS_DOCS);
  for (const file of allFiles) {
    if (!/\.(md|html|json)$/i.test(file) || /\.penecho\.json$/i.test(file)) continue;
    const content = fs.readFileSync(file, "utf8");
    assert.equal(/second opinion/i.test(content), false, `Use Challenger instead of 'Second opinion' in ${path.relative(CLASS_DOCS, file)}`);
  }
});
