"use strict";
/* PenEcho slide templates 3. Every template is one file in slide-decks/: its four colour palettes and its master (CSS).
   A slide names its template with data-penecho-template (and optionally data-penecho-palette); PenEcho inlines the
   master into the slide, so every slide of a deck shares one look, in the Canvas, in a picture and in PowerPoint.
   All masters speak the same words (.hd, .body, .panel, .tile, .pillar …), listed in VOCABULARY; where things stand and
   how they look is each deck's own. Nothing visible lives in pseudo-elements, which PowerPoint would lose. */

const { mix } = require("./slide-decks/ground.js");
const DECKS = Object.fromEntries([
  "healthcare", "investor", "market", "keynote-launch", "swiss-editorial", "executive-strategy", "annual-impact",
  "venture-pitch", "tech-architecture", "minimal-studio", "academic-research", "creative-lookbook", "workshop-playbook",
].map(name => [name, require(`./slide-decks/${name}.js`)]));

// Readable CSS to one short line per rule.
const lines = css => css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s*\n\s*/g, "").replace(/\s*([{};,])\s*/g, "$1").replace(/;}/g, "}").replace(/}/g, "}\n").trim();

const BASE = lines(`
html,body{margin:0;background:var(--bg,#fff)}
body{width:1280px;height:720px;overflow:hidden}
.slide{position:relative;width:1280px;height:720px;overflow:hidden;font-family:var(--sans,Arial,Helvetica,sans-serif);background:var(--bg,#fff);color:var(--ink,#111);box-sizing:border-box}
.slide *{box-sizing:border-box}
.slide h1,.slide h2,.slide h3,.slide h4,.slide p,.slide ul,.slide ol,.slide dl,.slide dd{margin:0}
.slide h1,.slide h2,.slide h3,.cover .sub{text-wrap:balance}
.slide img,.slide svg{display:block}
.hstack{display:flex;gap:24px;min-height:0}
.vstack{display:flex;flex-direction:column;gap:12px;min-height:0}
.fill{flex:1;min-width:0;min-height:0}
.chart{flex:1;min-height:160px;min-width:0}
.chart svg text.cat{font-weight:400}
table.d{border-collapse:collapse;font-size:13px;width:100%;color:var(--ink,#111)}
table.d th{font-weight:700;text-align:right;padding:6px 8px;border-bottom:1.5px solid var(--rule,var(--ink,#222));color:var(--ink,#111)}
table.d td{text-align:right;padding:6px 8px;border-bottom:1px solid var(--line,#E3E3E3);color:var(--ink,#222)}
table.d th:first-child,table.d td:first-child{text-align:left}
table.d tr.hi td{font-weight:700;color:var(--accent,#0B5DAA)}
`);

