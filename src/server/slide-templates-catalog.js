"use strict";
// Single-source catalog and installer for PenEcho's MIT-licensed 5-slide PPT templates
// (same keepCopy mtime/size-cached pattern as ui-templates.js and slides.js).
const fs = require("node:fs");
const path = require("node:path");

const RULES_NAME = "slide-templates.md";
const CARDS_DIR_NAME = "slide-templates";
const TEMPLATES_DIR = path.resolve(__dirname, "../../public/lines/ppt");

const SLIDE_TEMPLATES = [
  {
    id:"swiss-editorial",
    label:"Swiss Editorial",
    usage:"Design Reviews · Brand Systems · Architecture",
    summary:"Modernist International Typographic Style presentation with exposed 1px grid rules, oversized numeral indices, crisp asymmetric layouts, and high-impact signal accents.",
    tokens:"1280x720 16:9 canvas, sharp 0px geometry, exposed structural columns, bold Neo-Grotesque hierarchy, disciplined index rhythm.",
    slides:["Cover · Poster Index", "Visual · Modular Scale", "Narrative · Grid Principles", "Split · Data + Editorial", "Matrix · System Spec"],
    palettes:[
      { id:"zurich-vermilion", label:"Zurich Vermilion", swatches:["#F8F8F5", "#FFFFFF", "#0E0E0E", "#E0311E"] },
      { id:"grid-cobalt", label:"Grid Cobalt", swatches:["#F6F8FB", "#FFFFFF", "#0A0D14", "#0047FF"] },
      { id:"monolith-noir", label:"Monolith Noir", swatches:["#0D0D0D", "#171717", "#F6F6F3", "#FF4528"] },
      { id:"ochre-print", label:"Ochre Print", swatches:["#FAF8F2", "#F2EEE3", "#141210", "#C67F00"] },
    ],
  },
  {
    id:"executive-strategy",
    label:"Executive Strategy",
    usage:"Consulting · C-Suite · Transformation",
    summary:"Boardroom consulting deck combining action-title synthesis, waterfall value bridges, SCQA executive briefs, 2x2 portfolio matrices, and 3-horizon execution roadmaps.",
    tokens:"1280x720 16:9 canvas, editorial serif + clean sans hierarchy, hairline dividers, structured analytical frameworks, tabular data.",
    slides:["Cover · Strategy Brief", "Visual · Value Bridge", "Narrative · SCQA Decisions", "Split · 2x2 Matrix + Levers", "Roadmap · 3 Horizons"],
    palettes:[
      { id:"boardroom-indigo", label:"Boardroom Indigo", swatches:["#FFFFFF", "#F4F6FA", "#111827", "#1E3A8A"] },
      { id:"warm-parchment", label:"Warm Parchment", swatches:["#FAF8F4", "#F1ECE2", "#1C1917", "#9A3412"] },
      { id:"emerald-advisory", label:"Emerald Advisory", swatches:["#FFFFFF", "#F2F8F5", "#0F241D", "#047857"] },
      { id:"charcoal-gold", label:"Charcoal Gold", swatches:["#111317", "#1A1E26", "#F3F4F6", "#D4A03C"] },
    ],
  },
  {
    id:"annual-impact",
    label:"Annual Impact",
    usage:"ESG Reports · Nonprofits · Public Sector",
    summary:"Warm editorial impact deck featuring organic topographic art, radial progress rings, mission pull-quotes, multi-year outcome trajectories, and transparent commitment ledgers.",
    tokens:"1280x720 16:9 canvas, grounded organic surfaces, expressive serif headlines, radial donut indicators, verified status pills.",
    slides:["Cover · Annual Impact", "Visual · Outcome Rings", "Narrative · Mission Story", "Split · Trajectory + Field", "Ledger · 2030 Commitments"],
    palettes:[
      { id:"botanical-sage", label:"Botanical Sage", swatches:["#F7F9F6", "#EBF1E9", "#17251D", "#246B47"] },
      { id:"terracotta-earth", label:"Terracotta Earth", swatches:["#FAF6F1", "#F1E8DD", "#251C16", "#B8502D"] },
      { id:"ocean-steward", label:"Ocean Steward", swatches:["#F5F9FB", "#E7F1F6", "#112530", "#0E7490"] },
      { id:"forest-night", label:"Forest Night", swatches:["#0F1713", "#18241E", "#EEF4F0", "#52C48A"] },
    ],
  },
  {
    id:"venture-pitch",
    label:"Venture Pitch",
    usage:"Fundraising · Seed to Series B · Founders",
    summary:"High-conviction founder pitch deck with crisp ARR traction visuals, unit-economics metric strips, contrasting old-vs-new narrative, TAM/SAM/SOM market sizing, and use-of-funds roadmap.",
    tokens:"1280x720 16:9 canvas, luminous radial accent glow, clean SaaS traction charts, high-contrast metric cards, investor narrative arc.",
    slides:["Cover · Company Thesis", "Visual · ARR & Economics", "Narrative · Paradigm Shift", "Split · Market + GTM", "Ask · Capital & Roadmap"],
    palettes:[
      { id:"obsidian-violet", label:"Obsidian Violet", swatches:["#090A10", "#131520", "#F5F6FA", "#7C5CFF"] },
      { id:"chalk-electric", label:"Chalk Electric", swatches:["#FAFBFD", "#FFFFFF", "#0F172A", "#2563EB"] },
      { id:"emerald-velocity", label:"Emerald Velocity", swatches:["#070D0B", "#101B17", "#F0F7F4", "#10B981"] },
      { id:"coral-spark", label:"Coral Spark", swatches:["#FFFBF9", "#FFFFFF", "#1B1412", "#EA4C2D"] },
    ],
  },
  {
    id:"tech-architecture",
    label:"Tech Architecture",
    usage:"Engineering Reviews · RFCs · Cloud Systems",
    summary:"Precision engineering blueprint with subtle technical grids, monospace telemetry metadata, distributed topology diagrams, ADR trade-off cards, latency plots, and rollout gates.",
    tokens:"1280x720 16:9 canvas, blueprint grid texture, monospace tags, clean vector topology connectors, P50/P95/P99 telemetry charts.",
    slides:["Cover · System RFC", "Visual · Cloud Topology", "Narrative · ADR Decisions", "Split · Latency + Tuning", "Rollout · SLO Gates"],
    palettes:[
      { id:"blueprint-cyan", label:"Blueprint Cyan", swatches:["#0B111B", "#131C2B", "#E6EFFA", "#38BDF8"] },
      { id:"paper-slate", label:"Paper Slate", swatches:["#F8FAFC", "#FFFFFF", "#0F172A", "#0284C7"] },
      { id:"terminal-emerald", label:"Terminal Emerald", swatches:["#0A0E0C", "#121916", "#E7F3EC", "#34D399"] },
      { id:"amber-ops", label:"Amber Ops", swatches:["#0E0C09", "#191510", "#F6EFE4", "#F59E0B"] },
    ],
  },
  {
    id:"minimal-studio",
    label:"Minimal Studio",
    usage:"Creative Briefs · Brand Decks · Portfolios",
    summary:"Serene gallery-grade minimalism on warm paper and obsidian stone surfaces with generous negative space, architectural framing, quiet manifestos, and 5-stage studio cadence.",
    tokens:"1280x720 16:9 canvas, restrained hairline borders, balanced asymmetric grids, refined serif/sans rhythm, calm neutral surfaces.",
    slides:["Cover · Studio Index", "Visual · Form & Light", "Narrative · Manifesto", "Split · Artwork + Specs", "Cadence · Studio Process"],
    palettes:[
      { id:"warm-linen", label:"Warm Linen", swatches:["#F7F4EF", "#EFEAE1", "#1D1B18", "#8A6A4A"] },
      { id:"alabaster-ink", label:"Alabaster Ink", swatches:["#FAFAFA", "#F0F0EE", "#141414", "#3F3F46"] },
      { id:"sage-stone", label:"Sage Stone", swatches:["#F4F6F3", "#E8ECE6", "#1A201B", "#4B6B53"] },
      { id:"obsidian-sand", label:"Obsidian Sand", swatches:["#121110", "#1C1A18", "#F3EEE6", "#C9A87C"] },
    ],
  },
  {
    id:"academic-research",
    label:"Academic Research",
    usage:"Seminars · Thesis Defense · Lab Talks",
    summary:"Scholarly seminar presentation pairing formal serif titles with publication-grade scaling/ablation plots, numbered hypothesis boxes, methodology pipelines, and benchmark tables.",
    tokens:"1280x720 16:9 canvas, crisp citation footers, shaded confidence-band charts, structured H1–H3 cards, bolded best-metric tables.",
    slides:["Cover · Seminar Talk", "Visual · Scaling & Ablations", "Narrative · Hypotheses", "Split · Pipeline + Setup", "Benchmarks · Evaluation"],
    palettes:[
      { id:"garnet-crimson", label:"Garnet Crimson", swatches:["#FAF9F6", "#F1EFE9", "#18181B", "#991B1B"] },
      { id:"scholar-cobalt", label:"Scholar Cobalt", swatches:["#F8FAFC", "#EDF2F7", "#111827", "#1D4ED8"] },
      { id:"botanical-folio", label:"Botanical Folio", swatches:["#F7F9F7", "#EAEFEA", "#152018", "#1E6B45"] },
      { id:"nocturne-lab", label:"Nocturne Lab", swatches:["#0D1017", "#161B26", "#EAEFF7", "#60A5FA"] },
    ],
  },
  {
    id:"creative-lookbook",
    label:"Creative Lookbook",
    usage:"Campaigns · Fashion · Hospitality · Launches",
    summary:"Editorial magazine lookbook deck with dramatic color-blocked split spreads, curated triptych showcase, expressive italic pull-quotes, palette swatch strips, and launch calendar.",
    tokens:"1280x720 16:9 canvas, full-bleed split panels, high-contrast display serif, curated color swatch bar, campaign cadence grid.",
    slides:["Cover · Edition Spread", "Visual · Curated Triptych", "Narrative · Editorial Voice", "Split · Collection + Craft", "Calendar · Launch Waves"],
    palettes:[
      { id:"espresso-ochre", label:"Espresso Ochre", swatches:["#F9F5EF", "#EFE7DC", "#221812", "#C45B24"] },
      { id:"silk-burgundy", label:"Silk Burgundy", swatches:["#FAF5F6", "#F1E4E7", "#251318", "#8F243B"] },
      { id:"noir-champagne", label:"Noir Champagne", swatches:["#11100F", "#1C1A18", "#F5F0E8", "#D4AF6A"] },
      { id:"coastal-cobalt", label:"Coastal Cobalt", swatches:["#F5F8FA", "#E8EFF5", "#121C29", "#1F51B5"] },
    ],
  },
  {
    id:"workshop-playbook",
    label:"Workshop Playbook",
    usage:"Training · Team Offsites · Playbooks",
    summary:"Energetic, room-readable workshop and facilitation playbook featuring tactile outlined cards, sprint journey boards, numbered team principles, 2x2 prioritization canvas, and action boards.",
    tokens:"1280x720 16:9 canvas, crisp 1.5px outlines, generous rounded cards, color-coded exercise badges, high back-of-room legibility.",
    slides:["Cover · Session Brief", "Visual · Sprint Journey", "Narrative · Operating Rules", "Split · 2x2 Canvas + Timer", "Board · Action Commitments"],
    palettes:[
      { id:"sunflower-coral", label:"Sunflower Coral", swatches:["#FFFCF7", "#FFFFFF", "#1E1D1B", "#F05A3F"] },
      { id:"meadow-emerald", label:"Meadow Emerald", swatches:["#F6FCF8", "#FFFFFF", "#14231B", "#16A34A"] },
      { id:"cobalt-citrus", label:"Cobalt Citrus", swatches:["#F7FAFF", "#FFFFFF", "#131B2E", "#2563EB"] },
      { id:"berry-lavender", label:"Berry Lavender", swatches:["#FCF8FF", "#FFFFFF", "#1E1529", "#7C3AED"] },
    ],
  },
  {
    id:"healthcare",
    label:"Healthcare report",
    usage:"Life Sciences · Clinical · Pharma Market",
    summary:"Clean clinical and market research report deck with crisp top accent bars, structured dual charts, circular insight hub, callout metric pills, and 6-card landscape matrix.",
    tokens:"1280x720 16:9 canvas, clinical accent bar, tabular-nums data labels, high-contrast chart palette, source and org footer.",
    slides:["Cover · Market Outlook", "Visual · Dual Charts", "Narrative · Highlights", "Split · Visual + Metrics", "Snapshot · 6-Card Matrix"],
    palettes:[
      { id:"clinical-emerald", label:"Clinical Emerald", swatches:["#FFFFFF", "#F3F9F6", "#25303B", "#2E9E3E"] },
      { id:"cobalt-diagnostics", label:"Cobalt Diagnostics", swatches:["#FFFFFF", "#F4F8FC", "#0F2438", "#00A3E0"] },
      { id:"slate-biotech", label:"Slate Biotech", swatches:["#F8FAFC", "#EDF2F7", "#1A2433", "#0B4F7A"] },
      { id:"obsidian-genomics", label:"Obsidian Genomics", swatches:["#0B1218", "#131E28", "#EBF3F8", "#00BFB3"] },
    ],
  },
  {
    id:"investor",
    label:"Investor update",
    usage:"Board Decks · Quarterly Earnings · Strategy",
    summary:"Authoritative executive board deck with bold lead-phrase headlines, solid header column bars, dual-shade performance charts, status tags, and 6-tile KPI scorecards.",
    tokens:"1280x720 16:9 canvas, split cover KPI panel, strong/muted bar hierarchy, semantic green/red deltas, clean board footer.",
    slides:["Cover · Strategic Update", "Visual · Segment Charts", "Narrative · Strategic Pillars", "Split · Earnings + Milestones", "Scorecard · 6-Tile KPIs"],
    palettes:[
      { id:"corporate-navy", label:"Corporate Navy", swatches:["#FFFFFF", "#E9EBEE", "#111827", "#0B5DAA"] },
      { id:"royal-ledger", label:"Royal Ledger", swatches:["#FFFFFF", "#F1F0F8", "#141224", "#4B2A99"] },
      { id:"forest-capital", label:"Forest Capital", swatches:["#FAFBF9", "#ECF1EC", "#112018", "#1B6B46"] },
      { id:"midnight-board", label:"Midnight Board", swatches:["#0B111C", "#151F30", "#F0F4FA", "#3B82F6"] },
    ],
  },
  {
    id:"market",
    label:"Market chartbook",
    usage:"Macro Research · Institutional · Data-Dense",
    summary:"Institutional multi-panel financial chartbook featuring a left navigation gutter, vertical section tab, metadata pill, dense annotated charts, and cross-asset quadrant maps.",
    tokens:"1280x720 16:9 canvas, 1px hairline gutter and panel rules, vertical section tab, callout boxes, dense tabular tables.",
    slides:["Cover · Global Chartbook", "Visual · Valuations & EPS", "Narrative · Macro Matrix", "Split · Spreads + Table", "Allocation · Cycle Map"],
    palettes:[
      { id:"institutional-blue", label:"Institutional Blue", swatches:["#FFFFFF", "#F4F7FA", "#11161C", "#1C8AE0"] },
      { id:"macro-olive", label:"Macro Olive", swatches:["#FAFAF7", "#F0F2EA", "#141812", "#5E8B2A"] },
      { id:"amber-commodities", label:"Amber Commodities", swatches:["#FFFDF9", "#F7F2E8", "#1D1812", "#D97706"] },
      { id:"terminal-slate", label:"Terminal Slate", swatches:["#0C1016", "#161C26", "#ECF1F7", "#38BDF8"] },
    ],
  },
  {
    id:"keynote-launch",
    label:"Keynote Launch",
    usage:"Product Reveals · Stage Keynotes · Hardware",
    summary:"Monumental stage keynote deck pairing dramatic studio contrast, sculptural vector hardware visuals, bento capability tiles, concise stage pillars, and generation benchmarks.",
    tokens:"1280x720 16:9 canvas, giant tight-tracked display numerals, rounded bento tiles, dramatic negative space, crisp highlight glow.",
    slides:["Cover · Product Reveal", "Visual · Spec Bento", "Narrative · Stage Manifesto", "Split · Cutaway + Callouts", "Benchmark · Rollout"],
    palettes:[
      { id:"obsidian-cobalt", label:"Obsidian Cobalt", swatches:["#06070A", "#12151C", "#F5F6F8", "#2997FF"] },
      { id:"studio-titanium", label:"Studio Titanium", swatches:["#F5F5F7", "#FFFFFF", "#1D1D1F", "#0071E3"] },
      { id:"midnight-ember", label:"Midnight Ember", swatches:["#09080A", "#17141A", "#FAF7F5", "#FF5C2B"] },
      { id:"ivory-sage", label:"Ivory Sage", swatches:["#F6F7F4", "#FFFFFF", "#161D19", "#1E7F5C"] },
    ],
  },
];

