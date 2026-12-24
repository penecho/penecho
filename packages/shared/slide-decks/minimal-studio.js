"use strict";
const { ground, mix } = require("./ground.js");
// Minimal Studio: one still life to a page. The master draws it (arch, disc, stones, steps) in the palette's colours; a real photograph can take its place.

// Simple solids lit from the upper left, with a soft shadow on the ground.
const still = (width, height, p, draw) => {
  const defs = [], body = [], id = (tag, attrs, inner) => { const name = "abcdefghijklmnopqrstuvwxyz"[defs.length]; defs.push(`<${tag} id="${name}" ${attrs}>${inner}</${tag}>`); return `url(#${name})`; };
  const lighter = (c, share) => mix("#FFFFFF", c, share), darker = (c, share) => mix(p.extra["--shade"], c, share);
  const across = (c, light = 0.34, dark = 0.4) => id("linearGradient", "", `<stop offset="0" stop-color="${lighter(c, light * 0.6)}"/><stop offset=".26" stop-color="${lighter(c, light)}"/><stop offset=".62" stop-color="${c}"/><stop offset="1" stop-color="${darker(c, dark)}"/>`);
  const down = (a, b) => id("linearGradient", 'x2="0" y2="1"', `<stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/>`);
  const blur = id("filter", 'x="-40%" y="-60%" width="180%" height="220%"', '<feGaussianBlur stdDeviation="11"/>');
  const put = text => body.push(text);
  const tools = {
    shadow:(d, strength = 0.3) => put(`<path d="${d}" fill="${p.extra["--shade"]}" opacity="${strength}" filter="${blur}"/>`),
    sphere:(x, y, r, c) => put(`<circle cx="${x}" cy="${y}" r="${r}" fill="${id("radialGradient", 'cx=".36" cy=".3" r=".78"', `<stop offset="0" stop-color="${lighter(c, 0.5)}"/><stop offset=".5" stop-color="${c}"/><stop offset=".92" stop-color="${darker(c, 0.5)}"/><stop offset="1" stop-color="${darker(c, 0.34)}"/>`)}"/>`),
    stone:(x, y, rx, ry, c) => put(`<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${id("radialGradient", 'cx=".34" cy=".2" r=".9"', `<stop offset="0" stop-color="${lighter(c, 0.42)}"/><stop offset=".5" stop-color="${c}"/><stop offset="1" stop-color="${darker(c, 0.5)}"/>`)}"/>`),
    column:(x, y, w, h, c) => { const e = w * 0.13; put(`<path d="M${x} ${y}V${y + h}A${w / 2} ${e} 0 0 0 ${x + w} ${y + h}V${y}Z" fill="${across(c)}"/><ellipse cx="${x + w / 2}" cy="${y}" rx="${w / 2}" ry="${e}" fill="${lighter(c, 0.42)}"/>`); },
    block:(x, y, w, h, c, d = 30) => put(`<path d="M${x} ${y}h${w}v${h}h${-w}z" fill="${down(lighter(c, 0.2), c)}"/><path d="M${x} ${y}l${d} ${-d * 0.5}h${w}l${-d} ${d * 0.5}z" fill="${lighter(c, 0.46)}"/><path d="M${x + w} ${y}l${d} ${-d * 0.5}v${h}l${-d} ${d * 0.5}z" fill="${darker(c, 0.3)}"/>`),
    disc:(x, y, r, c, d = 18) => put(`<circle cx="${x + d}" cy="${y}" r="${r}" fill="${darker(c, 0.36)}"/><circle cx="${x}" cy="${y}" r="${r}" fill="${id("linearGradient", 'x2="1" y2="1"', `<stop offset="0" stop-color="${lighter(c, 0.3)}"/><stop offset="1" stop-color="${c}"/>`)}"/>`),
    arch:(x, y, w, h, t, c, d = 44) => { const r = w / 2, i = r - t, base = y + h, cx = x + r, cy = y + r;
      put(`<path d="M${x + w} ${base}V${cy}A${r} ${r} 0 0 0 ${(cx - r * 0.387).toFixed(1)} ${(cy - r * 0.922).toFixed(1)}l${d} ${-d * 0.42}A${r} ${r} 0 0 1 ${x + w + d} ${cy - d * 0.42}V${base - d * 0.42}z" fill="${darker(c, 0.34)}"/><path d="M${x + t} ${base}V${cy}A${i} ${i} 0 0 1 ${x + w - t} ${cy}V${base}z" fill="${darker(c, 0.5)}"/><path d="M${x + t + d} ${base - d * 0.42}V${cy - d * 0.42}A${i} ${i} 0 0 1 ${x + w - t} ${cy - d * 0.42 + 0.01}V${base}H${x + t + d}z" fill="${p.surface}"/>`);
      put(`<path fill-rule="evenodd" d="M${x} ${base}V${cy}A${r} ${r} 0 0 1 ${x + w} ${cy}V${base}H${x + w - t}V${cy}A${i} ${i} 0 0 0 ${x + t} ${cy}V${base}z" fill="${across(c, 0.42, 0.12)}"/>`); },
  };
  draw(tools);
  return ground(width, height, `<defs>${defs.join("")}</defs><rect width="${width}" height="${height}" fill="${p.surface}"/><rect y="${Math.round(height * 0.7)}" width="${width}" height="${Math.round(height * 0.3) + 1}" fill="${mix(p.extra["--shade"], p.surface, 0.06)}"/>${body.join("")}`);
};
const scenes = p => { const [a, b, c] = [p.extra["--a"], p.extra["--b"], p.extra["--c"]]; return {
  cover:still(1280, 720, p, s => { s.shadow("M760 640H1260L1290 600H820Z"); s.arch(610, 118, 330, 500, 78, a); s.shadow("M900 640h260l60 -40h-260z", 0.34); s.column(1000, 330, 132, 296, b); s.sphere(1066, 256, 74, c); s.shadow("M700 640h190l30 -26h-180z", 0.36); s.sphere(806, 560, 74, b); }),
  arch:still(560, 720, p, s => { s.shadow("M250 620H560V570H300Z"); s.arch(96, 150, 300, 446, 70, a); s.shadow("M330 640h170l30 -30h-170z", 0.36); s.sphere(376, 556, 78, c); }),
  disc:still(560, 720, p, s => { s.shadow("M170 630H540L560 580H210Z"); s.disc(262, 366, 178, c); s.column(336, 250, 104, 352, a); s.shadow("M140 640h150l26 -24h-150z", 0.34); s.block(112, 528, 116, 84, b); }),
  stones:still(560, 720, p, s => { s.shadow("M170 640H500L540 598H200Z"); s.block(120, 548, 268, 74, a, 44); s.stone(274, 494, 122, 56, b); s.stone(262, 398, 84, 46, c); s.stone(272, 316, 52, 40, a); }),
  steps:still(560, 720, p, s => { s.shadow("M130 640H520L560 590H190Z"); s.block(330, 268, 104, 346, a); s.block(226, 382, 104, 232, a); s.block(122, 496, 104, 118, a); s.sphere(286, 326, 50, c); }),
}; };

