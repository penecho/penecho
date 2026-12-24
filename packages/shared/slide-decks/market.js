"use strict";
const { ground, mix } = require("./ground.js");
// Market chartbook: condensed type and as many charts as fit. The dark gutter names the chapter, a pill names the page.

// The cover: one arrow drawn by many lines that move apart.
const arrow = p => {
  const from = p.extra["--gut"], hot = p.accent; let out = "";
  for (let i = 0, x = 336; i < 30; i++) { const t = i / 29; x += 9 + 46 * t ** 1.5; out += `<path d="M${(x - 360).toFixed(0)} -10L${x.toFixed(0)} 360L${(x - 360).toFixed(0)} 730" stroke="${mix(hot, from, 0.07 + 0.93 * t ** 1.15)}" stroke-width="${(1 + 13 * t ** 1.7).toFixed(1)}"/>`; }
  return ground(1280, 720, `<g fill="none">${out}</g>`, from);
};

// Every page: the gutter with its small arrow.
const page = p => ground(1280, 720, `<rect width="84" height="720" fill="${p.extra["--gut"]}"/><path d="M32 30L54 48L32 66" fill="none" stroke="${p.accent}" stroke-width="9"/>`, p.bg);

module.exports = {
  palettes:{
    "institutional-blue":{ bg:"#FFFFFF", surface:"#EFF3F7", ink:"#101820", muted:"#54606C", accent:"#1C7FD6", accent2:"#5B5F63", accent3:"#7AA63A", line:"#DCE3E9", line2:"#A9B5C0", charts:["#1C7FD6", "#5B5F63", "#7AA63A", "#0F5C3A", "#E07B20"], extra:{ "--gut":"#10263F", "--on-gut":"#FFFFFF" } },
    "macro-olive":{ bg:"#FBFAF4", surface:"#EEF0E3", ink:"#161A12", muted:"#525B4B", accent:"#5E8B2A", accent2:"#475045", accent3:"#B45309", line:"#DCDFCF", line2:"#A4AB95", charts:["#5E8B2A", "#475045", "#0F5C3A", "#B45309", "#1C7FD6"], extra:{ "--gut":"#22301A", "--on-gut":"#F6F5E6" } },
    "amber-commodities":{ bg:"#FFFDF8", surface:"#F8EFDF", ink:"#1D1812", muted:"#61564A", accent:"#C96A06", accent2:"#645A4F", accent3:"#0369A1", line:"#E8DECE", line2:"#B8A992", charts:["#C96A06", "#645A4F", "#9A3412", "#0369A1", "#5E8B2A"], extra:{ "--gut":"#3A2010", "--on-gut":"#FFF3DF" } },
    "terminal-slate":{ dark:true, bg:"#0C1016", surface:"#171E28", ink:"#ECF1F7", muted:"#A3B2C4", accent:"#3DB5FF", onAccent:"#04131F", accent2:"#94A3B8", accent3:"#3DD68C", line:"#222D3B", line2:"#4A5A6E", charts:["#3DB5FF", "#94A3B8", "#3DD68C", "#FF9A4D", "#B39DFF"], extra:{ "--gut":"#04070B", "--on-gut":"#ECF1F7" } },
  },
  coverInk:"var(--on-gut)",
  master:p => `
.slide{--sans:'Avenir Next Condensed','Arial Narrow','Roboto Condensed',Arial,sans-serif;--sc-font:'Avenir Next Condensed','Arial Narrow','Roboto Condensed',Arial,sans-serif;--sc-bar-axis:on;--sc-labels:all;--sc-bar-width:.66;--sc-line-width:2.25;--sc-scale:1.12;--title-gap:80px;background:${page(p)}}
.gut,.chev{display:none}
.tab{position:absolute;left:0;top:96px;width:84px;height:420px;writing-mode:vertical-rl;font-size:34px;line-height:84px;font-weight:600;letter-spacing:-0.01em;color:var(--on-gut)}
.pgn{position:absolute;left:0;top:664px;width:84px;font-size:24px;line-height:1.2;font-weight:600;text-align:center;color:var(--on-gut)}
.hd{left:116px;right:40px;top:24px;height:52px;display:flex;align-items:center;justify-content:space-between;gap:20px}
.hd h1{font-size:34px;line-height:1.15;font-weight:600;letter-spacing:-0.015em}
.tagp{flex:none;display:flex;border:1.5px solid var(--ink);border-radius:17px;font-size:16px;line-height:1.3;color:var(--ink)}
.tagp span{padding:5px 14px;border-left:1.5px solid var(--ink)}.tagp span:first-child{border-left:0}
.body{left:116px;right:40px;top:96px;height:558px;gap:26px}
.pnl,.panel,.main{min-width:0;min-height:0;display:flex;flex-direction:column}
.pnl{flex:1}
.pnl h2,.panel h2,.main h2{font-size:21px;line-height:1.2;font-weight:600;color:var(--ink)}
.pnl p,.panel p,.main p{margin:1px 0 8px;font-size:15px;line-height:1.35;color:var(--muted)}
.sep{flex:none;width:1px;background:var(--line-2)}
.note{padding:16px 20px;font-size:17px;line-height:1.4;background:var(--gut);color:var(--on-gut)}
.note h3{margin-bottom:3px;font-size:19px;font-weight:600;color:var(--on-gut)}
/* Many small charts, one scale. */
.multi{flex:1;min-width:0;min-height:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));grid-auto-rows:minmax(0,1fr);gap:20px 28px}
.multi .pnl{padding-top:8px;border-top:3px solid var(--ink)}
.multi .chart{min-height:100px}
/* A row of quotes. */
.strip{flex:none;display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:4px}
.strip div{padding:11px 14px;background:var(--surface)}
.strip span{display:block;font-size:15px;line-height:1.25;color:var(--muted)}
.strip b{display:block;font-size:29px;line-height:1.15;font-weight:600;letter-spacing:-0.02em;color:var(--ink)}
.strip em{font-style:normal;font-size:15px;line-height:1.25;font-weight:600;color:var(--pos-ink)}.strip em.down{color:var(--neg-ink)}
/* The league table of years: a column for each year, best on top. */
.quilt{flex:1;min-width:0;display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:4px}
.quilt>div{display:grid;grid-template-rows:26px;grid-auto-rows:minmax(0,1fr);gap:4px;text-align:center;min-width:0}
.quilt h3{font-size:17px;font-weight:600;color:var(--ink)}
.quilt p{padding-top:12px;font-size:15px;line-height:1.25;color:${p.dark ? "#06101A" : "#FFFFFF"}}
.quilt p b{display:block;font-size:21px;font-weight:600}
.quilt .a{background:${p.charts[0]}}.quilt .b{background:${p.charts[1]}}.quilt .c{background:${p.charts[2]}}.quilt .d{background:${p.charts[3]}}.quilt .e{background:${p.charts[4]}}.quilt .f{background:var(--surface);color:var(--ink)}
table.d{font-size:16px}
table.d th{padding:5px 8px;font-size:15px;font-weight:600;color:var(--muted);border-bottom:1.5px solid var(--ink)}
table.d td{padding:5px 8px}
table.d .up{color:var(--pos-ink)}table.d .down{color:var(--neg-ink)}
.ft{left:116px;right:40px;top:672px;font-size:12px;line-height:1.35;display:block}
.fig,.tile b,.spec b,.card b{font-weight:600}
.slide.cover{--cover-lines:3;background:var(--gut) ${arrow(p)}}
.cover .band,.cover .art,.cover .rule{display:none}.cover .title-block{position:static}.cover .kicker,.cover .eyebrow{left:auto;right:48px;top:24px;font-size:17px;font-weight:600}.cover .date,.cover .meta{right:48px;top:52px;font-size:20px;font-weight:600}
.cover h1{position:absolute;left:64px;top:52px;width:680px;font-size:104px;line-height:.92;font-weight:600;letter-spacing:-0.035em;color:var(--on-gut)}
.cover .sub{position:absolute;left:66px;bottom:172px;margin:0;width:470px;font-size:24px;line-height:1.35;color:var(--on-gut)}
.cover .asof{position:absolute;right:48px;top:52px;font-size:20px;font-weight:600;text-align:right;color:var(--on-gut)}
.cover .facts{left:64px;right:auto;bottom:48px;display:flex;gap:40px}.cover .facts div{min-width:104px}
.cover .facts b{font-size:52px;letter-spacing:-0.03em;color:var(--on-gut)}.cover .facts span{max-width:200px;margin-top:2px;font-size:17px;line-height:1.3;color:var(--on-gut)}
`,
};
