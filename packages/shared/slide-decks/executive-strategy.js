"use strict";
// Executive Strategy: an exhibit on the left, and on the right a dark column that says what it means.
const { ground, mix } = require("./ground.js");

// The cover: a value bridge that climbs off the page.
const steps = p => {
  const top = p.extra["--top"], bars = [[0, 190, 0.2], [190, 74, 0.32], [264, 66, 0.42], [246, 84, 0.26], [246, 166, 0.54], [412, 212, 0.72]];
  return ground(1280, 720, bars.map(([from, tall, share], i) => `<rect x="${652 + i * 92}" y="${720 - from - tall}" width="76" height="${tall}" fill="${mix(top, p.accent, share)}"/>`).join("")
    + `<rect x="1204" y="96" width="76" height="624" fill="${top}"/>`
    + bars.map(([from, tall], i) => { const y = 720 - (i === 3 ? from : from + tall); return `<path d="M${728 + i * 92} ${y}h16" stroke="${mix(top, p.accent, 0.6)}" stroke-width="1.5"/>`; }).join(""), p.accent);
};

module.exports = {
  palettes:{
    "boardroom-indigo":{ bg:"#FFFFFF", surface:"#EEF1F9", ink:"#141A33", muted:"#545D7A", accent:"#1C2658", accent2:"#5B78D1", charts:["#1C2658", "#7C97E6", "#B9C8F2", "#C9583A"], extra:{ "--top":"#F3E9D2", "--on-soft":"#B9C4EA" } },
    "warm-parchment":{ bg:"#FBF6EC", surface:"#F1E7D5", ink:"#2A1B12", muted:"#6E5A4B", accent:"#7C2F14", accent2:"#C8703F", charts:["#7C2F14", "#D08A54", "#E7C9A6", "#4F6B58"], extra:{ "--top":"#F7E3BE", "--on-soft":"#E9BFA2" } },
    "emerald-advisory":{ bg:"#FFFFFF", surface:"#ECF5F0", ink:"#0F241C", muted:"#4C6459", accent:"#08452F", accent2:"#3E9C74", charts:["#08452F", "#5DB48F", "#B3DAC8", "#C4632C"], extra:{ "--top":"#E9F3D8", "--on-soft":"#A9D3BF" } },
    "charcoal-gold":{ dark:true, bg:"#16181D", surface:"#22252C", ink:"#F3F0E8", muted:"#ADAAA1", accent:"#D9AB45", onAccent:"#1C1608", accent2:"#F0D28C", charts:["#D9AB45", "#8D7B4C", "#5B5A56", "#E07A56"], extra:{ "--top":"#16181D", "--on-soft":"#5A4615" } },
  },
  coverInk:"var(--on-soft)",
  master:p => `
.slide{--sans:'Helvetica Neue',Arial,'Segoe UI',sans-serif;--display:Georgia,'Times New Roman',serif;--sc-font:'Helvetica Neue',Arial,sans-serif;--sc-bar-axis:off;--sc-labels:all;--sc-bar-width:.72;--title-lines:2}
.hd{left:52px;right:52px;top:42px}
.hd h1{font-size:33px;line-height:1.2;font-weight:400;letter-spacing:-0.012em}
.hd .kicker,.hd .eyebrow{margin-bottom:10px;font-size:13px;font-weight:700;color:var(--accent-2)}
.hd p{font-size:15px}
.body{left:52px;right:52px;top:172px;height:478px;gap:32px}
.slide:has(.so) .hd,.slide:has(.so) .body,.slide:has(.so) .ft{right:auto;width:848px}
.so{position:absolute;right:0;top:0;width:328px;height:720px;padding:44px 34px 40px;display:flex;flex-direction:column;background:var(--accent);color:var(--on-accent)}
.so h3{font-size:13px;line-height:1.3;font-weight:700;color:var(--on-soft)}
.so>p{margin-top:12px;font-family:var(--display);font-size:27px;line-height:1.32;color:var(--on-accent)}
.so ul{margin-top:auto;padding:0;list-style:none}
.so li{padding:13px 0;border-top:1px solid var(--on-soft);font-size:15px;line-height:1.4;color:var(--on-accent)}
.ft{left:52px;right:52px;top:676px;justify-content:space-between}
.panel,.main,.card,.pillar,.phase,.spec,.call,.tile{border-top:1px solid var(--line-2);padding-top:12px}
.panel h2,.main h2,.side h3,.pillar h3,.card h3,.phase h3,.card strong{font-size:16px}
.fig,.tile b,.spec b,.card b{font-weight:400;font-size:50px;color:var(--accent)}
.manifesto{padding-bottom:22px}
.manifesto h2,.quote h2{font-weight:400;font-size:52px;line-height:1.16;letter-spacing:-0.015em}
.pillars{gap:28px}
.pillar .n,.card .n{font-family:var(--display);font-weight:400;font-size:34px;color:var(--accent-2)}
.pillar p,.card p{font-size:15px;line-height:1.5}
/* A portfolio: names placed on two axes. */
.map{position:relative;flex:1;display:grid;grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr;gap:4px;margin-left:30px;margin-bottom:30px}
.map>div{background:var(--surface);padding:14px 16px}
.map>div.win{background:var(--accent)}
.map b{font-size:14px;color:var(--muted)}.map .win b{color:var(--on-soft)}
.map .at{position:absolute;padding:7px 14px;border-radius:18px;text-align:center;line-height:18px;font-size:14px;font-weight:700;white-space:nowrap;background:var(--bg);color:var(--ink);border:1px solid var(--line-2)}
.map .at.on{background:var(--top);color:${p.dark ? "var(--ink)" : "#1C1608"};border-color:var(--top)}
.map .x{position:absolute;left:0;bottom:-28px;font-size:13px;color:var(--muted)}
.map .y{position:absolute;left:-28px;bottom:0;font-size:13px;color:var(--muted);writing-mode:vertical-rl}
/* A plan: one row for each stream, one column for each period. */
.plan{flex:1;display:grid;grid-template-columns:150px repeat(3,minmax(0,1fr));grid-auto-rows:minmax(0,1fr);grid-template-rows:38px;column-gap:4px}
.plan .per{font-family:var(--display);font-size:22px;color:var(--ink)}
.plan .row{grid-column:1/-1;display:grid;grid-template-columns:subgrid;align-items:center;border-top:1px solid var(--line)}
.plan .row>b{font-size:15px;color:var(--ink)}
.plan .do{padding:14px 16px;font-size:14px;line-height:18px;background:var(--surface);color:var(--ink)}
.plan .do.key{background:var(--accent);color:var(--on-accent);font-weight:700}
table.d{font-size:16px}table.d th{font-size:13px;color:var(--muted);border-bottom:1px solid var(--ink)}table.d td{padding:12px 8px}
.slide.cover{background:var(--accent) ${steps(p)}}
.cover .kicker{left:52px;top:48px;font-size:15px;color:var(--on-soft)}
.cover .title-block{left:52px;top:136px;width:620px}
.cover h1{font-size:68px;line-height:1.06;font-weight:400;letter-spacing:-0.025em;color:var(--on-accent)}
.cover .sub{width:470px;font-family:var(--display);font-size:22px;color:var(--on-soft)}
.cover .facts{left:52px;right:auto;bottom:48px;display:flex;gap:36px}.cover .facts div{min-width:158px}
.cover .facts b{font-size:40px;font-weight:400;color:var(--on-accent)}
.cover .facts span{max-width:158px;font-size:14px;color:var(--on-soft)}
`,
};
