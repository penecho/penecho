"use strict";
// Single-source catalog and installer for PenEcho's MIT-licensed UI Design templates
// (same keepCopy mtime/size-cached pattern as slides.js and prototype-rules.js).
const fs = require("node:fs");
const path = require("node:path");

const RULES_NAME = "ui-templates.md";
const TEMPLATES_DIR = path.resolve(__dirname, "../../public/lines/ui-templates");

const UI_TEMPLATES = [
  {
    id:"precision-saas",
    label:"Precision SaaS",
    usage:"B2B SaaS · Workspaces · Issue Tracking",
    summary:"Obsidian product aesthetic with razor-thin hairlines, tight geometric sans typography, luminous accents, and keyboard-first UI craft.",
    tokens:"Canvas #08090A, elevated surfaces #0F1012 / #15161A, 1px translucent hairlines, tight display tracking (-0.035em), radii 6-12px.",
    palettes:[
      { id:"obsidian-indigo", label:"Obsidian Indigo", swatches:["#08090A", "#15161A", "#F7F8F8", "#5E6AD2"] },
      { id:"slate-emerald", label:"Slate Emerald", swatches:["#070B0A", "#101917", "#F2F7F5", "#10B981"] },
      { id:"graphite-amber", label:"Graphite Amber", swatches:["#0A0908", "#171512", "#F8F6F2", "#F59E0B"] },
      { id:"chalk-violet", label:"Chalk Violet", swatches:["#FAFBFD", "#FFFFFF", "#111318", "#6366F1"] },
    ],
  },
  {
    id:"hardware-showcase",
    label:"Hardware Showcase",
    usage:"Consumer Hardware · Industrial Product",
    summary:"Monumental center-stage hardware storytelling pairing a dramatic obsidian hero with luminous specification bento cards and tactile configurator.",
    tokens:"Hero obsidian transitioning to clean specification cards, crisp pill CTAs, monumental tight-tracked display typography, generous negative space.",
    palettes:[
      { id:"titanium-cobalt", label:"Titanium Cobalt", swatches:["#000000", "#F5F5F7", "#1D1D1F", "#0071E3"] },
      { id:"obsidian-signal", label:"Obsidian Signal", swatches:["#08080A", "#141418", "#F5F5F7", "#FF5B1F"] },
      { id:"silver-sage", label:"Silver Sage", swatches:["#0D1210", "#F2F5F3", "#151C19", "#2F7A57"] },
      { id:"bronze-ivory", label:"Bronze Ivory", swatches:["#120F0D", "#F7F3EE", "#1F1A17", "#B86B35"] },
    ],
  },
  {
    id:"fintech-clarity",
    label:"Fintech Clarity",
    usage:"Payments · Treasury · Financial Apps",
    summary:"Luminous financial platform UI with refined aurora gradients, deep slate typography, tabular numerals, crisp layered shadows, and live embedded controls.",
    tokens:"Clean canvas, tinted slate surfaces, high-contrast ink, tabular-nums everywhere, subtle multi-layer card elevation.",
    palettes:[
      { id:"aurora-indigo", label:"Aurora Indigo", swatches:["#FFFFFF", "#F6F9FC", "#0A2540", "#635BFF"] },
      { id:"nordic-teal", label:"Nordic Teal", swatches:["#FFFFFF", "#F3FAF9", "#0B292B", "#0D9488"] },
      { id:"cobalt-ledger", label:"Cobalt Ledger", swatches:["#FFFFFF", "#F5F8FF", "#0E1D3B", "#2563EB"] },
      { id:"midnight-cyan", label:"Midnight Cyan", swatches:["#07111F", "#0E1C30", "#F0F6FC", "#00D4FF"] },
    ],
  },
  {
    id:"editorial-magazine",
    label:"Editorial Magazine",
    usage:"Longform Publishing · Journals · Essays",
    summary:"Warm print-inspired editorial grid with high-contrast serif display headlines, tracked uppercase micro-kickers, hairline rules, and unhurried reading rhythm.",
    tokens:"Warm paper canvas, charcoal ink, hairline dividers, expressive serif display paired with quiet tracked sans labels.",
    palettes:[
      { id:"alabaster-vermilion", label:"Alabaster Vermilion", swatches:["#F7F4EE", "#EFE9DE", "#161513", "#B8432E"] },
      { id:"newsprint-forest", label:"Newsprint Forest", swatches:["#F5F4F0", "#EAE9E2", "#141816", "#255B44"] },
      { id:"linen-cobalt", label:"Linen Cobalt", swatches:["#FAF8F5", "#F0ECE4", "#161A24", "#2850A7"] },
      { id:"nocturne-ochre", label:"Nocturne Ochre", swatches:["#141311", "#1E1C19", "#F2EDE4", "#D98A4E"] },
    ],
  },
  {
    id:"swiss-grid",
    label:"Swiss Grid",
    usage:"Design Studios · Architecture · Portfolios",
    summary:"Pure mathematical modernist grid with exposed 1px structural columns, stark contrast, signal accent color, and zero decorative clutter.",
    tokens:"Exposed 1px grid rules, bold Neo-Grotesque display (-0.04em tracking), sharp 0px geometry, disciplined typographic index.",
    palettes:[
      { id:"signal-red", label:"Signal Red", swatches:["#F9F9F7", "#FFFFFF", "#0B0B0B", "#E6321E"] },
      { id:"bauhaus-blue", label:"Bauhaus Blue", swatches:["#F7F8FA", "#FFFFFF", "#0A0C12", "#0047FF"] },
      { id:"zurich-yellow", label:"Zurich Ochre", swatches:["#FAFAF6", "#FFFFFF", "#0B0B0B", "#C98A00"] },
      { id:"monolith-noir", label:"Monolith Noir", swatches:["#0D0D0D", "#171717", "#F7F7F5", "#FF3B24"] },
    ],
  },
  {
    id:"luxury-commerce",
    label:"Luxury Commerce",
    usage:"Boutique Retail · Fragrance · Objects",
    summary:"Quiet, tactile boutique storefront on warm stone and parchment surfaces with architectural product framing, understated uppercase labels, and serene bag flow.",
    tokens:"Warm stone canvas, parchment surfaces, hairline borders, restrained uppercase tracking, generous whitespace.",
    palettes:[
      { id:"sand-espresso", label:"Sand Espresso", swatches:["#F5F2EC", "#EBE6DC", "#1C1B19", "#7C6245"] },
      { id:"alabaster-olive", label:"Alabaster Olive", swatches:["#F6F5F0", "#EAE8DF", "#1B1E18", "#3A4A30"] },
      { id:"porcelain-burgundy", label:"Porcelain Burgundy", swatches:["#FAF6F4", "#EFE8E4", "#211618", "#7A2838"] },
      { id:"obsidian-champagne", label:"Obsidian Champagne", swatches:["#131210", "#1D1B18", "#F3EEE6", "#C8A97E"] },
    ],
  },
  {
    id:"developer-docs",
    label:"Developer Docs",
    usage:"API Reference · SDK Guides · Tech Docs",
    summary:"Ultra-legible 3-column documentation and API reference layout with left navigation tree, crisp syntax-highlighted code panels, SDK switchers, and live playground.",
    tokens:"Clean doc canvas, 1px hairline dividers, dark ink code surfaces, monospace HTTP method badges, high-contrast prose.",
    palettes:[
      { id:"crisp-sky", label:"Crisp Sky", swatches:["#FFFFFF", "#F8FAFC", "#0F172A", "#0EA5E9"] },
      { id:"mint-console", label:"Mint Console", swatches:["#FFFFFF", "#F4FBF8", "#0B1F1A", "#059669"] },
      { id:"paper-violet", label:"Paper Violet", swatches:["#FFFFFF", "#F8F7FC", "#151226", "#7C3AED"] },
      { id:"midnight-code", label:"Midnight Code", swatches:["#0B1120", "#111A2E", "#E2E8F0", "#38BDF8"] },
    ],
  },
  {
    id:"analytics-dashboard",
    label:"Analytics Dashboard",
    usage:"Telemetry · Observability · BI Consoles",
    summary:"High-density operational dashboard with compact sidebar, KPI sparkline strip, interactive SVG area/bar charts, timeframe toggles, and drill-down event table.",
    tokens:"Crisp card surfaces, 1px hairlines, tabular-nums everywhere, semantic status pills, clean hover tooltips.",
    palettes:[
      { id:"clean-cobalt", label:"Clean Cobalt", swatches:["#FAFAFA", "#FFFFFF", "#111827", "#2563EB"] },
      { id:"emerald-ops", label:"Emerald Ops", swatches:["#F9FBFA", "#FFFFFF", "#0F1C17", "#059669"] },
      { id:"slate-violet", label:"Slate Violet", swatches:["#FAFAFC", "#FFFFFF", "#141224", "#6D28D9"] },
      { id:"carbon-pulse", label:"Carbon Pulse", swatches:["#0B0E14", "#131823", "#F3F6FA", "#3B82F6"] },
    ],
  },
  {
    id:"playful-consumer",
    label:"Playful Consumer",
    usage:"Collaborative Apps · Notes · Personal Tools",
    summary:"Warm, tactile consumer workspace with creamy canvas, crisp ink outlines, friendly rounded geometry, lively color accents, and expressive vector spot art.",
    tokens:"Warm cream surface, 1.5px crisp ink borders, generous radii 14-20px, cheerful accent badges and tactile interactions.",
    palettes:[
      { id:"sunflower-coral", label:"Sunflower Coral", swatches:["#FFFCF7", "#FFFFFF", "#1E1D1B", "#FF6B57"] },
      { id:"meadow-mint", label:"Meadow Mint", swatches:["#F7FCF9", "#FFFFFF", "#16221C", "#16A34A"] },
      { id:"berry-sky", label:"Berry Sky", swatches:["#FCF8FF", "#FFFFFF", "#1F162B", "#7C3AED"] },
      { id:"peach-cobalt", label:"Peach Cobalt", swatches:["#FFFBF5", "#FFFFFF", "#1C1D26", "#2563EB"] },
    ],
  },
  {
    id:"neo-brutalist",
    label:"Neo-Brutalist",
    usage:"Creator Drops · Indie Events · Launches",
    summary:"Unapologetic neo-brutalist web UI with bold 2px ink borders, hard zero-blur offset shadows, punchy saturated color blocks, and crisp conversion cards.",
    tokens:"2px solid ink borders, 4px 4px 0 hard offset shadows, high-impact display type, punchy saturated blocks.",
    palettes:[
      { id:"acid-yellow", label:"Acid Yellow", swatches:["#FFFDF7", "#FFFFFF", "#111111", "#FFE600"] },
      { id:"electric-pink", label:"Electric Pink", swatches:["#FFF8FC", "#FFFFFF", "#111111", "#FF7AD9"] },
      { id:"mint-pop", label:"Mint Pop", swatches:["#F5FFF9", "#FFFFFF", "#111111", "#2EE59D"] },
      { id:"cobalt-poster", label:"Cobalt Poster", swatches:["#F5F8FF", "#FFFFFF", "#111111", "#528BFF"] },
    ],
  },
  {
    id:"research-lab",
    label:"Research Lab",
    usage:"AI Research · Frontier Models · Papers",
    summary:"Scholarly frontier research aesthetic blending atmospheric terminal typography, geometric vector sigils, hairline benchmark indices, and structured paper reading.",
    tokens:"Deep atmospheric or parchment canvas, monospace telemetry metadata, classical/technical type pairing, 1px hairline grids.",
    palettes:[
      { id:"obsidian-phosphor", label:"Obsidian Phosphor", swatches:["#0B0D0C", "#131715", "#E9EFEA", "#6EE7B7"] },
      { id:"parchment-crimson", label:"Parchment Crimson", swatches:["#F4EFE6", "#EAE2D3", "#1A1715", "#A62626"] },
      { id:"terminal-amber", label:"Terminal Amber", swatches:["#0D0B08", "#18140E", "#F5ECDC", "#F59E0B"] },
      { id:"cobalt-archive", label:"Cobalt Archive", swatches:["#090D16", "#111827", "#E6EEF8", "#60A5FA"] },
    ],
  },
  {
    id:"heritage-maison",
    label:"Heritage Maison",
    usage:"Artisanal Maison · Lookbooks · Bespoke",
    summary:"Warm equestrian and silk-atelier heritage aesthetic with classical serif headlines, fine saddle-stitched craftsmanship accents, lookbook framing, and bespoke customization.",
    tokens:"Sunlit ivory and warm atelier surfaces, refined serif display, understated uppercase tracking, tactile leather/metal swatches.",
    palettes:[
      { id:"saddle-ochre", label:"Saddle Ochre", swatches:["#FAF6F0", "#F2EAE0", "#221811", "#C85A17"] },
      { id:"ivory-forest", label:"Ivory Forest", swatches:["#F9F8F3", "#EFECE2", "#18211B", "#214E34"] },
      { id:"silk-burgundy", label:"Silk Burgundy", swatches:["#FAF5F5", "#F1E6E6", "#241417", "#8B2635"] },
      { id:"espresso-gold", label:"Espresso Gold", swatches:["#15110E", "#211B16", "#F5EDE3", "#C99A4E"] },
    ],
  },
  {
    id:"kinetic-studio",
    label:"Kinetic Studio",
    usage:"Creative Agency · Interactive Portfolios",
    summary:"Award-caliber creative agency showcase with monumental display typography, asymmetrical showcase grids, sculptural visuals, and interactive case-study comparisons.",
    tokens:"High-contrast gallery canvas, sculptural oversized display scale, crisp rule lines, tactile hover transitions.",
    palettes:[
      { id:"noir-lime", label:"Noir Lime", swatches:["#0A0A0A", "#151515", "#F4F4F0", "#C8FF00"] },
      { id:"gallery-vermilion", label:"Gallery Vermilion", swatches:["#F6F5F1", "#FFFFFF", "#111111", "#FF3D1F"] },
      { id:"ultraviolet-night", label:"Ultraviolet Night", swatches:["#0C0A18", "#16132B", "#F3F1FF", "#A855F7"] },
      { id:"chalk-cobalt", label:"Chalk Cobalt", swatches:["#F5F7FA", "#FFFFFF", "#0D1321", "#2563EB"] },
    ],
  },
  {
    id:"ai-copilot",
    label:"AI Copilot",
    usage:"AI Assistants · Agent Workbenches · Chat",
    summary:"Serene conversational AI workspace pairing a focused prompt canvas, collapsible reasoning trace, live split artifact pane, and curated workflow library.",
    tokens:"Calm paper or obsidian shell, subtle hairline panes, legible conversational rhythm, crisp composer and artifact controls.",
    palettes:[
      { id:"warm-stone", label:"Warm Stone", swatches:["#FAF9F6", "#FFFFFF", "#1C1B18", "#C96442"] },
      { id:"midnight-iris", label:"Midnight Iris", swatches:["#0D0E12", "#161821", "#F2F4F8", "#818CF8"] },
      { id:"ice-emerald", label:"Ice Emerald", swatches:["#F7FAF9", "#FFFFFF", "#111D19", "#059669"] },
      { id:"slate-sky", label:"Slate Sky", swatches:["#F8FAFC", "#FFFFFF", "#0F172A", "#0284C7"] },
    ],
  },
  {
    id:"bento-showcase",
    label:"Bento Showcase",
    usage:"Consumer Apps · Feature Grids · Launches",
    summary:"Modular bento-grid product showcase with tactile rounded tiles, live embedded micro-widgets inside cards, crisp typography, and release changelog page.",
    tokens:"Soft tinted canvas, elevated rounded bento cards (16-24px), subtle inner borders, balanced multi-span grid.",
    palettes:[
      { id:"porcelain-indigo", label:"Porcelain Indigo", swatches:["#F5F6FA", "#FFFFFF", "#11131A", "#4F46E5"] },
      { id:"obsidian-cyan", label:"Obsidian Cyan", swatches:["#090B10", "#131722", "#F4F7FB", "#06B6D4"] },
      { id:"cloud-coral", label:"Cloud Coral", swatches:["#FAF7F5", "#FFFFFF", "#1D1615", "#EA580C"] },
      { id:"mint-graphite", label:"Mint Graphite", swatches:["#F4F8F6", "#FFFFFF", "#121D18", "#10B981"] },
    ],
  },
  {
    id:"boutique-hospitality",
    label:"Boutique Hospitality",
    usage:"Hotels · Retreats · Travel Booking",
    summary:"Warm architectural hospitality and slow-travel aesthetic with graceful serif headlines, sunlit scenes, calm stay search, and clear itemized suite reservation.",
    tokens:"Sunlit linen canvas, refined serif display, generous padding, quiet hairline dividers, crisp booking controls.",
    palettes:[
      { id:"terracotta-linen", label:"Terracotta Linen", swatches:["#F8F4EE", "#FFFFFF", "#231E1A", "#B55D3B"] },
      { id:"coastal-slate", label:"Coastal Slate", swatches:["#F4F7F8", "#FFFFFF", "#172226", "#2B6B7C"] },
      { id:"olive-villa", label:"Olive Villa", swatches:["#F6F6F0", "#FFFFFF", "#1E2219", "#5C6F47"] },
      { id:"twilight-amber", label:"Twilight Amber", swatches:["#141210", "#1F1C18", "#F5EFE6", "#D4954B"] },
    ],
  },
  {
    id:"modern-healthcare",
    label:"Modern Healthcare",
    usage:"Telehealth · Clinics · Patient Portals",
    summary:"Calm, high-trust modern clinical interface with airy tinted surfaces, accessible contrast, intuitive triage slot booking, and clear biomarker trend tracking.",
    tokens:"Soothing tinted canvas, crisp white cards, accessible semantic status indicators, clean sans typography, tabular lab values.",
    palettes:[
      { id:"clinical-teal", label:"Clinical Teal", swatches:["#F7FAFA", "#FFFFFF", "#102427", "#0F766E"] },
      { id:"serene-blue", label:"Serene Blue", swatches:["#F6F9FC", "#FFFFFF", "#0F1E33", "#2563EB"] },
      { id:"botanical-sage", label:"Botanical Sage", swatches:["#F7FAF7", "#FFFFFF", "#16241B", "#2E7D57"] },
      { id:"warm-plum", label:"Warm Plum", swatches:["#FAF7F9", "#FFFFFF", "#251722", "#862E63"] },
    ],
  },
  {
    id:"course-academy",
    label:"Course Academy",
    usage:"Courses · Cohorts · Learning Platforms",
    summary:"Structured online education platform with clear track filters, syllabus previews, lesson progress rings, readable notes, and interactive knowledge checks.",
    tokens:"Light academic or night-study surfaces, crisp progress rings, clear module hierarchy, high-legibility prose width.",
    palettes:[
      { id:"campus-indigo", label:"Campus Indigo", swatches:["#F8F9FC", "#FFFFFF", "#131726", "#4338CA"] },
      { id:"studio-emerald", label:"Studio Emerald", swatches:["#F6FAF8", "#FFFFFF", "#112019", "#047857"] },
      { id:"warm-ochre", label:"Warm Ochre", swatches:["#FBF9F4", "#FFFFFF", "#1F1A12", "#C26D1F"] },
      { id:"night-study", label:"Night Study", swatches:["#0E1118", "#171C28", "#EEF2F9", "#60A5FA"] },
    ],
  },
  {
    id:"curated-marketplace",
    label:"Curated Marketplace",
    usage:"Marketplaces · Directories · Listings",
    summary:"Clean two-sided discovery marketplace with pill category filters, search/sort controls, crisp listing cards with save toggles, and instant booking summary.",
    tokens:"Airy neutral canvas, tactile pill filters, crisp card ratios, high-contrast action buttons, clear pricing breakdown.",
    palettes:[
      { id:"crisp-rose", label:"Crisp Rose", swatches:["#FFFFFF", "#F8F8F8", "#18181B", "#E11D48"] },
      { id:"market-forest", label:"Market Forest", swatches:["#FFFFFF", "#F5F8F6", "#142019", "#15803D"] },
      { id:"cobalt-bazaar", label:"Cobalt Bazaar", swatches:["#FFFFFF", "#F5F7FB", "#121A2B", "#1D4ED8"] },
      { id:"amber-craft", label:"Amber Craft", swatches:["#FFFDF9", "#F7F3EB", "#1F1912", "#C25E0A"] },
    ],
  },
  {
    id:"conversion-saas",
    label:"Conversion SaaS",
    usage:"Growth Landing · Pricing · Onboarding",
    summary:"High-clarity B2B marketing and pricing experience with live interactive product tabs, ROI savings estimator, billing-cycle toggle, and seat-based pricing matrix.",
    tokens:"Crisp light or obsidian canvas, subtle mesh highlight, confident display headings, tabular pricing numerals, clear tier contrast.",
    palettes:[
      { id:"electric-blue", label:"Electric Blue", swatches:["#FFFFFF", "#F5F8FF", "#0F172A", "#2563EB"] },
      { id:"emerald-growth", label:"Emerald Growth", swatches:["#FFFFFF", "#F3FAF6", "#0D2018", "#059669"] },
      { id:"violet-scale", label:"Violet Scale", swatches:["#FFFFFF", "#F7F5FF", "#16112B", "#6D28D9"] },
      { id:"obsidian-mint", label:"Obsidian Mint", swatches:["#090D12", "#111822", "#F1F5F9", "#10B981"] },
    ],
  },
];