const SLIDE_TEMPLATE_MAP = Object.fromEntries(SLIDE_TEMPLATES.map(t => [t.id, t]));
const SLIDE_TEMPLATE_SUBS = {
  auto:"AI picks",
  ...Object.fromEntries(SLIDE_TEMPLATES.map(t => [t.id, t.label])),
};

function templateById(id) {
  return SLIDE_TEMPLATE_MAP[String(id || "").toLowerCase()] || null;
}

function defaultPalette(templateId) {
  const t = templateById(templateId);
  return t?.palettes?.[0] || null;
}

function paletteById(templateId, colorId) {
  const t = templateById(templateId);
  if (!t || !colorId) return null;
  const want = String(colorId).trim().toLowerCase();
  return t.palettes.find(p => p.id === want || p.label.toLowerCase() === want) || null;
}

function templateFile(id) {
  const t = templateById(id);
  if (!t) return "";
  return path.join(TEMPLATES_DIR, `${t.id}.html`);
}

function templateSheetFile(id) {
  const t = templateById(id);
  if (!t) return "";
  return path.join(TEMPLATES_DIR, `${t.id}-sheet.jpg`);
}

function templateCardPath(dir, id) {
  const t = templateById(id);
  if (!t || !dir) return "";
  return path.join(dir, CARDS_DIR_NAME, `${t.id}.md`);
}

