"use strict";
const { ground, mix, noise } = require("./ground.js");
// Annual Impact: the evidence stands above, the statement below it on solid ground. The cover is a valley with its river.

// A ridge line from the left edge to the right one, with everything under it filled.
const ridge = (y, rise, waves, seed, fill, bottom = 720) => {
  const rand = noise(seed), parts = Array.from({ length:waves }, (_, i) => [rand() * 6.283, (0.6 + rand()) * (i + 1), rise / (i * 0.9 + 1)]), at = x => y + parts.reduce((sum, [phase, turns, size]) => sum + Math.sin(x / 1280 * 6.283 * turns * 0.5 + phase) * size, 0);
  let d = `M0 ${bottom}V${at(0).toFixed(1)}`;
  for (let x = 0; x < 1280; x += 80) d += `Q${x + 40} ${(2 * at(x + 40) - (at(x) + at(x + 80)) / 2).toFixed(1)} ${x + 80} ${at(x + 80).toFixed(1)}`;
  return `<path fill="${fill}" d="${d}V${bottom}Z"/>`;
};
const valley = p => {
  const sky = p.extra["--sky"], land = p.extra["--land"], far = p.extra["--far"], shade = share => mix(land, far, share);
  const left = [], right = [];
  for (let i = 0; i <= 24; i++) {
    const t = i / 24, y = 366 + 354 * t ** 1.35, x = 930 - 118 * Math.sin(t * 8.4) * (0.2 + t * 0.8) + 40 * t, w = 2 + 128 * t ** 1.9;
    left.push([x - w, y]); right.unshift([x + w, y]);
  }
  // Curves through the middle of each step, so the banks bend instead of breaking.
  const bank = points => points.map(([x, y], i) => i ? `Q${points[i - 1].map(Math.round).join(" ")} ${Math.round((points[i - 1][0] + x) / 2)} ${Math.round((points[i - 1][1] + y) / 2)}` : `${x.toFixed(0)} ${y.toFixed(0)}`).join("");
  return ground(1280, 720, `<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${sky}"/><stop offset=".62" stop-color="${far}"/></linearGradient></defs><rect width="1280" height="720" fill="url(#s)"/><circle cx="1040" cy="262" r="66" fill="${p.extra["--sun"]}"/>`
    + ridge(292, 34, 4, 11, shade(0.16)) + ridge(330, 30, 4, 29, shade(0.32)) + ridge(372, 26, 3, 47, shade(0.5)) + ridge(430, 24, 3, 5, shade(0.7)) + `<path fill="${mix(sky, "#FFFFFF", p.dark ? 0.62 : 0.66)}" d="M${bank(left)}L${bank(right)}Z"/>` + ridge(588, 26, 2, 83, land));
};
const shore = p => ground(1280, 720, ridge(506, 11, 2, 19, p.surface), p.bg);

