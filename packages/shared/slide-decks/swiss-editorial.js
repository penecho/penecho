"use strict";
const { ground } = require("./ground.js");
// Swiss Editorial: a poster. The number and the title fill the left column, thick rules carry the right one, nothing is boxed.
const poster = p => {
  // The cover is a poster of quarter circles on a 160 px grid; each is [column, row, corner, colour].
  const u = 180, [a, b, c] = [p.ink, p.extra["--paper"], p.extra["--poster"]];
  const quarter = ([x, y, corner, fill]) => {
    const [l, t] = [x * u, y * u], r = l + u, d = t + u;
    return `<path fill="${fill}" d="${{ tl:`M${l} ${t}H${r}A${u} ${u} 0 0 1 ${l} ${d}Z`, tr:`M${r} ${t}V${d}A${u} ${u} 0 0 1 ${l} ${t}Z`, br:`M${r} ${d}H${l}A${u} ${u} 0 0 1 ${r} ${t}Z`, bl:`M${l} ${d}V${t}A${u} ${u} 0 0 1 ${r} ${d}Z` }[corner]}"/>`;
  };
  const shapes = [[4.111, 0, "br", a], [5.111, 0, "bl", a], [6.111, 0, "br", b], [3.111, 1, "br", b], [4.111, 1, "tr", a], [5.111, 1, "tl", b], [6.111, 1, "tr", a], [4.111, 2, "bl", b], [5.111, 2, "br", a], [6.111, 2, "bl", a], [5.111, 3, "tr", b], [6.111, 3, "tl", a], [3.111, 2, "tr", a]];
  return ground(1280, 720, shapes.map(quarter).join(""), c);
};

module.exports = {
  palettes:{
    "zurich-vermilion":{ bg:"#F4F3EF", ink:"#0B0B0B", muted:"#4B4A46", accent:"#E6321E", extra:{ "--poster":"#E6321E", "--paper":"#F4F3EF", "--on-poster":"#F4F3EF" } },
    "grid-cobalt":{ bg:"#F3F4F7", ink:"#0A0C12", muted:"#444955", accent:"#0B3DF0", extra:{ "--poster":"#0B3DF0", "--paper":"#FFC61A", "--on-poster":"#F3F4F7" } },
    "monolith-noir":{ dark:true, bg:"#0D0D0D", ink:"#F7F7F5", muted:"#B4B4AE", accent:"#FF4528", onAccent:"#0D0D0D", extra:{ "--poster":"#1B1B1B", "--paper":"#FF4528", "--on-poster":"#F7F7F5" } },
    "ochre-print":{ bg:"#F7F1E1", ink:"#14110D", muted:"#5A5140", accent:"#C27400", onAccent:"#14110D", extra:{ "--poster":"#F0A51E", "--paper":"#F7F1E1", "--on-poster":"#14110D" } },
  },
  coverInk:"var(--on-poster)",
  master:p => `
.slide{--sans:'Helvetica Neue',Helvetica,Arial,sans-serif;--sc-font:'Helvetica Neue',Helvetica,Arial,sans-serif;--sc-bar-axis:off;--sc-labels:all;--sc-bar-width:.86;--sc-line-width:4;--sc-scale:1.15;--title-lines:7;--air:150}
.hd{left:40px;right:auto;top:34px;width:356px}
.hd .kicker,.hd .eyebrow{margin:0;font-size:44px;line-height:1;font-weight:700;letter-spacing:-0.045em;color:var(--accent)}
.hd h1{font-size:44px;line-height:1;letter-spacing:-0.045em}
.hd p{margin-top:22px;font-size:17px;line-height:1.36;color:var(--ink)}
.body{left:440px;right:40px;top:40px;height:640px;gap:40px}
.ft{left:40px;right:auto;top:auto;bottom:38px;width:356px;display:block;color:var(--ink)}
.ft span,.ft b,.ft .org{display:block;margin:0;font-weight:400}
.panel,.main,.tile,.card,.pillar,.phase,.spec,.call{border-top:6px solid var(--ink);padding-top:12px}
.panel h2,.main h2,.side h3,.pillar h3,.card h3,.phase h3,.card strong{font-size:21px;letter-spacing:-0.02em}
.panel p,.main p{font-size:15px;color:var(--ink)}
.body.two-charts{grid-template-columns:minmax(0,1fr);grid-auto-rows:minmax(0,1fr);gap:28px}
.body.split{flex-direction:column;gap:28px}
.side{flex:none;flex-direction:row;gap:28px}.side>*{flex:1}
.fig,.tile b,.spec b,.card b{font-size:76px;line-height:.9;letter-spacing:-0.06em}
.body.bento,.body.grid,.body.matrix,.body.roadmap{gap:28px}
.tile,.card,.phase{justify-content:flex-start}
.manifesto h2,.quote h2{font-size:84px;line-height:.92;letter-spacing:-0.06em}
.manifesto p,.quote p{font-size:19px;color:var(--ink)}
.pillars{gap:28px}
.pillar .n,.card .n{font-size:21px;margin:0;color:var(--accent)}
.pillar p,.card p,.phase li,.call li{color:var(--ink)}
table.d{font-size:21px;letter-spacing:-0.02em}
table.d th{font-size:14px;font-weight:400;letter-spacing:0;padding:0 0 8px;border-bottom:6px solid var(--ink)}
table.d{align-self:flex-start}
table.d td{padding:0;height:71px;border-bottom:1px solid var(--ink);font-weight:700;color:var(--ink)}
.slide.cover{background:var(--poster) ${poster(p)};color:var(--on-poster)}
.cover .kicker{left:40px;top:38px;width:330px;font-size:17px;line-height:1.36;font-weight:700;color:var(--on-poster)}
.cover .date,.cover .meta{left:40px;right:auto;top:92px;font-size:17px}
.cover .title-block{left:40px;top:auto;bottom:34px;width:900px}
.cover h1{font-size:196px;line-height:.8;letter-spacing:-0.07em;color:var(--on-poster)}
.cover h1.long{width:520px;font-size:80px;line-height:.9;letter-spacing:-0.055em}
.cover .sub{margin:18px 0 0;width:500px;font-size:17px;line-height:1.36;color:var(--on-poster)}
.cover .facts{left:40px;right:auto;top:124px;bottom:auto;width:330px;display:block}
.cover .facts div{margin-bottom:8px}
.cover .facts b{display:inline;font-size:17px;letter-spacing:0;color:var(--on-poster)}
.cover .facts span{display:inline;margin-left:6px;font-size:17px;color:var(--on-poster)}
`,
};