const TEMPLATE_SPECS = {
  healthcare: {
    titleLimit: 70,
    axis: "SC bar axis ON, labels all; chart colors follow chosen palette (--sc-palette)",
    skeletons: [
      `1. **Cover** (\`.slide.cover\`): \`<div class="slide cover" data-penecho-slide data-penecho-template="healthcare" data-penecho-palette="<pal>" data-penecho-deck="…"><div class="kicker">Category · Outlook</div><div class="title-block"><h1>Main title</h1><div class="sub">Subtitle</div></div><div class="facts"><div><b>$112Bn</b><span>metric</span></div> ×3</div><div class="date">Period</div></div>\``,
      `2. **Dual Charts** (\`.body.two-charts\` or \`wide-left\`): \`<div class="accent"></div><div class="hd"><h1>Action title</h1><p>Measure, unit, period</p></div><div class="body two-charts"><div class="panel"><h2>Chart 1</h2><p>unit</p><div id="c1" class="chart"></div></div><div class="panel"><h2>Chart 2</h2><p>unit</p><div id="c2" class="chart"></div></div></div><div class="ft"><span>Source: …</span><span class="org">Org</span><b>2</b></div>\``,
      `3. **Narrative Highlights** (\`.body.highlights\`): \`<div class="body highlights"><div class="hub"><b>$112Bn</b><span>headline stat</span></div><div class="hl"><div class="it"><div class="n">1</div><div><b>Point headline</b><span>supporting line</span></div></div> ×4–5</div></div>\``,
      `4. **Visual + Metrics Split** (\`.body.chart-side\`): \`<div class="body chart-side"><div class="main"><div id="c1" class="chart"></div></div><div class="side"><h3>Key metrics</h3><div class="pill"><b>+115%</b><span>label</span></div><div class="pill orange"><b>+$60Bn</b><span>label</span></div><div class="pill green"><b>18</b><span>label</span></div></div></div>\``,
      `5. **6-Card Snapshot** (\`.body.snapshot\`): \`<div class="body snapshot"><div class="card"><b>9.4M</b><strong>Title</strong><span>context line</span></div> ×6</div>\``,
    ],
  },
  investor: {
    titleLimit: 75,
    axis: "SC bar axis OFF (data labels carry values); bold lead phrase + colon in <h1>",
    skeletons: [
      `1. **Cover** (\`.slide.cover\`): \`<div class="slide cover" data-penecho-slide data-penecho-template="investor" data-penecho-palette="<pal>" data-penecho-deck="…"><div class="co">Company</div><div class="title-block"><div class="rule"></div><h1>Deck title</h1><div class="sub">Subtitle</div></div><div class="by">Date / Presenter</div><div class="panel"><div><b>$4.6Tn</b><span>metric</span></div> ×3</div></div>\``,
      `2. **Segment Charts** (2–3 \`.col\`, optional \`.col.wide\`): \`<div class="hd"><h1><b>Segment:</b> Action title with number</h1></div><div class="body"><div class="col"><div class="bar">Header</div><div class="cap">Metric ($Bn)</div><div id="c1" class="chart"></div></div> ×2–3</div><div class="ft">Source: …<span class="co">Company</span><span class="pg">2</span></div>\``,
      `3. **Strategic Pillars** (\`.col\` + \`.stack\`): \`<div class="col"><div class="bar">Priorities</div><div class="cap">Status</div><div class="stack"><div class="item"><div><strong>Initiative</strong><em>Target</em></div><span class="tag done">Achieved</span></div> ×4–5</div></div>\``,
      `4. **Earnings + Milestones** (2 chart \`.col\` + 1 \`.stack\` \`.col\`): combine two \`.col\` chart columns with one \`.stack\` milestone column.`,
      `5. **6-Tile KPI Scorecard** (\`.tiles\`): \`<div class="body"><div class="tiles"><div class="tile"><b>$8.42</b><span>EPS</span><i>vs $6.95</i><span class="delta">+21%</span><span class="tag done">Target met</span></div> ×6</div></div>\``,
    ],
  },
  market: {
    titleLimit: 58,
    axis: "SC bar & line axis ON with gridlines and callouts; single-line nowrap title",
    skeletons: [
      `1. **Cover** (\`.slide.cover\`): \`<div class="slide cover" data-penecho-slide data-penecho-template="market" data-penecho-palette="<pal>" data-penecho-deck="…"><div class="band"></div><div class="rule"></div><h1>Global Market Chartbook</h1><div class="sub">Subtitle</div><div class="facts"><div><b>5,197</b><span>Index</span></div> ×3</div><div class="asof">Data as of …</div></div>\``,
      `2. **Dual Dense Charts** (\`.pnl\` + \`.sep\`): \`<div class="gut"></div><svg class="chev" width="36" height="44" viewBox="0 0 36 44"><polyline points="6,4 28,22 6,40" fill="none" stroke="var(--accent)" stroke-width="9"/></svg><div class="tab">Equities</div><div class="hd"><h1>Action title</h1><div class="tagp"><span>CODE</span><span>Region</span><span>2</span></div></div><div class="body"><div class="pnl" style="flex:1.4"><h2>Chart 1</h2><p>unit</p><div id="c1" class="chart"></div></div><div class="sep"></div><div class="pnl" style="flex:1"><h2>Chart 2</h2><p>unit</p><div id="c2" class="chart"></div></div></div><div class="ft">Source: …</div><div class="pgn">2</div>\``,
      `3. **Chart + Takeaway Note**: place \`<div class="note"><h3>Takeaway</h3>1–2 crisp sentences</div>\` under a chart inside a \`.pnl\`.`,
      `4. **Spreads + Data Table**: place \`<table class="d">…</table>\` (<=8 rows) above \`<div id="c2" class="chart" style="margin-top:12px"></div>\` inside a \`.pnl\`.`,
      `5. **Cross-Asset Matrix**: two balanced \`flex:1\` \`.pnl\` columns pairing a comparison table and horizontal \`SC.bar\`.`,
    ],
  },
  "keynote-launch": {
    titleLimit: 56,
    axis: "SC bar axis OFF; giant tight-tracked display numerals & generous negative space",
    skeletons: [
      `1. **Cover** (\`.slide.cover\`): \`<div class="slide cover" data-penecho-slide data-penecho-template="keynote-launch" data-penecho-palette="<pal>" data-penecho-deck="…"><div class="kicker">Keynote · Release</div><div class="title-block"><h1>Product Name</h1><div class="sub">One crisp stage headline.</div></div><div class="specs cols-4"><div><b>2.4×</b><span>Faster</span></div> ×4</div></div>\``,
      `2. **Spec Bento** (\`.body.bento\` 12-col grid): \`<div class="hd"><span class="eyebrow">Architecture</span><h1>Headline capability</h1></div><div class="body bento"><div class="tile w5 accent"><div class="fig">38<small>hrs</small></div><p>Key proof</p></div><div class="tile w4"><div class="fig">1.2<small>ms</small></div><p>Latency</p></div><div class="tile w3"><div class="fig">99.9<small>%</small></div><p>Uptime</p></div><div class="tile w6"><div id="c1" class="chart"></div></div><div class="tile w6"><div id="c2" class="chart"></div></div></div>\``,
      `3. **Stage Manifesto** (\`.body.narrative\`): \`<div class="body narrative"><div class="manifesto"><h2>Bold 2-line thesis statement.</h2></div><div class="pillars"><div class="pillar"><div class="n">01</div><h3>Pillar</h3><p>Concise copy.</p></div> ×3</div></div>\``,
      `4. **Visual + Callouts Split** (\`.body.split\`): \`<div class="body split"><div class="main"><h2>Benchmark</h2><p>unit</p><div id="c1" class="chart"></div></div><div class="side"><div class="spec"><b>+48%</b><span>Throughput gain</span></div> ×3</div></div>\``,
      `5. **Rollout / Benchmark Grid** (\`.body.roadmap\`): \`<div class="body roadmap"><div class="phase"><span class="tag">Phase 1</span><h3>Wave</h3><ul><li>Deliverable</li></ul></div> ×3</div>\``,
    ],
  },
  "swiss-editorial": {
    titleLimit: 62,
    axis: "SC bar/line axis ON; sharp 0px corners, exposed 1px structural rules, index numerals",
    skeletons: [
      `1. **Poster Cover** (\`.slide.cover\`): \`<div class="slide cover" data-penecho-slide data-penecho-template="swiss-editorial" data-penecho-palette="<pal>" data-penecho-deck="…"><div class="kicker">Index 01 — System Review</div><div class="title-block"><h1>Swiss Poster Title</h1><div class="sub">Concise editorial deck subtitle.</div></div><div class="facts"><div><b>05</b><span>Chapters</span></div> ×3</div></div>\``,
      `2. **Modular Data Panels** (\`.body.two-charts\`): two sharp 0px \`.panel\` boxes with \`h2\`, \`p\`, and \`#c1\`/\`#c2\` \`SC\` charts.`,
      `3. **Grid Principles** (\`.body.narrative\`): \`<div class="manifesto"><h2>Sharp typographic thesis.</h2></div>\` above 3–4 \`.pillar\` cells numbered \`01\`–\`04\`.`,
      `4. **Data + Editorial Split** (\`.body.split\`): \`.main\` chart/table on left + \`.side\` with 3 \`.spec\` blocks or \`.call\` editorial bullets on right.`,
      `5. **System Spec Matrix** (\`.body.grid\`): 6 sharp \`.card\` cells or \`.body.split\` pairing \`table.d\` spec matrix + summary metrics.`,
    ],
  },
  "executive-strategy": {
    titleLimit: 72,
    axis: "SC bar/line axis ON; serif display titles, action-title synthesis, consulting rigor",
    skeletons: [
      `1. **Strategy Brief Cover** (\`.slide.cover\`): \`<div class="slide cover" data-penecho-slide data-penecho-template="executive-strategy" data-penecho-palette="<pal>" data-penecho-deck="…"><div class="kicker">Executive Strategy</div><div class="title-block"><h1>Strategic Transformation Plan</h1><div class="sub">Board synthesis & value roadmap</div></div><div class="facts"><div><b>+$420M</b><span>EBITDA upside</span></div> ×3</div></div>\``,
      `2. **Value Bridge / Dual Charts** (\`.body.two-charts\` or \`.body.chart-full\`): \`.panel\` with \`SC.bar\` waterfall/grouped bars + unit subtitle.`,
      `3. **SCQA Decisions** (\`.body.narrative\`): \`.manifesto\` executive answer on top + 3 \`.pillar\` cards (Situation/Complication, Resolution, Governance).`,
      `4. **2×2 Matrix + Levers** (\`.body.split\` or \`.body.matrix\`): 4 \`.card\` quadrants in \`.body.matrix\`, or \`.main\` chart + \`.side\` 3 \`.spec\` levers.`,
      `5. **3-Horizon Roadmap** (\`.body.roadmap\`): 3 \`.phase\` columns (\`H1 Stabilize\`, \`H2 Scale\`, \`H3 Expand\`) with \`.tag\` + concise bullet list.`,
    ],
  },
  "annual-impact": {
    titleLimit: 68,
    axis: "SC axis ON; warm serif display titles, rounded 16px organic cards, status pills",
    skeletons: [
      `1. **Impact Cover** (\`.slide.cover\`): \`<div class="slide cover" data-penecho-slide data-penecho-template="annual-impact" data-penecho-palette="<pal>" data-penecho-deck="…"><div class="kicker">Annual Impact Report</div><div class="title-block"><h1>Measurable Stewardship</h1><div class="sub">Verified outcomes across operations</div></div><div class="facts"><div><b>-42%</b><span>Scope 1–2 emissions</span></div> ×3</div></div>\``,
      `2. **Outcome Rings & Charts** (\`.body.two-charts\`): pair \`SC.donut\` progress share in left \`.panel\` with \`SC.bar\` outcome trend in right \`.panel\`.`,
      `3. **Mission Narrative** (\`.body.narrative\`): italic \`.quote\` headline statement + 3 \`.pillar\` impact themes.`,
      `4. **Trajectory + Field Split** (\`.body.split\`): multi-year \`SC.line\` trajectory in \`.main\` + 3 \`.spec\` verified field metrics in \`.side\`.`,
      `5. **Commitment Ledger** (\`.body.split\` or \`.body.grid\`): \`.panel\` holding \`table.d\` commitment ledger + \`.tag.done\` verified badges.`,
    ],
  },
  "venture-pitch": {
    titleLimit: 64,
    axis: "SC bar axis OFF; bold accent metrics, crisp SaaS traction visuals & narrative arc",
    skeletons: [
      `1. **Thesis Cover** (\`.slide.cover\`): \`<div class="slide cover" data-penecho-slide data-penecho-template="venture-pitch" data-penecho-palette="<pal>" data-penecho-deck="…"><div class="kicker">Series A · Company Pitch</div><div class="title-block"><h1>Category Thesis in 6 Words</h1><div class="sub">Concise value proposition</div></div><div class="facts"><div><b>$8.4M</b><span>ARR</span></div> ×3</div></div>\``,
      `2. **ARR & Unit Economics** (\`.body.two-charts\` or \`.body.chart-side\`): \`.main\` \`SC.bar\`/\`SC.line\` traction + \`.side\` 3–4 \`.spec\` metrics (NRR, LTV/CAC, Payback).`,
      `3. **Paradigm Shift** (\`.body.narrative\`): \`.manifesto\` thesis + \`.pillars.two\` contrasting Legacy vs. New Model (or 3 moat pillars).`,
      `4. **Market + GTM Split** (\`.body.split\`): \`.main\` TAM/SAM/SOM \`SC.bar\`/\`SC.donut\` + \`.side\` \`.call\` GTM motion bullets.`,
      `5. **Ask & Capital Roadmap** (\`.body.roadmap\`): 3 \`.phase\` milestones (Use of funds, 18-mo targets, Series B metrics) with \`.badge\`.`,
    ],
  },
  "tech-architecture": {
    titleLimit: 68,
    axis: "SC axis ON with gridlines; blueprint dot-grid, monospace metadata & SLO badges",
    skeletons: [
      `1. **RFC Cover** (\`.slide.cover\`): \`<div class="slide cover" data-penecho-slide data-penecho-template="tech-architecture" data-penecho-palette="<pal>" data-penecho-deck="…"><div class="kicker">RFC-042 · System Architecture</div><div class="title-block"><h1>Distributed Pipeline Redesign</h1><div class="sub">Latency, reliability & rollout gates</div></div><div class="specs cols-4"><div><b>14 ms</b><span>P99 Target</span></div> ×4</div></div>\``,
      `2. **Topology / Telemetry Visual** (\`.body.two-charts\` or \`.body.chart-full\`): inline SVG architecture diagram or P50/P95/P99 \`SC.line\` charts in \`.panel\`.`,
      `3. **ADR Decisions** (\`.body.narrative\`): \`.manifesto\` architectural decision + 3 \`.pillar\` ADR cards with \`.badge.ok\` / \`.badge.warn\`.`,
      `4. **Latency + Tuning Split** (\`.body.split\`): \`.main\` \`SC.line\`/\`SC.bar\` benchmark + \`.side\` 3 \`.spec\` config/bottleneck callouts.`,
      `5. **SLO Gates & Rollout** (\`.body.roadmap\` or \`.body.split\` + \`table.d\`): 3–4 \`.phase\` rollout stages with pass/fail SLO criteria.`,
    ],
  },
  "minimal-studio": {
    titleLimit: 60,
    axis: "SC bar axis OFF; serene serif titles, transparent hairline frames, wide 80px margins",
    skeletons: [
      `1. **Studio Index Cover** (\`.slide.cover\`): \`<div class="slide cover" data-penecho-slide data-penecho-template="minimal-studio" data-penecho-palette="<pal>" data-penecho-deck="…"><div class="kicker">Studio Brief · 2026</div><div class="title-block"><h1>Quiet Form & Clarity</h1><div class="sub">Brand & spatial direction</div></div><div class="facts"><div><b>01–05</b><span>Scope</span></div> ×3</div></div>\``,
      `2. **Form & Data** (\`.body.two-charts\` or \`.body.bento\`): calm hairline \`.panel\` or \`.tile\` compositions with restrained copy.`,
      `3. **Manifesto** (\`.body.narrative\`): unhurried \`.manifesto\` statement + 3 numbered \`.pillar\` principles.`,
      `4. **Artwork / Visual + Specs** (\`.body.split\`): \`.main\` chart or geometric inline SVG + \`.side\` 3 quiet \`.spec\` details.`,
      `5. **Studio Cadence** (\`.body.roadmap.cols-4\`): 4 \`.phase\` stages from Discovery to Delivery.`,
    ],
  },
  "academic-research": {
    titleLimit: 74,
    axis: "SC axis ON with gridlines; formal serif headings, citation footer, bolded best table rows",
    skeletons: [
      `1. **Seminar Cover** (\`.slide.cover\`): \`<div class="slide cover" data-penecho-slide data-penecho-template="academic-research" data-penecho-palette="<pal>" data-penecho-deck="…"><div class="kicker">Research Seminar · Lab Talk</div><div class="title-block"><h1>Paper or Study Title</h1><div class="sub">Authors · Department / Institution</div></div><div class="facts"><div><b>+14.2%</b><span>Primary Gain</span></div> ×3</div></div>\``,
      `2. **Scaling & Ablations** (\`.body.two-charts\`): two \`.panel\` boxes with \`SC.line\` scaling curve and \`SC.bar\` ablation comparison.`,
      `3. **Hypotheses (H1–H3)** (\`.body.narrative\`): \`.manifesto\` research question + 3 left-accented \`.pillar\` hypothesis cards.`,
      `4. **Pipeline + Setup Split** (\`.body.split\`): \`.main\` method diagram/chart + \`.side\` 3 \`.spec\` dataset/hyperparameter boxes.`,
      `5. **Benchmark Evaluation** (\`.body.split\`): \`.main\` holding \`table.d\` (use \`<tr class="hi">\` for best row) + \`.side\` key takeaway \`.call\`.`,
    ],
  },
  "creative-lookbook": {
    titleLimit: 58,
    axis: "SC bar axis OFF; editorial serif titles, split color-blocked cover, curated visual rhythm",
    skeletons: [
      `1. **Edition Spread Cover** (\`.slide.cover\`): \`<div class="slide cover" data-penecho-slide data-penecho-template="creative-lookbook" data-penecho-palette="<pal>" data-penecho-deck="…"><div class="kicker">Edition 04 · Campaign</div><div class="title-block"><h1>Collection Title</h1><div class="sub">Editorial campaign narrative</div></div><div class="panel"><div><b>12</b><span>Signature Pieces</span></div><div><b>Q3</b><span>Global Launch</span></div></div></div>\``,
      `2. **Curated Triptych / Visual** (\`.body.bento\` or \`.body.two-charts\`): 3 balanced \`.tile.w4\` cards or dual visual/chart \`.panel\` frames.`,
      `3. **Editorial Voice** (\`.body.narrative\`): italic \`.quote\` pull-quote + 3 \`.pillar\` story notes.`,
      `4. **Collection + Craft Split** (\`.body.split\`): \`.main\` visual/chart showcase + \`.side\` 3 \`.spec\` material/channel callouts.`,
      `5. **Launch Waves Calendar** (\`.body.roadmap.cols-4\`): 4 \`.phase\` campaign waves with dates and channels.`,
    ],
  },
  "workshop-playbook": {
    titleLimit: 62,
    axis: "SC bar axis OFF; crisp 1.5px outlines, hard offset card shadow, back-of-room legibility",
    skeletons: [
      `1. **Session Brief Cover** (\`.slide.cover\`): \`<div class="slide cover" data-penecho-slide data-penecho-template="workshop-playbook" data-penecho-palette="<pal>" data-penecho-deck="…"><div class="kicker">Team Workshop · 90 Min</div><div class="title-block"><h1>Sprint Alignment Playbook</h1><div class="sub">Goals, exercises & concrete outputs</div></div><div class="facts"><div><b>4</b><span>Exercises</span></div> ×3</div></div>\``,
      `2. **Sprint Journey** (\`.body.roadmap.cols-4\`): 4 \`.phase\` exercise steps with \`.badge\` duration tags (\`15 min\`, \`25 min\`).`,
      `3. **Operating Rules** (\`.body.narrative\`): \`.manifesto\` core ground rule + 3 \`.pillar\` facilitation rules.`,
      `4. **2×2 Canvas + Timer Split** (\`.body.split\` or \`.body.matrix\`): 4 \`.card\` prioritization quadrants or \`.main\` visual + \`.side\` exercise steps.`,
      `5. **Action Commitments Board** (\`.body.grid\`): 3–6 \`.card\` owner/action/due-date cards with \`.badge\` status tags.`,
    ],
  },
};

