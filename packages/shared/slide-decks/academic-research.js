"use strict";
const { ground, noise } = require("./ground.js");
// Academic Research: a printed handout. One figure with its caption, notes in the margin beside the line they belong to, no boxes.
// The cover's figure: many measurements of one signal, one line above the other.
const ridges = p => {
  const rand = noise(4711); let out = "";
  for (let row = 0; row < 24; row++) {
    const y = 54 + row * 11.4, bumps = Array.from({ length:5 }, () => [0.5 + (rand() - 0.5) * 0.34, 0.028 + rand() * 0.05, 8 + rand() * 34]);
    let d = "";
    for (let i = 0; i <= 44; i++) { const t = i / 44, rise = bumps.reduce((sum, [at, wide, high]) => sum + high * Math.exp(-(((t - at) / wide) ** 2) / 2), 0) + rand() * 1.6; d += `${i ? "L" : "M"}${(t * 304 + 2).toFixed(0)} ${(y + 50 - rise).toFixed(1)}`; }
    out += `<path d="${d}" fill="${p.bg}" stroke="${row === 11 ? p.accent : p.ink}" stroke-width="${row === 11 ? 2 : 1.1}" stroke-linejoin="round"/>`;
  }
  return ground(308, 372, out);
};

module.exports = {
  palettes:{
    "garnet-crimson":{ bg:"#FFFFF8", surface:"#F4F1E6", ink:"#151515", muted:"#55524A", accent:"#9B1C2E", accent2:"#2E5E7E", charts:["#9B1C2E", "#2E5E7E", "#8A867A", "#C9C4B4"] },
    "scholar-cobalt":{ bg:"#FDFDFB", surface:"#EEF1F5", ink:"#10151F", muted:"#4D5663", accent:"#1B3F8B", accent2:"#B4632A", charts:["#1B3F8B", "#B4632A", "#7F8794", "#C5CBD5"] },
    "botanical-folio":{ bg:"#FBFAF0", surface:"#EEF0DF", ink:"#1A2018", muted:"#545C4C", accent:"#2F6235", accent2:"#A8562C", charts:["#2F6235", "#A8562C", "#8B917C", "#CDD1BC"] },
    "nocturne-lab":{ dark:true, bg:"#111418", surface:"#1D2228", ink:"#ECE9E0", muted:"#A6A79F", accent:"#F0A8A0", onAccent:"#241210", accent2:"#8FBCE6", charts:["#F0A8A0", "#8FBCE6", "#80837E", "#44484C"] },
  },
  master:p => `
.slide{--sans:Palatino,'Palatino Linotype','Book Antiqua',Georgia,serif;--sc-font:Palatino,'Palatino Linotype','Book Antiqua',Georgia,serif;--sc-bar-axis:on;--sc-labels:all;--sc-bar-width:.45;--sc-line-width:1.75;--sc-grid:transparent;--sc-scale:1.12;--title-gap:60px;--air:150}
.hd{left:84px;right:auto;top:56px;width:760px}
.hd .kicker,.hd .eyebrow{margin-bottom:6px;font-size:17px;font-style:italic;color:var(--accent)}
.hd h1{font-size:36px;line-height:1.18;font-weight:400;letter-spacing:-0.012em}
.hd p{font-size:18px;font-style:italic}
/* Left to the figure, right to the margin. */
.body{left:84px;right:72px;top:192px;height:456px;gap:56px}
.main,.panel{flex:1;width:760px}
.main{flex:0 0 760px}
.main h2,.panel h2{font-size:18px;font-weight:400;font-style:italic}
.panel p,.main p{font-size:16px;line-height:1.5}
.body .caption{margin:16px 0 0;font-size:15px;line-height:1.5;color:var(--muted)}
.body .caption b{font-weight:400;font-style:italic;color:var(--ink)}
.margin{flex:1;display:flex;flex-direction:column;justify-content:space-between;min-width:0}
.margin p{font-size:15px;line-height:1.5;color:var(--ink)}
.margin sup{font-size:11px;line-height:0;color:var(--accent)}
.ref{font-size:11px;line-height:0;vertical-align:super;color:var(--accent)}
.ft{left:84px;right:72px;top:676px;justify-content:space-between;font-size:13px;color:var(--muted)}
.ft b{font-weight:400}
.body.bento,.body.two-charts,.body.grid{gap:40px 48px}
.prose{flex:0 0 760px;display:flex;flex-direction:column;justify-content:space-between;gap:12px}
.prose p{font-size:22px;line-height:1.6;color:var(--ink)}
.prose p em,.margin em{color:var(--accent)}
.equation{padding:14px 0;text-align:center;font-size:38px;line-height:1.3;color:var(--ink)}
.equation i{font-style:italic}.equation small{font-size:20px;vertical-align:-8px}
.fig,.tile b,.spec b,.card b{font-weight:400;font-size:46px;letter-spacing:-0.02em}
.pillars{gap:48px}
.pillar .n,.card .n{font-size:17px;font-style:italic;font-weight:400}
.pillar h3,.card h3,.phase h3,.side h3{font-size:21px;font-weight:400}
.pillar p,.card p{font-size:16px;line-height:1.52}
.manifesto h2,.quote h2{font-size:44px;line-height:1.24;font-weight:400;font-style:italic;letter-spacing:-0.015em}
.tag,.badge{font-weight:400;font-style:italic;font-size:15px}
table.d{font-size:18px;align-self:flex-start;border-top:1.5px solid var(--ink);border-bottom:1.5px solid var(--ink)}
table.d th{padding:9px 10px;font-size:16px;font-weight:400;font-style:italic;border-bottom:1px solid var(--ink)}
table.d td{padding:0 10px;height:43px;border-bottom:0}
table.d tr.hi td{font-weight:400}
/* The first page of a paper. */
.cover .kicker{left:84px;right:72px;top:56px;font-size:16px;font-style:italic;color:var(--muted)}
.cover .title-block{left:84px;top:132px;width:760px}
.cover h1{font-size:62px;line-height:1.08;font-weight:400;letter-spacing:-0.022em}
.cover .sub{margin-top:18px;font-size:20px;font-style:italic;line-height:1.5}
.cover .abstract{position:absolute;left:84px;bottom:72px;width:760px;columns:2;column-gap:40px;font-size:16.5px;line-height:1.5;color:var(--ink)}
.slide.cover{background:var(--bg) ${ridges(p)} no-repeat 900px 64px/308px 372px}
.cover .margin{position:absolute;right:72px;top:460px;bottom:72px;width:308px;justify-content:flex-end;gap:16px}
.cover .facts{left:900px;right:72px;bottom:72px;display:block}
.cover .facts div{padding:10px 0}
.cover .facts b{font-size:40px;font-weight:400;color:var(--accent)}
`,
};
