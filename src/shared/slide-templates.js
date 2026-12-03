/* PenEcho slide templates 2. Master CSS + 4 color palettes for all 13 MIT-licensed PPT slide templates.
   A slide names its template with data-penecho-template (and optionally data-penecho-palette);
   PenEcho inlines that CSS into the slide so every slide of a deck shares one master. */
(function (root) {
  "use strict";

  var BASE = [
    "html,body{margin:0;background:var(--bg,#fff)}",
    "body{width:1280px;height:720px;overflow:hidden}",
    ".slide{position:relative;width:1280px;height:720px;overflow:hidden;font-family:var(--sans,Arial,Helvetica,sans-serif);background:var(--bg,#fff);color:var(--ink,#111);box-sizing:border-box}",
    ".slide *{box-sizing:border-box}",
    ".slide h1,.slide h2,.slide h3,.slide h4,.slide p,.slide ul,.slide ol,.slide dl,.slide dd{margin:0}",
    ".hstack{display:flex;gap:24px;min-height:0}",
    ".vstack{display:flex;flex-direction:column;gap:12px;min-height:0}",
    ".fill{flex:1;min-width:0;min-height:0}",
    ".chart{flex:1;min-height:160px;min-width:0}",
    ".chart svg text.cat{font-weight:400}",
    "table.d{border-collapse:collapse;font-size:13px;width:100%;color:var(--ink,#111)}",
    "table.d th{font-weight:700;text-align:right;padding:6px 8px;border-bottom:1.5px solid var(--rule,var(--ink,#222));color:var(--ink,#111)}",
    "table.d td{text-align:right;padding:6px 8px;border-bottom:1px solid var(--line,#E3E3E3);color:var(--ink,#222)}",
    "table.d th:first-child,table.d td:first-child{text-align:left}",
    "table.d tr.hi td{font-weight:700;color:var(--accent,#0B5DAA)}",
  ].join("\n");

  function varsCss(v) {
    var dark = !!v.dark;
    var scInk = v.scInk || (dark ? v.ink : "#2b333b");
    var scMuted = v.scMuted || (dark ? v.muted : "#6b7680");
    var scLegend = v.scLegend || (dark ? v.muted : "#4a5560");
    var scGrid = v.scGrid || (dark ? "#283244" : "#E6E8EA");
    var scAxis = v.scAxis || (dark ? "#54637A" : "#9aa3ab");
    var scHalo = v.scHalo || v.bg;
    var line = v.line || (dark ? "rgba(255,255,255,0.14)" : "rgba(17,24,39,0.13)");
    var line2 = v.line2 || (dark ? "rgba(255,255,255,0.26)" : "rgba(17,24,39,0.24)");
    var wash = v.wash || (dark ? "rgba(255,255,255,0.06)" : "rgba(17,24,39,0.04)");
    var pairs = [
      ["--bg", v.bg],
      ["--surface", v.surface],
      ["--surface-2", v.surface2 || v.surface],
      ["--ink", v.ink],
      ["--muted", v.muted],
      ["--faint", v.faint || v.muted],
      ["--accent", v.accent],
      ["--accent-2", v.accent2 || v.accent],
      ["--accent-3", v.accent3 || v.accent2 || v.accent],
      ["--on-accent", v.onAccent || "#FFFFFF"],
      ["--line", line],
      ["--line-2", line2],
      ["--wash", wash],
      ["--rule", v.rule || v.ink],
      ["--pos-bg", v.posBg || (dark ? "rgba(34,197,94,0.2)" : "#D1F0DF")],
      ["--pos-ink", v.posInk || (dark ? "#6EE7B7" : "#11663B")],
      ["--neg-bg", v.negBg || (dark ? "rgba(248,113,113,0.2)" : "#FADEDB")],
      ["--neg-ink", v.negInk || (dark ? "#FCA5A5" : "#A33325")],
      ["--sc-ink", scInk],
      ["--sc-muted", scMuted],
      ["--sc-legend", scLegend],
      ["--sc-grid", scGrid],
      ["--sc-axis", scAxis],
      ["--sc-halo", scHalo],
    ];
    if (v.charts && v.charts.length) pairs.push(["--sc-palette", v.charts.join(",")]);
    if (v.extra) {
      for (var k in v.extra) if (Object.prototype.hasOwnProperty.call(v.extra, k)) pairs.push([k, v.extra[k]]);
    }
    return ":root,.slide{" + pairs.map(function (p) { return p[0] + ":" + p[1]; }).join(";") + "}";
  }

  var PALETTES = {
    healthcare: {
      "clinical-emerald": {
        bg:"#FFFFFF", surface:"#F3F9F6", ink:"#25303B", muted:"#5F6B73", faint:"#7A8792",
        accent:"#2E9E3E", accent2:"#00A3E0", accent3:"#0B4F7A", onAccent:"#FFFFFF", line:"#DCE3E9",
        charts:["#00A3E0", "#0B4F7A", "#00BFB3", "#9CC3EE", "#F28C1C"],
        extra:{ "--teal":"#00BFB3", "--warm":"#F28C1C", "--green-deep":"#127A3A", "--call-bg":"#5F6B73", "--call-ink":"#FFFFFF", "--cover-a":"#2E9E3E", "--cover-b":"#7AC143", "--cover-ink":"#FFFFFF" },
      },
      "cobalt-diagnostics": {
        bg:"#FFFFFF", surface:"#F4F8FC", ink:"#0F2438", muted:"#42586D", faint:"#51677B",
        accent:"#006CA6", accent2:"#00A3E0", accent3:"#0B4F7A", onAccent:"#FFFFFF", line:"#D5E2EE",
        charts:["#006CA6", "#0B4F7A", "#00A3E0", "#8AC6E8", "#C2410C"],
        extra:{ "--teal":"#00756D", "--warm":"#C2410C", "--green-deep":"#0B4F7A", "--call-bg":"#1B3A57", "--call-ink":"#FFFFFF", "--cover-a":"#0B4F7A", "--cover-b":"#008EC4", "--cover-ink":"#FFFFFF" },
      },
      "slate-biotech": {
        bg:"#F8FAFC", surface:"#EDF2F7", ink:"#1A2433", muted:"#435368", faint:"#526479",
        accent:"#0B4F7A", accent2:"#2563EB", accent3:"#0F766E", onAccent:"#FFFFFF", line:"#CFD9E4",
        charts:["#0B4F7A", "#2563EB", "#0F766E", "#94A3B8", "#B45309"],
        extra:{ "--teal":"#0F766E", "--warm":"#B45309", "--green-deep":"#0B4F7A", "--call-bg":"#27364B", "--call-ink":"#FFFFFF", "--cover-a":"#122940", "--cover-b":"#0B4F7A", "--cover-ink":"#FFFFFF" },
      },
      "obsidian-genomics": {
        dark:true, bg:"#0B1218", surface:"#131E28", ink:"#EBF3F8", muted:"#A9BCCB", faint:"#92A8BA",
        accent:"#00BFB3", accent2:"#38BDF8", accent3:"#4ADE80", onAccent:"#061317", line:"#233342",
        charts:["#00BFB3", "#38BDF8", "#4ADE80", "#818CF8", "#FB923C"],
        extra:{ "--teal":"#0F766E", "--warm":"#D97706", "--green-deep":"#15803D", "--call-bg":"#1A2A38", "--call-ink":"#EBF3F8", "--cover-a":"#0A2E36", "--cover-b":"#0F595E", "--cover-ink":"#F2FBF9" },
      },
    },
    investor: {
      "corporate-navy": {
        bg:"#FFFFFF", surface:"#E9EBEE", surface2:"#F4F6F9", ink:"#111111", muted:"#555555", faint:"#6B7280",
        accent:"#0B5DAA", accent2:"#1F6FD1", accent3:"#4B2A99", onAccent:"#FFFFFF", line:"#BFC5CC",
        charts:["#1F6FD1", "#9CC3EE", "#4B2A99", "#A58BE0", "#0B5DAA"],
        extra:{ "--bar-strong":"#1F6FD1", "--bar-soft":"#9CC3EE", "--pct-strong":"#4B2A99", "--pct-soft":"#A58BE0", "--item-em":"#4F86C6", "--hd-ink":"#000000" },
      },
      "royal-ledger": {
        bg:"#FFFFFF", surface:"#F1F0F8", surface2:"#F7F6FC", ink:"#141224", muted:"#514C66", faint:"#706B87",
        accent:"#4B2A99", accent2:"#5B38B5", accent3:"#1F6FD1", onAccent:"#FFFFFF", line:"#CFCBE0",
        charts:["#5B38B5", "#B5A2E8", "#1F6FD1", "#9CC3EE", "#0F766E"],
        extra:{ "--bar-strong":"#5B38B5", "--bar-soft":"#B5A2E8", "--pct-strong":"#1F6FD1", "--pct-soft":"#9CC3EE", "--item-em":"#5B38B5", "--hd-ink":"#141224" },
      },
      "forest-capital": {
        bg:"#FAFBF9", surface:"#ECF1EC", surface2:"#F4F7F4", ink:"#112018", muted:"#42574C", faint:"#61776B",
        accent:"#1B6B46", accent2:"#0F5E73", accent3:"#2E7D56", onAccent:"#FFFFFF", line:"#C4D2C7",
        charts:["#1B6B46", "#9BC7B0", "#0F5E73", "#8DC2CF", "#B45309"],
        extra:{ "--bar-strong":"#1B6B46", "--bar-soft":"#9BC7B0", "--pct-strong":"#0F5E73", "--pct-soft":"#8DC2CF", "--item-em":"#1B6B46", "--hd-ink":"#112018" },
      },
      "midnight-board": {
        dark:true, bg:"#0B111C", surface:"#151F30", surface2:"#1B273D", ink:"#F0F4FA", muted:"#B0BDD0", faint:"#8D9EB5",
        accent:"#3B82F6", accent2:"#60A5FA", accent3:"#A78BFA", onAccent:"#FFFFFF", line:"#283750",
        charts:["#3B82F6", "#60A5FA", "#A78BFA", "#34D399", "#FBBF24"],
        extra:{ "--bar-strong":"#3B82F6", "--bar-soft":"#29497A", "--pct-strong":"#A78BFA", "--pct-soft":"#4C3E78", "--item-em":"#93C5FD", "--hd-ink":"#F0F4FA" },
      },
    },
    market: {
      "institutional-blue": {
        bg:"#FFFFFF", surface:"#F4F7FA", ink:"#111111", muted:"#555555", faint:"#5B6672",
        accent:"#1C8AE0", accent2:"#5B5F63", accent3:"#7AA63A", onAccent:"#FFFFFF", rule:"#222222", line:"#D8E0E7",
        charts:["#1C8AE0", "#5B5F63", "#7AA63A", "#0F5C3A", "#E07B20"],
        extra:{ "--tab":"#7AA63A", "--band-a":"#D6EEFA", "--band-b":"#9AD3F3", "--note-bg":"#5B5F63", "--note-ink":"#FFFFFF", "--cover-sub":"#1b2b38" },
      },
      "macro-olive": {
        bg:"#FAFAF7", surface:"#F0F2EA", ink:"#141812", muted:"#475045", faint:"#596357",
        accent:"#5E8B2A", accent2:"#0F5C3A", accent3:"#B45309", onAccent:"#FFFFFF", rule:"#242A22", line:"#D4DACD",
        charts:["#5E8B2A", "#475045", "#0F5C3A", "#B45309", "#1C8AE0"],
        extra:{ "--tab":"#0F5C3A", "--band-a":"#E3ECD8", "--band-b":"#BDD3A8", "--note-bg":"#364135", "--note-ink":"#F7FAF5", "--cover-sub":"#2F3B2E" },
      },
      "amber-commodities": {
        bg:"#FFFDF9", surface:"#F7F2E8", ink:"#1D1812", muted:"#564D43", faint:"#645B51",
        accent:"#D97706", accent2:"#9A3412", accent3:"#0369A1", onAccent:"#FFFFFF", rule:"#2C241B", line:"#E2D8C8",
        charts:["#D97706", "#645A4F", "#9A3412", "#0369A1", "#5E8B2A"],
        extra:{ "--tab":"#9A3412", "--band-a":"#FCECC9", "--band-b":"#F5CE85", "--note-bg":"#4A3A2A", "--note-ink":"#FFFDF8", "--cover-sub":"#4A3A2A" },
      },
      "terminal-slate": {
        dark:true, bg:"#0C1016", surface:"#161C26", ink:"#ECF1F7", muted:"#A9B7C8", faint:"#8D9DB1",
        accent:"#38BDF8", accent2:"#22C55E", accent3:"#FB923C", onAccent:"#07131D", rule:"#344254", line:"#232E3D",
        charts:["#38BDF8", "#94A3B8", "#22C55E", "#FB923C", "#A78BFA"],
        extra:{ "--tab":"#16A34A", "--band-a":"#122133", "--band-b":"#1B3754", "--note-bg":"#1F2A3A", "--note-ink":"#ECF1F7", "--cover-sub":"#B7C6D8" },
      },
    },
    "keynote-launch": {
      "obsidian-cobalt": {
        dark:true, bg:"#06070A", surface:"#12151C", surface2:"#1A1F2A", ink:"#F5F6F8", muted:"#A6ADBA", faint:"#7F8795",
        accent:"#2997FF", accent2:"#60A5FA", onAccent:"#06070A", line:"rgba(245,246,248,0.12)", line2:"rgba(245,246,248,0.24)",
        charts:["#2997FF", "#60A5FA", "#34D399", "#A78BFA", "#FBBF24"],
      },
      "studio-titanium": {
        bg:"#F5F5F7", surface:"#FFFFFF", surface2:"#ECEEF2", ink:"#1D1D1F", muted:"#55555A", faint:"#6E6E73",
        accent:"#0071E3", accent2:"#005BB5", onAccent:"#FFFFFF", line:"rgba(29,29,31,0.12)", line2:"rgba(29,29,31,0.22)",
        charts:["#0071E3", "#5856D6", "#34C759", "#FF9500", "#6E6E73"],
      },
      "midnight-ember": {
        dark:true, bg:"#09080A", surface:"#17141A", surface2:"#211C25", ink:"#FAF7F5", muted:"#B5ABA8", faint:"#8E8481",
        accent:"#FF5C2B", accent2:"#FB923C", onAccent:"#09080A", line:"rgba(250,247,245,0.12)", line2:"rgba(250,247,245,0.24)",
        charts:["#FF5C2B", "#FB923C", "#FBBF24", "#A78BFA", "#94A3B8"],
      },
      "ivory-sage": {
        bg:"#F6F7F4", surface:"#FFFFFF", surface2:"#EBF0EA", ink:"#161D19", muted:"#4B5750", faint:"#66726B",
        accent:"#1E7F5C", accent2:"#0F766E", onAccent:"#FFFFFF", line:"rgba(22,29,25,0.12)", line2:"rgba(22,29,25,0.22)",
        charts:["#1E7F5C", "#0F766E", "#4D7C0F", "#B45309", "#5B6B62"],
      },
    },
    "swiss-editorial": {
      "zurich-vermilion": {
        bg:"#F8F8F5", surface:"#FFFFFF", ink:"#0E0E0E", muted:"#474744", faint:"#6A6A66",
        accent:"#E0311E", accent2:"#0E0E0E", onAccent:"#FFFFFF", rule:"#0E0E0E", line:"#D4D4CE", line2:"#0E0E0E",
        charts:["#E0311E", "#1C1C1C", "#6A6A66", "#B45309", "#1F6FD1"],
      },
      "grid-cobalt": {
        bg:"#F6F8FB", surface:"#FFFFFF", ink:"#0A0D14", muted:"#434A5A", faint:"#636B7C",
        accent:"#0047FF", accent2:"#0A0D14", onAccent:"#FFFFFF", rule:"#0A0D14", line:"#CFD7E3", line2:"#0A0D14",
        charts:["#0047FF", "#0A0D14", "#636B7C", "#0891B2", "#E0311E"],
      },
      "monolith-noir": {
        dark:true, bg:"#0D0D0D", surface:"#171717", ink:"#F6F6F3", muted:"#B7B7B2", faint:"#8D8D88",
        accent:"#FF4528", accent2:"#F6F6F3", onAccent:"#0D0D0D", rule:"#F6F6F3", line:"#2D2D2B", line2:"#555550",
        charts:["#FF4528", "#F6F6F3", "#8D8D88", "#38BDF8", "#FBBF24"],
      },
      "ochre-print": {
        bg:"#FAF8F2", surface:"#F2EEE3", ink:"#141210", muted:"#4A453D", faint:"#6B655B",
        accent:"#C67F00", accent2:"#141210", onAccent:"#141210", rule:"#141210", line:"#D9D2C3", line2:"#141210",
        charts:["#C67F00", "#141210", "#6B655B", "#9A3412", "#2563EB"],
      },
    },
    "executive-strategy": {
      "boardroom-indigo": {
        bg:"#FFFFFF", surface:"#F4F6FA", ink:"#111827", muted:"#4B5563", faint:"#6B7280",
        accent:"#1E3A8A", accent2:"#3B82F6", onAccent:"#FFFFFF", rule:"#111827", line:"#D8DFE9",
        charts:["#1E3A8A", "#3B82F6", "#64748B", "#047857", "#B42318"],
      },
      "warm-parchment": {
        bg:"#FAF8F4", surface:"#F1ECE2", ink:"#1C1917", muted:"#57534E", faint:"#736C66",
        accent:"#9A3412", accent2:"#C2410C", onAccent:"#FFF7ED", rule:"#1C1917", line:"#DDD5C7",
        charts:["#9A3412", "#44546A", "#B45309", "#3F6B5A", "#78716C"],
      },
      "emerald-advisory": {
        bg:"#FFFFFF", surface:"#F2F8F5", ink:"#0F241D", muted:"#3F5A50", faint:"#5B7268",
        accent:"#047857", accent2:"#0F766E", onAccent:"#FFFFFF", rule:"#0F241D", line:"#CFE0D8",
        charts:["#047857", "#0F766E", "#475569", "#B45309", "#B42318"],
      },
      "charcoal-gold": {
        dark:true, bg:"#111317", surface:"#1A1E26", ink:"#F3F4F6", muted:"#B3B9C5", faint:"#8F98A8",
        accent:"#D4A03C", accent2:"#60A5FA", onAccent:"#111317", rule:"#3A4252", line:"#2A303D",
        charts:["#D4A03C", "#60A5FA", "#94A3B8", "#34D399", "#F08A80"],
      },
    },
    "annual-impact": {
      "botanical-sage": {
        bg:"#F7F9F6", surface:"#EBF1E9", ink:"#17251D", muted:"#44564B", faint:"#5C6D63",
        accent:"#246B47", accent2:"#A86B12", onAccent:"#FFFFFF", line:"#D3DFD1",
        charts:["#246B47", "#529E73", "#A86B12", "#3B6E8C", "#8A9A90"],
      },
      "terracotta-earth": {
        bg:"#FAF6F1", surface:"#F1E8DD", ink:"#251C16", muted:"#5C4D42", faint:"#74635A",
        accent:"#B8502D", accent2:"#3F6B5A", onAccent:"#FFFFFF", line:"#DFD2C3",
        charts:["#B8502D", "#3F6B5A", "#D98A4E", "#6B5B50", "#9F1239"],
      },
      "ocean-steward": {
        bg:"#F5F9FB", surface:"#E7F1F6", ink:"#112530", muted:"#3F5662", faint:"#566D7B",
        accent:"#0E7490", accent2:"#B45309", onAccent:"#FFFFFF", line:"#CEE0E8",
        charts:["#0E7490", "#0284C7", "#2A9D8F", "#B45309", "#64748B"],
      },
      "forest-night": {
        dark:true, bg:"#0F1713", surface:"#18241E", ink:"#EEF4F0", muted:"#AABCB2", faint:"#8A9D92",
        accent:"#52C48A", accent2:"#E6B85C", onAccent:"#0F1713", line:"#27382F",
        charts:["#52C48A", "#E6B85C", "#38BDF8", "#94A3B8", "#F28B82"],
      },
    },
    "venture-pitch": {
      "obsidian-violet": {
        dark:true, bg:"#090A10", surface:"#131520", surface2:"#1A1D2C", ink:"#F5F6FA", muted:"#A4AAC2", faint:"#858DA8",
        accent:"#7C5CFF", accent2:"#38BDF8", onAccent:"#FFFFFF", line:"rgba(245,246,250,0.12)", line2:"rgba(124,92,255,0.45)",
        charts:["#7C5CFF", "#38BDF8", "#34D399", "#F472B6", "#94A3B8"],
      },
      "chalk-electric": {
        bg:"#FAFBFD", surface:"#FFFFFF", surface2:"#F1F5F9", ink:"#0F172A", muted:"#475569", faint:"#5A687B",
        accent:"#2563EB", accent2:"#0891B2", onAccent:"#FFFFFF", line:"#DCE4F0", line2:"#93C5FD",
        charts:["#2563EB", "#0891B2", "#10B981", "#7C3AED", "#64748B"],
      },
      "emerald-velocity": {
        dark:true, bg:"#070D0B", surface:"#101B17", surface2:"#162620", ink:"#F0F7F4", muted:"#9AB3A9", faint:"#7C988D",
        accent:"#10B981", accent2:"#34D399", onAccent:"#04130D", line:"rgba(240,247,244,0.12)", line2:"rgba(16,185,129,0.45)",
        charts:["#10B981", "#34D399", "#38BDF8", "#FBBF24", "#94A3B8"],
      },
      "coral-spark": {
        bg:"#FFFBF9", surface:"#FFFFFF", surface2:"#F8EFEA", ink:"#1B1412", muted:"#5D4C45", faint:"#6F5D55",
        accent:"#EA4C2D", accent2:"#B45309", onAccent:"#FFFFFF", line:"#EADCD4", line2:"#F5B7A8",
        charts:["#EA4C2D", "#B45309", "#0E7490", "#16A34A", "#78716C"],
      },
    },
    "tech-architecture": {
      "blueprint-cyan": {
        dark:true, bg:"#0B111B", surface:"#131C2B", surface2:"#1A263A", ink:"#E6EFFA", muted:"#9EB3CE", faint:"#849CB9",
        accent:"#38BDF8", accent2:"#818CF8", onAccent:"#05131F", line:"#24344D", line2:"#365075",
        charts:["#38BDF8", "#818CF8", "#34D399", "#FBBF24", "#F87171"],
        extra:{ "--grid-dot":"rgba(148,184,232,0.14)", "--ok":"#34D399", "--warn":"#FBBF24", "--err":"#F87171" },
      },
      "paper-slate": {
        bg:"#F8FAFC", surface:"#FFFFFF", surface2:"#F1F5F9", ink:"#0F172A", muted:"#475569", faint:"#58677A",
        accent:"#0284C7", accent2:"#4F46E5", onAccent:"#FFFFFF", line:"#D6E0EC", line2:"#94A3B8",
        charts:["#0284C7", "#4F46E5", "#047857", "#B45309", "#DC2626"],
        extra:{ "--grid-dot":"rgba(15,23,42,0.11)", "--ok":"#047857", "--warn":"#B45309", "--err":"#DC2626" },
      },
      "terminal-emerald": {
        dark:true, bg:"#0A0E0C", surface:"#121916", surface2:"#19241F", ink:"#E7F3EC", muted:"#99B3A5", faint:"#80A292",
        accent:"#34D399", accent2:"#38BDF8", onAccent:"#04130C", line:"#21332A", line2:"#355445",
        charts:["#34D399", "#38BDF8", "#FBBF24", "#A78BFA", "#FB7185"],
        extra:{ "--grid-dot":"rgba(134,239,172,0.12)", "--ok":"#34D399", "--warn":"#FBBF24", "--err":"#FB7185" },
      },
      "amber-ops": {
        dark:true, bg:"#0E0C09", surface:"#191510", surface2:"#241E17", ink:"#F6EFE4", muted:"#BFB19D", faint:"#A6957E",
        accent:"#F59E0B", accent2:"#FB923C", onAccent:"#140F07", line:"#332A1E", line2:"#52432F",
        charts:["#F59E0B", "#FB923C", "#34D399", "#38BDF8", "#F87171"],
        extra:{ "--grid-dot":"rgba(245,198,120,0.13)", "--ok":"#34D399", "--warn":"#FBBF24", "--err":"#F87171" },
      },
    },
    "minimal-studio": {
      "warm-linen": {
        bg:"#F7F4EF", surface:"#EFEAE1", ink:"#1D1B18", muted:"#5C564D", faint:"#787167",
        accent:"#8A6A4A", accent2:"#4A433B", onAccent:"#FFFFFF", line:"#DDD6CA", line2:"#B9AF9F",
        charts:["#8A6A4A", "#4A433B", "#B09373", "#5D7366", "#9A8F82"],
      },
      "alabaster-ink": {
        bg:"#FAFAFA", surface:"#F0F0EE", ink:"#141414", muted:"#525252", faint:"#737373",
        accent:"#3F3F46", accent2:"#71717A", onAccent:"#FFFFFF", line:"#E2E2DF", line2:"#B4B4B0",
        charts:["#27272A", "#71717A", "#A1A1AA", "#52525B", "#0F766E"],
      },
      "sage-stone": {
        bg:"#F4F6F3", surface:"#E8ECE6", ink:"#1A201B", muted:"#4E5A50", faint:"#6A776C",
        accent:"#4B6B53", accent2:"#7A937F", onAccent:"#FFFFFF", line:"#D4DCD2", line2:"#AEBCAD",
        charts:["#4B6B53", "#7A937F", "#2F4838", "#8A6A4A", "#6A776C"],
      },
      "obsidian-sand": {
        dark:true, bg:"#121110", surface:"#1C1A18", ink:"#F3EEE6", muted:"#B3AAA0", faint:"#8C847B",
        accent:"#C9A87C", accent2:"#E5D3B8", onAccent:"#121110", line:"#2D2A26", line2:"#4A443C",
        charts:["#C9A87C", "#E5D3B8", "#8C847B", "#7FA88C", "#D98A6C"],
      },
    },
    "academic-research": {
      "garnet-crimson": {
        bg:"#FAF9F6", surface:"#F1EFE9", ink:"#18181B", muted:"#52525B", faint:"#6D6D74",
        accent:"#991B1B", accent2:"#1D4ED8", onAccent:"#FFFFFF", rule:"#18181B", line:"#DDD9CE",
        charts:["#991B1B", "#1D4ED8", "#047857", "#B45309", "#52525B"],
      },
      "scholar-cobalt": {
        bg:"#F8FAFC", surface:"#EDF2F7", ink:"#111827", muted:"#4B5563", faint:"#6B7280",
        accent:"#1D4ED8", accent2:"#0F766E", onAccent:"#FFFFFF", rule:"#111827", line:"#D5DEE8",
        charts:["#1D4ED8", "#0F766E", "#991B1B", "#B45309", "#64748B"],
      },
      "botanical-folio": {
        bg:"#F7F9F7", surface:"#EAEFEA", ink:"#152018", muted:"#46574B", faint:"#627367",
        accent:"#1E6B45", accent2:"#1D4ED8", onAccent:"#FFFFFF", rule:"#152018", line:"#D2DCD3",
        charts:["#1E6B45", "#1D4ED8", "#A86B12", "#991B1B", "#5B6E60"],
      },
      "nocturne-lab": {
        dark:true, bg:"#0D1017", surface:"#161B26", ink:"#EAEFF7", muted:"#A5B2C6", faint:"#8492A8",
        accent:"#60A5FA", accent2:"#34D399", onAccent:"#0D1017", rule:"#38455C", line:"#263042",
        charts:["#60A5FA", "#34D399", "#FBBF24", "#F87171", "#A78BFA"],
      },
    },
    "creative-lookbook": {
      "espresso-ochre": {
        bg:"#F9F5EF", surface:"#EFE7DC", ink:"#221812", muted:"#645147", faint:"#7D695E",
        accent:"#C45B24", accent2:"#221812", onAccent:"#FFF9F2", line:"#DFD4C5", line2:"#BAA993",
        charts:["#C45B24", "#221812", "#8A6A4A", "#3F6B5A", "#B58D67"],
      },
      "silk-burgundy": {
        bg:"#FAF5F6", surface:"#F1E4E7", ink:"#251318", muted:"#71545D", faint:"#876A73",
        accent:"#8F243B", accent2:"#251318", onAccent:"#FFF8FA", line:"#E2CFD4", line2:"#C2A4AC",
        charts:["#8F243B", "#251318", "#B56576", "#3D5A80", "#8D7B80"],
      },
      "noir-champagne": {
        dark:true, bg:"#11100F", surface:"#1C1A18", ink:"#F5F0E8", muted:"#B9AEA0", faint:"#948A7E",
        accent:"#D4AF6A", accent2:"#F5F0E8", onAccent:"#17130D", line:"#2F2B27", line2:"#4E463D",
        charts:["#D4AF6A", "#F5F0E8", "#A68B6B", "#7FA88C", "#D98A6C"],
      },
      "coastal-cobalt": {
        bg:"#F5F8FA", surface:"#E8EFF5", ink:"#121C29", muted:"#52657A", faint:"#6A7D91",
        accent:"#1F51B5", accent2:"#121C29", onAccent:"#F8FBFF", line:"#D0DCE7", line2:"#9EB4CA",
        charts:["#1F51B5", "#121C29", "#0E7490", "#C45B24", "#6A7D91"],
      },
    },
    "workshop-playbook": {
      "sunflower-coral": {
        bg:"#FFFCF7", surface:"#FFFFFF", surface2:"#FFF2E8", ink:"#1E1D1B", muted:"#5C554F", faint:"#746C65",
        accent:"#F05A3F", accent2:"#EAB308", onAccent:"#FFFFFF", rule:"#1E1D1B", line:"#E5DDD2", line2:"#1E1D1B",
        charts:["#F05A3F", "#2563EB", "#16A34A", "#EAB308", "#7C3AED"],
      },
      "meadow-emerald": {
        bg:"#F6FCF8", surface:"#FFFFFF", surface2:"#E6F7EC", ink:"#14231B", muted:"#4B5E53", faint:"#63776B",
        accent:"#16A34A", accent2:"#0EA5E9", onAccent:"#FFFFFF", rule:"#14231B", line:"#CFE5D6", line2:"#14231B",
        charts:["#16A34A", "#0EA5E9", "#F59E0B", "#7C3AED", "#EC4899"],
      },
      "cobalt-citrus": {
        bg:"#F7FAFF", surface:"#FFFFFF", surface2:"#E8F0FF", ink:"#131B2E", muted:"#4D5A70", faint:"#64728A",
        accent:"#2563EB", accent2:"#F59E0B", onAccent:"#FFFFFF", rule:"#131B2E", line:"#D0DCF0", line2:"#131B2E",
        charts:["#2563EB", "#F59E0B", "#10B981", "#EF4444", "#8B5CF6"],
      },
      "berry-lavender": {
        bg:"#FCF8FF", surface:"#FFFFFF", surface2:"#F3E8FF", ink:"#1E1529", muted:"#5E5069", faint:"#756680",
        accent:"#7C3AED", accent2:"#EC4899", onAccent:"#FFFFFF", rule:"#1E1529", line:"#E0D2F0", line2:"#1E1529",
        charts:["#7C3AED", "#EC4899", "#0EA5E9", "#10B981", "#F59E0B"],
      },
    },
  };

  // Shared semantic layout primitives used by the 10 modern MIT templates (cover, two-charts, bento, narrative/pillars, split, grid/matrix/roadmap).
  // Zero ::before/::after pseudo-elements so PowerPoint export stays 100% faithful.
  var MODERN_LAYOUTS = [
    ".kicker,.eyebrow{font-size:12px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:var(--accent)}",
    ".mono{font-family:var(--mono,ui-monospace,Menlo,Consolas,monospace);font-size:12px;letter-spacing:0.04em;color:var(--faint)}",
    ".hd{position:absolute;left:64px;right:64px;top:40px}",
    ".hd .kicker,.hd .eyebrow{margin-bottom:6px;display:block}",
    ".hd h1{font-family:var(--display,var(--sans));font-size:32px;line-height:1.15;font-weight:700;color:var(--ink)}",
    ".hd p{margin-top:6px;font-size:16px;line-height:1.35;color:var(--muted)}",
    ".body{position:absolute;left:64px;right:64px;top:148px;height:492px;display:flex;gap:24px;min-height:0}",
    ".ft{position:absolute;left:64px;right:64px;top:668px;display:flex;justify-content:space-between;align-items:baseline;font-size:11.5px;color:var(--faint)}",
    ".ft b,.ft .pg{font-size:12px;font-weight:700;color:var(--ink)}",
    ".ft .org{margin-left:auto;margin-right:18px;font-size:11px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;color:var(--accent)}",
    // Panel & chart patterns
    ".body.chart-full{display:flex;flex-direction:column}",
    ".body.two-charts{display:grid;grid-template-columns:1fr 1fr;gap:28px}",
    ".body.two-charts.wide-left{grid-template-columns:1.45fr 1fr}",
    ".panel{display:flex;flex-direction:column;min-width:0;min-height:0;background:var(--surface);border:var(--bdr,1px solid var(--line));border-radius:var(--rad,12px);padding:20px 22px;--sc-halo:var(--surface)}",
    ".panel h2{font-family:var(--display,var(--sans));font-size:18px;font-weight:700;color:var(--ink)}",
    ".panel p{margin:4px 0 12px;font-size:13.5px;color:var(--muted)}",
    // Bento metric showcase
    ".body.bento{display:grid;grid-template-columns:repeat(12,1fr);grid-auto-rows:1fr;gap:16px}",
    ".tile{background:var(--surface);border:var(--bdr,1px solid var(--line));border-radius:var(--rad,14px);padding:20px 22px;display:flex;flex-direction:column;justify-content:space-between;min-height:0;overflow:hidden;grid-column:span 4;--sc-halo:var(--surface)}",
    ".tile.w6{grid-column:span 6}.tile.w5{grid-column:span 5}.tile.w4{grid-column:span 4}.tile.w3{grid-column:span 3}.tile.w8{grid-column:span 8}.tile.w12{grid-column:span 12}",
    ".tile .fig,.tile b{display:block;font-family:var(--display,var(--sans));font-size:46px;line-height:1.02;font-weight:700;letter-spacing:-0.03em;color:var(--ink)}",
    ".tile .fig small,.tile b small{font-size:0.45em;font-weight:600;color:var(--muted);margin-left:4px}",
    ".tile strong{display:block;font-size:16px;font-weight:700;color:var(--ink);margin-top:6px}",
    ".tile p,.tile span{display:block;font-size:14px;line-height:1.4;color:var(--muted);margin-top:6px}",
    ".tile.accent{background:var(--accent);color:var(--on-accent);border-color:var(--accent);--sc-halo:var(--accent);--sc-ink:var(--on-accent);--sc-muted:var(--on-accent);--sc-legend:var(--on-accent)}",
    ".tile.accent .fig,.tile.accent .fig small,.tile.accent b,.tile.accent b small,.tile.accent strong,.tile.accent p,.tile.accent span,.tile.accent .mono{color:var(--on-accent)}",
    // Narrative / manifesto / pillars
    ".body.narrative{display:flex;flex-direction:column;justify-content:space-between;gap:22px}",
    ".manifesto,.quote{background:var(--surface);border:var(--bdr,1px solid var(--line));border-left:4px solid var(--accent);border-radius:var(--rad,12px);padding:24px 28px}",
    ".manifesto h2,.quote h2{font-family:var(--display,var(--sans));font-size:32px;line-height:1.18;font-weight:700;color:var(--ink)}",
    ".manifesto p,.quote p{margin-top:10px;font-size:16px;line-height:1.45;color:var(--muted)}",
    ".pillars{display:grid;grid-template-columns:repeat(3,1fr);gap:18px;flex:1;min-height:0}",
    ".pillars.two{grid-template-columns:repeat(2,1fr)}.pillars.four{grid-template-columns:repeat(4,1fr)}",
    ".pillar,.card{background:var(--surface);border:var(--bdr,1px solid var(--line));border-radius:var(--rad,12px);padding:20px 22px;display:flex;flex-direction:column;justify-content:flex-start;min-height:0;overflow:hidden}",
    ".pillar .n,.card .n{font-family:var(--mono,ui-monospace,monospace);font-size:13px;font-weight:700;color:var(--accent);letter-spacing:0.06em;margin-bottom:8px}",
    ".pillar h3,.card h3,.card strong{font-family:var(--display,var(--sans));font-size:19px;line-height:1.25;font-weight:700;color:var(--ink);margin-bottom:8px}",
    ".pillar p,.card p,.card span{font-size:14.5px;line-height:1.45;color:var(--muted)}",
    ".card b{display:block;font-family:var(--display,var(--sans));font-size:38px;line-height:1.05;font-weight:700;color:var(--accent);margin-bottom:6px}",
    // Split: visual/chart + text/specs/metrics
    ".body.split,.body.chart-side{display:flex;gap:26px}",
    ".main{flex:1.35;min-width:0;display:flex;flex-direction:column;background:var(--surface);border:var(--bdr,1px solid var(--line));border-radius:var(--rad,12px);padding:20px 22px;--sc-halo:var(--surface)}",
    ".main h2{font-family:var(--display,var(--sans));font-size:18px;font-weight:700;color:var(--ink)}",
    ".main p{margin:4px 0 12px;font-size:13.5px;color:var(--muted)}",
    ".side{flex:0.85;min-width:0;display:flex;flex-direction:column;justify-content:space-between;gap:12px}",
    ".side h3{font-size:14px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:var(--muted)}",
    ".spec,.pill{background:var(--surface);border:var(--bdr,1px solid var(--line));border-left:4px solid var(--accent);border-radius:var(--rad,10px);padding:14px 16px;flex:1;display:flex;flex-direction:column;justify-content:center}",
    ".spec b,.pill b{display:block;font-family:var(--display,var(--sans));font-size:24px;line-height:1.1;font-weight:700;color:var(--ink)}",
    ".spec span,.pill span{display:block;font-size:13.5px;line-height:1.35;color:var(--muted);margin-top:4px}",
    ".call{background:var(--surface);border:var(--bdr,1px solid var(--line));border-radius:var(--rad,12px);padding:20px 22px;flex:1;display:flex;flex-direction:column;justify-content:center}",
    ".call h3{margin-bottom:10px;color:var(--accent)}",
    ".call ul{padding-left:18px;color:var(--ink);font-size:15px;line-height:1.45}.call li{margin:7px 0}",
    // Grid / matrix / roadmap / scorecard
    ".body.grid,.body.snapshot{display:grid;grid-template-columns:repeat(3,1fr);grid-auto-rows:1fr;gap:18px}",
    ".body.grid.cols-2,.body.matrix{display:grid;grid-template-columns:1fr 1fr;grid-auto-rows:1fr;gap:18px}",
    ".body.grid.cols-4{grid-template-columns:repeat(4,1fr)}",
    ".body.roadmap{display:grid;grid-template-columns:repeat(3,1fr);gap:18px;align-items:stretch}",
    ".body.roadmap.cols-4{grid-template-columns:repeat(4,1fr)}",
    ".phase{background:var(--surface);border:var(--bdr,1px solid var(--line));border-top:4px solid var(--accent);border-radius:var(--rad,12px);padding:20px 22px;display:flex;flex-direction:column;gap:10px;min-height:0}",
    ".phase .tag,.tag,.badge{display:inline-block;align-self:flex-start;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:700;background:var(--wash);color:var(--accent);border:1px solid var(--line-2)}",
    ".tag.done,.badge.ok{background:var(--pos-bg);color:var(--pos-ink);border-color:transparent}",
    ".tag.warn,.badge.warn{background:var(--neg-bg);color:var(--neg-ink);border-color:transparent}",
    ".phase h3{font-family:var(--display,var(--sans));font-size:20px;font-weight:700;color:var(--ink)}",
    ".phase ul{padding-left:18px;font-size:14.5px;line-height:1.45;color:var(--muted)}.phase li{margin:5px 0}",
    ".delta{display:inline-block;margin-top:8px;padding:3px 10px;border-radius:999px;font-size:13px;font-weight:700;background:var(--pos-bg);color:var(--pos-ink)}",
    ".delta.bad,.delta.down{background:var(--neg-bg);color:var(--neg-ink)}",
    // Cover defaults (customized per template)
    ".slide.cover{background:var(--bg);color:var(--ink)}",
    ".cover .art{position:absolute;right:0;top:0;width:540px;height:720px}",
    ".cover .kicker,.cover .eyebrow{position:absolute;left:72px;top:92px}",
    ".cover .title-block{position:absolute;left:72px;top:148px;width:720px}",
    ".cover h1{font-family:var(--display,var(--sans));font-size:62px;line-height:1.05;font-weight:700;letter-spacing:-0.03em;color:var(--ink)}",
    ".cover .sub{margin-top:20px;font-size:21px;line-height:1.38;color:var(--muted);max-width:640px}",
    ".cover .facts,.cover .specs{position:absolute;left:72px;right:72px;bottom:64px;display:grid;grid-template-columns:repeat(3,1fr);gap:24px;border-top:1px solid var(--line-2);padding-top:22px}",
    ".cover .specs.cols-4{grid-template-columns:repeat(4,1fr)}",
    ".cover .facts b,.cover .specs b{display:block;font-family:var(--display,var(--sans));font-size:30px;line-height:1.1;font-weight:700;color:var(--ink)}",
    ".cover .facts span,.cover .specs span{display:block;font-size:14px;color:var(--muted);margin-top:4px}",
    ".cover .date,.cover .meta{position:absolute;left:72px;top:46px;font-size:13px;color:var(--faint)}",
  ].join("\n");

  var TEMPLATES = {
    // 1. Healthcare report (classic master CSS, now palette-aware via CSS custom properties)
    healthcare: [
      ".slide{background:var(--bg);color:var(--ink);--sc-bar-axis:on;--sc-labels:all}",
      ".accent{position:absolute;left:64px;top:22px;width:56px;height:5px;background:var(--accent)}",
      ".hd{position:absolute;left:64px;top:36px;width:1152px}",
      ".hd h1{font-size:29px;line-height:1.2;font-weight:700;color:var(--ink)}",
      ".hd p{margin-top:6px;font-size:19px;font-style:italic;color:var(--faint)}",
      ".body{position:absolute;left:64px;top:150px;width:1152px;height:490px;display:flex;gap:28px}",
      ".main{flex:1;min-width:0;display:flex;flex-direction:column}",
      ".side{width:270px;flex:none;display:flex;flex-direction:column;justify-content:center;gap:16px}",
      ".side:has(> .pill:nth-child(5)){gap:12px}.side:has(> .pill:nth-child(5)) .pill{padding:12px 14px}",
      ".side:has(> .call){width:330px}",
      ".side h3{font-size:17px;font-weight:400;color:var(--faint);text-align:center}",
      ".pill{border-radius:12px;color:#fff;text-align:center;padding:16px 14px;background:var(--teal,#00BFB3)}",
      ".pill.orange{background:var(--warm,#F28C1C)}.pill.green{background:var(--green-deep,#127A3A)}.pill.navy{background:var(--accent-3,#0B4F7A)}.pill.blue{background:var(--accent-2,#00A3E0)}",
      ".pill b{display:block;font-size:24px;line-height:1.15}",
      ".pill span{display:block;font-size:14px;margin-top:4px}",
      ".call{background:var(--call-bg,#5F6B73);color:var(--call-ink,#fff);border-radius:8px;padding:18px 20px;font-size:15px;line-height:1.4}",
      ".call h3{margin-bottom:8px;font-size:17px;color:var(--call-ink,#fff);text-align:left}",
      ".call ul{padding-left:18px}.call li{margin:6px 0}",
      ".body.two-charts{display:grid;grid-template-columns:1fr 1fr;gap:40px}",
      ".body.two-charts.wide-left{grid-template-columns:1.45fr 1fr}",
      ".panel{display:flex;flex-direction:column;min-width:0;min-height:0}",
      ".panel h2{font-size:17px;font-weight:700;color:var(--ink)}",
      ".panel p{margin:3px 0 10px;font-size:14px;font-style:italic;color:var(--faint)}",
      ".body.snapshot{display:grid;grid-template-columns:repeat(3,1fr);grid-auto-rows:1fr;gap:20px}",
      ".body.snapshot:has(> .card:nth-child(4):last-child),.body.snapshot:has(> .card:nth-child(2):last-child){grid-template-columns:repeat(2,1fr)}",
      ".body.snapshot:has(> .card:nth-child(7)){grid-template-columns:repeat(4,1fr)}",
      ".card{background:var(--surface);border:1px solid var(--line);border-top:5px solid var(--accent-2);border-radius:6px;padding:20px 24px;display:flex;flex-direction:column;justify-content:center;min-height:0}",
      ".card:nth-child(3n+2){border-top-color:var(--teal,#00BFB3)}.card:nth-child(3n){border-top-color:var(--accent)}",
      ".card b{font-size:46px;line-height:1.05;color:var(--accent-3)}",
      ".card strong{display:block;font-size:17px;line-height:1.3;color:var(--ink);margin-top:10px}",
      ".card span{display:block;font-size:14px;line-height:1.4;color:var(--muted);margin-top:6px}",
      ".body.highlights{display:grid;grid-template-columns:400px 1fr;gap:56px;align-items:stretch}",
      ".hub{align-self:center;width:380px;height:380px;border-radius:50%;background:var(--accent);color:var(--on-accent);display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:56px}",
      ".hub b{font-size:54px;line-height:1}.hub span{font-size:17px;line-height:1.35;margin-top:12px}",
      ".hl{height:100%;display:flex;flex-direction:column;justify-content:space-evenly;padding:6px 0}",
      ".hl .it{display:flex;gap:18px;align-items:center;padding-bottom:14px;border-bottom:1px solid var(--line)}",
      ".hl .it:last-child{border-bottom:0;padding-bottom:0}",
      ".hl .n{width:44px;height:44px;border-radius:50%;background:var(--accent);color:var(--on-accent);font-weight:700;font-size:19px;display:flex;align-items:center;justify-content:center;flex:none}",
      ".hl b{display:block;font-size:18px;color:var(--ink)}.hl span{display:block;font-size:15px;color:var(--muted);margin-top:3px}",
      ".big{background:var(--accent);color:var(--on-accent);border-radius:12px;display:flex;flex-direction:column;justify-content:center;padding:24px;text-align:center}",
      ".big b{font-size:52px;line-height:1.1}.big span{font-size:16px;margin-top:10px;line-height:1.35}",
      ".ft{position:absolute;left:64px;right:64px;top:676px;display:flex;justify-content:space-between;align-items:baseline;font-size:11px;color:var(--faint)}",
      ".ft b{font-size:12px;color:var(--ink)}",
      ".ft .org{margin-left:auto;margin-right:18px;font-size:11px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;color:var(--accent)}",
      ".slide.cover{background:linear-gradient(120deg,var(--cover-a,#2E9E3E),var(--cover-b,#7AC143));color:var(--cover-ink,#fff)}",
      ".cover .art{position:absolute;right:0;top:0;width:640px;height:720px}",
      ".cover .kicker{position:absolute;left:72px;top:176px;font-size:13px;letter-spacing:3px;text-transform:uppercase;font-weight:700}",
      ".cover .title-block{position:absolute;left:72px;top:206px;width:640px}",
      ".cover h1{font-size:42px;line-height:1.15;font-weight:700}",
      ".cover .sub{margin-top:16px;font-size:18px;line-height:1.4}",
      ".cover .facts{position:absolute;left:72px;top:500px;display:flex;gap:48px}",
      ".cover .facts b{display:block;font-size:32px}.cover .facts span{display:block;font-size:15px;margin-top:4px}",
      ".cover .date{position:absolute;left:72px;top:636px;font-size:14px}",
    ].join("\n"),

    // 2. Investor update (classic master CSS, palette-aware)
    investor: [
      ".slide{background:var(--bg);color:var(--ink);--sc-bar-axis:off;--sc-labels:all}",
      ".chart svg text.cat{font-weight:700}",
      ".hd{position:absolute;left:64px;top:36px;width:1152px}",
      ".hd h1{font-size:28px;line-height:1.25;font-weight:400;color:var(--hd-ink,var(--ink))}",
      ".hd h1 b{font-weight:700}",
      ".body{position:absolute;left:64px;top:150px;width:1152px;height:488px;display:flex;gap:24px}",
      ".col{flex:1;min-width:0;display:flex;flex-direction:column}",
      ".col.wide{flex:2}",
      ".bar{background:var(--accent);color:var(--on-accent);font-weight:700;font-size:15px;height:40px;flex:none;display:flex;align-items:center;justify-content:center;text-align:center;padding:0 8px}",
      ".cap{font-size:14px;font-weight:700;color:var(--ink);margin:12px 0 4px}",
      ".stack{flex:1;min-height:0;display:flex;flex-direction:column;gap:12px}",
      ".stack .item{flex:1;flex-direction:column;justify-content:center;text-align:center;gap:6px;padding:14px 18px}",
      ".stack .item strong{font-size:18px}.stack .item em{font-size:14px;font-style:italic;color:var(--item-em,var(--accent-2))}",
      ".tiles{flex:1;min-height:0;display:grid;grid-template-columns:repeat(3,1fr);grid-auto-rows:minmax(0,1fr);gap:16px}",
      ".col .tiles{grid-template-columns:1fr;gap:10px}",
      ".body > .tiles:has(> .tile:nth-child(4):last-child){grid-template-columns:repeat(2,1fr)}",
      ".body > .tiles:has(> .tile:nth-child(7)){grid-template-columns:repeat(4,1fr)}",
      ".body > .tiles:has(> .tile:nth-child(3):last-child){grid-template-columns:repeat(3,1fr);grid-auto-rows:minmax(0,60%);align-content:center}",
      ".tile{background:var(--surface);text-align:center;padding:16px 12px;display:flex;flex-direction:column;justify-content:center;align-items:center;min-height:0;overflow:hidden}",
      ".col .tile b{font-size:32px}",
      ".tile b{font-size:42px;line-height:1.1;color:var(--accent)}",
      ".tile span{font-size:15px;color:var(--accent);margin-top:6px}",
      ".tile i{font-style:normal;font-size:13px;color:var(--muted);margin-top:4px}",
      ".delta{display:inline-block;margin-top:8px;padding:3px 12px;border-radius:12px;font-size:14px;font-weight:700;background:var(--pos-bg);color:var(--pos-ink)}",
      ".delta.bad,.delta.down{background:var(--neg-bg);color:var(--neg-ink)}",
      ".item{background:var(--surface);display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 16px}",
      ".item strong{font-size:15px;color:var(--accent);display:block}",
      ".item em{font-style:normal;font-size:13px;color:var(--muted);display:block;margin-top:2px}",
      ".tag{border:1.5px solid var(--accent);color:var(--accent);border-radius:14px;padding:3px 12px;font-size:13px;font-weight:700;white-space:nowrap}",
      ".tag.done{background:var(--accent);color:var(--on-accent)}",
      ".tile .tag{margin-top:10px}",
      ".ft{position:absolute;left:64px;right:64px;top:652px;border-top:1px solid var(--line);padding-top:6px;font-size:10.5px;color:var(--muted)}",
      ".ft .co{position:absolute;left:0;top:26px;font-size:15px;color:var(--ink)}",
      ".ft .pg{position:absolute;right:0;top:28px;font-size:12px;font-weight:700;color:var(--ink)}",
      ".slide.cover{background:var(--bg)}",
      ".cover .co{position:absolute;left:64px;top:48px;font-size:22px;font-weight:700;color:var(--accent)}",
      ".cover .title-block{position:absolute;left:64px;top:220px;width:640px}",
      ".cover .rule{width:64px;height:4px;background:var(--accent);margin-bottom:24px}",
      ".cover h1{font-size:44px;line-height:1.18;font-weight:400;color:var(--ink)}",
      ".cover .sub{margin-top:18px;font-size:20px;line-height:1.35;color:var(--muted)}",
      ".cover .by{position:absolute;left:64px;top:630px;font-size:15px;color:var(--accent)}",
      ".cover .panel{position:absolute;right:0;top:0;width:486px;height:720px;background:var(--accent);color:var(--on-accent);display:flex;flex-direction:column;justify-content:center;padding:0 56px}",
      ".cover .panel div{padding:26px 0;border-bottom:1px solid rgba(255,255,255,.3)}.cover .panel div:last-child{border-bottom:0}",
      ".cover .panel b{display:block;font-size:40px;line-height:1.1}.cover .panel span{display:block;font-size:14px;margin-top:6px}",
    ].join("\n"),

    // 3. Market chartbook (classic master CSS, palette-aware)
    market: [
      ".slide{background:var(--bg);color:var(--ink);--sc-bar-axis:on;--sc-labels:all}",
      ".gut{position:absolute;left:96px;top:0;width:1px;height:720px;background:var(--rule)}",
      ".chev{position:absolute;left:30px;top:34px}",
      ".tab{position:absolute;left:32px;top:120px;width:32px;height:170px;border-radius:16px;background:var(--tab,#7AA63A);color:#fff;font-size:14px;writing-mode:vertical-rl;display:flex;align-items:center;justify-content:center}",
      ".hd{position:absolute;left:124px;right:64px;top:34px;height:48px;border-bottom:1px solid var(--rule);display:flex;align-items:center;justify-content:space-between;gap:16px}",
      ".hd h1{font-size:27px;font-weight:700;color:var(--ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
      ".tagp{display:flex;border:1px solid var(--rule);border-radius:16px;font-size:14px;overflow:hidden;flex:none;color:var(--ink)}",
      ".tagp span{padding:4px 12px;border-left:1px solid var(--rule)}.tagp span:first-child{border-left:0}",
      ".body{position:absolute;left:124px;right:64px;top:104px;height:540px;display:flex;gap:28px}",
      ".pnl{min-width:0;display:flex;flex-direction:column}",
      ".pnl h2{font-size:17px;font-weight:700;color:var(--ink)}",
      ".pnl p{margin:3px 0 8px;font-size:13px;color:var(--muted)}",
      ".sep{width:1px;background:var(--rule);flex:none}",
      ".note{background:var(--note-bg,#5B5F63);color:var(--note-ink,#fff);padding:14px 16px;font-size:13.5px;line-height:1.4}",
      ".note h3{font-size:15px;margin-bottom:6px}",
      ".ft{position:absolute;left:124px;right:64px;top:660px;font-size:10.5px;line-height:1.35;color:var(--muted)}",
      ".pgn{position:absolute;left:30px;top:688px;font-size:13px;color:var(--ink)}",
      ".slide.cover{background:var(--bg)}",
      ".cover .band{position:absolute;left:0;top:0;width:430px;height:720px;background:linear-gradient(160deg,var(--band-a,#D6EEFA),var(--band-b,#9AD3F3))}",
      ".cover .art{position:absolute;left:40px;top:150px;width:350px;height:420px}",
      ".cover .rule{position:absolute;left:500px;top:170px;width:560px;height:2px;background:var(--rule)}",
      ".cover h1{position:absolute;left:500px;top:196px;width:700px;font-size:56px;line-height:1.08;font-weight:700;color:var(--ink)}",
      ".cover .sub{position:absolute;left:500px;top:390px;width:640px;font-size:20px;line-height:1.35;color:var(--cover-sub,var(--muted))}",
      ".cover .asof{position:absolute;left:500px;top:640px;font-size:17px;color:var(--ink)}",
      ".cover .facts{position:absolute;left:500px;right:64px;top:476px;display:flex;flex-wrap:wrap;gap:16px 40px;color:var(--ink)}",
      ".cover .facts b{display:block;font-size:30px}.cover .facts span{display:block;font-size:15px;margin-top:4px;color:var(--cover-sub,var(--muted))}",
    ].join("\n"),

    // 4. Keynote Launch
    "keynote-launch": [
      ".slide{--sans:system-ui,'Helvetica Neue',Helvetica,'Segoe UI',Arial,sans-serif;--display:var(--sans);--rad:22px;--bdr:1px solid var(--line);--sc-bar-axis:off;--sc-labels:all}",
      MODERN_LAYOUTS,
      ".hd h1{font-size:36px;letter-spacing:-0.035em}",
      ".tile .fig,.tile b{font-size:56px;letter-spacing:-0.045em}",
      ".tile.w5 .fig,.tile.w6 .fig{font-size:74px}",
      ".manifesto{background:transparent;border:0;border-left:0;padding:12px 0}",
      ".manifesto h2{font-size:56px;line-height:1.04;letter-spacing:-0.045em}",
      ".pillars{border-top:1px solid var(--line-2);padding-top:20px}",
      ".pillar{background:transparent;border:0;border-radius:0;border-left:1px solid var(--line-2);padding:6px 0 6px 24px}",
      ".pillar:first-child{border-left:0;padding-left:0}",
      ".slide.cover h1{font-size:96px;line-height:0.98;letter-spacing:-0.05em}",
      ".cover .title-block{top:164px;width:680px}",
    ].join("\n"),

    // 5. Swiss Editorial
    "swiss-editorial": [
      ".slide{--sans:'Helvetica Neue',Helvetica,Arial,'Segoe UI',system-ui,sans-serif;--display:var(--sans);--rad:0px;--bdr:1px solid var(--line-2);--sc-bar-axis:on;--sc-labels:all}",
      MODERN_LAYOUTS,
      ".hd{border-bottom:2px solid var(--rule);padding-bottom:14px}",
      ".hd h1{font-size:34px;letter-spacing:-0.03em;line-height:1.1}",
      ".panel,.tile,.card,.pillar,.main,.spec,.pill,.call,.phase,.manifesto,.quote{border-radius:0}",
      ".manifesto,.quote{border-left:6px solid var(--accent)}",
      ".slide.cover .title-block{top:136px;width:780px;border-top:6px solid var(--accent);padding-top:24px}",
      ".slide.cover h1{font-size:72px;line-height:0.98;letter-spacing:-0.04em}",
      ".tag,.badge{border-radius:0}",
    ].join("\n"),

    // 6. Executive Strategy
    "executive-strategy": [
      ".slide{--sans:-apple-system,BlinkMacSystemFont,'Segoe UI','Helvetica Neue',Arial,sans-serif;--display:'Iowan Old Style','Palatino Linotype',Palatino,Georgia,serif;--rad:8px;--bdr:1px solid var(--line);--sc-bar-axis:on;--sc-labels:all}",
      MODERN_LAYOUTS,
      ".hd{border-bottom:1px solid var(--line);padding-bottom:12px}",
      ".hd h1{font-size:30px;line-height:1.18;font-weight:700}",
      ".hd p{font-size:15px}",
      ".panel,.card,.pillar,.phase{border-top:3px solid var(--accent)}",
      ".slide.cover .title-block{top:172px;width:740px;border-left:4px solid var(--accent);padding-left:28px}",
      ".slide.cover h1{font-size:56px;line-height:1.08;letter-spacing:-0.02em}",
    ].join("\n"),

    // 7. Annual Impact
    "annual-impact": [
      ".slide{--sans:-apple-system,BlinkMacSystemFont,'Segoe UI','Helvetica Neue',Arial,sans-serif;--display:Charter,Cambria,'Iowan Old Style',Georgia,serif;--rad:16px;--bdr:1px solid var(--line);--sc-bar-axis:on;--sc-labels:all}",
      MODERN_LAYOUTS,
      ".hd h1{font-size:33px;line-height:1.16}",
      ".quote h2{font-style:italic;font-weight:600;font-size:30px}",
      ".slide.cover h1{font-size:62px;line-height:1.06;letter-spacing:-0.02em}",
    ].join("\n"),

    // 8. Venture Pitch
    "venture-pitch": [
      ".slide{--sans:-apple-system,BlinkMacSystemFont,'SF Pro Display','Segoe UI','Helvetica Neue',Arial,sans-serif;--display:var(--sans);--rad:16px;--bdr:1px solid var(--line);--sc-bar-axis:off;--sc-labels:all}",
      MODERN_LAYOUTS,
      ".hd h1{font-size:34px;letter-spacing:-0.03em}",
      ".tile b,.tile .fig,.card b{color:var(--accent)}",
      ".panel,.tile,.card,.pillar,.main,.phase{box-shadow:0 12px 30px rgba(0,0,0,0.08)}",
      ".slide.cover{background:radial-gradient(680px 460px at 88% 18%, var(--wash), transparent 70%), var(--bg)}",
      ".slide.cover h1{font-size:66px;line-height:1.03;letter-spacing:-0.04em}",
    ].join("\n"),

    // 9. Tech Architecture
    "tech-architecture": [
      ".slide{--sans:-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI','Helvetica Neue',Arial,sans-serif;--display:var(--sans);--mono:ui-monospace,'SF Mono',Menlo,Consolas,monospace;--rad:8px;--bdr:1px solid var(--line);--sc-bar-axis:on;--sc-labels:all;background-image:radial-gradient(var(--grid-dot,rgba(148,184,232,0.12)) 1px, transparent 1px);background-size:24px 24px}",
      MODERN_LAYOUTS,
      ".hd{border-bottom:1px solid var(--line);padding-bottom:12px}",
      ".hd h1{font-size:30px;letter-spacing:-0.02em}",
      ".kicker,.eyebrow,.ft,.tag,.badge{font-family:var(--mono)}",
      ".slide.cover h1{font-size:56px;line-height:1.06;letter-spacing:-0.03em}",
    ].join("\n"),

    // 10. Minimal Studio
    "minimal-studio": [
      ".slide{--sans:'Helvetica Neue',Helvetica,-apple-system,Arial,sans-serif;--display:'Iowan Old Style',Palatino,Georgia,serif;--rad:4px;--bdr:1px solid var(--line);--sc-bar-axis:off;--sc-labels:all}",
      MODERN_LAYOUTS,
      ".hd{left:80px;right:80px;top:48px}",
      ".hd h1{font-size:34px;font-weight:400;letter-spacing:-0.015em}",
      ".body{left:80px;right:80px;top:156px;height:476px;gap:28px}",
      ".ft{left:80px;right:80px;top:666px}",
      ".panel,.tile,.card,.pillar,.main,.phase{background:transparent;border:1px solid var(--line);--sc-halo:var(--bg)}",
      ".slide.cover h1{font-size:64px;font-weight:400;line-height:1.06;letter-spacing:-0.02em}",
    ].join("\n"),

    // 11. Academic Research
    "academic-research": [
      ".slide{--sans:ui-sans-serif,system-ui,'Helvetica Neue',Arial,sans-serif;--display:ui-serif,'Iowan Old Style','Palatino Linotype',Palatino,Georgia,serif;--rad:4px;--bdr:1px solid var(--line);--sc-bar-axis:on;--sc-labels:all}",
      MODERN_LAYOUTS,
      ".hd{border-bottom:1.5px solid var(--rule);padding-bottom:10px}",
      ".hd h1{font-size:29px;line-height:1.18}",
      ".pillar,.card{border-left:4px solid var(--accent)}",
      ".slide.cover .title-block{top:164px;width:780px}",
      ".slide.cover h1{font-size:50px;line-height:1.12;letter-spacing:-0.01em}",
    ].join("\n"),

    // 12. Creative Lookbook
    "creative-lookbook": [
      ".slide{--sans:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;--display:'Iowan Old Style',Baskerville,'Palatino Linotype',Palatino,Georgia,serif;--rad:2px;--bdr:1px solid var(--line);--sc-bar-axis:off;--sc-labels:all}",
      MODERN_LAYOUTS,
      ".hd h1{font-size:36px;font-weight:400;letter-spacing:-0.015em}",
      ".quote h2{font-style:italic;font-weight:400;font-size:34px}",
      ".cover .panel{position:absolute;right:0;top:0;width:460px;height:720px;background:var(--accent);color:var(--on-accent);border:0;border-radius:0;padding:56px 48px;display:flex;flex-direction:column;justify-content:flex-end;gap:22px}",
      ".cover .panel b{display:block;font-family:var(--display);font-size:38px;line-height:1.05;color:var(--on-accent)}",
      ".cover .panel span{display:block;font-size:14px;opacity:0.88;color:var(--on-accent)}",
      ".slide.cover .title-block{width:640px}",
      ".slide.cover h1{font-size:66px;font-weight:400;line-height:1.02}",
    ].join("\n"),

    // 13. Workshop Playbook
    "workshop-playbook": [
      ".slide{--sans:'Avenir Next',Avenir,'Trebuchet MS',-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;--display:var(--sans);--rad:16px;--bdr:1.5px solid var(--rule);--sc-bar-axis:off;--sc-labels:all}",
      MODERN_LAYOUTS,
      ".hd h1{font-size:34px;letter-spacing:-0.02em}",
      ".panel,.tile,.card,.pillar,.main,.spec,.pill,.call,.phase,.manifesto{box-shadow:3px 3px 0 var(--rule)}",
      ".tag,.badge{border:1.5px solid var(--rule);background:var(--surface-2);color:var(--ink)}",
      ".tag.done,.badge.ok,.tag.warn,.badge.warn{border-color:var(--rule)}",
      ".slide.cover h1{font-size:60px;line-height:1.06;letter-spacing:-0.025em}",
    ].join("\n"),
  };

  function defaultPaletteName(name) {
    var map = PALETTES[name];
    return map ? Object.keys(map)[0] : "";
  }

  function resolvePalette(name, palette) {
    var map = PALETTES[name];
    if (!map) return null;
    var key = String(palette || "").trim().toLowerCase();
    return map[key] || map[Object.keys(map)[0]] || null;
  }

  function palettes(name) {
    var map = PALETTES[name];
    return map ? Object.keys(map) : [];
  }

  function css(name, palette) {
    var key = String(name || "").trim().toLowerCase();
    if (!TEMPLATES[key]) return BASE;
    var p = resolvePalette(key, palette);
    return BASE + "\n" + (p ? varsCss(p) + "\n" : "") + TEMPLATES[key];
  }

  var api = {
    names: Object.keys(TEMPLATES),
    palettes: palettes,
    defaultPalette: defaultPaletteName,
    css: css,
    version: 2,
  };
  if (typeof module === "object" && module.exports) module.exports = api; else root.PenEchoSlideTemplates = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