function templateCardText(id) {
  const t = templateById(id);
  if (!t) return "";
  const spec = TEMPLATE_SPECS[t.id] || TEMPLATE_SPECS["executive-strategy"];
  const sheet = templateSheetFile(t.id);
  const hasSheet = fs.existsSync(sheet);
  const paletteLines = t.palettes.map((p, i) =>
    `- \`${p.id}\`${i === 0 ? " *(default)*" : ""} — **${p.label}**: bg \`${p.swatches[0]}\`, surface \`${p.swatches[1]}\`, ink \`${p.swatches[2]}\`, accent \`${p.swatches[3]}\``
  ).join("\n");

  return `# ${t.label} (\`${t.id}\`) — Slide Design Card

- **Best for:** ${t.usage}
- **Style:** ${t.summary}
- **Title budget:** <= ${spec.titleLimit} chars · **Charts:** ${spec.axis}

## Master CSS (auto-injected by PenEcho)

Put \`data-penecho-slide data-penecho-template="${t.id}" data-penecho-palette="<palette-id>"\` on the root \`.slide\` and include \`<script src="penecho-slide-charts.js"></script>\`. PenEcho automatically inlines the full Master CSS, chosen palette tokens (including dark/light \`SC\` chart colors), and the \`SC\` chart library. Do **not** read the large gallery HTML or rewrite theme boilerplate CSS.

## Color Palettes

${paletteLines}

## 5-Page Compositional Skeletons

${spec.skeletons.join("\n")}

## Rules
- Vary layouts across the deck; use \`SC.bar\` / \`SC.line\` / \`SC.donut\` for all data charts (native editable PowerPoint charts).
- Keep visible text in real elements (never \`::before\`/\`::after\`), no external URLs, no CSS transforms, original user data only.${hasSheet ? `\n- **Optional 1-glance visual preview (vision models only — skip if text-only):** \`${sheet}\`` : ""}
`;
}

function rulesText() {
  const sections = SLIDE_TEMPLATES.map(t => {
    const paletteText = t.palettes.map(p => `${p.label} (\`${p.id}\`: ${p.swatches[0]}/${p.swatches[3]})`).join(", ");
    return `- **${t.label}** (\`${t.id}\`) — ${t.usage} | Rhythm: ${t.slides.join(" → ")} | Palettes: ${paletteText} | Card: \`${CARDS_DIR_NAME}/${t.id}.md\``;
  }).join("\n");

  return `# PenEcho PPT Slide Templates (MIT License)

All ${SLIDE_TEMPLATES.length} templates have **auto-injected Master CSS + 4 color palettes** via \`data-penecho-template="<id>" data-penecho-palette="<paletteId>"\`.

## Fast Workflow (low tokens, consistent deck)

1. Read \`ppt-slides.md\` for delivery, \`SC\` chart API, and PPTX rules.
2. Read **only** the chosen template's compact design card at \`${CARDS_DIR_NAME}/<id>.md\` (~50 lines with exact palette tokens and 5 semantic HTML layout skeletons). Do **not** read the large gallery HTML files.
3. Write \`<deck>.slide-01.html\`, \`<deck>.slide-02.html\`, … using the card's semantic classes and \`SC.bar\`/\`SC.line\`/\`SC.donut\`. Vary compositions across the deck and use only the user's real data (no third-party brands).

## Template Index (${SLIDE_TEMPLATES.length} Styles × 5 Pages × 4 Color Palettes)

${sections}
`;
}

