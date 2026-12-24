"use strict";
// Single-source catalog and installer for PenEcho's MIT-licensed UI Design templates
// (same keepCopy mtime/size-cached pattern as slides.js and prototype-rules.js).
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { isInsideAsar, resolveUnpackedAsarPath, resolveDiscoveredLabel } = require("./slide-templates-catalog.js");

const RULES_NAME = "ui-templates.md";
const TEMPLATES_DIR = path.resolve(__dirname, "../../public/lines/ui-templates");
const MAX_CUSTOM_TEMPLATES = 60;
const MAX_HTML_BYTES = 2 * 1024 * 1024;
const MAX_THUMB_BYTES = 2 * 1024 * 1024;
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

const UI_TEMPLATES = [
  {
    id:"precision-saas",
    label:"Precision SaaS",
    usage:"B2B SaaS · Workspaces · Issue Tracking",
    summary:"Keyboard-driven issue tracker in three panes: dense rows, a command palette over the list, a burn-up line, one accent for the current row.",
    tokens:"System sans 13px, 1px lines, radius 6-8px, keys J K C S P and Cmd+K.",
    palettes:[
      { id:"obsidian-indigo", label:"Obsidian Indigo", swatches:["#08090A", "#0E0F12", "#F1F2F4", "#7C86F0"] },
      { id:"slate-emerald", label:"Slate Emerald", swatches:["#070B0A", "#0C1211", "#EEF5F2", "#2BC48E"] },
      { id:"graphite-amber", label:"Graphite Amber", swatches:["#0A0908", "#12110F", "#F6F3EE", "#F2A93B"] },
      { id:"chalk-violet", label:"Chalk Violet", swatches:["#FBFBFD", "#F3F4F7", "#16181D", "#5B5BD6"] },
    ],
  },
  {
    id:"hardware-showcase",
    label:"Hardware Showcase",
    usage:"Consumer Hardware · Industrial Product",
    summary:"One product photograph fills the screen and the page explains the camera by turning its parts: aperture, dial, lens, finish.",
    tokens:"Light Helvetica in very large sizes, near-black ground, engraved rings as controls, full-bleed photographs.",
    palettes:[
      { id:"titanium-cobalt", label:"Titanium Cobalt", swatches:["#101012", "#F5F5F7", "#1D1D1F", "#0071E3"] },
      { id:"obsidian-signal", label:"Obsidian Signal", swatches:["#101012", "#17171B", "#F5F5F7", "#FF5B1F"] },
      { id:"silver-sage", label:"Silver Sage", swatches:["#101211", "#F2F5F3", "#151C19", "#2F7A57"] },
      { id:"bronze-ivory", label:"Bronze Ivory", swatches:["#11100F", "#F7F3EE", "#1F1A17", "#A85C29"] },
    ],
  },
  {
    id:"fintech-clarity",
    label:"Fintech Clarity",
    usage:"Payments · Treasury · Financial Apps",
    summary:"The balance is the headline. Money flows in and out as coloured bands, a payment is one sentence you fill in, then the ledger.",
    tokens:"SF Pro Display up to 212px, tabular figures, tinted fill-in fields, hairline table, no cards.",
    palettes:[
      { id:"aurora-indigo", label:"Aurora Indigo", swatches:["#FFFFFF", "#F4F3FF", "#14123A", "#4B3BFF"] },
      { id:"nordic-teal", label:"Nordic Teal", swatches:["#FFFFFF", "#EEF8F6", "#0B292B", "#0A857A"] },
      { id:"cobalt-ledger", label:"Cobalt Ledger", swatches:["#FFFFFF", "#EFF4FF", "#0C1B3A", "#1F5AE8"] },
      { id:"midnight-cyan", label:"Midnight Cyan", swatches:["#07111F", "#0E1D31", "#EEF6FC", "#1FB6E0"] },
    ],
  },
  {
    id:"editorial-magazine",
    label:"Editorial Magazine",
    usage:"Longform Publishing · Journals · Essays",
    summary:"A printed cover on screen: masthead behind the photograph, contents with page numbers, then a long essay with a drop capital.",
    tokens:"Bodoni 72 display, text serif at reading width, hairlines, wide margins.",
    palettes:[
      { id:"alabaster-vermilion", label:"Alabaster Vermilion", swatches:["#F6F2EA", "#E0DCD4", "#191512", "#C2381F"] },
      { id:"newsprint-forest", label:"Newsprint Forest", swatches:["#F1F1EA", "#DBDCD5", "#131A16", "#1F5B43"] },
      { id:"linen-cobalt", label:"Linen Cobalt", swatches:["#F8F6F1", "#E1E0DD", "#141A2A", "#1F48B0"] },
      { id:"nocturne-ochre", label:"Nocturne Ochre", swatches:["#161310", "#2C2925", "#F3ECDF", "#E0964F"] },
    ],
  },
  {
    id:"swiss-grid",
    label:"Swiss Grid",
    usage:"Design Studios · Architecture · Portfolios",
    summary:"A poster made of moving quarter circles, then a programme set on twelve columns. G shows the grid.",
    tokens:"Bold Helvetica, three flat colours, heavy rules, no radius, no shadow.",
    palettes:[
      { id:"signal-red", label:"Signal Red", swatches:["#F4F3EF", "#DDDCD8", "#0B0B0B", "#E6321E"] },
      { id:"bauhaus-blue", label:"Bauhaus Blue", swatches:["#F3F4F7", "#FFC61A", "#0A0C12", "#0B3DF0"] },
      { id:"zurich-yellow", label:"Zurich Ochre", swatches:["#FAFAF6", "#E2E2DE", "#0B0B0B", "#FFC400"] },
      { id:"monolith-noir", label:"Monolith Noir", swatches:["#0D0D0D", "#1B1B1B", "#F7F7F5", "#FF3B24"] },
    ],
  },
  {
    id:"luxury-commerce",
    label:"Luxury Commerce",
    usage:"Boutique Retail · Fragrance · Objects",
    summary:"A tall photograph stays while the words pass beside it: the scent hour by hour, bottles drawn to scale, a quiet bag.",
    tokens:"Futura capitals with wide spacing at small sizes, amber photography, almost no controls.",
    palettes:[
      { id:"sand-espresso", label:"Sand Espresso", swatches:["#F1E9DE", "#DDD4CA", "#2B1B12", "#8A4A22"] },
      { id:"alabaster-olive", label:"Alabaster Olive", swatches:["#EFEDE1", "#DAD9CD", "#20241A", "#4B5A34"] },
      { id:"porcelain-burgundy", label:"Porcelain Burgundy", swatches:["#F5EBE8", "#E1D5D3", "#2B1216", "#7A2838"] },
      { id:"obsidian-champagne", label:"Obsidian Champagne", swatches:["#16110D", "#2C2621", "#F1E6D7", "#D8B27F"] },
    ],
  },
  {
    id:"developer-docs",
    label:"Developer Docs",
    usage:"API Reference · SDK Guides · Tech Docs",
    summary:"Prose on the left and one code bench on the right that follows the paragraph you read. Run it and a real result appears.",
    tokens:"System sans 17px with SF Mono, dark bench at full height, method in front of the path.",
    palettes:[
      { id:"crisp-sky", label:"Crisp Sky", swatches:["#FFFFFF", "#F1F6FA", "#0E1A2B", "#0369A1"] },
      { id:"mint-console", label:"Mint Console", swatches:["#FFFFFF", "#EFF8F4", "#0B1F1A", "#047857"] },
      { id:"paper-violet", label:"Paper Violet", swatches:["#FFFFFF", "#F6F3FC", "#1A1430", "#6D28D9"] },
      { id:"midnight-code", label:"Midnight Code", swatches:["#0B1120", "#131D33", "#E6EDF7", "#4CC2FF"] },
    ],
  },
  {
    id:"analytics-dashboard",
    label:"Analytics Dashboard",
    usage:"Telemetry · Observability · BI Consoles",
    summary:"A week of traffic as one wide chart. Drag a window over it and every number, region, heat map and route below follows.",
    tokens:"Helvetica with monospaced figures, hairline divisions instead of cards, one accent and one alert colour.",
    palettes:[
      { id:"clean-cobalt", label:"Clean Cobalt", swatches:["#FFFFFF", "#F3F5F9", "#10141D", "#1D4ED8"] },
      { id:"emerald-ops", label:"Emerald Ops", swatches:["#FCFDFC", "#EFF5F2", "#0F1C17", "#047857"] },
      { id:"slate-violet", label:"Slate Violet", swatches:["#FDFDFE", "#F3F1F9", "#141224", "#6D28D9"] },
      { id:"carbon-pulse", label:"Carbon Pulse", swatches:["#0A0D13", "#141A25", "#F0F4FA", "#3B82F6"] },
    ],
  },
  {
    id:"playful-consumer",
    label:"Playful Consumer",
    usage:"Collaborative Apps · Notes · Personal Tools",
    summary:"Clay characters are the buttons. Each one names a day, and the month fills up with them.",
    tokens:"Rounded sans, soft flat colours, 28px radius, springy motion, modelled 3D figures.",
    palettes:[
      { id:"sunflower-coral", label:"Sunflower Coral", swatches:["#FFD043", "#FFF4D2", "#3A1D00", "#FF5B3D"] },
      { id:"meadow-mint", label:"Meadow Mint", swatches:["#7FE0AE", "#E4FBEF", "#07331F", "#0B7A4B"] },
      { id:"berry-sky", label:"Berry Sky", swatches:["#C7B2FF", "#F2ECFF", "#2A1259", "#6A2BE8"] },
      { id:"peach-cobalt", label:"Peach Cobalt", swatches:["#FFB394", "#FFEDE4", "#101F63", "#2546E0"] },
    ],
  },
  {
    id:"neo-brutalist",
    label:"Neo-Brutalist",
    usage:"Creator Drops · Indie Events · Launches",
    summary:"Concert tickets across the page: print, holes, a stub that tears off into your pocket, stickers you can move.",
    tokens:"Arial Black with Courier, 4px black borders, hard shadows, flat loud colours.",
    palettes:[
      { id:"acid-yellow", label:"Acid Yellow", swatches:["#FFE600", "#FFFDF2", "#111111", "#FF4B2B"] },
      { id:"electric-pink", label:"Electric Pink", swatches:["#FF7AD9", "#FFF7FC", "#111111", "#2B37FF"] },
      { id:"mint-pop", label:"Mint Pop", swatches:["#2EE59D", "#F5FFF9", "#111111", "#FF5CA8"] },
      { id:"cobalt-poster", label:"Cobalt Poster", swatches:["#5B8CFF", "#F5F8FF", "#111111", "#FFDD33"] },
    ],
  },
  {
    id:"research-lab",
    label:"Research Lab",
    usage:"AI Research · Frontier Models · Papers",
    summary:"A paper whose model runs behind the title. Drag the numbers inside the sentences and the field and the figure change.",
    tokens:"Charter 20px, one reading column with side notes, set equations, dark ground.",
    palettes:[
      { id:"obsidian-phosphor", label:"Obsidian Phosphor", swatches:["#090C0A", "#121814", "#E9EFEA", "#A9F26B"] },
      { id:"parchment-crimson", label:"Parchment Crimson", swatches:["#F4EFE6", "#E9E1D2", "#1A1715", "#A62626"] },
      { id:"terminal-amber", label:"Terminal Amber", swatches:["#0D0B08", "#19140D", "#F5ECDC", "#FFB020"] },
      { id:"cobalt-archive", label:"Cobalt Archive", swatches:["#070C18", "#0F1828", "#E6EEF8", "#7DB4FF"] },
    ],
  },
  {
    id:"heritage-maison",
    label:"Heritage Maison",
    usage:"Artisanal Maison · Lookbooks · Bespoke",
    summary:"Engraved plates of a few objects, and a leather tag that takes your initials in gold.",
    tokens:"Baskerville small capitals, copperplate line art, leather grain, gold foil.",
    palettes:[
      { id:"saddle-ochre", label:"Saddle Ochre", swatches:["#F7EFE2", "#A9561F", "#2A1A10", "#C2561A"] },
      { id:"ivory-forest", label:"Ivory Forest", swatches:["#F4F1E4", "#2B5A41", "#16221B", "#1F4D34"] },
      { id:"silk-burgundy", label:"Silk Burgundy", swatches:["#F8EEEA", "#7E2434", "#2B1316", "#8A2433"] },
      { id:"espresso-gold", label:"Espresso Gold", swatches:["#1B1410", "#4A2F1E", "#F3E7D3", "#D6A552"] },
    ],
  },
  {
    id:"kinetic-studio",
    label:"Kinetic Studio",
    usage:"Creative Agency · Interactive Portfolios",
    summary:"Giant words run past a chrome form, letters stretch under the pointer, and the work is a list of names.",
    tokens:"Impact at a quarter of the window, two flat colours, outlined text, large motion.",
    palettes:[
      { id:"noir-lime", label:"Noir Lime", swatches:["#0B0B0B", "#222222", "#F4F4F0", "#C8FF00"] },
      { id:"gallery-vermilion", label:"Gallery Vermilion", swatches:["#ECE9E1", "#D6D3CC", "#111111", "#FF3D1F"] },
      { id:"ultraviolet-night", label:"Ultraviolet Night", swatches:["#140A33", "#2A2047", "#EFE9FF", "#B45CFF"] },
      { id:"chalk-cobalt", label:"Chalk Cobalt", swatches:["#2444F0", "#3A57F2", "#FFFFFF", "#FFE14A"] },
    ],
  },
  {
    id:"ai-copilot",
    label:"AI Copilot",
    usage:"AI Assistants · Agent Workbenches · Chat",
    summary:"Your document in the middle, sources on the left, suggestions on the right, each tied to the exact words by a thin wire.",
    tokens:"Athelas for the page, marker highlights, paper on a calm desk, one ask bar.",
    palettes:[
      { id:"warm-stone", label:"Warm Stone", swatches:["#DEDAD2", "#FFFFFF", "#1F1D1A", "#FFD84A"] },
      { id:"midnight-iris", label:"Midnight Iris", swatches:["#0C0D13", "#191B24", "#F0F1F6", "#4C48B8"] },
      { id:"ice-emerald", label:"Ice Emerald", swatches:["#D3E2DC", "#FFFFFF", "#10201A", "#9BEFC4"] },
      { id:"slate-sky", label:"Slate Sky", swatches:["#D3DCE7", "#FFFFFF", "#101B2C", "#A9DDFF"] },
    ],
  },
  {
    id:"bento-showcase",
    label:"Bento Showcase",
    usage:"Consumer Apps · Feature Grids · Launches",
    summary:"Nine small tools fill the window and all of them work: clock, timer, drums, colour mixer, note.",
    tokens:"SF Pro Display semibold, flat colour tiles, 26px radius, 12px gaps, nothing below the fold.",
    palettes:[
      { id:"porcelain-indigo", label:"Porcelain Indigo", swatches:["#E3E6EF", "#FFFFFF", "#12141D", "#4A4DE6"] },
      { id:"obsidian-cyan", label:"Obsidian Cyan", swatches:["#07090D", "#151A23", "#F2F6FB", "#18C4E8"] },
      { id:"cloud-coral", label:"Cloud Coral", swatches:["#EFE4DD", "#FFFFFF", "#23160F", "#EC5A2A"] },
      { id:"mint-graphite", label:"Mint Graphite", swatches:["#D6E6DE", "#FFFFFF", "#13211B", "#0C8F60"] },
    ],
  },
  {
    id:"boutique-hospitality",
    label:"Boutique Hospitality",
    usage:"Hotels · Retreats · Travel Booking",
    summary:"A house by the sea that changes with the hour, rooms behind arches, a day drawn as a curve, a calendar that adds up.",
    tokens:"Old-style serif, sunlit photography, terracotta accent, booking as a ticket.",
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
    summary:"Point at the place that hurts on a body, then pick a time. After that, the care path.",
    tokens:"Avenir Next, pale clinical tint, one white card, 44px targets, words before icons.",
    palettes:[
      { id:"clinical-teal", label:"Clinical Teal", swatches:["#BFE0DB", "#FFFFFF", "#0B3036", "#0F766E"] },
      { id:"serene-blue", label:"Serene Blue", swatches:["#C4DBF3", "#FFFFFF", "#0D2747", "#1D5FC4"] },
      { id:"botanical-sage", label:"Botanical Sage", swatches:["#C9DDC5", "#FFFFFF", "#17301D", "#2E6B43"] },
      { id:"warm-plum", label:"Warm Plum", swatches:["#EBCFDC", "#FFFFFF", "#3A1430", "#862E63"] },
    ],
  },
  {
    id:"course-academy",
    label:"Course Academy",
    usage:"Courses · Cohorts · Learning Platforms",
    summary:"The lesson fills the screen, and the weeks are a kiln temperature curve you can touch.",
    tokens:"Rockwell headings with Seravek, clay and glaze colours, chapter bar inside the picture.",
    palettes:[
      { id:"campus-indigo", label:"Campus Indigo", swatches:["#F3F1EA", "#DCDDF5", "#1C2150", "#3B3FC4"] },
      { id:"studio-emerald", label:"Studio Emerald", swatches:["#F2F2E9", "#D2E8DB", "#0F3527", "#0A7A52"] },
      { id:"warm-ochre", label:"Warm Ochre", swatches:["#FBF3E3", "#F5DDB8", "#432A10", "#BE6413"] },
      { id:"night-study", label:"Night Study", swatches:["#10131C", "#222B41", "#EDF0F8", "#7FAEFF"] },
    ],
  },
  {
    id:"curated-marketplace",
    label:"Curated Marketplace",
    usage:"Marketplaces · Directories · Listings",
    summary:"A mosaic of colour fields, each holding one object with its price tag on a string.",
    tokens:"American Typewriter, flat colour tiles, cut-out photographs, filters in one line.",
    palettes:[
      { id:"crisp-rose", label:"Crisp Rose", swatches:["#FFFFFF", "#F6F1EE", "#1D1518", "#D81B45"] },
      { id:"market-forest", label:"Market Forest", swatches:["#FFFFFF", "#F1F4EC", "#142019", "#1B6B38"] },
      { id:"cobalt-bazaar", label:"Cobalt Bazaar", swatches:["#FFFFFF", "#EFF3FA", "#121A2B", "#1D4ED8"] },
      { id:"amber-craft", label:"Amber Craft", swatches:["#FFFDF9", "#F6EFE2", "#291A0D", "#B9560A"] },
    ],
  },
  {
    id:"conversion-saas",
    label:"Conversion SaaS",
    usage:"Growth Landing · Pricing · Onboarding",
    summary:"The headline is a sentence the visitor fills in, and a till roll prints the price for it.",
    tokens:"Heavy grotesk at 92px on one strong colour, monospaced receipt, three plans in rows.",
    palettes:[
      { id:"electric-blue", label:"Electric Blue", swatches:["#1747F5", "#FFFFFF", "#0B1740", "#FFE45C"] },
      { id:"emerald-growth", label:"Emerald Growth", swatches:["#04714B", "#FFFFFF", "#07281C", "#FFD25E"] },
      { id:"violet-scale", label:"Violet Scale", swatches:["#5B21D6", "#FFFFFF", "#1C0D45", "#B8F36B"] },
      { id:"obsidian-mint", label:"Obsidian Mint", swatches:["#0B1213", "#131D1E", "#EDF7F3", "#4BF0AE"] },
    ],
  },
  {
    id:"pocket-finance",
    label:"Pocket Finance",
    usage:"Phone & Pad · Mobile Banking · Cards & Spend",
    summary:"Phone wallet: cards standing in a pocket, the week as bars, slide to pay.",
    tokens:"Rounded sans, engraved contour cards, white sheet, 70px slider.",
    palettes:[
      { id:"cobalt-vault", label:"Cobalt Vault", swatches:["#0F2A7A", "#FFFFFF", "#0C1838", "#2B5BF0"] },
      { id:"obsidian-mint", label:"Obsidian Mint", swatches:["#06100E", "#111C1A", "#EAF6F1", "#17B884"] },
      { id:"warm-sand", label:"Warm Sand", swatches:["#E9D9C2", "#FFFBF4", "#2B1C10", "#BF5A24"] },
      { id:"indigo-night", label:"Indigo Night", swatches:["#120E33", "#1D1847", "#F0EDFF", "#8F83FF"] },
    ],
  },
  {
    id:"pulse-wellness",
    label:"Pulse Wellness",
    usage:"Phone & Pad · Fitness · Habits · Sleep",
    summary:"The whole day on one dial: sleep, pulse, runs and meals. Drag the hand to read any minute, then breathe with a circle.",
    tokens:"DIN figures, radial bars, flat pastel or black ground.",
    palettes:[
      { id:"sage-morning", label:"Sage Morning", swatches:["#DDE8D8", "#F3F8F0", "#14281C", "#E4572E"] },
      { id:"carbon-volt", label:"Carbon Volt", swatches:["#0A0C0B", "#171C19", "#F0F6F1", "#C8F43A"] },
      { id:"sunrise-coral", label:"Sunrise Coral", swatches:["#FFD9C7", "#FFF1E9", "#3A1710", "#E0411F"] },
      { id:"dusk-violet", label:"Dusk Violet", swatches:["#17103A", "#241A54", "#F3EFFF", "#FF8FB1"] },
    ],
  },
  {
    id:"atlas-transit",
    label:"Atlas Transit",
    usage:"Phone & Pad · Maps · Local Discovery · Trips",
    summary:"A metro diagram you pan and pinch. Tap two stations and the route lights up over split-flap departures.",
    tokens:"Gill Sans, thick lines at 45 degrees, departure board letter by letter.",
    palettes:[
      { id:"linen-terracotta", label:"Linen Terracotta", swatches:["#F5F0E6", "#CFE0E3", "#1E1B18", "#C8502A"] },
      { id:"alpine-teal", label:"Alpine Teal", swatches:["#EEF6F6", "#C4DDE8", "#0F2326", "#0B8A8A"] },
      { id:"night-radar", label:"Night Radar", swatches:["#0A0F17", "#14263A", "#EDF3FA", "#38BDF8"] },
      { id:"botanical-moss", label:"Botanical Moss", swatches:["#EFF3E6", "#CDE0DC", "#1A2517", "#4C8A3A"] },
    ],
  },
  {
    id:"sonic-player",
    label:"Sonic Player",
    usage:"Phone & Pad · Music · Podcasts · Audio App",
    summary:"Flip through sleeves like a record crate. The cover colours the room and the words follow the song.",
    tokens:"Heavy condensed sans, full-bleed cover colour, waveform as scrubber.",
    palettes:[
      { id:"velvet-crimson", label:"Velvet Crimson", swatches:["#2A0E16", "#3F252C", "#FFF1F3", "#FF5C7A"] },
      { id:"studio-amber", label:"Studio Amber", swatches:["#2B140A", "#402A20", "#FFF3E9", "#FF9A4D"] },
      { id:"paper-indigo", label:"Paper Indigo", swatches:["#EDE6FF", "#D8D1EC", "#1B1040", "#6D3BE8"] },
      { id:"midnight-emerald", label:"Midnight Emerald", swatches:["#06211F", "#1D3735", "#E9FBF7", "#4FD1BE"] },
    ],
  },
  {
    id:"field-notes",
    label:"Field Notes",
    usage:"Phone & Pad · Notes · Tasks · Touch Workspace",
    summary:"A real notebook on a cutting mat: tabs, ruled pages, ticked lines crossed out by hand, a page to draw on.",
    tokens:"Handwriting face on a 36px line, paper, tape, three pens.",
    palettes:[
      { id:"ivory-ink", label:"Ivory Ink", swatches:["#1F5A4B", "#FBF6E9", "#1D2A4D", "#D2452D"] },
      { id:"slate-cobalt", label:"Slate Cobalt", swatches:["#2A3C5E", "#F7F9FC", "#1438A8", "#E0483A"] },
      { id:"graphite-gold", label:"Graphite Gold", swatches:["#0E0F12", "#23252B", "#F3E9CE", "#F0B429"] },
      { id:"sage-paper", label:"Sage Paper", swatches:["#5B4636", "#F2F6EC", "#17402C", "#C4532B"] },
    ],
  },
  {
    id:"table-order",
    label:"Table Order",
    usage:"Phone & Pad · Food Delivery · Local Retail",
    summary:"You look down on the table. Plates roll past as you swipe and the menu card names the one in front of you.",
    tokens:"Clarendon slab, woven cloth, overhead food photographs, one card with the bill.",
    palettes:[
      { id:"terracotta-cream", label:"Terracotta Cream", swatches:["#D8512F", "#FFF7EA", "#33160B", "#FFC94A"] },
      { id:"matcha-linen", label:"Matcha Linen", swatches:["#9DB77F", "#FBFBEF", "#17280F", "#24481C"] },
      { id:"espresso-amber", label:"Espresso Amber", swatches:["#2B1A12", "#FBEBD3", "#2B1A12", "#F09A2E"] },
      { id:"berry-porcelain", label:"Berry Porcelain", swatches:["#F3C6D3", "#FFF7F9", "#4A0F2A", "#A51450"] },
    ],
  },
  {
    id:"subscription-platform",
    label:"Subscription Platform",
    usage:"App Monetization · SDKs · Billing Infrastructure",
    summary:"A wall of paywalls in perspective asks which one you would pay for, then shows how the test ended.",
    tokens:"Tight bold Verdana, one saturated ground, phones at an angle, bars for the result.",
    palettes:[
      { id:"coral-cobalt", label:"Coral Cobalt", swatches:["#F9524F", "#FFFFFF", "#1A1030", "#1F3FE0"] },
      { id:"electric-indigo", label:"Electric Indigo", swatches:["#3D2BE0", "#FFFFFF", "#120B3A", "#FF5A36"] },
      { id:"obsidian-mint", label:"Obsidian Mint", swatches:["#0B1114", "#151E22", "#EAFBF4", "#17C98D"] },
      { id:"sunburst-ink", label:"Sunburst Ink", swatches:["#FFB81F", "#FFFDF6", "#1A1206", "#D9420B"] },
    ],
  },
  {
    id:"flagship-catalog",
    label:"Flagship Catalog",
    usage:"Product Lineup · Hardware Store · Comparison",
    summary:"The whole family stands on one floor at true scale, and the table below keeps the same columns.",
    tokens:"Medium Helvetica, neutral studio ground, finish dots, a centimetre rule, areas drawn as squares.",
    palettes:[
      { id:"studio-cobalt", label:"Studio Cobalt", swatches:["#ECEEF1", "#DDE0E5", "#15171B", "#0A5BD8"] },
      { id:"graphite-pro", label:"Graphite Pro", swatches:["#131417", "#1C1E22", "#F4F5F7", "#5AA9FF"] },
      { id:"warm-titanium", label:"Warm Titanium", swatches:["#EFE8DD", "#E2D8C8", "#221B13", "#8E5A2B"] },
      { id:"alpine-slate", label:"Alpine Slate", swatches:["#DCE7E5", "#CADAD7", "#12231F", "#14694F"] },
    ],
  },
  {
    id:"quiet-product",
    label:"Quiet Product",
    usage:"Grounded SaaS · Indie Tools · Team Docs",
    summary:"A decision log beside a pile of stones: confirmed decisions rest on the pile, open ones hang above it. Plain words, one accent.",
    tokens:"Optima, 13/15/18/36px (30px on phones), weights 400-600, hairlines, no gradients.",
    palettes:[
      { id:"paper-teal", label:"Paper Teal", swatches:["#F6F3EC", "#E7E1D4", "#1D1A17", "#0F6E66"] },
      { id:"slate-indigo", label:"Slate Indigo", swatches:["#F2F5F8", "#D5DEE7", "#141C28", "#3B49B8"] },
      { id:"oat-sienna", label:"Oat Sienna", swatches:["#F5ECDD", "#E3CDB0", "#2B1D12", "#A3421B"] },
      { id:"graphite-sage", label:"Graphite Sage", swatches:["#161817", "#232725", "#ECEEE9", "#A5CDA9"] },
    ],
  },
];

