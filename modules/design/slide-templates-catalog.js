"use strict";
// Single-source catalog and installer for PenEcho's MIT-licensed 5-slide PPT templates
// (same keepCopy mtime/size-cached pattern as ui-templates.js and slides.js).
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { SLIDE_CARDS } = require("./slide-cards.js");

const RULES_NAME = "slide-templates.md";
const CARDS_DIR_NAME = "slide-templates";
const TEMPLATES_DIR = path.resolve(__dirname, "../../public/lines/ppt");
const MAX_CUSTOM_TEMPLATES = 60;
const MAX_HTML_BYTES = 2 * 1024 * 1024;
const MAX_THUMB_BYTES = 2 * 1024 * 1024;
const RESERVED_TEMPLATE_IDS = new Set(["auto", "new"]);
const RESERVED_TEMPLATE_LABELS = new Set(["ai picks", "auto"]);
const THUMB_MIMES = {
  "image/png":"png",
  "image/jpeg":"jpg",
  "image/jpg":"jpg",
  "image/webp":"webp",
};
const EXT_TO_MIME = {
  ".png":"image/png",
  ".jpg":"image/jpeg",
  ".jpeg":"image/jpeg",
  ".webp":"image/webp",
};

const SLIDE_TEMPLATES = [
  {
    id:"swiss-editorial",
    label:"Swiss Editorial",
    usage:"Design Reviews · Brand Systems · Architecture",
    summary:"A Swiss poster: one signal colour, black and white shapes, very large tight Helvetica, the title in a left column and the evidence beside it.",
    tokens:"1280x720 16:9, square corners, 6px black rules, tight Helvetica up to 196px, one signal colour.",
    slides:["Cover · Poster", "Chart · One message", "Statement · Three rules", "Split · Chart and figures", "Table · Ranked rows"],
    palettes:[
      { id:"zurich-vermilion", label:"Zurich Vermilion", swatches:["#F4F3EF", "#E8E7E4", "#0B0B0B", "#E6321E"] },
      { id:"grid-cobalt", label:"Grid Cobalt", swatches:["#F3F4F7", "#E7E8EC", "#0A0C12", "#0B3DF0"] },
      { id:"monolith-noir", label:"Monolith Noir", swatches:["#0D0D0D", "#191919", "#F7F7F5", "#FF4528"] },
      { id:"ochre-print", label:"Ochre Print", swatches:["#F7F1E1", "#ECE6D6", "#14110D", "#C27400"] },
    ],
  },
  {
    id:"executive-strategy",
    label:"Executive Strategy",
    usage:"Consulting · C-Suite · Transformation",
    summary:"A board paper: serif action titles, one exhibit to a slide, and a dark column on the right that says what it means.",
    tokens:"1280x720 16:9, Georgia titles with a clean sans, hairlines, value bridge, portfolio map and plan grid.",
    slides:["Cover · Board paper", "Exhibit · Value bridge", "Answer first · Three reasons", "Exhibit · Portfolio map", "Plan · Three years"],
    palettes:[
      { id:"boardroom-indigo", label:"Boardroom Indigo", swatches:["#FFFFFF", "#EEF1F9", "#141A33", "#1C2658"] },
      { id:"warm-parchment", label:"Warm Parchment", swatches:["#FBF6EC", "#F1E7D5", "#2A1B12", "#7C2F14"] },
      { id:"emerald-advisory", label:"Emerald Advisory", swatches:["#FFFFFF", "#ECF5F0", "#0F241C", "#08452F"] },
      { id:"charcoal-gold", label:"Charcoal Gold", swatches:["#16181D", "#22252C", "#F3F0E8", "#D9AB45"] },
    ],
  },
  {
    id:"annual-impact",
    label:"Annual Impact",
    usage:"ESG Reports · Nonprofits · Public Sector",
    summary:"A river landscape: the evidence stands above the shore, the finding in a calm serif below it.",
    tokens:"1280x720 16:9, Charter titles, hills and water in the palette's colours, progress rings, one warm second colour.",
    slides:["Cover · Valley", "Evidence · Chart over the shore", "Goals · Three rings", "Voice · One person", "Money · Where it went"],
    palettes:[
      { id:"botanical-sage", label:"Botanical Sage", swatches:["#FBFAF4", "#E3ECDD", "#15261C", "#1F6B45"] },
      { id:"terracotta-earth", label:"Terracotta Earth", swatches:["#FDF8F1", "#F2E1CF", "#2A1710", "#B14A24"] },
      { id:"ocean-steward", label:"Ocean Steward", swatches:["#F7FBFC", "#D8E9EF", "#0D2733", "#0B6C8C"] },
      { id:"forest-night", label:"Forest Night", swatches:["#0F1814", "#1B2A22", "#EEF4EE", "#63C78F"] },
    ],
  },
  {
    id:"venture-pitch",
    label:"Venture Pitch",
    usage:"Fundraising · Seed to Series B · Founders",
    summary:"One idea to a slide, set as large as it goes, on full fields of colour.",
    tokens:"1280x720 16:9, Futura, figures up to 300px, a curve from edge to edge, boxes in boxes, one loud accent.",
    slides:["Cover · One claim", "Problem · Then and now", "Traction · Number and curve", "Market · Box in a box", "Ask · Where the money goes"],
    palettes:[
      { id:"obsidian-violet", label:"Obsidian Violet", swatches:["#090A10", "#171925", "#F5F6FA", "#7C5CFF"] },
      { id:"chalk-electric", label:"Chalk Electric", swatches:["#FFFFFF", "#EEF1F6", "#0B1020", "#1F4BFF"] },
      { id:"emerald-velocity", label:"Emerald Velocity", swatches:["#06130E", "#10241B", "#F0F8F4", "#12B886"] },
      { id:"coral-spark", label:"Coral Spark", swatches:["#FFF4EC", "#FFE4D3", "#23110B", "#F0452A"] },
    ],
  },
  {
    id:"tech-architecture",
    label:"Tech Architecture",
    usage:"Engineering Reviews · RFCs · Cloud Systems",
    summary:"An engineering drawing sheet: framed grid, title block, monospace type, and parts joined by labelled lines.",
    tokens:"1280x720 16:9, Menlo, drawing frame with zones, thin lines, flow diagrams, options table, steps with stop rules.",
    slides:["Cover · Drawing sheet", "Flow · Parts and lines", "Measurements · Two charts", "Decision · Options compared", "Steps · Each with a stop rule"],
    palettes:[
      { id:"blueprint-cyan", label:"Blueprint Cyan", swatches:["#0C2F5E", "#123B72", "#F1F7FF", "#6FE3FF"] },
      { id:"paper-slate", label:"Paper Slate", swatches:["#F6F4EC", "#ECE9DD", "#16202B", "#C8321E"] },
      { id:"terminal-emerald", label:"Terminal Emerald", swatches:["#07140F", "#0D2119", "#E2F7EC", "#3DF59B"] },
      { id:"amber-ops", label:"Amber Ops", swatches:["#17110A", "#231A10", "#FBF0DD", "#FFA51F"] },
    ],
  },
  {
    id:"minimal-studio",
    label:"Minimal Studio",
    usage:"Creative Briefs · Brand Decks · Portfolios",
    summary:"A still life in soft daylight on the left, a few quiet words on the right.",
    tokens:"1280x720 16:9, Baskerville and Gill Sans, arches, stones and columns, hairline rows, much empty space.",
    slides:["Cover · Still life", "Idea · One sentence", "Materials · Three rows", "Numbers · Thin chart", "Next · Dates"],
    palettes:[
      { id:"warm-linen", label:"Warm Linen", swatches:["#FBF8F3", "#EADFD0", "#2E2823", "#B0653A"] },
      { id:"alabaster-ink", label:"Alabaster Ink", swatches:["#FFFFFF", "#E8E9EB", "#17191D", "#17191D"] },
      { id:"sage-stone", label:"Sage Stone", swatches:["#F8FAF6", "#D6DFD0", "#232B22", "#4F6B4A"] },
      { id:"obsidian-sand", label:"Obsidian Sand", swatches:["#161514", "#292623", "#EFE8DD", "#D9B48A"] },
    ],
  },
  {
    id:"academic-research",
    label:"Academic Research",
    usage:"Seminars · Thesis Defense · Lab Talks",
    summary:"A printed paper: book type, numbered figures and tables, and notes in the margin.",
    tokens:"1280x720 16:9, Palatino, one dark red, margin notes, captions, equations, plain ruled tables.",
    slides:["Cover · Title and abstract", "Result · Figure and notes", "Method · Equation", "Table · Results in order", "Limits · What it does not show"],
    palettes:[
      { id:"garnet-crimson", label:"Garnet Crimson", swatches:["#FFFFF8", "#F4F1E6", "#151515", "#9B1C2E"] },
      { id:"scholar-cobalt", label:"Scholar Cobalt", swatches:["#FDFDFB", "#EEF1F5", "#10151F", "#1B3F8B"] },
      { id:"botanical-folio", label:"Botanical Folio", swatches:["#FBFAF0", "#EEF0DF", "#1A2018", "#2F6235"] },
      { id:"nocturne-lab", label:"Nocturne Lab", swatches:["#111418", "#1D2228", "#ECE9E0", "#F0A8A0"] },
    ],
  },
  {
    id:"creative-lookbook",
    label:"Creative Lookbook",
    usage:"Campaigns · Fashion · Hospitality · Launches",
    summary:"A magazine: photographs to the edge of the page, very large Didone titles, and fields of one colour.",
    tokens:"1280x720 16:9, Didot up to 196px, full-height photographs, small captions, colours taken from the pictures.",
    slides:["Cover · Full photograph", "Story · Photograph and words", "Statement · Field of colour", "Pieces · List and photograph", "Materials · Swatches"],
    palettes:[
      { id:"espresso-ochre", label:"Espresso Ochre", swatches:["#F6EFE4", "#E9DCC8", "#2B1A10", "#B4531F"] },
      { id:"silk-burgundy", label:"Silk Burgundy", swatches:["#FBF4F1", "#F0DFDB", "#33101A", "#8A1C3B"] },
      { id:"noir-champagne", label:"Noir Champagne", swatches:["#12110F", "#211F1B", "#F4ECDD", "#D8B878"] },
      { id:"coastal-cobalt", label:"Coastal Cobalt", swatches:["#F5F6F3", "#DDE5EC", "#0E1E3A", "#1D4ED8"] },
    ],
  },
  {
    id:"workshop-playbook",
    label:"Workshop Playbook",
    usage:"Training · Team Offsites · Playbooks",
    summary:"A workshop wall: sticky notes, taped sheets and hand lettering on a bright ground.",
    tokens:"1280x720 16:9, marker lettering, paper sheets with tape, notes in three colours, a clock, large plain charts.",
    slides:["Cover · The wall", "Agenda · Path", "Exercise · With a clock", "Data · What we saw", "Promise · Who does what"],
    palettes:[
      { id:"sunflower-coral", label:"Sunflower Coral", swatches:["#FFC93C", "#FFFDF6", "#231A0E", "#E8442E"] },
      { id:"meadow-emerald", label:"Meadow Emerald", swatches:["#1F9D6B", "#FFFEF7", "#0E2419", "#0F7A4F"] },
      { id:"cobalt-citrus", label:"Cobalt Citrus", swatches:["#2B59F0", "#FFFFFF", "#0C1536", "#2B59F0"] },
      { id:"berry-lavender", label:"Berry Lavender", swatches:["#CBB4F5", "#FFFCFF", "#25103B", "#B0246E"] },
    ],
  },
  {
    id:"healthcare",
    label:"Healthcare report",
    usage:"Life Sciences · Clinical · Pharma Market",
    summary:"A therapy report in capsules and rounded panels: humanist type, clinical green, one warm highlight.",
    tokens:"1280x720 16:9, Optima, one rounded panel behind the content, capsule figures, forecast charts, numbered highlights.",
    slides:["Cover · Tray of capsules", "Chart · With three capsules", "Overview · Six facts", "Comparison · Two charts", "Highlights · Hub and list"],
    palettes:[
      { id:"clinical-emerald", label:"Clinical Emerald", swatches:["#FFFFFF", "#EAF4EF", "#16312A", "#12805C"] },
      { id:"cobalt-diagnostics", label:"Cobalt Diagnostics", swatches:["#FFFFFF", "#E8F0FA", "#0F2438", "#0A5FC2"] },
      { id:"slate-biotech", label:"Slate Biotech", swatches:["#FBFAF8", "#ECEAE6", "#1E2430", "#3A4A66"] },
      { id:"obsidian-genomics", label:"Obsidian Genomics", swatches:["#0B1218", "#15222D", "#EBF3F8", "#1FCBBD"] },
    ],
  },
  {
    id:"investor",
    label:"Investor update",
    usage:"Board Decks · Quarterly Earnings · Strategy",
    summary:"Results for shareholders: an engraved cover, a dark title band, ruled ledgers and plain bars.",
    tokens:"1280x720 16:9, Arial, title band with a bold lead phrase, ruled figures, columns of charts and status, accounts table, bridge.",
    slides:["Cover · Engraved", "Figures · Ledger", "Columns · Charts and status", "Accounts · Table", "Outlook · Bridge"],
    palettes:[
      { id:"corporate-navy", label:"Corporate Navy", swatches:["#FFFFFF", "#F1F4F8", "#0D1B2E", "#0B5DAA"] },
      { id:"royal-ledger", label:"Royal Ledger", swatches:["#FFFFFF", "#F4F2FA", "#1B1430", "#4B2A99"] },
      { id:"forest-capital", label:"Forest Capital", swatches:["#FCFBF6", "#F0F1E8", "#14241B", "#1B6B46"] },
      { id:"midnight-board", label:"Midnight Board", swatches:["#0B111C", "#141D2C", "#F0F4FA", "#6EA8FF"] },
    ],
  },
  {
    id:"market",
    label:"Market chartbook",
    usage:"Macro Research · Institutional · Data-Dense",
    summary:"A dense chartbook: a dark gutter with the section name, condensed type, and many small exact charts.",
    tokens:"1280x720 16:9, condensed sans, section gutter, tag pill, six small charts, returns quilt, rate strip.",
    slides:["Cover · Arrow of lines", "Equities · Two panels", "Economy · Six small charts", "Returns · Quilt", "Rates · Quotes and a curve"],
    palettes:[
      { id:"institutional-blue", label:"Institutional Blue", swatches:["#FFFFFF", "#EFF3F7", "#101820", "#1C7FD6"] },
      { id:"macro-olive", label:"Macro Olive", swatches:["#FBFAF4", "#EEF0E3", "#161A12", "#5E8B2A"] },
      { id:"amber-commodities", label:"Amber Commodities", swatches:["#FFFDF8", "#F8EFDF", "#1D1812", "#C96A06"] },
      { id:"terminal-slate", label:"Terminal Slate", swatches:["#0C1016", "#171E28", "#ECF1F7", "#3DB5FF"] },
    ],
  },
  {
    id:"keynote-launch",
    label:"Keynote Launch",
    usage:"Product Reveals · Stage Keynotes · Hardware",
    summary:"A dark stage: the product's name, one number or one picture fills the screen.",
    tokens:"1280x720 16:9, Helvetica up to 500px, soft stage light, product on a transparent ground, bento proof.",
    slides:["Cover · Name and product", "Number · As large as the stage", "Parts · Around the product", "Proof · Bento", "Close · Price and day"],
    palettes:[
      { id:"obsidian-cobalt", label:"Obsidian Cobalt", swatches:["#050608", "#14171E", "#F7F8FA", "#2E8BFF"] },
      { id:"studio-titanium", label:"Studio Titanium", swatches:["#F2F2F5", "#FFFFFF", "#17181B", "#0066D6"] },
      { id:"midnight-ember", label:"Midnight Ember", swatches:["#080607", "#1A1415", "#FCF6F2", "#FF5A26"] },
      { id:"ivory-sage", label:"Ivory Sage", swatches:["#F4F5EF", "#FFFFFF", "#17201A", "#1C7A58"] },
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

function isInsideAsar(filePath) {
  return /([\\/])app\.asar\1/.test(String(filePath || ""));
}

// Packaged Electron builds keep assets inside app.asar, which external agent file tools cannot read.
// Resolve unpacked preview sheets in app.asar.unpacked when present (matching browser-call.js / orch-call.js).
function resolveUnpackedAsarPath(filePath, exists = fs.existsSync) {
  const value = String(filePath || "");
  if (!value) return value;
  const unpacked = value.replace(/([\\/])app\.asar\1/, "$1app.asar.unpacked$1");
  if (unpacked !== value) {
    try { if (exists(unpacked)) return unpacked; } catch { /* Keep original path. */ }
  }
  return value;
}

function templateSheetFile(id, { templatesDir = TEMPLATES_DIR, exists = fs.existsSync } = {}) {
  const t = templateById(id);
  if (!t) return "";
  return resolveUnpackedAsarPath(path.join(templatesDir, `${t.id}-sheet.jpg`), exists);
}

function templateCardPath(dir, id) {
  const t = templateById(id);
  if (!t || !dir) return "";
  return path.join(dir, CARDS_DIR_NAME, `${t.id}.md`);
}

function templateCardText(id, { templatesDir = TEMPLATES_DIR, exists = fs.existsSync } = {}) {
  const t = templateById(id);
  if (!t) return "";
  const spec = SLIDE_CARDS[t.id] || SLIDE_CARDS["executive-strategy"];
  const sheet = templateSheetFile(t.id, { templatesDir, exists });
  // Only expose preview paths that external OS file tools can actually open (never raw app.asar paths).
  const hasSheet = Boolean(sheet) && !isInsideAsar(sheet) && exists(sheet);
  const paletteLines = t.palettes.map((p, i) =>
    `- \`${p.id}\`${i === 0 ? " *(default)*" : ""} — **${p.label}**: bg \`${p.swatches[0]}\`, surface \`${p.swatches[1]}\`, ink \`${p.swatches[2]}\`, accent \`${p.swatches[3]}\``
  ).join("\n");

  return `# ${t.label} (\`${t.id}\`) — Slide Design Card

- **Best for:** ${t.usage}
- **Style:** ${t.summary}
- **Title:** up to ${spec.titleLimit} characters
- **Charts:** ${spec.axis}. \`color:1\` to \`color:5\` are the palette's chart colours in order, so the deck follows its palette; write a hex only when the data needs its own colour.

## Every slide

Root: \`<div class="slide" data-penecho-slide data-penecho-template="${t.id}" data-penecho-palette="<palette-id>" data-penecho-deck="<deck name>">\`, the cover \`class="slide cover"\`, with \`<script src="penecho-slide-charts.js"></script>\` in the head. PenEcho inlines the Master CSS, the palette and the \`SC\` chart library: do **not** read the gallery HTML or write theme CSS.

Every slide but the cover: ${spec.frame} The title goes inside \`.hd\` and the source line inside \`.ft\`, where the master places them.

## Color Palettes

${paletteLines}

## 5 Slides to Start From

${spec.skeletons.map((text, i) => `${i + 1}. ${text}`).join("\n")}

\`×3\` repeats the element before it. Pick, mix and repeat these to fit the content; any other arrangement of the same parts works too.

## Rules
- Use \`SC.bar\` / \`SC.line\` / \`SC.donut\` / \`SC.bridge\` for all data charts (native editable PowerPoint charts).
- Keep visible text in real elements (never \`::before\`/\`::after\`), no external URLs, no CSS transforms, original user data only.${hasSheet ? `\n- **Optional 1-glance visual preview (vision models only — skip if text-only):** \`${sheet}\`` : ""}
`;
}

function failure(code, message, status = 400) {
  return Object.assign(new Error(message), { code, status });
}

function cleanLine(value, max = 160) {
  return String(value ?? "").replace(/[\r\n\t]+/g, " ").replace(/[·<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

function cleanUsage(value, max = 140) {
  return String(value ?? "").replace(/[\r\n\t]+/g, " ").replace(/[<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

function cleanText(value, max = 600) {
  return String(value ?? "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

function slugifyId(value) {
  return String(value ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

function titleFromSlug(slug) {
  return String(slug || "")
    .split("-")
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ") || "Custom Slide Template";
}

function isReservedLabel(label) {
  return RESERVED_TEMPLATE_LABELS.has(String(label || "").trim().toLowerCase());
}

function normalizeHex(raw) {
  const s = String(raw || "").trim();
  const m6 = s.match(/^#([0-9a-fA-F]{6})$/);
  if (m6) return `#${m6[1].toUpperCase()}`;
  const m3 = s.match(/^#([0-9a-fA-F]{3})$/);
  if (m3) {
    const [r, g, b] = m3[1].toUpperCase().split("");
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return "";
}

function cleanPalettes(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const label = cleanLine(item.label || item.id, 48);
    const id = slugifyId(item.id || label);
    if (!id || seen.has(id)) continue;
    const rawSwatches = Array.isArray(item.swatches) ? item.swatches : [];
    const bg = normalizeHex(rawSwatches[0]) || "#F8FAFC";
    const surface = normalizeHex(rawSwatches[1]) || "#FFFFFF";
    const ink = normalizeHex(rawSwatches[2]) || "#0F172A";
    const accent = normalizeHex(rawSwatches[3]) || "#2563EB";
    seen.add(id);
    out.push({ id, label:label || titleFromSlug(id), swatches:[bg, surface, ink, accent] });
    if (out.length >= 6) break;
  }
  return out;
}

function cleanSlides(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map(s => cleanText(s, 64))
    .filter(Boolean)
    .slice(0, 20);
}

function extractTitleFromHtml(html) {
  const m = String(html || "").match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!m) return "";
  return cleanLine(m[1].replace(/<[^>]+>/g, ""), 60);
}

function resolveDiscoveredLabel(html, id, takenLabels) {
  const isAvailable = cand => Boolean(cand) && !isReservedLabel(cand) && !takenLabels.has(cand.toLowerCase());
  const title = extractTitleFromHtml(html);
  if (isAvailable(title)) return title;
  const fallback = cleanLine(titleFromSlug(id), 60) || "Custom Template";
  if (isAvailable(fallback)) return fallback;
  const formatTagged = (tag = "") => {
    const suffix = ` (${id}${tag})`;
    if (fallback.length + suffix.length <= 60) return `${fallback}${suffix}`;
    if (suffix.length <= 48) return `${fallback.slice(0, Math.max(1, 60 - suffix.length)).trimEnd()}${suffix}`;
    const head = fallback.slice(0, 16).trimEnd();
    const budget = Math.max(4, 60 - head.length - 3 - tag.length);
    return `${head} (${id.slice(0, budget)}${tag})`;
  };
  let candidate = formatTagged("");
  for (let n = 2; !isAvailable(candidate); n += 1) {
    candidate = formatTagged(`-${n}`);
  }
  return candidate;
}

function extractPalettesFromHtml(html) {
  const src = String(html || "");
  const out = [];
  const seen = new Set();
  const blockRe = /html\[data-palette\s*=\s*["']([a-z0-9-]+)["']\]\s*\{([^}]*)\}/gi;
  let match;
  while ((match = blockRe.exec(src)) !== null) {
    const id = slugifyId(match[1]);
    if (!id || seen.has(id)) continue;
    const body = match[2] || "";
    const pick = names => {
      for (const n of names) {
        const vm = body.match(new RegExp(`--${n}\\s*:\\s*(#[0-9a-fA-F]{3,6})\\b`, "i"));
        if (vm) {
          const hex = normalizeHex(vm[1]);
          if (hex) return hex;
        }
      }
      return "";
    };
    const bg = pick(["bg", "canvas", "page", "paper", "bg-canvas", "background"]) || "#F8FAFC";
    const surface = pick(["surface", "s1", "card", "panel", "raised", "bg-surface", "bg-card"]) || bg;
    const ink = pick(["ink", "text", "fg", "ink-1", "text-primary"]) || "#0F172A";
    const accent = pick(["accent", "ac", "primary", "brand", "link", "accent-1"]) || "#2563EB";
    seen.add(id);
    out.push({ id, label:titleFromSlug(id), swatches:[bg, surface, ink, accent] });
    if (out.length >= 6) break;
  }
  return out;
}

function extractSlidesFromHtml(html) {
  const src = String(html || "");
  const tagRe = /<(?:section|div|article)\b([^>]*\bclass\s*=\s*["'][^"']*\bslide\b[^"']*["'][^>]*)>/gi;
  const hits = [];
  let m;
  while ((m = tagRe.exec(src)) !== null) {
    hits.push({ attrs:m[1] || "", start:m.index, end:tagRe.lastIndex });
    if (hits.length >= 20) break;
  }
  if (!hits.length) return ["Slide 1"];
  return hits.map((hit, i) => {
    const attrTitle = hit.attrs.match(/\bdata-slide-title\s*=\s*["']([^"']+)["']/i)?.[1];
    if (attrTitle && cleanText(attrTitle, 64)) return cleanText(attrTitle, 64);
    const nextStart = hits[i + 1] ? hits[i + 1].start : Math.min(src.length, hit.end + 4000);
    const slice = src.slice(hit.end, nextStart);
    const heading = slice.match(/<h[12][^>]*>([\s\S]*?)<\/h[12]>/i)?.[1];
    const cleaned = heading ? cleanText(heading.replace(/<[^>]+>/g, " "), 56) : "";
    return cleaned || `Slide ${i + 1}`;
  });
}

const SLIDE_PREVIEW_BRIDGE = `<script>(()=>{const root=document.documentElement,q=new URLSearchParams(location.search);const setPal=p=>{if(p)root.setAttribute("data-palette",p);};const qp=q.get("palette");if(qp)setPal(qp);const slides=[...document.querySelectorAll(".slide")];const total=slides.length;let cur=Math.max(1,Math.min(total||1,Math.round(Number(q.get("slide"))||1)));const hasScale=Boolean(document.getElementById("scale")||document.querySelector(".stage-scale"));const fit=()=>{if(!total||hasScale)return;const s=slides[cur-1];if(!s)return;const w=s.offsetWidth||1280,h=s.offsetHeight||720;if(w<400||h<200)return;const k=Math.min((innerWidth-16)/w,(innerHeight-16)/h);if(Number.isFinite(k)&&k>0){s.style.transformOrigin="center center";s.style.transform="scale("+Math.max(.05,Math.min(2,k))+")";}};const show=n=>{if(!total)return;n=Math.round(Number(n));if(!Number.isFinite(n))return;cur=Math.max(1,Math.min(total,n));slides.forEach((s,i)=>{const on=i+1===cur;s.classList.toggle("on",on);s.classList.toggle("is-active",on);s.style.display=on?"":"none";if(on&&getComputedStyle(s).display==="none")s.style.display="block";});if(q.get("embed")==="1"&&!hasScale){document.body.style.margin="0";document.body.style.overflow="hidden";document.body.style.display="grid";document.body.style.placeItems="center";document.body.style.minHeight="100vh";}fit();try{window.parent?.postMessage({type:"penecho-slide-state",slide:cur,total,title:slides[cur-1]?.dataset?.slideTitle||"",palette:root.getAttribute("data-palette")||""},"*");}catch{}};if(total){show(cur);addEventListener("resize",fit);}addEventListener("message",e=>{const m=e?.data;if(!m||typeof m!=="object")return;if((m.type==="penecho-slide-palette"||m.type==="penecho-ui-palette")&&typeof m.palette==="string")setPal(m.palette);else if(m.type==="penecho-slide-go")show(m.slide);else if(m.type==="penecho-slide-step")show(cur+(Number(m.delta)||0));});})();</script>`;

function injectSlidePreviewBridge(html) {
  const src = String(html ?? "");
  if (src.includes("penecho-slide-go")) return src;
  if (/<\/body>/i.test(src)) return src.replace(/<\/body>/i, m => `${SLIDE_PREVIEW_BRIDGE}${m}`);
  if (/<\/html>/i.test(src)) return src.replace(/<\/html>/i, m => `${SLIDE_PREVIEW_BRIDGE}${m}`);
  return `${src}${SLIDE_PREVIEW_BRIDGE}`;
}

function parseThumbDataUrl(dataUrl) {
  const str = String(dataUrl || "").trim();
  const m = str.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!m) throw failure("BAD_THUMB", "Thumbnail must be a PNG, JPEG, or WebP image.", 400);
  const mime = m[1].toLowerCase();
  const ext = THUMB_MIMES[mime];
  const buf = Buffer.from(m[2].replace(/\s+/g, ""), "base64");
  if (!buf.length) throw failure("BAD_THUMB", "Thumbnail image is empty.", 400);
  if (buf.length > MAX_THUMB_BYTES) throw failure("THUMB_TOO_LARGE", "Thumbnail image must be 2 MB or smaller.", 413);
  return { ext, mime:mime === "image/jpg" ? "image/jpeg" : mime, buffer:buf };
}

function writeFileAtomic(targetPath, data, encoding) {
  const tmp = `${targetPath}.${process.pid}.${Date.now()}.${crypto.randomBytes(3).toString("hex")}.tmp`;
  try {
    if (encoding) fs.writeFileSync(tmp, data, encoding);
    else fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, targetPath);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch { /* ignore cleanup error */ }
    throw err;
  }
}

function formatCustomSlideSection(t, resolveFile) {
  const file = typeof resolveFile === "function" ? resolveFile(t.id) : "";
  const hasFile = Boolean(file) && fs.existsSync(file);
  const paletteText = Array.isArray(t.palettes) && t.palettes.length
    ? t.palettes.map(p => `${p.label} (\`${p.id}\`: bg ${p.swatches[0]}, surface ${p.swatches[1]}, ink ${p.swatches[2]}, accent ${p.swatches[3]})`).join("; ")
    : "";
  const slideText = Array.isArray(t.slides) && t.slides.length ? t.slides.join(" → ") : "";
  return [
    `### ${t.label} (\`${t.id}\`)`,
    ...(t.usage ? [`- **Best for:** ${t.usage}`] : []),
    ...(t.summary ? [`- **Visual language:** ${t.summary}`] : []),
    ...(t.tokens ? [`- **Core tokens:** ${t.tokens}`] : []),
    ...(slideText ? [`- **Slide rhythm (${t.slides.length}):** ${slideText}`] : []),
    ...(paletteText ? [`- **Color palettes:** ${paletteText}`] : []),
    ...(hasFile ? [`- **Reference HTML (Custom):** \`${file}\``] : []),
  ].join("\n");
}

function rulesText(customTemplates = [], resolveCustomFile = null) {
  const sections = SLIDE_TEMPLATES.map(t => {
    const paletteText = t.palettes.map(p => `${p.label} (\`${p.id}\`: ${p.swatches[0]}/${p.swatches[3]})`).join(", ");
    return `- **${t.label}** (\`${t.id}\`) — ${t.usage} | Rhythm: ${t.slides.join(" → ")} | Palettes: ${paletteText} | Card: \`${CARDS_DIR_NAME}/${t.id}.md\``;
  }).join("\n");
  const customList = Array.isArray(customTemplates) ? customTemplates.filter(Boolean) : [];
  const customBlock = customList.length
    ? `\n\n## Custom Slide Templates (Your Instance)\n\nFor custom slide templates, inspect the Reference HTML file directly to match its exact 16:9 visual language, palette tokens, typography, and layout rhythm, and follow \`ppt-slides.md\` for delivery and \`SC\` chart rules.\n\n${customList.map(t => formatCustomSlideSection(t, resolveCustomFile)).join("\n\n")}`
    : "";

  return `# PenEcho PPT Slide Templates (MIT License)

All ${SLIDE_TEMPLATES.length} built-in templates have **auto-injected Master CSS + 4 color palettes** via \`data-penecho-template="<id>" data-penecho-palette="<paletteId>"\`.

## Fast Workflow (low tokens, consistent deck)

1. Read \`ppt-slides.md\` for delivery, \`SC\` chart API, and PPTX rules.
2. Read **only** the chosen built-in template's compact design card at \`${CARDS_DIR_NAME}/<id>.md\` (~50 lines with exact palette tokens and 5 semantic HTML layout skeletons), or inspect the custom template's Reference HTML listed below.
3. Write \`<deck>.slide-01.html\`, \`<deck>.slide-02.html\`, … using the template's visual language and \`SC.bar\`/\`SC.line\`/\`SC.donut\`. Vary compositions across the deck and use only the user's real data (no third-party brands).

## Template Index (${SLIDE_TEMPLATES.length} Styles × 5 Pages × 4 Color Palettes)

${sections}${customBlock}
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

function installSlideTemplateRules(dir, slideTemplates = null) {
  if (slideTemplates && typeof slideTemplates.installRules === "function") return slideTemplates.installRules(dir);
  let changed = keepCopy(path.join(dir, RULES_NAME), rulesText());
  for (const t of SLIDE_TEMPLATES) {
    if (keepCopy(templateCardPath(dir, t.id), templateCardText(t.id))) changed = true;
  }
  return changed;
}

// Per-instance custom Slide template store (<stateDir>/slide-templates/).
// Symmetric with createUiTemplates in ui-templates.js.
function createSlideTemplates({ directory } = {}) {
  const customDir = path.resolve(directory, "slide-templates");
  const indexFile = path.join(customDir, "index.json");
  let items = null;
  let ver = 0;
  let dirStamp = "";

  const insideCustomDir = filePath => {
    const resolved = path.resolve(filePath);
    return resolved.startsWith(customDir + path.sep) ? resolved : "";
  };

  const htmlPathFor = id => {
    const clean = slugifyId(id);
    if (!clean || clean !== String(id)) return "";
    return insideCustomDir(path.join(customDir, `${clean}.html`));
  };

  const findThumbOnDisk = (id, hintExt = "") => {
    const clean = slugifyId(id);
    if (!clean || clean !== String(id)) return "";
    const exts = [...new Set([hintExt, "png", "jpg", "jpeg", "webp"].filter(Boolean))];
    for (const ext of exts) {
      for (const name of [`${clean}.thumb.${ext}`, `${clean}.${ext}`]) {
        const candidate = insideCustomDir(path.join(customDir, name));
        if (candidate && fs.existsSync(candidate)) {
          try { if (fs.statSync(candidate).isFile()) return candidate; } catch { /* skip */ }
        }
      }
    }
    return "";
  };

  const removeThumbsFor = (id, keepPath = "") => {
    const clean = slugifyId(id);
    if (!clean) return;
    const keepResolved = keepPath ? path.resolve(keepPath) : "";
    for (const ext of ["png", "jpg", "jpeg", "webp"]) {
      for (const name of [`${clean}.thumb.${ext}`, `${clean}.${ext}`]) {
        const candidate = insideCustomDir(path.join(customDir, name));
        if (candidate && candidate !== keepResolved) {
          try { fs.unlinkSync(candidate); } catch { /* not present */ }
        }
      }
    }
  };

  const save = () => {
    ver += 1;
    fs.mkdirSync(customDir, { recursive:true });
    const serialized = (items || []).map(t => ({
      id:t.id,
      label:t.label,
      usage:t.usage || "",
      summary:t.summary || "",
      tokens:t.tokens || "",
      slides:Array.isArray(t.slides) && t.slides.length ? t.slides : ["Slide 1"],
      palettes:Array.isArray(t.palettes) ? t.palettes : [],
      ...(t.thumbExt ? { thumbExt:t.thumbExt } : {}),
      updatedAt:t.updatedAt || Date.now(),
    }));
    writeFileAtomic(indexFile, JSON.stringify({ templates:serialized }, null, 2), "utf8");
    dirStamp = `${versionOf(fs.statSync(customDir, { throwIfNoEntry:false }))}|${versionOf(fs.statSync(indexFile, { throwIfNoEntry:false }))}`;
  };

  const load = () => {
    const curStamp = `${versionOf(fs.statSync(customDir, { throwIfNoEntry:false }))}|${versionOf(fs.statSync(indexFile, { throwIfNoEntry:false }))}`;
    if (items && curStamp === dirStamp) return items;
    let saved = [];
    try {
      const parsed = JSON.parse(fs.readFileSync(indexFile, "utf8"));
      if (Array.isArray(parsed?.templates)) saved = parsed.templates;
    } catch { /* No index yet. */ }

    const out = [];
    const seen = new Set();
    const seenLabels = new Set(SLIDE_TEMPLATES.map(t => t.label.toLowerCase()));
    for (const raw of saved) {
      if (!raw || typeof raw !== "object") continue;
      const id = slugifyId(raw.id);
      if (!id || RESERVED_TEMPLATE_IDS.has(id) || SLIDE_TEMPLATE_MAP[id] || seen.has(id)) continue;
      const htmlPath = htmlPathFor(id);
      if (!htmlPath || !fs.existsSync(htmlPath)) continue;
      const thumbPath = findThumbOnDisk(id, raw.thumbExt || "");
      const thumbExt = thumbPath ? path.extname(thumbPath).slice(1).toLowerCase() : "";
      const slides = cleanSlides(raw.slides);
      const label = cleanLine(raw.label, 60) || titleFromSlug(id);
      seen.add(id);
      seenLabels.add(label.toLowerCase());
      out.push({
        id,
        label,
        usage:cleanUsage(raw.usage, 140),
        summary:cleanText(raw.summary, 600),
        tokens:cleanText(raw.tokens, 600),
        slides:slides.length ? slides : ["Slide 1"],
        palettes:cleanPalettes(raw.palettes),
        thumbExt,
        hasThumb:Boolean(thumbPath),
        custom:true,
        updatedAt:Number(raw.updatedAt) || 0,
      });
    }

    // Auto-discover standalone .html files dropped directly into <stateDir>/slide-templates/.
    let entries = [];
    try { entries = fs.readdirSync(customDir, { withFileTypes:true }); } catch { entries = []; }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const ent of entries) {
      if (!ent.isFile() || !ent.name.endsWith(".html") || ent.name.startsWith(".")) continue;
      const stem = ent.name.slice(0, -5);
      const id = slugifyId(stem);
      if (!id || id !== stem || RESERVED_TEMPLATE_IDS.has(id) || SLIDE_TEMPLATE_MAP[id] || seen.has(id)) continue;
      const fullPath = htmlPathFor(id);
      if (!fullPath) continue;
      let html = "";
      let stat = null;
      try {
        stat = fs.statSync(fullPath);
        if (stat.size > MAX_HTML_BYTES) continue;
        html = fs.readFileSync(fullPath, "utf8");
      } catch { continue; }
      const thumbPath = findThumbOnDisk(id);
      const label = resolveDiscoveredLabel(html, id, seenLabels);
      seen.add(id);
      seenLabels.add(label.toLowerCase());
      out.push({
        id,
        label,
        usage:"Custom slide template",
        summary:"",
        tokens:"",
        slides:extractSlidesFromHtml(html),
        palettes:extractPalettesFromHtml(html),
        thumbExt:thumbPath ? path.extname(thumbPath).slice(1).toLowerCase() : "",
        hasThumb:Boolean(thumbPath),
        custom:true,
        updatedAt:Math.round(stat?.mtimeMs || Date.now()),
      });
    }

    const prevSig = items ? JSON.stringify(items.map(x => [x.id, x.label, x.usage, x.updatedAt])) : "";
    const nextSig = JSON.stringify(out.map(x => [x.id, x.label, x.usage, x.updatedAt]));
    if (items && prevSig !== nextSig) ver += 1;
    items = out;
    dirStamp = curStamp;
    return items;
  };

  const customList = () => load().map(t => ({
    ...t,
    slides:[...(t.slides || ["Slide 1"])],
    palettes:t.palettes.map(p => ({ ...p, swatches:[...p.swatches] })),
  }));
  const all = () => [...SLIDE_TEMPLATES, ...customList()];
  const get = id => {
    const key = String(id || "").trim().toLowerCase();
    if (!key) return null;
    if (SLIDE_TEMPLATE_MAP[key]) return SLIDE_TEMPLATE_MAP[key];
    return load().find(t => t.id === key) || null;
  };
  const byLabel = label => {
    const want = String(label || "").trim().toLowerCase();
    if (!want) return null;
    const bi = SLIDE_TEMPLATES.find(t => t.label.toLowerCase() === want || t.id === want);
    if (bi) return bi;
    return load().find(t => t.label.toLowerCase() === want || t.id === want) || null;
  };
  const resolveFile = id => {
    const key = String(id || "").trim().toLowerCase();
    if (!key) return "";
    if (SLIDE_TEMPLATE_MAP[key]) return templateFile(key);
    const custom = load().find(t => t.id === key);
    if (!custom) return "";
    const p = htmlPathFor(custom.id);
    return p && fs.existsSync(p) ? p : "";
  };
  const resolveThumb = id => {
    const key = String(id || "").trim().toLowerCase();
    const custom = load().find(t => t.id === key);
    if (!custom) return "";
    return findThumbOnDisk(custom.id, custom.thumbExt);
  };
  const resolveDefaultPalette = id => {
    const t = get(id);
    return t?.palettes?.[0] || null;
  };
  const resolvePaletteById = (id, colorId) => {
    const t = get(id);
    if (!t || !colorId) return null;
    const want = String(colorId).trim().toLowerCase();
    return (t.palettes || []).find(p => p.id === want || p.label.toLowerCase() === want) || null;
  };
  const subsMap = () => ({
    auto:"AI picks",
    ...Object.fromEntries(SLIDE_TEMPLATES.map(t => [t.id, t.label])),
    ...Object.fromEntries(load().map(t => [t.id, t.label])),
  });

  function create(body = {}) {
    const list = load();
    if (list.length >= MAX_CUSTOM_TEMPLATES) {
      throw failure("TOO_MANY", `PenEcho keeps at most ${MAX_CUSTOM_TEMPLATES} custom slide templates. Remove one first.`, 409);
    }
    const label = cleanLine(body.label, 60);
    if (!label) throw failure("NO_LABEL", "Give this template a name.", 400);
    const html = typeof body.html === "string" ? body.html : "";
    if (!html.trim()) throw failure("NO_HTML", "Upload or paste the template HTML.", 400);
    if (Buffer.byteLength(html, "utf8") > MAX_HTML_BYTES) {
      throw failure("HTML_TOO_LARGE", "Template HTML must be 2 MB or smaller.", 413);
    }
    let id = slugifyId(body.id || label);
    if (!id) id = `custom-${crypto.randomBytes(4).toString("hex")}`;
    const htmlPath = htmlPathFor(id);
    if (!htmlPath || RESERVED_TEMPLATE_IDS.has(id) || SLIDE_TEMPLATE_MAP[id] || list.some(t => t.id === id) || fs.existsSync(htmlPath)) {
      throw failure("ID_TAKEN", `A template with id "${id}" already exists.`, 409);
    }
    if (isReservedLabel(label)) {
      throw failure("NAME_RESERVED", `The name "${label}" is reserved for automatic selection.`, 400);
    }
    if (SLIDE_TEMPLATES.some(t => t.label.toLowerCase() === label.toLowerCase()) || list.some(t => t.label.toLowerCase() === label.toLowerCase())) {
      throw failure("NAME_TAKEN", `There is already a template named "${label}".`, 409);
    }

    const thumb = body.thumbDataUrl ? parseThumbDataUrl(body.thumbDataUrl) : null;
    const palettes = body.palettes !== undefined ? cleanPalettes(body.palettes) : extractPalettesFromHtml(html);
    const slides = body.slides !== undefined ? cleanSlides(body.slides) : extractSlidesFromHtml(html);

    fs.mkdirSync(customDir, { recursive:true });
    try {
      fs.writeFileSync(htmlPath, html, { encoding:"utf8", flag:"wx" });
    } catch (err) {
      if (err && err.code === "EEXIST") throw failure("ID_TAKEN", `A template with id "${id}" already exists.`, 409);
      throw err;
    }
    let thumbExt = "";
    if (thumb) {
      thumbExt = thumb.ext;
      const thumbPath = insideCustomDir(path.join(customDir, `${id}.thumb.${thumb.ext}`));
      try {
        writeFileAtomic(thumbPath, thumb.buffer);
      } catch (err) {
        try { fs.unlinkSync(htmlPath); } catch { /* ignore cleanup error */ }
        throw err;
      }
    }
    const entry = {
      id,
      label,
      usage:cleanUsage(body.usage, 140),
      summary:cleanText(body.summary, 600),
      tokens:cleanText(body.tokens, 600),
      slides:slides.length ? slides : ["Slide 1"],
      palettes,
      thumbExt,
      hasThumb:Boolean(thumbExt),
      custom:true,
      updatedAt:Date.now(),
    };
    list.push(entry);
    save();
    return viewOf(entry);
  }

  function update(id, body = {}) {
    const key = String(id || "").trim().toLowerCase();
    if (SLIDE_TEMPLATE_MAP[key]) throw failure("BUILT_IN", "Built-in templates cannot be modified.", 403);
    const list = load();
    const mine = list.find(t => t.id === key);
    if (!mine) throw failure("NOT_FOUND", "That custom slide template was not found.", 404);

    let nextLabel = mine.label;
    if (body.label !== undefined) {
      const label = cleanLine(body.label, 60);
      if (!label) throw failure("NO_LABEL", "Give this template a name.", 400);
      if (isReservedLabel(label)) {
        throw failure("NAME_RESERVED", `The name "${label}" is reserved for automatic selection.`, 400);
      }
      if (SLIDE_TEMPLATES.some(t => t.label.toLowerCase() === label.toLowerCase()) || list.some(t => t !== mine && t.label.toLowerCase() === label.toLowerCase())) {
        throw failure("NAME_TAKEN", `There is already a template named "${label}".`, 409);
      }
      nextLabel = label;
    }

    const nextUsage = body.usage !== undefined ? cleanUsage(body.usage, 140) : mine.usage;
    const nextSummary = body.summary !== undefined ? cleanText(body.summary, 600) : mine.summary;
    const nextTokens = body.tokens !== undefined ? cleanText(body.tokens, 600) : mine.tokens;

    let nextHtml = null;
    const targetHtmlPath = htmlPathFor(mine.id);
    if (body.html !== undefined) {
      const html = typeof body.html === "string" ? body.html : "";
      if (!html.trim()) throw failure("NO_HTML", "Template HTML cannot be empty.", 400);
      if (Buffer.byteLength(html, "utf8") > MAX_HTML_BYTES) {
        throw failure("HTML_TOO_LARGE", "Template HTML must be 2 MB or smaller.", 413);
      }
      nextHtml = html;
    }

    const nextThumb = !body.removeThumb && body.thumbDataUrl ? parseThumbDataUrl(body.thumbDataUrl) : null;

    let nextPalettes = mine.palettes;
    if (body.palettes !== undefined) {
      nextPalettes = cleanPalettes(body.palettes);
    } else if (nextHtml !== null) {
      let prevHtml = "";
      try { prevHtml = fs.readFileSync(targetHtmlPath, "utf8"); } catch { /* not present */ }
      const extracted = extractPalettesFromHtml(nextHtml);
      if (extracted.length || extractPalettesFromHtml(prevHtml).length || !mine.palettes || !mine.palettes.length) {
        nextPalettes = extracted;
      }
    }

    let nextSlides = mine.slides;
    if (body.slides !== undefined) {
      const cleaned = cleanSlides(body.slides);
      nextSlides = cleaned.length ? cleaned : ["Slide 1"];
    } else if (nextHtml !== null) {
      nextSlides = extractSlidesFromHtml(nextHtml);
    }

    if (nextHtml !== null) {
      fs.mkdirSync(customDir, { recursive:true });
      writeFileAtomic(targetHtmlPath, nextHtml, "utf8");
    }

    let nextThumbExt = mine.thumbExt;
    let nextHasThumb = mine.hasThumb;
    if (body.removeThumb) {
      removeThumbsFor(mine.id);
      nextThumbExt = "";
      nextHasThumb = false;
    } else if (nextThumb) {
      fs.mkdirSync(customDir, { recursive:true });
      const thumbPath = insideCustomDir(path.join(customDir, `${mine.id}.thumb.${nextThumb.ext}`));
      writeFileAtomic(thumbPath, nextThumb.buffer);
      removeThumbsFor(mine.id, thumbPath);
      nextThumbExt = nextThumb.ext;
      nextHasThumb = true;
    }

    mine.label = nextLabel;
    mine.usage = nextUsage;
    mine.summary = nextSummary;
    mine.tokens = nextTokens;
    mine.slides = nextSlides;
    mine.palettes = nextPalettes;
    mine.thumbExt = nextThumbExt;
    mine.hasThumb = nextHasThumb;
    mine.updatedAt = Date.now();
    save();
    return viewOf(mine);
  }

  function remove(id) {
    const key = String(id || "").trim().toLowerCase();
    if (SLIDE_TEMPLATE_MAP[key]) throw failure("BUILT_IN", "Built-in templates cannot be deleted.", 403);
    const list = load();
    const at = list.findIndex(t => t.id === key);
    if (at < 0) return false;
    const [removed] = list.splice(at, 1);
    const htmlPath = htmlPathFor(removed.id);
    if (htmlPath) { try { fs.unlinkSync(htmlPath); } catch { /* already gone */ } }
    removeThumbsFor(removed.id);
    save();
    return true;
  }

  function readHtml(id) {
    const file = resolveFile(id);
    const key = String(id || "").trim().toLowerCase();
    if (!file || SLIDE_TEMPLATE_MAP[key]) return null;
    try { return fs.readFileSync(file, "utf8"); } catch { return null; }
  }

  function readThumb(id) {
    const file = resolveThumb(id);
    if (!file) return null;
    try {
      const stat = fs.statSync(file);
      const buffer = fs.readFileSync(file);
      const ext = path.extname(file).toLowerCase();
      return { buffer, mime:EXT_TO_MIME[ext] || "application/octet-stream", stat };
    } catch { return null; }
  }

  const viewOf = t => ({
    id:t.id,
    label:t.label,
    usage:t.usage || "",
    summary:t.summary || "",
    tokens:t.tokens || "",
    slides:Array.isArray(t.slides) && t.slides.length ? [...t.slides] : ["Slide 1"],
    slideCount:Array.isArray(t.slides) && t.slides.length ? t.slides.length : 1,
    palettes:Array.isArray(t.palettes) ? t.palettes.map(p => ({ ...p, swatches:[...p.swatches] })) : [],
    custom:true,
    hasThumb:Boolean(t.hasThumb && findThumbOnDisk(t.id, t.thumbExt)),
    updatedAt:t.updatedAt || 0,
  });

  const views = () => load().map(viewOf);
  const rulesTextWithCustom = () => rulesText(load(), resolveFile);
  const installRules = dir => {
    let changed = keepCopy(path.join(dir, RULES_NAME), rulesTextWithCustom());
    for (const t of SLIDE_TEMPLATES) {
      if (keepCopy(templateCardPath(dir, t.id), templateCardText(t.id))) changed = true;
    }
    return changed;
  };

  return {
    directory:customDir,
    all,
    customList,
    views,
    get,
    byLabel,
    templateFile:resolveFile,
    thumbFile:resolveThumb,
    defaultPalette:resolveDefaultPalette,
    paletteById:resolvePaletteById,
    subsMap,
    create,
    update,
    remove,
    readHtml,
    readThumb,
    rulesText:rulesTextWithCustom,
    installRules,
    version:() => { load(); return ver; },
  };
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
  isInsideAsar,
  resolveUnpackedAsarPath,
  templateCardPath,
  templateCardText,
  rulesText,
  installSlideTemplateRules,
  createSlideTemplates,
  extractPalettesFromHtml,
  extractTitleFromHtml,
  extractSlidesFromHtml,
  resolveDiscoveredLabel,
  injectSlidePreviewBridge,
  slugifyId,
};
