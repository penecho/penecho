"use strict";
const { ground, mix } = require("./ground.js");
// Investor: printed like a share certificate. The headline stands on a solid band, figures sit in a ruled ledger, the cover carries a guilloche.

// One wavy ring, turned a little at a time, makes the engraved rosette of banknotes.
const guilloche = (p, x = 1000, y = 318) => {
  const line = p.extra["--engrave"];
  const ring = (name, radius, wave, turns, points = turns * 4) => {
    const at = i => { const a = i / points * Math.PI * 2, r = radius + wave * Math.sin(a * turns); return [r * Math.cos(a), r * Math.sin(a)]; };
    let d = ""; for (let i = 0; i < points; i++) { const [ax, ay] = at(i + 0.5), [bx, by] = at(i + 1), [sx, sy] = at(i), cx = 2 * ax - (sx + bx) / 2, cy = 2 * ay - (sy + by) / 2; d += `${i ? "" : `M${sx.toFixed(1)} ${sy.toFixed(1)}`}Q${cx.toFixed(1)} ${cy.toFixed(1)} ${bx.toFixed(1)} ${by.toFixed(1)}`; }
    return `<path id="${name}" d="${d}Z"/>`;
  };
  const turn = (name, times, step, share) => `<g stroke="${mix(line, p.extra["--band"], share)}">${Array.from({ length:times }, (_, i) => `<use href="#${name}" transform="rotate(${(i * step).toFixed(2)})"/>`).join("")}</g>`;
  return `<defs>${ring("a", 330, 46, 9)}${ring("b", 226, 58, 5)}${ring("c", 118, 44, 7)}${ring("d", 420, 24, 18)}</defs><g transform="translate(${x} ${y})" fill="none" stroke-width="1">${turn("d", 10, 2, 0.32)}${turn("a", 20, 2, 0.5)}${turn("b", 24, 3, 0.62)}${turn("c", 22, 2.34, 0.8)}<circle r="58" fill="${p.extra["--band"]}" stroke="${line}"/><circle r="50" stroke="${line}"/></g>`;
};

