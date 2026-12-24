"use strict";
const { ground, mix } = require("./ground.js");
// Tech Architecture: a drawing sheet. Frame, zones and grid are part of the paper, the footer is the sheet's title block.
const sheet = (p, drawing = "") => {
  const line = p.extra["--draw"], fine = mix(line, p.bg, 0.16), faint = mix(line, p.bg, 0.07);
  let grid = "", zones = "";
  for (let x = 56; x < 1240; x += 24) grid += `M${x} 40V680`; for (let y = 64; y < 680; y += 24) grid += `M40 ${y}H1240`;
  const letter = (x, y, text) => `<text x="${x}" y="${y}" text-anchor="middle" font-family="Menlo,Consolas,monospace" font-size="11" fill="${line}">${text}</text>`;
  for (let i = 0; i < 8; i++) { const x = 40 + 150 * i; zones += letter(x + 75, 34, i + 1) + letter(x + 75, 696, i + 1); if (i) zones += `<path d="M${x} 20V40M${x} 680V700" stroke="${line}"/>`; }
  for (let i = 0; i < 4; i++) { const y = 40 + 160 * i; zones += letter(30, y + 84, "ABCD"[i]) + letter(1250, y + 84, "ABCD"[i]); if (i) zones += `<path d="M20 ${y}H40M1240 ${y}H1260" stroke="${line}"/>`; }
  return ground(1280, 720, `<path d="${grid}" stroke="${faint}" fill="none"/><path d="M190 40V680M340 40V680M490 40V680M640 40V680M790 40V680M940 40V680M1090 40V680M40 200H1240M40 360H1240M40 520H1240" stroke="${fine}" fill="none"/><path d="M20 20H1260V700H20Z" stroke="${line}" fill="none"/><path d="M40 40H1240V680H40Z" stroke="${line}" stroke-width="2" fill="none"/>${zones}${drawing}`, p.bg);
};
// The cover's drawing: a coupling, in elevation and in section, with its centre lines and dimensions.
const coupling = p => {
  const line = p.extra["--draw"], hot = p.accent, x = 930, y = 300, ring = (r, w = 1.5, extra = "") => `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${line}" stroke-width="${w}" ${extra}/>`;
  const bolts = Array.from({ length:8 }, (_, i) => { const a = (i + 0.5) * Math.PI / 4, bx = x + Math.cos(a) * 162, by = y + Math.sin(a) * 162; return `<circle cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" r="15" fill="${p.bg}" stroke="${line}" stroke-width="2"/><path d="M${(bx - 21).toFixed(1)} ${by.toFixed(1)}h42M${bx.toFixed(1)} ${(by - 21).toFixed(1)}v42" stroke="${line}" stroke-width=".8"/>`; }).join("");
  const teeth = Array.from({ length:36 }, (_, i) => { const a = i * Math.PI / 18, c = Math.cos(a), s = Math.sin(a); return `M${(x + c * 92).toFixed(1)} ${(y + s * 92).toFixed(1)}L${(x + c * 108).toFixed(1)} ${(y + s * 108).toFixed(1)}`; }).join("");
  let hatch = ""; for (let i = 0; i < 26; i++) hatch += `M${726 + i * 9} 560l-40 62M${978 + i * 9} 560l-40 62`;
  return `${ring(204, 2.5)}${ring(192, 1)}${ring(162, 1, 'stroke-dasharray="14 5 3 5"')}${ring(124, 2)}${ring(108, 1)}${ring(92, 1)}${ring(48, 2.5)}<path d="${teeth}" stroke="${line}"/>${bolts}<path d="M${x - 10} ${y - 47}v-16h20v16" fill="none" stroke="${line}" stroke-width="2"/>`
    + `<path d="M${x - 240} ${y}H${x + 270}M${x} ${y - 236}V${y + 330}" stroke="${line}" stroke-dasharray="26 6 4 6"/>`
    + `<path d="M726 560H1134V594H1052V622H808V594H726Z" fill="${p.bg}" stroke="${line}" stroke-width="2"/><path d="M882 560V622M978 560V622" stroke="${line}" stroke-width="1.5"/><clipPath id="h"><path d="M726 560H882V622H808V594H726ZM978 560H1134V594H1052V622H978Z"/></clipPath><path clip-path="url(#h)" d="${hatch}" stroke="${line}" stroke-width=".8"/>`
    + `<path d="M${x} ${y}L${x + 144} ${y - 144}H${x + 236}" stroke="${hot}" fill="none" stroke-width="2"/><circle cx="${x}" cy="${y}" r="4.5" fill="${hot}"/><text x="${x + 150}" y="${y - 152}" font-family="Menlo,Consolas,monospace" font-size="13" fill="${hot}">R 204</text>`
    + `<path d="M726 540V522M1134 540V522M726 530H1134" stroke="${hot}" stroke-width="1.5" fill="none"/><path d="M726 530l12-4v8zM1134 530l-12-4v8z" fill="${hot}"/>`;
};

