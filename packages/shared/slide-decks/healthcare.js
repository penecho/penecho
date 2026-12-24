"use strict";
const { ground, mix } = require("./ground.js");
// Healthcare: a clean page with one soft round panel for the evidence. Figures come in two-tone capsules, and the cover is a tray of them.

// Capsules laid out in rows, all alike but one.
const tray = p => {
  const dark = p.extra["--shade"], shell = p.extra["--shell"], cap = p.extra["--cap"], one = p.extra["--one"], half = (name, c) => `<linearGradient id="${name}" x2="0" y2="1"><stop offset="0" stop-color="${mix("#FFFFFF", c, 0.5)}"/><stop offset=".3" stop-color="${mix("#FFFFFF", c, 0.16)}"/><stop offset=".62" stop-color="${c}"/><stop offset="1" stop-color="${mix(dark, c, 0.42)}"/></linearGradient>`;
  const pill = (name, c) => `<g id="${name}"><path d="M-32-32H0V32H-32A32 32 0 0 1-32-32Z" transform="translate(-34 0)" fill="url(#s)"/><rect x="-34" y="-32" width="36" height="64" fill="url(#s)"/><path d="M0-34H34A34 34 0 0 1 34 34H0Z" transform="translate(-4 0)" fill="url(#${c})"/><rect x="28" y="-34" width="2" height="68" fill="${dark}" opacity=".12"/></g>`;
  let shadows = "", pills = "";
  for (let row = -1; row < 6; row++) for (let col = 0; col < 7; col++) {
    const x = 664 + col * 124 + (row % 2 ? 62 : 0), y = 30 + row * 132, at = `x="${x}" y="${y}"`;
    shadows += `<use href="#w" x="${x + 16}" y="${y + 24}"/>`; pills += `<use href="#${row === 2 && col === 2 ? "o" : "a"}" transform="translate(${x} ${y}) rotate(-52)"/>`;
  }
  return ground(1280, 720, `<defs>${half("s", shell)}${half("c", cap)}${half("n", one)}<filter id="b" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="9"/></filter><g id="w"><rect x="-64" y="-30" width="128" height="60" rx="30" transform="rotate(-52)" fill="${dark}"/></g>${pill("a", "c")}${pill("o", "n")}</defs><g opacity=".24" filter="url(#b)">${shadows}</g>${pills}`, p.extra["--tray"]);
};
const panel = p => ground(1280, 720, `<rect x="36" y="138" width="1208" height="520" rx="40" fill="${p.surface}"/>`, p.bg);