module.exports = {
  palettes:{
    "corporate-navy":{ bg:"#FFFFFF", surface:"#F1F4F8", ink:"#0D1B2E", muted:"#4F5D70", accent:"#0B5DAA", accent2:"#1F6FD1", accent3:"#4B2A99", line:"#C6CEDA", line2:"#8C99AB", charts:["#1F6FD1", "#9CC3EE", "#4B2A99", "#A58BE0", "#0B5DAA"], extra:{ "--band":"#0C2340", "--on-band":"#FFFFFF", "--engrave":"#8FB7E6" } },
    "royal-ledger":{ bg:"#FFFFFF", surface:"#F4F2FA", ink:"#1B1430", muted:"#575069", accent:"#4B2A99", accent2:"#5B38B5", accent3:"#1F6FD1", line:"#D0CADF", line2:"#978EB0", charts:["#5B38B5", "#B5A2E8", "#1F6FD1", "#9CC3EE", "#0F766E"], extra:{ "--band":"#2B1659", "--on-band":"#FFFFFF", "--engrave":"#C2ACF2" } },
    "forest-capital":{ bg:"#FCFBF6", surface:"#F0F1E8", ink:"#14241B", muted:"#4C5C50", accent:"#1B6B46", accent2:"#0F5E73", accent3:"#2E7D56", line:"#CBD2C3", line2:"#8E9A88", charts:["#1B6B46", "#9BC7B0", "#0F5E73", "#8DC2CF", "#B45309"], extra:{ "--band":"#123B2A", "--on-band":"#FBF6E6", "--engrave":"#C8B878" } },
    "midnight-board":{ dark:true, bg:"#0B111C", surface:"#141D2C", ink:"#F0F4FA", muted:"#A9B6CA", accent:"#6EA8FF", onAccent:"#07101F", accent2:"#8FBEFF", accent3:"#B39DFF", line:"#2A384F", line2:"#53657F", charts:["#6EA8FF", "#2F4F80", "#B39DFF", "#57498C", "#F2C14E"], extra:{ "--band":"#1A2A45", "--on-band":"#FFFFFF", "--engrave":"#7FB0F5" } },
  },
  coverInk:"var(--on-band)",
  master:p => `
.slide{--sans:Arial,Helvetica,sans-serif;--sc-font:Arial,Helvetica,sans-serif;--sc-bar-axis:off;--sc-labels:all;--sc-bar-width:.74;--sc-scale:1.08;--air:110}
.hd{left:0;right:0;top:0;height:116px;padding:0 64px;display:flex;flex-direction:column;justify-content:center;background:var(--band)}
.hd h1{font-size:29px;line-height:1.22;font-weight:400;letter-spacing:-0.018em;color:var(--on-band)}
.hd h1 b{font-weight:700}
.hd p,.hd .kicker{margin:3px 0 0;font-size:15px;color:var(--engrave)}
.body{left:64px;right:64px;top:148px;height:486px;gap:32px}
/* Columns under a ruled heading. */
.col{flex:1;min-width:0;display:flex;flex-direction:column}
.col.wide{flex:2}
.bar{flex:none;padding:9px 0 8px;border-top:4px solid var(--band);border-bottom:1px solid var(--line-2);font-size:17px;line-height:1.3;font-weight:700;color:var(--ink)}
.cap{margin:10px 0 6px;font-size:14px;color:var(--muted)}
.stack{flex:1;min-height:0;display:flex;flex-direction:column}
.item{flex:1;display:flex;align-items:center;justify-content:space-between;gap:14px;padding:8px 0;border-bottom:1px solid var(--line)}
.item strong{display:block;font-size:17px;line-height:1.3;color:var(--ink)}
.item em{display:block;margin-top:3px;font-style:normal;font-size:14px;line-height:1.35;color:var(--muted)}
.tag{padding:4px 11px;border:1px solid var(--line-2);font-size:13px;white-space:nowrap;color:var(--ink)}
.item .tag{align-self:center}
.tag.done{background:var(--band);border-color:var(--band);color:var(--on-band)}
/* Figures in a ledger: the lines are the gaps between the cells. */
.tiles{flex:1;min-height:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));grid-auto-rows:minmax(0,1fr);gap:1px;background:var(--line-2);border-top:4px solid var(--band);border-bottom:1px solid var(--line-2)}
.col .tiles{grid-template-columns:minmax(0,1fr)}
.body > .tiles:has(> .tile:nth-child(4):last-child){grid-template-columns:repeat(2,minmax(0,1fr))}
.body > .tiles:has(> .tile:nth-child(7)){grid-template-columns:repeat(4,minmax(0,1fr))}
.tile{padding:22px 28px;background:var(--bg);display:flex;flex-direction:column;justify-content:center}
.tile:nth-child(3n+1){padding-left:4px}
.tile b{font-size:62px;font-weight:400;letter-spacing:-0.055em;color:var(--ink)}
.col .tile{padding:12px 4px}.col .tile b{font-size:38px}
.tile span{margin-top:10px;font-size:17px;font-weight:700;color:var(--ink)}
.tile i{margin-top:3px;font-style:normal;font-size:14px;color:var(--muted)}
.tile .delta{margin:7px 0 0;font-size:19px;font-weight:700;color:var(--pos-ink)}.tile .delta.bad{color:var(--neg-ink)}
.tile .tag{margin-top:8px;align-self:flex-start;font-size:13px;font-weight:400}
.fig,.spec b,.card b{font-weight:400;font-size:54px;letter-spacing:-0.05em}
/* The accounts. */
table.d{font-size:16px;align-self:flex-start}
table.d th{padding:10px 12px;font-size:14px;color:var(--muted);border-top:4px solid var(--band);border-bottom:1px solid var(--ink)}
table.d td{padding:0 12px;height:47px;font-variant-numeric:tabular-nums}
table.d tr.sum td{font-weight:700;border-top:1px solid var(--ink);border-bottom:1px solid var(--ink);background:var(--surface)}
table.d .now{background:var(--surface)}
.pillars{gap:32px}.pillar{border-top:4px solid var(--band);padding-top:14px}
.manifesto h2,.quote h2{font-size:46px;font-weight:400;letter-spacing:-0.035em}
.ft{left:64px;right:64px;top:662px;gap:28px;font-size:12px}
.ft .co{margin-left:auto;font-weight:700;color:var(--ink)}
.slide.cover{background:var(--band) ${ground(1280, 720, guilloche(p), p.extra["--band"])};color:var(--on-band)}
.cover .co{position:absolute;left:64px;top:56px;font-size:20px;font-weight:700;color:var(--on-band)}
.cover .title-block{left:64px;top:150px;width:600px}
.cover .rule{display:none}
.cover h1{font-size:64px;line-height:1.06;font-weight:400;letter-spacing:-0.04em;color:var(--on-band)}
.cover .sub{width:480px;font-size:20px;line-height:1.45;color:var(--engrave)}
.cover .by{position:absolute;left:64px;top:84px;font-size:16px;color:var(--engrave)}
.cover :is(.panel,.facts){position:absolute;left:64px;right:64px;bottom:48px;height:128px;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1px;background:var(--engrave);border-top:1px solid var(--engrave);border-bottom:1px solid var(--engrave)}
.cover :is(.panel,.facts) div{padding:24px 28px 0;background:var(--band)}.cover :is(.panel,.facts) div:first-child{padding-left:0}
.cover :is(.panel,.facts) b{display:block;font-size:44px;line-height:1;font-weight:400;letter-spacing:-0.045em;color:var(--on-band)}
.cover :is(.panel,.facts) span{display:block;margin-top:9px;font-size:15px;color:var(--engrave)}
`,
};
