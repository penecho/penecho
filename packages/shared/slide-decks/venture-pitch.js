"use strict";
// Venture Pitch: one number to a slide, as large as the slide allows. The title is a line above it, the chart runs edge to edge.
module.exports = {
  palettes:{
    "obsidian-violet":{ dark:true, bg:"#090A10", surface:"#171925", ink:"#F5F6FA", muted:"#A2A6BA", accent:"#7C5CFF", onAccent:"#FFFFFF", accent2:"#D7FF4F", charts:["#7C5CFF", "#D7FF4F", "#3C3F55", "#5A5E7A"], extra:{ "--hot":"#D7FF4F" } },
    "chalk-electric":{ bg:"#FFFFFF", surface:"#EEF1F6", ink:"#0B1020", muted:"#596177", accent:"#1F4BFF", onAccent:"#FFFFFF", accent2:"#0B1020", charts:["#1F4BFF", "#0B1020", "#C9D2E6", "#96A2BE"], extra:{ "--hot":"#FFE14D" } },
    "emerald-velocity":{ dark:true, bg:"#06130E", surface:"#10241B", ink:"#F0F8F4", muted:"#95B1A4", accent:"#12B886", onAccent:"#04120C", accent2:"#FFD84D", charts:["#12B886", "#FFD84D", "#23443A", "#4B7565"], extra:{ "--hot":"#FFD84D", "--raised":"#04120C" } },
    "coral-spark":{ bg:"#FFF4EC", surface:"#FFE4D3", ink:"#23110B", muted:"#785A4D", accent:"#F0452A", onAccent:"#FFF8F2", accent2:"#23110B", charts:["#F0452A", "#23110B", "#F3C3AC", "#C98E77"], extra:{ "--hot":"#FFD9A0", "--raised":"#FFEBC8" } },
  },
  coverInk:"var(--on-accent)",
  master:() => `
.slide{--sans:Futura,'Century Gothic','Avenir Next','Segoe UI',sans-serif;--sc-font:Futura,'Century Gothic','Segoe UI',sans-serif;--sc-bar-axis:off;--sc-labels:all;--sc-bar-width:.9;--sc-line-width:7;--sc-scale:1.3;--air:400}
.hd{left:48px;right:48px;top:38px}
.hd h1{font-size:30px;line-height:1.2;font-weight:500;letter-spacing:-0.01em}
.hd .kicker,.hd .eyebrow{display:none}
.hd p{margin-top:4px;font-size:19px}
.body{left:48px;right:48px;top:118px;height:554px;gap:40px}
.ft{left:48px;right:48px;top:686px;font-size:12px;justify-content:space-between}
.panel h2,.main h2,.side h3,.pillar h3,.card h3,.phase h3,.card strong{font-size:22px;font-weight:500}
.panel p,.main p{font-size:16px}
/* The number. */
.fig,.tile b,.spec b,.card b{font-size:64px;font-weight:700;letter-spacing:-0.055em;line-height:.95}
.huge{display:block;font-size:300px;line-height:.78;font-weight:700;letter-spacing:-0.075em;color:var(--accent);white-space:nowrap}
.huge.mid{font-size:190px}
.beside{margin-top:22px;font-size:24px;line-height:1.35;color:var(--ink)}
/* The chart runs off three sides of the slide, the number stands in its empty corner. */
.body.chart-full{left:0;right:0;top:118px;height:602px;display:block}
.body.chart-full .chart{position:absolute;left:0;right:0;bottom:0;height:560px}
.body.chart-full .huge{position:absolute;left:44px;top:34px}
.body.chart-full .beside{position:absolute;left:52px;top:252px;width:420px;margin:0}
.spec span,.tile span,.card span{font-size:18px}
.side{justify-content:flex-start;gap:34px}
/* Then and now: two halves of the slide. */
.body.versus{left:0;right:0;top:0;height:720px;gap:0;display:grid;grid-template-columns:1fr 1fr}
.versus>div{padding:46px 48px 44px;display:flex;flex-direction:column}
.versus .was{background:var(--surface);color:var(--muted)}
.versus .now{background:var(--accent);color:var(--on-accent)}
.versus h3{font-size:22px;font-weight:500}
.versus .huge{margin-top:auto;font-size:230px}
.versus .was .huge{color:var(--muted)}.versus .now .huge{color:var(--on-accent)}
.versus p{margin-top:30px;font-size:25px;line-height:1.35;min-height:102px}
/* A market inside a market: boxes that share the lower left corner. */
.nest{position:relative;flex:1.5}
.nest>div{position:absolute;left:0;bottom:0;padding:20px 24px;background:var(--surface)}
.nest>div:nth-child(2){background:var(--accent)}.nest>div:nth-child(3){background:var(--hot)}
.nest b{display:block;font-size:44px;line-height:1;letter-spacing:-0.05em;font-weight:700;color:var(--ink)}
.nest span{display:block;margin-top:6px;font-size:16px;color:var(--ink)}
.nest>div:nth-child(2) b,.nest>div:nth-child(2) span{color:var(--on-accent)}.nest>div:nth-child(3) b,.nest>div:nth-child(3) span{color:#12100A}
/* Where the money goes: one bar, cut into its shares. */
.shares{display:flex;gap:4px;margin-top:auto}
.shares>div{padding:16px 18px;min-width:0;height:116px;background:var(--surface)}
.shares>div:first-child{background:var(--accent)}.shares>div:first-child b,.shares>div:first-child span{color:var(--on-accent)}
.shares b{display:block;font-size:34px;line-height:1;letter-spacing:-0.04em;font-weight:700}
.shares span{display:block;margin-top:8px;font-size:16px;color:var(--muted)}
.pillars{gap:40px}
.manifesto h2,.quote h2{font-size:92px;line-height:.96;letter-spacing:-0.055em}
.pillar .n,.card .n{font-size:22px;font-weight:500}
.pillar p,.card p{font-size:18px}
.tag,.badge{font-size:16px;font-weight:500}
table.d{font-size:20px}table.d th{font-size:15px;font-weight:500;color:var(--muted);border-bottom:2px solid var(--ink)}table.d td{padding:14px 8px}
.slide.cover{--cover-lines:3;background:var(--accent)}
.cover .kicker{left:48px;top:40px;font-size:24px;font-weight:500;color:var(--on-accent)}
.cover .title-block{left:44px;top:auto;bottom:40px;width:1180px}
.cover h1{font-size:148px;line-height:.92;font-weight:700;letter-spacing:-0.07em;color:var(--on-accent)}
.cover .sub{margin:28px 0 0 6px;width:800px;font-size:26px;color:var(--on-accent)}
.cover .facts{left:auto;right:48px;top:40px;bottom:auto;width:auto;display:flex;gap:40px;text-align:right}
.cover .date,.cover .meta{right:48px;top:auto;bottom:46px;font-size:18px}
.cover .facts b{font-size:40px;color:var(--raised,var(--hot))}.cover .facts span{margin-top:2px;font-size:16px;color:var(--on-accent)}
`,
};