module.exports = {
  palettes:{
    "blueprint-cyan":{ scGrid:"#22497F", dark:true, bg:"#0C2F5E", surface:"#123B72", ink:"#F1F7FF", muted:"#B5CDEB", accent:"#6FE3FF", onAccent:"#07203F", accent2:"#FFD166", line:"#4F79AB", line2:"#8FB3DB", charts:["#6FE3FF", "#FFD166", "#F1F7FF", "#7FA6D4"], posInk:"#7CF0B8", negInk:"#FFB1A3", extra:{ "--draw":"#A9C9EE" } },
    "paper-slate":{ scGrid:"#DDDBD0", bg:"#F6F4EC", surface:"#ECE9DD", ink:"#16202B", muted:"#4E5A66", accent:"#C8321E", onAccent:"#FFFFFF", accent2:"#1D5F8A", line:"#B9BBB2", line2:"#6B7680", charts:["#C8321E", "#1D5F8A", "#16202B", "#9AA2A6"], extra:{ "--draw":"#3A4653" } },
    "terminal-emerald":{ scGrid:"#143226", dark:true, bg:"#07140F", surface:"#0D2119", ink:"#E2F7EC", muted:"#8DB6A2", accent:"#3DF59B", onAccent:"#03110A", accent2:"#F5D13D", line:"#1F4635", line2:"#3F7D62", charts:["#3DF59B", "#F5D13D", "#8DB6A2", "#2C6149"], extra:{ "--draw":"#4F9C7B" } },
    "amber-ops":{ scGrid:"#33271A", dark:true, bg:"#17110A", surface:"#231A10", ink:"#FBF0DD", muted:"#C2AB87", accent:"#FFA51F", onAccent:"#1B1003", accent2:"#6FC7E8", line:"#4A3821", line2:"#87693F", charts:["#FFA51F", "#6FC7E8", "#C2AB87", "#5F4A2E"], extra:{ "--draw":"#A88652" } },
  },
  master:p => `
.slide{--sans:Menlo,Consolas,'Liberation Mono',monospace;--mono:Menlo,Consolas,monospace;--sc-font:Menlo,Consolas,monospace;--sc-bar-axis:on;--sc-labels:all;--sc-bar-width:.55;--sc-line-width:2.5;--air:90;background:var(--bg) ${sheet(p)}}
.hd{left:64px;right:64px;top:62px}
.hd .kicker,.hd .eyebrow{margin-bottom:6px;font-size:13px;color:var(--accent)}
.hd h1{font-size:27px;line-height:1.28;letter-spacing:-0.03em}
.hd p{margin-top:6px;font-size:14px}
.body{left:64px;right:64px;top:168px;height:418px;gap:28px}
/* The title block of the sheet. */
.ft{left:auto;right:40px;top:616px;width:750px;height:64px;gap:0;display:grid;grid-template-columns:minmax(0,1fr) 210px 90px;align-items:stretch;border:2px solid var(--draw);background:var(--bg)}
.ft span,.ft .org,.ft b,.ft .pg{margin:0;padding:0 16px;border-left:1px solid var(--draw);font-size:12px;line-height:60px;font-weight:400;color:var(--muted);white-space:nowrap;overflow:hidden}
.ft span:first-child{border-left:0}
.ft b,.ft .pg{font-size:26px;font-weight:700;text-align:center;color:var(--ink)}
.ft .org{color:var(--ink)}
.panel,.main,.card,.tile,.phase,.call{padding:18px 18px 14px;border:1px solid var(--line-2);background:var(--bg)}
.panel h2,.main h2,.side h3,.pillar h3,.card h3,.phase h3,.card strong{font-size:15px;letter-spacing:-0.02em}
.panel p,.main p{font-size:12.5px}
.fig,.tile b,.spec b,.card b{font-size:38px;letter-spacing:-0.06em;color:var(--accent)}
.spec{padding:14px 0 0;border-top:1px solid var(--line-2)}
.tile span,.tile p,.spec span,.card p,.card span,.pillar p,.call li,.phase li{font-size:13.5px;line-height:1.5}
.manifesto h2,.quote h2{font-size:34px;line-height:1.25;letter-spacing:-0.045em}
.manifesto p{font-size:15px}
.pillars{gap:0;border:1px solid var(--line-2);background:var(--bg)}
.pillar{padding:18px 20px 20px;border-left:1px solid var(--line-2)}.pillar:first-child{border-left:0}
.pillar .n,.card .n{font-size:13px}
.tag,.badge{margin-top:12px;padding:3px 9px;border:1px solid var(--line-2);font-size:12px}
/* Parts joined by labelled lines. */
.flow{flex:1;display:flex;align-items:stretch;min-height:0}
.flow .node{flex:1;min-width:0;padding:14px 16px;border:2px solid var(--draw);background:var(--bg)}
.flow .node.key{border-color:var(--accent)}
.flow .node b{display:block;font-size:16px;letter-spacing:-0.02em}
.flow .node span{display:block;margin-top:6px;font-size:12.5px;line-height:1.5;color:var(--muted)}
.flow .to{flex:0 0 84px;align-self:center;text-align:center;font-size:12px;line-height:20px;color:var(--accent)}
.flow .to i{display:block;height:0;border-top:2px solid var(--accent)}
.rail{display:flex;flex-direction:column;gap:18px;flex:1;min-width:0}
table.d{font-size:14.5px;background:var(--bg);align-self:flex-start}
table.d th{padding:10px 14px;border:1px solid var(--line-2);font-size:12.5px;font-weight:400;color:var(--muted)}
table.d td{padding:0 14px;height:62px;border:1px solid var(--line-2)}
.ok{color:var(--pos-ink)}.no{color:var(--neg-ink)}
.slide.cover{background:var(--bg) ${sheet(p, coupling(p))}}
.cover .kicker{left:64px;top:66px;font-size:15px;color:var(--accent)}
.cover .title-block{left:64px;top:150px;width:560px}
.cover h1{font-size:54px;line-height:1.1;letter-spacing:-0.06em}
.cover .sub{width:500px;font-size:17px;line-height:1.55}
.cover .specs,.cover .facts{left:40px;right:auto;bottom:40px;width:600px;height:84px;gap:0;border:2px solid var(--draw);background:var(--bg)}
.cover .specs>div,.cover .facts>div{padding:14px 16px;border-left:1px solid var(--draw)}.cover .specs>div:first-child,.cover .facts>div:first-child{border-left:0}
.cover .specs b,.cover .facts b{font-size:24px;color:var(--ink)}
.cover .specs span,.cover .facts span{margin-top:5px;font-size:12px;white-space:nowrap}
`,
};
