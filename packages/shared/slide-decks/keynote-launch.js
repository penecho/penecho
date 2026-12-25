"use strict";
const { ground, mix } = require("./ground.js");
// Keynote Launch: a lit stage. One thing stands in the middle; a name, a number or a product, and everything is centred on it.
const stage = p => ground(1280, 720, `<defs><radialGradient id="k" cx=".5" cy="0" r=".9"><stop offset="0" stop-color="${mix(p.extra["--beam"], p.bg, 0.55)}"/><stop offset=".5" stop-color="${mix(p.extra["--beam"], p.bg, 0.16)}"/><stop offset="1" stop-color="${p.bg}"/></radialGradient><radialGradient id="f" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="${mix(p.accent, p.bg, 0.34)}"/><stop offset="1" stop-color="${p.bg}" stop-opacity="0"/></radialGradient></defs><rect width="1280" height="720" fill="url(#k)"/><ellipse cx="640" cy="706" rx="760" ry="150" fill="url(#f)"/>`, p.bg);

module.exports = {
  palettes:{
    "obsidian-cobalt":{ dark:true, bg:"#050608", surface:"#14171E", surface2:"#1D222C", ink:"#F7F8FA", muted:"#A4ABB9", accent:"#2E8BFF", onAccent:"#FFFFFF", accent2:"#8FC1FF", scHalo:"#14171E", line:"#2A303C", line2:"#4A5263", charts:["#2E8BFF", "#5E6675", "#8FC1FF", "#333A47"], extra:{ "--beam":"#24344F" } },
    "studio-titanium":{ bg:"#F2F2F5", surface:"#FFFFFF", surface2:"#E7E7EC", ink:"#17181B", muted:"#5E6068", accent:"#0066D6", onAccent:"#FFFFFF", accent2:"#17181B", scHalo:"#FFFFFF", line:"#DCDDE3", line2:"#AEB0B9", charts:["#0066D6", "#B4B7C0", "#17181B", "#DADCE2"], extra:{ "--beam":"#FFFFFF" } },
    "midnight-ember":{ dark:true, bg:"#080607", surface:"#1A1415", surface2:"#261D1D", ink:"#FCF6F2", muted:"#B9A9A3", accent:"#FF5A26", onAccent:"#1A0701", accent2:"#FFB37A", scHalo:"#1A1415", line:"#35292A", line2:"#5E4B49", charts:["#FF5A26", "#6E5D59", "#FFB37A", "#3D3130"], extra:{ "--beam":"#54281C" } },
    "ivory-sage":{ bg:"#F4F5EF", surface:"#FFFFFF", surface2:"#E6E9DD", ink:"#17201A", muted:"#58635B", accent:"#1C7A58", onAccent:"#FFFFFF", accent2:"#17201A", scHalo:"#FFFFFF", line:"#DADFD2", line2:"#A9B2A2", charts:["#1C7A58", "#AEB8AA", "#17201A", "#D8DED2"], extra:{ "--beam":"#FFFFFF" } },
  },
  master:p => `
.slide{--sans:'SF Pro Display','Helvetica Neue','Segoe UI',Arial,sans-serif;--sc-font:'SF Pro Display','Helvetica Neue','Segoe UI',Arial,sans-serif;--sc-bar-axis:off;--sc-labels:all;--sc-bar-width:.5;--sc-line-width:5;--sc-scale:1.25;--title-gap:400px;--air:300;background:${stage(p)}}
.hd{left:140px;right:140px;top:56px;text-align:center}
.hd .kicker,.hd .eyebrow{font-size:20px;font-weight:600;color:var(--accent)}
.hd h1{font-size:60px;line-height:1.06;font-weight:600;letter-spacing:-0.035em}
.hd p{margin-top:12px;font-size:24px;line-height:1.35}
.body{left:80px;right:80px;top:172px;height:484px;gap:20px}
.ft{left:80px;right:80px;top:680px;justify-content:center}
.ft .org{margin-left:0}
/* The product. */
.product{position:absolute;left:340px;top:150px;width:600px;height:560px;object-fit:contain}
.product.big{left:320px;top:96px;width:640px;height:612px}
.product.low{top:230px;height:490px}
/* One number. */
.giant{position:absolute;left:0;top:128px;width:1280px;text-align:center;font-size:400px;line-height:1;font-weight:700;letter-spacing:-0.07em;color:var(--ink)}
.giant small{font-size:96px;letter-spacing:-0.02em;color:var(--accent)}
.under{position:absolute;left:240px;top:566px;width:800px;text-align:center;font-size:28px;line-height:1.35;color:var(--muted)}
/* What it is made of: words on both sides of the product, each with its line. */
.parts{position:absolute;top:226px;width:250px;display:flex;flex-direction:column;gap:86px}
.parts.left{left:80px;text-align:right}.parts.right{right:80px}
.parts>div{position:relative}
.parts b{display:block;font-size:30px;line-height:1.1;font-weight:600;letter-spacing:-0.025em;color:var(--ink)}
.parts span{display:block;margin-top:6px;font-size:18px;line-height:1.35;color:var(--muted)}
.parts i{position:absolute;top:15px;height:2px;width:92px;background:var(--accent)}
.parts.left i{right:-108px}.parts.right i{left:-108px}
.body.bento{gap:16px}
.tile,.panel,.main,.card,.phase,.pillar,.call,.spec{padding:26px 28px;border-radius:30px;background:var(--surface)}
.tile strong,.panel h2,.main h2,.card strong,.pillar h3,.phase h3{font-size:22px;font-weight:600;letter-spacing:-0.015em}
.tile p,.tile span,.panel p,.main p,.card span,.pillar p,.spec span{font-size:18px}
.fig,.tile b,.spec b,.card b{font-size:66px;font-weight:600;letter-spacing:-0.035em}
.tile.accent{background:var(--accent)}
.tile.accent b,.tile.accent strong,.tile.accent span,.tile.accent p,.tile.accent small{color:var(--on-accent)}
.manifesto,.quote{text-align:center}
.manifesto h2,.quote h2{font-size:84px;line-height:1.04;font-weight:600;letter-spacing:-0.045em}
.manifesto p,.quote p{font-size:24px}
.pillars{gap:16px}
.pillar .n,.card .n{font-size:20px}
.slide.cover{background:${stage(p)}}
.cover .kicker{left:0;right:0;top:52px;text-align:center;font-size:24px;font-weight:600;color:var(--ink)}
.cover .title-block{left:0;top:62px;width:1280px;text-align:center}
.cover h1{font-size:500px;line-height:.9;font-weight:700;letter-spacing:-0.07em;white-space:nowrap}
.cover h1.long{padding:112px 120px 0;font-size:112px;line-height:1;letter-spacing:-0.05em;white-space:normal}
.cover .sub{position:absolute;left:80px;top:528px;margin:0;width:230px;text-align:left;font-size:24px;line-height:1.35;color:var(--ink)}
.cover .date{right:80px;top:auto;bottom:64px;font-size:24px;color:var(--ink)}
.cover .facts,.cover .specs{left:140px;right:140px;text-align:center}
`,
};