const UI_TEMPLATE_MAP = Object.fromEntries(UI_TEMPLATES.map(t => [t.id, t]));
const UI_TEMPLATE_SUBS = {
  auto:"AI picks",
  ...Object.fromEntries(UI_TEMPLATES.map(t => [t.id, t.label])),
};

function templateById(id) {
  return UI_TEMPLATE_MAP[String(id || "").toLowerCase()] || null;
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

function rulesText() {
  const sections = UI_TEMPLATES.map(t => {
    const file = templateFile(t.id);
    const hasFile = fs.existsSync(file);
    const paletteText = t.palettes.map(p => `${p.label} (\`${p.id}\`: bg ${p.swatches[0]}, surface ${p.swatches[1]}, ink ${p.swatches[2]}, accent ${p.swatches[3]})`).join("; ");
    return [
      `### ${t.label} (\`${t.id}\`)`,
      `- **Best for:** ${t.usage}`,
      `- **Visual language:** ${t.summary}`,
      `- **Core tokens:** ${t.tokens}`,
      `- **Color palettes:** ${paletteText}`,
      ...(hasFile ? [`- **Reference HTML (MIT):** \`${file}\``] : []),
    ].join("\n");
  }).join("\n\n");

  return `# PenEcho UI Design Templates (MIT License)

When the person picks a UI Design template (and optionally a color palette), they are specifying the **visual language, color system, layout rhythm, typography, surface/border craft, and interaction feel** they want for their requirement.

## How to use a template

1. **Inspect the chosen reference HTML file first** (listed below) — including its \`html[data-palette="<paletteId>"]\` token block if a specific color palette was chosen — so you capture the exact palette, typographic scale/tracking, border weights, spacing rhythm, and component polish.
2. **MIT-safe & original branding only:** All templates are MIT-licensed. Never copy or mention real third-party brands, trademarks, or logos unless the person explicitly asked for their own brand.
3. **Replace all demo content with the person's actual requirement.** Never leave template brand names, placeholder titles, or meta labels ("Hero Title", "Feature Description", "Design System"). Let the UI itself communicate through concise, authentic copy and working controls.
4. **Keep it focused:** design only the screens the request needs (default to 1–2 focused pages with natural in-app navigation unless they asked for more).
5. **Target output (no Canvas unless asked):**
   - If the person asked to build or style code in their project, apply this exact design system directly in their codebase.
   - Otherwise, design standalone, self-contained HTML page(s) directly as \`name.html\` in the Line's \`files/<line>/\` folder (zero external network requests). **Do NOT use \`.explorer.html\` and do NOT place the HTML on a Canvas (\`.penecho.json\`) unless the person explicitly asked to design on Canvas.**
   - Link each designed HTML page clearly in your result (e.g. \`[Landing page](../../files/<line>/landing.html)\`) so the person can select, view, and interact with every page directly in the Line detail page.

## Templates

${sections}
`;
}

// A copy is read and compared only when its file is not as PenEcho last left it, or the text changed.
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

function installUiTemplateRules(dir) {
  return keepCopy(path.join(dir, RULES_NAME), rulesText());
}

module.exports = {
  RULES_NAME,
  TEMPLATES_DIR,
  UI_TEMPLATES,
  UI_TEMPLATE_SUBS,
  templateById,
  defaultPalette,
  paletteById,
  templateFile,
  rulesText,
  installUiTemplateRules,
};