const versionOf = stat => (stat ? `${stat.dev}:${stat.ino}:${stat.ctimeMs}:${stat.mtimeMs}:${stat.size}` : "");
const copies = new Map();
function keepCopy(file, text) {
  const before = versionOf(fs.statSync(file, { throwIfNoEntry:false })), known = copies.get(file);
  if (before && known?.version === before && known.text === text) return false;
  let now = null;
  try { now = fs.readFileSync(file, "utf8"); } catch { /* Not there yet. */ }
  const write = now !== text;
  if (write) { fs.mkdirSync(path.dirname(file), { recursive:true }); fs.writeFileSync(file, text); copies.delete(file); return true; }
  const after = versionOf(fs.statSync(file, { throwIfNoEntry:false }));
  if (after && after === before) { if (copies.size > 2000) copies.clear(); copies.set(file, { version:after, text }); } else copies.delete(file);
  return false;
}

function installSlideTemplateRules(dir) {
  let changed = keepCopy(path.join(dir, RULES_NAME), rulesText());
  for (const t of SLIDE_TEMPLATES) {
    if (keepCopy(templateCardPath(dir, t.id), templateCardText(t.id))) changed = true;
  }
  return changed;
}

module.exports = {
  RULES_NAME,
  CARDS_DIR_NAME,
  TEMPLATES_DIR,
  SLIDE_TEMPLATES,
  SLIDE_TEMPLATE_SUBS,
  templateById,
  defaultPalette,
  paletteById,
  templateFile,
  templateSheetFile,
  templateCardPath,
  templateCardText,
  rulesText,
  installSlideTemplateRules,
};