module.exports = {
  palettes:{
    "botanical-sage":{ bg:"#FBFAF4", surface:"#E3ECDD", ink:"#15261C", muted:"#50635A", accent:"#1F6B45", accent2:"#D98B2B", charts:["#1F6B45", "#D98B2B", "#8DB59B", "#C9D8C8"], extra:{ "--sky":"#BFDCD6", "--far":"#F4EBCF", "--land":"#14452F", "--sun":"#F6B24B" } },
    "terracotta-earth":{ bg:"#FDF8F1", surface:"#F2E1CF", ink:"#2A1710", muted:"#6F5548", accent:"#B14A24", accent2:"#3F7A6C", charts:["#B14A24", "#3F7A6C", "#DDA27F", "#EAD6C4"], extra:{ "--sky":"#F0B58D", "--far":"#FBE8CC", "--land":"#6E2A17", "--sun":"#FFF3D6" } },
    "ocean-steward":{ bg:"#F7FBFC", surface:"#D8E9EF", ink:"#0D2733", muted:"#4B6471", accent:"#0B6C8C", accent2:"#E08A3C", charts:["#0B6C8C", "#E08A3C", "#7DB4C6", "#C3DCE5"], extra:{ "--sky":"#8FC3D6", "--far":"#EAF3EC", "--land":"#0A3B52", "--sun":"#FBD58A" } },
    "forest-night":{ dark:true, bg:"#0F1814", surface:"#1B2A22", ink:"#EEF4EE", muted:"#A4B8AC", accent:"#63C78F", onAccent:"#0B1711", accent2:"#F0B65A", charts:["#63C78F", "#F0B65A", "#3B6B53", "#2B463A"], extra:{ "--sky":"#16302F", "--far":"#3F6B62", "--land":"#08110D", "--sun":"#F3E6BE" } },
  },
  master:p => `
.slide{--sans:'Avenir Next',Avenir,'Segoe UI',Arial,sans-serif;--display:Charter,Cambria,Georgia,serif;--sc-font:'Avenir Next',Avenir,'Segoe UI',Arial,sans-serif;--sc-bar-axis:off;--sc-labels:all;--sc-bar-width:.6;--sc-line-width:3.5;--sc-scale:1.12;--title-lines:3;--air:110;background:var(--bg) ${shore(p)}}
.body{left:64px;right:64px;top:44px;height:424px;gap:48px}
.hd{left:64px;right:64px;top:536px;display:grid;grid-template-columns:minmax(0,1fr) 380px;column-gap:56px;align-items:start}
.hd .kicker,.hd .eyebrow{grid-column:1/-1;margin:-6px 0 6px;font-size:15px;font-weight:600;color:var(--accent)}
.hd h1{font-size:40px;line-height:1.12;font-weight:400;letter-spacing:-0.02em}
.hd p{margin-top:6px;font-size:17px;line-height:1.45;color:var(--ink)}
.ft{top:688px;font-size:11.5px;color:var(--muted);justify-content:space-between}
.panel h2,.main h2,.side h3,.pillar h3,.card h3,.phase h3,.card strong{font-weight:600}
.panel p,.main p{font-size:15px}
.fig,.tile b,.spec b,.card b{font-weight:400;font-size:64px;letter-spacing:-0.04em;color:var(--accent)}
.spec span,.tile span,.card span{font-size:16px;color:var(--ink)}
.side{justify-content:space-evenly}
.quote,.manifesto{padding:10px 60px 0 0}
.quote h2,.manifesto h2{font-weight:400;font-style:italic;font-size:54px;line-height:1.14;letter-spacing:-0.025em;color:var(--accent)}
.quote p,.manifesto p{font-size:17px}
.pillars{gap:48px}
.pillar .n{font-family:var(--display);font-weight:400;font-size:46px;letter-spacing:-0.03em;color:var(--accent-2);margin-bottom:4px}
.rings{flex:1;display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:40px}
.rings>div{display:flex;flex-direction:column;text-align:center;min-width:0}
.rings strong{margin-top:14px;font-size:19px;font-weight:600}
.rings span{margin-top:4px;font-size:15px;color:var(--muted)}
table.d{font-size:17px;align-self:flex-start}
table.d th{padding:0 8px 10px;font-size:14px;font-weight:600;color:var(--muted);border-bottom:1.5px solid var(--ink)}
table.d td{padding:0 8px;height:62px}
.tag,.badge{padding:5px 14px;border-radius:15px;font-size:14px;background:var(--surface);color:var(--ink)}
.tag.done,.badge.ok{background:var(--accent);color:var(--on-accent)}.tag.warn,.badge.warn{background:var(--accent-2);color:#1D1206}
.slide.cover{--cover-lines:3;background:var(--land) ${valley(p)}}
.cover .kicker{left:64px;top:52px;font-size:17px;font-weight:600;color:${p.dark ? "var(--ink)" : "var(--land)"}}
.cover .date,.cover .meta{left:64px;right:auto;top:80px;font-size:15px;color:${p.dark ? "var(--ink)" : "var(--land)"}}
.cover .title-block{left:64px;top:auto;bottom:52px;width:640px}
.cover h1{font-size:86px;line-height:.98;font-weight:400;letter-spacing:-0.035em;color:#FFFDF6}
.cover .sub{width:560px;margin-top:14px;font-size:20px;color:#E9EBDD}
.cover .facts{left:auto;right:64px;top:52px;bottom:auto;width:auto;display:flex;gap:44px}
.cover .facts b{font-size:38px;font-weight:400;color:${p.dark ? "var(--ink)" : "var(--land)"}}
.cover .facts span{font-size:14px;color:${p.dark ? "var(--ink)" : "var(--land)"}}
`,
};