// Where the shared words stand when a deck says nothing else: structure only, no boxes and no colour.
const VOCABULARY = lines(`
.kicker,.eyebrow{display:block;font-size:14px;line-height:1.3;color:var(--muted)}
.mono{font-family:var(--mono,Menlo,Consolas,monospace);font-size:13px}
.hd{position:absolute;left:64px;right:64px;top:44px}
.hd .kicker,.hd .eyebrow{margin-bottom:8px}
.hd h1{font-family:var(--display,var(--sans));font-size:34px;line-height:1.14;font-weight:700;color:var(--ink)}
.hd p{margin-top:8px;font-size:17px;line-height:1.4;color:var(--muted)}
.body{position:absolute;left:64px;right:64px;top:150px;height:490px;display:flex;gap:36px;min-height:0}
.ft{position:absolute;left:64px;right:64px;top:672px;display:flex;align-items:baseline;gap:20px;font-size:12px;line-height:1.4;color:var(--faint)}
.ft .org{margin-left:auto}
.ft b,.ft .pg{font-weight:700;color:var(--ink)}
.body.two-charts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
.body.two-charts.wide-left{grid-template-columns:minmax(0,1.5fr) minmax(0,1fr)}
.body.chart-full,.body.narrative{flex-direction:column}
.body.narrative{justify-content:space-between}
.body.bento{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));grid-auto-rows:minmax(0,1fr)}
.body.grid,.body.snapshot,.body.roadmap{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));grid-auto-rows:minmax(0,1fr)}
.body.grid.cols-2,.body.matrix{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));grid-auto-rows:minmax(0,1fr)}
.body.grid.cols-4,.body.roadmap.cols-4{grid-template-columns:repeat(4,minmax(0,1fr))}
.panel,.main{flex:1;display:flex;flex-direction:column;min-width:0;min-height:0}
.main{flex:1.6}
.side{flex:1;display:flex;flex-direction:column;justify-content:space-between;gap:18px;min-width:0;min-height:0}
.panel h2,.main h2,.side h3,.pillar h3,.card h3,.phase h3,.card strong,.tile strong{display:block;font-size:19px;line-height:1.25;font-weight:700;color:var(--ink)}
.panel p,.main p{margin:3px 0 12px;font-size:14px;line-height:1.4;color:var(--muted)}
.tile{display:flex;flex-direction:column;justify-content:flex-end;min-width:0;min-height:0}
.bento > .tile{grid-column:span 4}
.tile.w3{grid-column:span 3}.tile.w5{grid-column:span 5}.tile.w6{grid-column:span 6}.tile.w7{grid-column:span 7}.tile.w8{grid-column:span 8}.tile.w12{grid-column:span 12}
.card,.pillar,.phase,.spec,.pill,.call,.manifesto,.quote{min-width:0;min-height:0}
.phase{display:flex;flex-direction:column}
.fig,.tile b,.spec b,.pill b,.card b,.facts b,.specs b{display:block;font-family:var(--display,var(--sans));font-size:44px;line-height:1.02;font-weight:700;letter-spacing:-0.03em;color:var(--ink)}
.fig small,.tile b small,.spec b small,.card b small{font-size:0.46em;letter-spacing:-0.01em;margin-left:3px}
.tile p,.tile span,.spec span,.pill span,.card p,.card span,.pillar p,.facts span,.specs span,.call li,.phase li{display:block;margin-top:6px;font-size:15px;line-height:1.42;color:var(--muted)}
.call ul,.phase ul,.pillar ul,.card ul{padding:0;list-style:none}
.manifesto h2,.quote h2{font-family:var(--display,var(--sans));font-size:40px;line-height:1.12;font-weight:700;color:var(--ink)}
.manifesto p,.quote p{margin-top:12px;font-size:18px;line-height:1.45;color:var(--muted)}
.pillars{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:36px}
.pillars.two{grid-template-columns:repeat(2,minmax(0,1fr))}.pillars.four{grid-template-columns:repeat(4,minmax(0,1fr))}
.pillar .n,.card .n{font-size:15px;line-height:1.2;font-weight:700;color:var(--accent);margin-bottom:8px}
.tag,.badge{display:inline-block;align-self:flex-start;font-size:13px;line-height:1.3;font-weight:700;color:var(--accent)}
.tag.done,.badge.ok{color:var(--pos-ink)}.tag.warn,.badge.warn{color:var(--neg-ink)}
.delta{display:inline-block;margin-top:8px;font-size:14px;font-weight:700;color:var(--pos-ink)}.delta.bad,.delta.down{color:var(--neg-ink)}
.photo{overflow:hidden;background:var(--surface)}
img.photo,.photo img{width:100%;height:100%;object-fit:cover}
.slide.cover{background:var(--bg);color:var(--ink)}
.cover .art{position:absolute;left:0;top:0;width:1280px;height:720px}
.cover .kicker,.cover .eyebrow{position:absolute;left:64px;top:56px}
.cover .title-block{position:absolute;left:64px;top:150px;width:760px}
.cover h1{font-family:var(--display,var(--sans));font-size:72px;line-height:1.02;font-weight:700;letter-spacing:-0.03em;color:var(--ink)}
.cover .sub{margin-top:20px;font-size:22px;line-height:1.38;color:var(--muted)}
.cover .facts,.cover .specs{position:absolute;left:64px;right:64px;bottom:56px;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:36px}
.cover .specs.cols-4{grid-template-columns:repeat(4,minmax(0,1fr))}
.cover .date,.cover .meta{position:absolute;right:64px;top:56px;font-size:14px;color:var(--muted)}
`);