const UI_TEMPLATE_MAP = Object.fromEntries(UI_TEMPLATES.map(t => [t.id, t]));
const UI_TEMPLATE_SUBS = {
  auto:"AI picks",
  ...Object.fromEntries(UI_TEMPLATES.map(t => [t.id, t.label])),
};
const RESERVED_TEMPLATE_IDS = new Set(["auto", "new"]);
const RESERVED_TEMPLATE_LABELS = new Set(["ai picks", "auto"]);

function isReservedLabel(label) {
  return RESERVED_TEMPLATE_LABELS.has(String(label || "").trim().toLowerCase());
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
    .join(" ") || "Custom Template";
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

function extractTitleFromHtml(html) {
  const m = String(html || "").match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!m) return "";
  return cleanLine(m[1].replace(/<[^>]+>/g, ""), 60);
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

const PREVIEW_PALETTE_BRIDGE = `<script>(()=>{const a=p=>{if(p)document.documentElement.setAttribute("data-palette",p);};const q=new URLSearchParams(location.search).get("palette");if(q)a(q);window.addEventListener("message",e=>{if(e?.data?.type==="penecho-ui-palette"&&typeof e.data.palette==="string")a(e.data.palette);});})();</script>`;

function injectPreviewPaletteBridge(html) {
  const src = String(html ?? "");
  if (!/data-palette\s*=/i.test(src) || src.includes("penecho-ui-palette")) return src;
  if (/<\/body>/i.test(src)) return src.replace(/<\/body>/i, m => `${PREVIEW_PALETTE_BRIDGE}${m}`);
  if (/<\/html>/i.test(src)) return src.replace(/<\/html>/i, m => `${PREVIEW_PALETTE_BRIDGE}${m}`);
  return `${src}${PREVIEW_PALETTE_BRIDGE}`;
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
  const file = resolveUnpackedAsarPath(path.join(TEMPLATES_DIR, `${t.id}.html`));
  // Template references are handed to agents that cannot read inside Electron's archive.
  return isInsideAsar(file) ? "" : file;
}

function formatTemplateSection(t, resolveFile) {
  const file = resolveFile(t.id);
  const hasFile = Boolean(file) && fs.existsSync(file);
  const paletteText = Array.isArray(t.palettes) && t.palettes.length
    ? t.palettes.map(p => `${p.label} (\`${p.id}\`: bg ${p.swatches[0]}, surface ${p.swatches[1]}, ink ${p.swatches[2]}, accent ${p.swatches[3]})`).join("; ")
    : "";
  return [
    `### ${t.label} (\`${t.id}\`)`,
    ...(t.usage ? [`- **Best for:** ${t.usage}`] : []),
    ...(t.summary ? [`- **Visual language:** ${t.summary}`] : []),
    ...(t.tokens ? [`- **Core tokens:** ${t.tokens}`] : []),
    ...(paletteText ? [`- **Color palettes:** ${paletteText}`] : []),
    ...(hasFile ? [`- **Reference HTML${t.custom ? " (Custom)" : " (MIT)"}:** \`${file}\``] : []),
  ].join("\n");
}

function rulesText(customTemplates = [], resolveCustomFile = null) {
  const builtInSections = UI_TEMPLATES.map(t => formatTemplateSection(t, templateFile)).join("\n\n");
  const customList = Array.isArray(customTemplates) ? customTemplates.filter(Boolean) : [];
  const customBlock = customList.length
    ? `\n\n## Custom Templates (Your Instance)\n\n${customList.map(t => formatTemplateSection({ ...t, custom:true }, id => (typeof resolveCustomFile === "function" ? resolveCustomFile(id) : ""))).join("\n\n")}`
    : "";

  return `# PenEcho UI Design Templates (MIT License)

When the person picks a UI Design template (and optionally a color palette), they are specifying the **visual language, color system, layout rhythm, typography, surface/border craft, and interaction feel** they want for their requirement.

## How to use a template

1. **Inspect the chosen reference HTML file first** (listed below) — including its \`html[data-palette="<paletteId>"]\` token block if a specific color palette was chosen — so you capture the exact palette, typographic scale/tracking, border weights, spacing rhythm, and component polish.
2. **MIT-safe & original branding only:** All built-in templates are MIT-licensed. Never copy or mention real third-party brands, trademarks, or logos unless the person explicitly asked for their own brand.
3. **Replace all demo content with the person's actual requirement.** Never leave template brand names, placeholder titles, or meta labels ("Hero Title", "Feature Description", "Design System"). Let the UI itself communicate through concise, authentic copy and working controls. Sample pictures (\`media/…\` in the HTML) are in \`${resolveUnpackedAsarPath(path.join(TEMPLATES_DIR, "media"))}\`: copy the ones you keep into \`media/\` beside your page.
4. **Keep it focused:** design only the screens the request needs (default to 1–2 focused pages with natural in-app navigation unless they asked for more).
5. **Target output (no Canvas unless asked):**
   - If the person asked to build or style code in their project, apply this exact design system directly in their codebase.
   - Otherwise, design standalone, self-contained HTML page(s) directly as \`name.html\` in the Line's \`files/<line>/\` folder (zero external network requests). **Do NOT use \`.explorer.html\` and do NOT place the HTML on a Canvas (\`.penecho.json\`) unless the person explicitly asked to design on Canvas.**
   - Link each designed HTML page clearly in your result (e.g. \`[Landing page](../../files/<line>/landing.html)\`) so the person can select, view, and interact with every page directly in the Line detail page.

## Templates

${builtInSections}${customBlock}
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

function installUiTemplateRules(dir, uiTemplates = null) {
  if (uiTemplates && typeof uiTemplates.installRules === "function") return uiTemplates.installRules(dir);
  return keepCopy(path.join(dir, RULES_NAME), rulesText());
}

// Per-instance custom UI Design template store (<stateDir>/ui-templates/).
// Follows the same atomic index + disk files pattern as skills.js and challengers.js.
function createUiTemplates({ directory } = {}) {
  const customDir = path.resolve(directory, "ui-templates");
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
    const tmp = `${indexFile}.${process.pid}.${Date.now()}.tmp`;
    const serialized = (items || []).map(t => ({
      id:t.id,
      label:t.label,
      usage:t.usage || "",
      summary:t.summary || "",
      tokens:t.tokens || "",
      defaultVp:t.defaultVp === "phone" ? "phone" : "desktop",
      palettes:Array.isArray(t.palettes) ? t.palettes : [],
      ...(t.thumbExt ? { thumbExt:t.thumbExt } : {}),
      updatedAt:t.updatedAt || Date.now(),
    }));
    fs.writeFileSync(tmp, JSON.stringify({ templates:serialized }, null, 2), "utf8");
    fs.renameSync(tmp, indexFile);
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
    const seenLabels = new Set(UI_TEMPLATES.map(t => t.label.toLowerCase()));
    for (const raw of saved) {
      if (!raw || typeof raw !== "object") continue;
      const id = slugifyId(raw.id);
      if (!id || RESERVED_TEMPLATE_IDS.has(id) || UI_TEMPLATE_MAP[id] || seen.has(id)) continue;
      const htmlPath = htmlPathFor(id);
      if (!htmlPath || !fs.existsSync(htmlPath)) continue;
      const thumbPath = findThumbOnDisk(id, raw.thumbExt || "");
      const thumbExt = thumbPath ? path.extname(thumbPath).slice(1).toLowerCase() : "";
      const label = cleanLine(raw.label, 60) || titleFromSlug(id);
      seen.add(id);
      seenLabels.add(label.toLowerCase());
      out.push({
        id,
        label,
        usage:cleanUsage(raw.usage, 140),
        summary:cleanText(raw.summary, 600),
        tokens:cleanText(raw.tokens, 600),
        defaultVp:raw.defaultVp === "phone" ? "phone" : "desktop",
        palettes:cleanPalettes(raw.palettes),
        thumbExt,
        hasThumb:Boolean(thumbPath),
        custom:true,
        updatedAt:Number(raw.updatedAt) || 0,
      });
    }

    // Auto-discover standalone .html files dropped directly into <stateDir>/ui-templates/.
    let entries = [];
    try { entries = fs.readdirSync(customDir, { withFileTypes:true }); } catch { entries = []; }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const ent of entries) {
      if (!ent.isFile() || !ent.name.endsWith(".html") || ent.name.startsWith(".")) continue;
      const stem = ent.name.slice(0, -5);
      const id = slugifyId(stem);
      if (!id || id !== stem || RESERVED_TEMPLATE_IDS.has(id) || UI_TEMPLATE_MAP[id] || seen.has(id)) continue;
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
        usage:"Custom UI template",
        summary:"",
        tokens:"",
        defaultVp:"desktop",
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

  const customList = () => load().map(t => ({ ...t, palettes:t.palettes.map(p => ({ ...p, swatches:[...p.swatches] })) }));
  const all = () => [...UI_TEMPLATES, ...customList()];
  const get = id => {
    const key = String(id || "").trim().toLowerCase();
    if (!key) return null;
    if (UI_TEMPLATE_MAP[key]) return UI_TEMPLATE_MAP[key];
    return load().find(t => t.id === key) || null;
  };
  const byLabel = label => {
    const want = String(label || "").trim().toLowerCase();
    if (!want) return null;
    const bi = UI_TEMPLATES.find(t => t.label.toLowerCase() === want || t.id === want);
    if (bi) return bi;
    return load().find(t => t.label.toLowerCase() === want || t.id === want) || null;
  };
  const resolveFile = id => {
    const key = String(id || "").trim().toLowerCase();
    if (!key) return "";
    if (UI_TEMPLATE_MAP[key]) return templateFile(key);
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
    ...Object.fromEntries(UI_TEMPLATES.map(t => [t.id, t.label])),
    ...Object.fromEntries(load().map(t => [t.id, t.label])),
  });

  function create(body = {}) {
    const list = load();
    if (list.length >= MAX_CUSTOM_TEMPLATES) {
      throw failure("TOO_MANY", `PenEcho keeps at most ${MAX_CUSTOM_TEMPLATES} custom UI templates. Remove one first.`, 409);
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
    if (!htmlPath || RESERVED_TEMPLATE_IDS.has(id) || UI_TEMPLATE_MAP[id] || list.some(t => t.id === id) || fs.existsSync(htmlPath)) {
      throw failure("ID_TAKEN", `A template with id "${id}" already exists.`, 409);
    }
    if (isReservedLabel(label)) {
      throw failure("NAME_RESERVED", `The name "${label}" is reserved for automatic selection.`, 400);
    }
    if (UI_TEMPLATES.some(t => t.label.toLowerCase() === label.toLowerCase()) || list.some(t => t.label.toLowerCase() === label.toLowerCase())) {
      throw failure("NAME_TAKEN", `There is already a template named "${label}".`, 409);
    }

    const thumb = body.thumbDataUrl ? parseThumbDataUrl(body.thumbDataUrl) : null;
    const palettes = body.palettes !== undefined ? cleanPalettes(body.palettes) : extractPalettesFromHtml(html);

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
      defaultVp:body.defaultVp === "phone" ? "phone" : "desktop",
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
    if (UI_TEMPLATE_MAP[key]) throw failure("BUILT_IN", "Built-in templates cannot be modified.", 403);
    const list = load();
    const mine = list.find(t => t.id === key);
    if (!mine) throw failure("NOT_FOUND", "That custom template was not found.", 404);

    // Validate all fields, HTML, and thumbnail BEFORE writing any files or mutating state.
    let nextLabel = mine.label;
    if (body.label !== undefined) {
      const label = cleanLine(body.label, 60);
      if (!label) throw failure("NO_LABEL", "Give this template a name.", 400);
      if (isReservedLabel(label)) {
        throw failure("NAME_RESERVED", `The name "${label}" is reserved for automatic selection.`, 400);
      }
      if (UI_TEMPLATES.some(t => t.label.toLowerCase() === label.toLowerCase()) || list.some(t => t !== mine && t.label.toLowerCase() === label.toLowerCase())) {
        throw failure("NAME_TAKEN", `There is already a template named "${label}".`, 409);
      }
      nextLabel = label;
    }

    const nextUsage = body.usage !== undefined ? cleanUsage(body.usage, 140) : mine.usage;
    const nextSummary = body.summary !== undefined ? cleanText(body.summary, 600) : mine.summary;
    const nextTokens = body.tokens !== undefined ? cleanText(body.tokens, 600) : mine.tokens;
    const nextDefaultVp = body.defaultVp !== undefined ? (body.defaultVp === "phone" ? "phone" : "desktop") : mine.defaultVp;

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

    // Commit file writes atomically only after all validation passes.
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
    mine.defaultVp = nextDefaultVp;
    mine.palettes = nextPalettes;
    mine.thumbExt = nextThumbExt;
    mine.hasThumb = nextHasThumb;
    mine.updatedAt = Date.now();
    save();
    return viewOf(mine);
  }

  function remove(id) {
    const key = String(id || "").trim().toLowerCase();
    if (UI_TEMPLATE_MAP[key]) throw failure("BUILT_IN", "Built-in templates cannot be deleted.", 403);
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
    if (!file || UI_TEMPLATE_MAP[key]) return null;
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
    defaultVp:t.defaultVp === "phone" ? "phone" : "desktop",
    palettes:Array.isArray(t.palettes) ? t.palettes.map(p => ({ ...p, swatches:[...p.swatches] })) : [],
    custom:true,
    hasThumb:Boolean(t.hasThumb && findThumbOnDisk(t.id, t.thumbExt)),
    updatedAt:t.updatedAt || 0,
  });

  const views = () => load().map(viewOf);
  const rulesTextWithCustom = () => rulesText(load(), resolveFile);
  const installRules = dir => keepCopy(path.join(dir, RULES_NAME), rulesTextWithCustom());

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
  TEMPLATES_DIR,
  UI_TEMPLATES,
  UI_TEMPLATE_SUBS,
  templateById,
  defaultPalette,
  paletteById,
  templateFile,
  rulesText,
  installUiTemplateRules,
  createUiTemplates,
  extractPalettesFromHtml,
  extractTitleFromHtml,
  injectPreviewPaletteBridge,
  slugifyId,
};