module.exports = {
  palettes:{
    "clinical-emerald":{ bg:"#FFFFFF", surface:"#EAF4EF", surface2:"#FFFFFF", ink:"#16312A", muted:"#526A62", accent:"#12805C", accent2:"#00A3E0", accent3:"#0B4F7A", scHalo:"#EAF4EF", line:"#C9DDD3", line2:"#9DBDB0", charts:["#12805C", "#00A3E0", "#0B4F7A", "#A3CDBB", "#F28C1C"], extra:{ "--teal":"#12805C", "--warm":"#E2701A", "--green-deep":"#0B4F7A", "--tray":"#D5EAE0", "--shade":"#0C3B2C", "--shell":"#FBFDFB", "--cap":"#2FA77C", "--one":"#F07F2E" } },
    "cobalt-diagnostics":{ bg:"#FFFFFF", surface:"#E8F0FA", surface2:"#FFFFFF", ink:"#0F2438", muted:"#4A6078", accent:"#0A5FC2", accent2:"#00A3E0", accent3:"#0B3F7A", scHalo:"#E8F0FA", line:"#C7D7EA", line2:"#96B2D1", charts:["#0A5FC2", "#00A3E0", "#0B3F7A", "#A6C6EA", "#E5611F"], extra:{ "--teal":"#0A5FC2", "--warm":"#D9531E", "--green-deep":"#0B3F7A", "--tray":"#CFE0F5", "--shade":"#0B2A52", "--shell":"#FAFCFF", "--cap":"#3A84E0", "--one":"#FF6B4A" } },
    "slate-biotech":{ bg:"#FBFAF8", surface:"#ECEAE6", surface2:"#FFFFFF", ink:"#1E2430", muted:"#5B6270", accent:"#3A4A66", accent2:"#C0563B", accent3:"#0F766E", scHalo:"#ECEAE6", line:"#D3CFC8", line2:"#A8A49C", charts:["#3A4A66", "#C0563B", "#0F766E", "#B2BAC8", "#D79A3E"], extra:{ "--teal":"#3A4A66", "--warm":"#C0563B", "--green-deep":"#0F766E", "--tray":"#DDD9D2", "--shade":"#2A2620", "--shell":"#FDFCFA", "--cap":"#5C6D8C", "--one":"#D9603F" } },
    "obsidian-genomics":{ dark:true, bg:"#0B1218", surface:"#15222D", surface2:"#1F303E", ink:"#EBF3F8", muted:"#A9BCCB", accent:"#1FCBBD", onAccent:"#04201D", accent2:"#5CB8FF", accent3:"#9C8CFF", scHalo:"#15222D", line:"#2B3F50", line2:"#4B6579", charts:["#1FCBBD", "#5CB8FF", "#9C8CFF", "#3B5A6C", "#FF9A52"], extra:{ "--teal":"#0E8F85", "--warm":"#C75B1D", "--green-deep":"#5746C9", "--tray":"#10242C", "--shade":"#01080B", "--shell":"#D7E6EA", "--cap":"#16A99D", "--one":"#FF8A4C" } },
  },
  master:p => `
.slide{--sans:Optima,Candara,'Segoe UI',sans-serif;--sc-font:Optima,Candara,'Segoe UI',sans-serif;--sc-bar-axis:on;--sc-labels:all;--sc-bar-width:.58;--sc-line-width:3;--sc-scale:1.12;--title-gap:200px;--air:110;background:${panel(p)}}
.accent{display:none}
.hd{left:76px;right:76px;top:34px}
.hd h1{font-size:36px;line-height:1.16;font-weight:400;letter-spacing:-0.012em}
.hd p{margin-top:5px;font-size:17px;color:var(--muted)}
.body{left:76px;right:76px;top:172px;height:452px;gap:44px}
.body.two-charts{gap:44px}.body.two-charts.wide-left{grid-template-columns:minmax(0,1.45fr) minmax(0,1fr)}
.main{flex:1}
.panel h2,.main h2{font-size:20px}
.panel p,.main p{font-size:15px}
.side{flex:0 0 336px;justify-content:center;gap:20px}
.side h3{font-size:17px;font-weight:400;color:var(--muted);text-align:center}
/* A capsule: the figure on the coloured half, the words on the light one. */
.pill{height:104px;border-radius:52px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:center;background:linear-gradient(90deg,var(--teal) 50%,var(--surface-2) 50%)}
.pill.orange{background:linear-gradient(90deg,var(--warm) 50%,var(--surface-2) 50%)}.pill.green,.pill.navy{background:linear-gradient(90deg,var(--green-deep) 50%,var(--surface-2) 50%)}.pill.blue{background:linear-gradient(90deg,var(--accent-3) 50%,var(--surface-2) 50%)}
.pill b{padding-left:14px;font-size:27px;letter-spacing:-0.03em;text-align:center;color:#FFFFFF}
.pill span{margin:0;padding:0 26px 0 16px;font-size:14px;line-height:1.28;color:var(--ink)}
.side:has(> .pill:nth-child(5)){gap:12px}.side:has(> .pill:nth-child(5)) .pill{height:86px;border-radius:43px}
.call{padding:28px 30px;border-radius:32px;background:var(--surface-2)}
.call h3{font-size:21px;text-align:left;color:var(--ink)}
.call li{margin-top:14px;font-size:16px;color:var(--ink)}
.body.snapshot{gap:18px}
.body.snapshot:has(> .card:nth-child(4):last-child),.body.snapshot:has(> .card:nth-child(2):last-child){grid-template-columns:repeat(2,minmax(0,1fr))}
.body.snapshot:has(> .card:nth-child(7)){grid-template-columns:repeat(4,minmax(0,1fr))}
.card{padding:26px 30px;border-radius:32px;display:flex;flex-direction:column;justify-content:space-between;background:var(--surface-2)}
.card b{font-size:58px;font-weight:400;letter-spacing:-0.04em;color:var(--accent)}
.card:nth-child(3n+2) b{color:var(--accent-3)}.card:nth-child(3n) b{color:${p.dark ? "var(--one)" : "var(--warm)"}}
.card strong{margin-top:auto;font-size:18px}.card span{margin-top:3px;font-size:15px}
.body.highlights{display:grid;grid-template-columns:400px minmax(0,1fr);gap:56px}
.hub{align-self:center;width:396px;height:396px;border-radius:198px;padding:112px 56px 0;text-align:center;background:var(--accent);border:16px solid var(--surface-2)}
.hub b{display:block;font-size:62px;line-height:1;font-weight:400;letter-spacing:-0.045em;color:var(--on-accent)}
.hub span{display:block;margin-top:14px;font-size:18px;line-height:1.35;color:var(--on-accent)}
.hl{display:flex;flex-direction:column;justify-content:space-evenly}
.hl .it{display:flex;gap:20px;align-items:center}
.hl .n{flex:none;width:46px;height:46px;border-radius:23px;background:var(--surface-2);color:var(--accent);font-size:20px;line-height:46px;font-weight:700;text-align:center}
.hl b{display:block;font-size:20px;line-height:1.25;color:var(--ink)}.hl span{display:block;margin-top:2px;font-size:16px;line-height:1.35;color:var(--muted)}
.big{border-radius:32px;padding:30px;background:var(--accent);text-align:center}.big b{display:block;font-size:56px;color:var(--on-accent)}.big span{font-size:17px;color:var(--on-accent)}
.ft{left:76px;right:76px;top:678px}
.ft .org{color:var(--accent)}
.manifesto h2,.quote h2{font-size:52px;font-weight:400;letter-spacing:-0.025em}
.pillar .n{width:46px;height:46px;border-radius:23px;background:var(--surface-2);font-size:20px;line-height:46px;text-align:center}
table.d{font-size:16px}table.d td,table.d th{padding:12px 10px}
.slide.cover{background:var(--tray) ${tray(p)}}
.cover .art{display:none}
.cover .kicker{left:76px;top:64px;font-size:18px;color:var(--accent)}
.cover .title-block{left:76px;top:148px;width:500px}
.cover h1{font-size:62px;line-height:1.06;font-weight:400;letter-spacing:-0.03em}
.cover .sub{width:440px;font-size:20px;line-height:1.45;color:var(--ink)}
.cover .facts{left:76px;right:auto;bottom:64px;width:500px;gap:18px}
.cover .facts b{font-size:31px;font-weight:400;color:var(--accent)}.cover .facts span{margin-top:3px;font-size:14px;line-height:1.35;color:var(--ink)}
.cover .date{left:76px;right:auto;top:92px;font-size:16px;color:var(--ink)}
`,
};