module.exports = {
  palettes:{
    "warm-linen":{ bg:"#FBF8F3", surface:"#EADFD0", ink:"#2E2823", muted:"#756A5F", accent:"#B0653A", charts:["#B0653A", "#2E2823", "#C9B8A3", "#E3D8C9"], extra:{ "--a":"#F1E6D6", "--b":"#B9764C", "--c":"#5F6B52", "--shade":"#4A2C18" } },
    "alabaster-ink":{ bg:"#FFFFFF", surface:"#E8E9EB", ink:"#17191D", muted:"#666B73", accent:"#17191D", charts:["#17191D", "#9BA1AA", "#C6CAD0", "#E1E3E6"], extra:{ "--a":"#FAFAFA", "--b":"#2A2D33", "--c":"#C4372B", "--shade":"#1B2230" } },
    "sage-stone":{ bg:"#F8FAF6", surface:"#D6DFD0", ink:"#232B22", muted:"#647060", accent:"#4F6B4A", charts:["#4F6B4A", "#232B22", "#AEBCA6", "#D3DCCD"], extra:{ "--a":"#E9EEE2", "--b":"#5E7F68", "--c":"#D9A25C", "--shade":"#1F3324" } },
    "obsidian-sand":{ dark:true, bg:"#161514", surface:"#292623", ink:"#EFE8DD", muted:"#A89F92", accent:"#D9B48A", onAccent:"#1D1611", charts:["#D9B48A", "#EFE8DD", "#6F665B", "#3D3833"], extra:{ "--a":"#CDB493", "--b":"#4B453E", "--c":"#B9502F", "--shade":"#050403" } },
  },
  coverInk:"var(--ink)",
  master:p => { const s = scenes(p); return `
.slide{--sans:'Gill Sans','Gill Sans MT','Segoe UI',Calibri,sans-serif;--display:Baskerville,'Baskerville Old Face','Libre Baskerville',Garamond,Georgia,serif;--sc-font:'Gill Sans','Gill Sans MT','Segoe UI',sans-serif;--sc-bar-axis:off;--sc-labels:all;--sc-bar-width:.28;--sc-line-width:1.5;--sc-scale:1.15;--title-lines:3;--title-gap:999px;--air:500}
/* The still life. */
.stage{position:absolute;left:0;top:0;width:560px;height:720px;overflow:hidden;background-color:var(--surface);background-size:560px 720px}
.stage.arch{background-image:${s.arch}}
.stage.disc{background-image:${s.disc}}
.stage.stones{background-image:${s.stones}}
.stage.steps{background-image:${s.steps}}
.stage .photo{width:560px;height:720px;object-fit:cover}
.hd{left:656px;right:auto;top:88px;width:528px}
.hd .kicker,.hd .eyebrow{margin-bottom:18px;font-size:16px}
.hd h1{font-size:46px;line-height:1.12;font-weight:400;letter-spacing:-0.018em}
.hd p{margin-top:18px;font-size:18px;line-height:1.55}
.body{left:656px;right:auto;top:auto;bottom:88px;width:528px;height:auto;gap:36px}
.slide:has(.chart) .body{top:300px;height:332px}
.slide:not(:has(.stage)) .hd{left:160px;width:960px}
.slide:not(:has(.stage)) .body{left:160px;width:960px}
.ft{left:656px;right:96px;top:668px;justify-content:space-between}
.slide:not(:has(.stage)) .ft{left:160px;right:160px}
.panel h2,.main h2,.side h3,.pillar h3,.card h3,.phase h3,.card strong{font-family:var(--display);font-size:23px;font-weight:400}
.panel p,.main p{font-size:16px}
.fig,.tile b,.spec b,.card b{font-weight:400;font-size:64px;letter-spacing:-0.035em}
.spec span,.card p,.pillar p{font-size:16px;line-height:1.55}
.facts-row{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:36px;flex:1}
.facts-row b{display:block;font-family:var(--display);font-size:48px;line-height:1;font-weight:400;letter-spacing:-0.03em}
.facts-row span{display:block;margin-top:8px;font-size:15px;line-height:1.4;color:var(--muted)}
.rows{flex:1;padding:0;list-style:none}
.rows li{display:grid;grid-template-columns:150px minmax(0,1fr);gap:20px;padding:17px 0;border-top:1px solid var(--line);font-size:16px;line-height:1.5;color:var(--muted)}
.rows b{font-family:var(--display);font-size:22px;line-height:1.1;font-weight:400;color:var(--ink)}
.manifesto h2,.quote h2{font-size:64px;line-height:1.12;font-weight:400;letter-spacing:-0.022em}
.pillars{gap:48px}
.pillar .n,.card .n{font-family:var(--display);font-size:22px;font-weight:400}
table.d{font-size:17px}table.d th{font-weight:400;color:var(--muted);border-bottom:1px solid var(--line-2)}table.d td{padding:14px 8px}
.slide.cover{background:var(--surface) ${s.cover}}
.cover .kicker{left:80px;top:72px;font-size:17px;color:var(--ink)}
.cover .title-block{left:80px;top:auto;bottom:72px;width:470px}
.cover h1{font-size:76px;line-height:1.02;font-weight:400;letter-spacing:-0.03em}
.cover .sub{margin-top:18px;width:380px;font-size:19px;line-height:1.5;color:var(--ink)}
.cover .facts{display:none}
`; },
};