// The colours a deck may leave out follow from its ground and ink.
function complete(palette) {
  const p = { ...palette }, tint = share => mix(p.ink, p.bg, share);
  p.surface ??= tint(0.05); p.surface2 ??= p.surface; p.muted ??= tint(0.66); p.faint ??= tint(0.56);
  p.line ??= tint(0.14); p.line2 ??= tint(0.3); p.rule ??= p.ink; p.wash ??= tint(0.05);
  p.accent2 ??= p.accent; p.accent3 ??= p.accent2; p.onAccent ??= "#FFFFFF";
  p.charts ??= [p.accent, p.ink, tint(0.45), tint(0.25)];
  return p;
}

function variables(p) {
  const dark = !!p.dark, pairs = [
    ["--bg", p.bg], ["--surface", p.surface], ["--surface-2", p.surface2], ["--ink", p.ink], ["--muted", p.muted], ["--faint", p.faint],
    ["--accent", p.accent], ["--accent-2", p.accent2], ["--accent-3", p.accent3], ["--on-accent", p.onAccent],
    ["--line", p.line], ["--line-2", p.line2], ["--wash", p.wash], ["--rule", p.rule],
    ["--pos-bg", p.posBg || (dark ? "#143D2B" : "#D1F0DF")], ["--pos-ink", p.posInk || (dark ? "#6EE7B7" : "#11663B")],
    ["--neg-bg", p.negBg || (dark ? "#4A1F1F" : "#FADEDB")], ["--neg-ink", p.negInk || (dark ? "#FCA5A5" : "#A33325")],
    ["--sc-ink", p.scInk || p.ink], ["--sc-muted", p.scMuted || p.muted], ["--sc-legend", p.scLegend || p.muted],
    ["--sc-grid", p.scGrid || p.line], ["--sc-axis", p.scAxis || p.line2], ["--sc-halo", p.scHalo || p.bg], ["--sc-forecast", p.scForecast || p.accent],
    ["--sc-palette", p.charts.join(",")], ...Object.entries(p.extra || {}),
  ];
  return `:root,.slide{${pairs.map(([name, value]) => `${name}:${value}`).join(";")}}`;
}

const known = name => DECKS[String(name || "").trim().toLowerCase()] || null;
const palettes = name => Object.keys(known(name)?.palettes || {});
const defaultPalette = name => palettes(name)[0] || "";
function palette(name, id) {
  const all = known(name)?.palettes;
  return all ? complete(all[String(id || "").trim().toLowerCase()] || all[defaultPalette(name)]) : null;
}
const built = new Map();
// A deck whose cover is printed on colour names the ink of that colour: every line an agent may add there (company, date) takes it.
const coverInk = color => color ? `.cover :is(.kicker,.eyebrow,.date,.meta){color:${color}}` : "";
function css(name, id) {
  const deck = known(name);
  if (!deck) return BASE;
  const p = palette(name, id), key = `${String(name).trim().toLowerCase()}/${palettes(name).find(x => x === String(id || "").trim().toLowerCase()) || ""}`;
  if (!built.has(key)) built.set(key, [BASE, variables(p), deck.vocabulary === false ? "" : VOCABULARY, coverInk(deck.coverInk), lines(typeof deck.master === "function" ? deck.master(p) : deck.master)].filter(Boolean).join("\n"));
  return built.get(key);
}

module.exports = { names:Object.keys(DECKS), palettes, defaultPalette, palette, css, variables, lines, mix, version:3 };
