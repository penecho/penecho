"use strict";
const { ground, mix } = require("./ground.js");
// Workshop Playbook: the wall of the room. Big paper sheets are taped to it, notes in three colours stick on them, handwriting is for people.
const wall = p => {
  const spot = mix("#FFFFFF", p.bg, p.dark ? 0.05 : 0.17); let dots = "";
  for (let y = 26; y < 720; y += 52) for (let x = 26; x < 1280; x += 52) dots += `M${x} ${y}h.01`;
  return ground(1280, 720, `<path d="${dots}" stroke="${spot}" stroke-width="7" stroke-linecap="round"/>`, p.bg);
};
module.exports = {
  palettes:{
    "sunflower-coral":{ bg:"#FFC93C", surface:"#FFFDF6", ink:"#231A0E", muted:"#5F4E33", accent:"#E8442E", onAccent:"#FFFFFF", accent2:"#1F6FEB", line:"#D9CDB4", line2:"#8F7E5F", scHalo:"#FFFDF6", charts:["#E8442E", "#1F6FEB", "#231A0E", "#D9CDB4"], extra:{ "--note":"#FF8F6B", "--note-2":"#8FD3FF", "--note-3":"#FFE98A" } },
    "meadow-emerald":{ bg:"#1F9D6B", surface:"#FFFEF7", ink:"#0E2419", muted:"#47604F", accent:"#0F7A4F", onAccent:"#FFFFFF", accent2:"#F2A12E", line:"#D3DED2", line2:"#7D9484", scHalo:"#FFFEF7", charts:["#0F7A4F", "#F2A12E", "#0E2419", "#C4D3C6"], extra:{ "--note":"#FFD75E", "--note-2":"#A9E8C6", "--note-3":"#FFB59A", "--on-wall":"#FFFFFF" } },
    "cobalt-citrus":{ bg:"#2B59F0", surface:"#FFFFFF", ink:"#0C1536", muted:"#4C587C", accent:"#2B59F0", onAccent:"#FFFFFF", accent2:"#FF7A1A", line:"#D3DAEE", line2:"#7F8BB0", scHalo:"#FFFFFF", charts:["#2B59F0", "#FF7A1A", "#0C1536", "#C3CEEE"], extra:{ "--note":"#E6F553", "--note-2":"#FFC48A", "--note-3":"#A8D5FF", "--on-wall":"#FFFFFF" } },
    "berry-lavender":{ bg:"#CBB4F5", surface:"#FFFCFF", ink:"#25103B", muted:"#5C4875", accent:"#B0246E", onAccent:"#FFFFFF", accent2:"#5B3FC8", line:"#E0D5EE", line2:"#8B77A6", scHalo:"#FFFCFF", charts:["#B0246E", "#5B3FC8", "#25103B", "#DCCFEF"], extra:{ "--note":"#FF9DC6", "--note-2":"#FFE27A", "--note-3":"#B9EBDD" } },
  },
  coverInk:"var(--on-wall)",
  master:p => `
.slide{--sans:'Trebuchet MS','Segoe UI',Verdana,sans-serif;--hand:'Marker Felt','Segoe Print','Ink Free','Comic Sans MS',cursive;--display:var(--hand);--on-wall:${p.extra["--on-wall"] || "var(--ink)"};--sc-font:'Trebuchet MS','Segoe UI',Verdana,sans-serif;--sc-bar-axis:off;--sc-labels:all;--sc-bar-width:.66;--sc-line-width:5;--sc-scale:1.2;--title-gap:70px;--air:400;background:${wall(p)}}
.hd{left:56px;right:56px;top:36px;display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;column-gap:30px}
.hd .kicker,.hd .eyebrow{grid-column:1;margin:0;font-size:17px;font-weight:700;color:var(--on-wall)}
.hd h1{grid-column:1;font-size:50px;line-height:1.06;font-weight:400;color:var(--on-wall)}
.hd p{grid-column:1;font-size:18px;color:var(--on-wall)}
/* The clock everybody can read. */
.clock{grid-column:2;grid-row:1/4;width:112px;height:112px;padding-top:20px;border-radius:56px;background:var(--surface);border:8px solid var(--accent);text-align:center}
.clock b{display:block;font-family:var(--hand);font-size:40px;line-height:.9;font-weight:400;color:var(--ink)}
.clock span{display:block;font-size:14px;line-height:1.2;color:var(--muted)}
.body{left:56px;right:56px;top:164px;height:484px;gap:26px}
.ft{left:56px;right:56px;top:670px;justify-content:space-between;color:var(--on-wall)}
.ft b{color:var(--on-wall)}
.sheet,.panel,.main,.card,.phase,.call,.tile{position:relative;flex:1;padding:30px 28px 24px;background:var(--surface);display:flex;flex-direction:column;min-width:0;min-height:0}
.sheet h2{font-family:var(--hand);font-size:29px;line-height:1.1;font-weight:400;color:var(--ink)}
.main{flex:1.6}
/* Tape is a real element, so PowerPoint keeps it: <i class="tape"></i> */
.tape{position:absolute;left:50%;top:-12px;width:92px;height:25px;margin-left:-46px;background:var(--note-3);border-left:3px dotted var(--bg);border-right:3px dotted var(--bg)}
.panel h2,.main h2,.side h3,.pillar h3,.card h3,.phase h3,.card strong,.tile strong{font-family:var(--hand);font-size:29px;font-weight:400}
.panel p,.main p{font-size:16px}
.card p,.card span,.pillar p,.phase li,.call li{font-size:17px;line-height:1.42;color:var(--ink)}
.fig,.tile b,.spec b,.card b{font-weight:400;font-size:72px}
.spec{flex:1;padding:22px 24px;background:var(--note)}.spec:nth-child(2){background:var(--note-2)}.spec:nth-child(3){background:var(--note-3)}
.spec b,.spec span{color:#1D1509}.spec span{font-size:17px}
.side{gap:22px}
.pillars{gap:26px}
.pillar{position:relative;padding:28px 24px 24px;background:var(--surface)}
.pillar .n,.card .n{width:52px;height:52px;border-radius:26px;margin-bottom:14px;background:var(--accent);color:var(--on-accent);text-align:center;font-family:var(--hand);font-size:29px;line-height:52px;font-weight:400}
.manifesto h2,.quote h2{font-size:76px;line-height:1.04;font-weight:400;color:var(--on-wall)}
/* Sticky notes. */
.notes{flex:1;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));grid-auto-rows:minmax(0,1fr);gap:14px;margin-top:14px}
.note{padding:13px 15px;font-family:var(--hand);font-size:22px;line-height:1.16;color:#1D1509;background:var(--note)}
.note.b{background:var(--note-2)}.note.c{background:var(--note-3)}
.note small{display:block;margin-top:6px;font-family:var(--sans);font-size:13px}
/* The path through the day. */
.path{position:relative;flex:1;display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:18px;padding:26px 28px;background:var(--surface)}
.path>i{position:absolute;left:60px;right:60px;top:67px;height:8px;border-radius:4px;background:var(--line)}
.path>div{position:relative;min-width:0;display:flex;flex-direction:column}
.path .n{width:88px;height:88px;border-radius:44px;background:var(--accent);color:var(--on-accent);text-align:center;font-family:var(--hand);font-size:27px;line-height:88px}
.path div:nth-of-type(even) .n{background:var(--accent-2)}
.path h3{margin-top:24px;font-family:var(--hand);font-size:36px;line-height:1.1;font-weight:400;color:var(--ink)}
.path p{margin-top:10px;font-size:18px;line-height:1.45;color:var(--muted)}
.path .note{margin-top:auto;height:104px;font-size:24px}
.check{padding:0;list-style:none;margin-top:12px}
.check li{padding:13px 0 13px 42px;position:relative;border-bottom:2px solid var(--line);font-size:20px;line-height:1.35;color:var(--ink)}
.check li i{position:absolute;left:0;top:13px;width:26px;height:26px;border:3px solid var(--accent);border-radius:6px}
table.d{font-size:18px}table.d td{padding:12px 8px}
.slide.cover{--cover-lines:3}
.cover .kicker{left:56px;top:48px;font-size:20px;font-weight:700;color:var(--on-wall)}
.cover .title-block{left:56px;top:118px;width:760px}
.cover h1{font-size:120px;line-height:.92;font-weight:400;letter-spacing:-0.02em;color:var(--on-wall)}
.cover .sub{width:640px;font-size:25px;color:var(--on-wall)}
.cover .facts{left:56px;right:auto;bottom:52px;width:640px;gap:18px}
.cover .facts div{padding:16px 18px;background:var(--surface)}
.cover .facts b{font-size:38px;font-weight:400}.cover .facts span{margin-top:2px;font-size:16px}
.cover .board{position:absolute;right:56px;top:72px;width:392px;height:596px;padding:40px 30px 30px;background:var(--surface)}
.cover .board .notes{height:100%;margin:0;gap:20px}
.cover .board .note{font-size:27px;padding:18px}
`,
};
