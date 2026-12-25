"use strict";
// Creative Lookbook: pages of a magazine. A photograph fills its side of the page to the edge; words stand on paper or on a field of colour.
module.exports = {
  palettes:{
    "espresso-ochre":{ bg:"#F6EFE4", surface:"#E9DCC8", ink:"#2B1A10", muted:"#6B5443", accent:"#B4531F", accent2:"#D79A3E", charts:["#B4531F", "#2B1A10", "#D79A3E", "#CDB79C"], extra:{ "--field":"#B4531F", "--on-field":"#FFF6E8" } },
    "silk-burgundy":{ bg:"#FBF4F1", surface:"#F0DFDB", ink:"#33101A", muted:"#74505A", accent:"#8A1C3B", accent2:"#C98A6B", charts:["#8A1C3B", "#33101A", "#C98A6B", "#E0C4BD"], extra:{ "--field":"#6F1531", "--on-field":"#FFEFE9" } },
    "noir-champagne":{ dark:true, bg:"#12110F", surface:"#211F1B", ink:"#F4ECDD", muted:"#B3A995", accent:"#D8B878", onAccent:"#1A150B", accent2:"#8C7A57", charts:["#D8B878", "#F4ECDD", "#8C7A57", "#4A4437"], extra:{ "--field":"#D8B878", "--on-field":"#1A150B" } },
    "coastal-cobalt":{ bg:"#F5F6F3", surface:"#DDE5EC", ink:"#0E1E3A", muted:"#51617B", accent:"#1D4ED8", accent2:"#E2A44F", charts:["#1D4ED8", "#0E1E3A", "#E2A44F", "#B4C5DB"], extra:{ "--field":"#173FAF", "--on-field":"#F8F5EA" } },
  },
  coverInk:"var(--on-field)",
  master:() => `
.slide{--sans:'Avenir Next',Avenir,'Segoe UI',Arial,sans-serif;--display:Didot,'Bodoni 72','Bodoni MT','Times New Roman',serif;--sc-font:'Avenir Next',Avenir,'Segoe UI',Arial,sans-serif;--sc-bar-axis:off;--sc-labels:all;--sc-bar-width:.4;--sc-line-width:1.5;--title-lines:4;--title-gap:700px;--air:500}
.photo{display:block}
/* A photograph takes one side of the page, edge to edge. */
.bleed{position:absolute;right:0;top:0;width:620px;height:720px;object-fit:cover;background:var(--field)}
/* Over a photograph, so the title can be read on any of them. */
.shade{position:absolute;left:0;top:0;width:1280px;height:460px;background:linear-gradient(180deg,rgba(28,16,8,.58) 0%,rgba(28,16,8,.4) 45%,rgba(28,16,8,0) 100%)}
.bleed.left{right:auto;left:0}.bleed.wide{width:820px}.bleed.full{left:0;width:1280px}
.hd{left:72px;right:auto;top:64px;width:500px}
.hd .kicker,.hd .eyebrow{margin-bottom:22px;font-size:15px;color:var(--muted)}
.hd h1{font-size:60px;line-height:1.02;font-weight:400;letter-spacing:-0.025em}
.hd p{margin-top:22px;width:400px;font-size:17px;line-height:1.58;color:var(--ink)}
.hd.right{left:692px}
.body{left:72px;right:auto;top:auto;bottom:76px;width:500px;height:auto;gap:40px}
.body.right{left:692px}.body.wide{width:1136px}
.body>p{margin:0;width:420px;font-size:18px;line-height:1.6;color:var(--ink)}
.ft{left:72px;right:auto;top:674px;width:500px}
.ft.right{left:692px}
.panel h2,.main h2,.side h3,.pillar h3,.card h3,.phase h3,.card strong{font-family:var(--display);font-size:27px;font-weight:400;letter-spacing:-0.01em}
.fig,.tile b,.spec b,.card b{font-weight:400;font-size:84px;letter-spacing:-0.04em}
.pillars{gap:44px}
.pillar .n,.card .n{font-family:var(--display);font-size:20px;font-weight:400;font-style:italic;margin-bottom:10px}
.pillar p,.card p{margin-top:10px;font-size:15px;line-height:1.6}
/* A page of colour. */
.field{position:absolute;left:0;top:0;width:1280px;height:720px;padding:64px 72px;display:flex;flex-direction:column;justify-content:space-between;background:var(--field);color:var(--on-field)}
.field.half{width:560px;padding:64px 56px}.field.half.right{left:auto;right:0}
.field .kicker{font-size:15px;color:var(--on-field)}
.field h2,.manifesto h2,.quote h2{font-family:var(--display);font-size:104px;line-height:.98;font-weight:400;letter-spacing:-0.035em}
.field.half h2{font-size:64px;line-height:1.02}
.field h2{color:var(--on-field)}
.field p{max-width:460px;font-size:17px;line-height:1.58;color:var(--on-field)}
/* Things on a contact sheet: number, name, price. */
.list{padding:0;list-style:none;border-top:1px solid var(--ink)}
.list li{display:grid;grid-template-columns:52px minmax(0,1fr) auto;align-items:baseline;padding:13px 0;border-bottom:1px solid var(--line-2);font-size:16px;color:var(--ink)}
.list i{font-family:var(--display);font-size:20px;color:var(--accent)}
.list b{font-family:var(--display);font-size:25px;font-weight:400;letter-spacing:-0.01em}
/* A palette of materials. */
.swatches{display:flex;flex:1}
.swatches>div{flex:1;padding:18px 20px;display:flex;flex-direction:column;justify-content:flex-end;min-width:0}
.swatches b{font-family:var(--display);font-size:28px;font-weight:400;line-height:1.1}
.swatches span{margin-top:4px;font-size:14px}
.slide.cover{background:var(--field)}
.cover .bleed{width:1280px}
.cover .kicker{left:auto;right:72px;top:52px;font-size:16px;color:var(--on-field)}.cover .date,.cover .meta{left:72px;right:auto;top:52px;font-size:16px}
.cover .title-block{left:72px;top:78px;width:1136px;text-align:right}
.cover h1{font-size:196px;line-height:.9;font-weight:400;letter-spacing:-0.05em;color:var(--on-field)}
.cover .sub{margin-left:auto;width:420px;font-size:19px;color:var(--on-field)}
.cover .facts{left:auto;right:72px;bottom:56px;width:300px;display:block}
.cover .facts b{font-size:34px;font-weight:400;color:var(--on-field)}.cover .facts span{color:var(--on-field)}
/* On a photograph the words are always light. */
.cover:has(> .bleed) h1,.cover:has(> .bleed) .kicker,.cover:has(> .bleed) .date,.cover:has(> .bleed) .sub,.cover:has(> .bleed) .facts b,.cover:has(> .bleed) .facts span{color:#FFF6E8}
`,
};
