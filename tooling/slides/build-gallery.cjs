#!/usr/bin/env node
"use strict";
// Makes the gallery decks people browse under + > Slides (public/lines/ppt/<id>.html, <id>.jpg, <id>-sheet.jpg) from the sample
// slides in tooling/slides/samples and the very masters, slide completion and chart library that real slides use.
// So a gallery deck can never look different from what an agent makes with the template. The results are checked in.
// A deck is one plain page: four palettes as variables, only the rules its slides use, charts as drawn SVG in the palette's
// variables. A person can customize it, and an agent can read it, without the chart library.
//   PLAYWRIGHT_PATH=/path/to/node_modules/playwright node tooling/slides/build-gallery.cjs [id …]
const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const { expandSlide } = require("../../modules/design/slides.js");
const TEMPLATES = require("../../packages/shared/slide-templates.js");
const { SLIDE_TEMPLATES } = require("../../modules/design/slide-templates-catalog.js");

const ROOT = path.join(__dirname, "../.."), OUT = path.join(ROOT, "public/lines/ppt"), SAMPLES = path.join(__dirname, "samples");
const VIEWER = fs.readFileSync(path.join(__dirname, "viewer.html"), "utf8");
const part = name => new RegExp(`<!-- ${name} -->\\n([\\s\\S]*?)<!-- /${name} -->`).exec(VIEWER)[1];
const esc = text => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function sampleSlides(id) {
  const source = fs.readFileSync(path.join(SAMPLES, `${id}.html`), "utf8");
  return source.split(/<!-- slide: /).slice(1).map(text => ({ title:text.slice(0, text.indexOf(" -->")), html:text.slice(text.indexOf(" -->") + 4).trim() }));
}
const realSlide = (id, palette, slide) => expandSlide(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(slide.title)}</title><script src="penecho-slide-charts.js"></script></head><body>\n${
  slide.html.replace(/<div class="(slide[^"]*)"/, `<div class="$1" data-penecho-slide data-penecho-template="${id}" data-penecho-palette="${palette}" data-penecho-deck="Sample"`)}\n</body></html>`, { baseDir:OUT });

// In the page of one real slide: its settled markup, the master's rules it uses, and the pictures its master draws behind it.
function read(sources) {
  const slide = document.querySelector("[data-penecho-slide]"), images = [...slide.querySelectorAll("img")], grounds = [];
  images.forEach((image, index) => { if (sources[index]) image.setAttribute("src", sources[index]); });
  const px = value => parseFloat(value) || 0;
  for (const element of [slide, ...slide.querySelectorAll("*")]) {
    const cs = getComputedStyle(element), url = /^url\("data:image\/svg\+xml,([\s\S]*)"\)$/.exec(cs.backgroundImage);
    if (!url) continue;
    const size = /^([\d.]+)px ([\d.]+)px$/.exec(cs.backgroundSize), at = /^(-?[\d.]+)px (-?[\d.]+)px$/.exec(cs.backgroundPosition);
    grounds.push({ svg:decodeURIComponent(url[1]).replace(/'/g, '"'), place:size ? [px(at?.[1]), px(at?.[2]), px(size[1]), px(size[2])] : null });
    element.setAttribute("data-ground", grounds.length - 1);
  }
  const used = [];
  for (const sheet of document.styleSheets) for (const rule of sheet.cssRules) {
    if (!rule.selectorText) continue;
    let on = false; try { on = Boolean(slide.parentElement.querySelector(rule.selectorText)); } catch { on = true; }
    if (on) used.push(rule.selectorText);
  }
  slide.style.transform = ""; slide.style.transformOrigin = "";
  if (!slide.getAttribute("style")) slide.removeAttribute("style");
  for (const element of [slide, ...slide.querySelectorAll("*")]) for (const { name } of [...element.attributes]) if (/^data-(?!ground)/.test(name)) element.removeAttribute(name);
  for (const script of slide.querySelectorAll("script")) script.remove();
  return { html:slide.outerHTML, grounds, used };
}

// Four renderings of one text differ only in their colours: the colours that change become variables, each named after the palette's own when it is one.
const COLOUR = /#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b|rgba?\([^)]*\)/g;
const same = list => list.every(value => value === list[0]);
function painter(own) {
  const names = new Map(own), extra = [];
  const nameOf = values => {
    const key = values.join("|").toUpperCase();
    if (!names.has(key)) { names.set(key, `--tone-${extra.length + 1}`); extra.push(values); }
    return names.get(key);
  };
  return { extra, join(texts, what) {
    const parts = texts.map(text => text.split(COLOUR)), colours = texts.map(text => text.match(COLOUR) || []);
    if (!parts.every(list => list.length === parts[0].length && list.every((value, index) => value === parts[0][index]))) return null;
    return parts[0].map((value, index) => { if (index === colours[0].length) return value; const all = colours.map(list => list[index]); return value + (same(all.map(c => c.toUpperCase())) ? all[0] : `var(${nameOf(all)})`); }).join("");
  } };
}

async function buildDeck(browser, id) {
  const slides = sampleSlides(id), palettes = TEMPLATES.palettes(id), about = SLIDE_TEMPLATES.find(t => t.id === id), shots = {}, read4 = {};
  await Promise.all(palettes.map(async palette => {
    const page = await browser.newPage({ viewport:{ width:1280, height:720 } });
    page.on("pageerror", error => { throw new Error(`${id} ${palette}: ${error.message}`); });
    for (const [index, slide] of slides.entries()) {
      await page.setContent(realSlide(id, palette, slide)); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(80);
      const problems = await page.evaluate(() => SC.check()); if (problems.length) console.log(`  ${id} ${palette} ${index + 1}: ${problems.join(" ")}`);
      (shots[palette] ??= []).push(await page.screenshot());
      (read4[palette] ??= []).push(await page.evaluate(read, [...slide.html.matchAll(/<img[^>]*\bsrc="([^"]+)"/g)].map(found => found[1])));
    }
    await page.close();
  }));
  // The palette's own variables, most telling name first.
  const variables = palettes.map(palette => Object.fromEntries([...TEMPLATES.variables(TEMPLATES.palette(id, palette)).matchAll(/(--[\w-]+):(#[0-9a-fA-F]{3,8}|[^;}]+)/g)].map(found => [found[1], found[2]])));
  const names = Object.keys(variables[0]).filter(name => name !== "--sc-palette"), order = names.filter(name => !name.startsWith("--sc-")).concat(names.filter(name => name.startsWith("--sc-")));
  const own = new Map();
  for (const name of order) { const values = variables.map(set => set[name]); if (values.every(value => /^#/.test(value))) { const key = values.join("|").toUpperCase(); if (!own.has(key)) own.set(key, name); } }
  TEMPLATES.palette(id, palettes[0]).charts.forEach((_, index) => { const key = palettes.map(palette => TEMPLATES.palette(id, palette).charts[index]).join("|").toUpperCase(); if (!own.has(key)) own.set(key, `--chart-${index + 1}`); });
  const paint = painter(own), chartNames = new Map([...own].filter(([, name]) => name.startsWith("--chart-")).map(([key, name]) => [name, key.split("|")]));

  // Pictures the master draws behind a slide or a box, each once.
  const symbols = [], symbolOf = new Map();
  const markup = slides.map((slide, index) => {
    const set = palettes.map(palette => read4[palette][index]);
    let html = paint.join(set.map(one => one.html), "slide");
    if (html === null) throw new Error(`${id} slide ${index + 1}: its layout differs between palettes`);
    html = html.replace(/<(\w+)([^>]*?) data-ground="(\d+)"([^>]*)>/g, (_, tag, before, at, after) => {
      const drawn = set.map(one => one.grounds[Number(at)]), svg = paint.join(drawn.map(one => one.svg), "ground");
      if (svg === null) throw new Error(`${id} slide ${index + 1}: its ground differs between palettes`);
      if (!symbolOf.has(svg)) {
        const name = `ground-${symbols.length + 1}`, box = /viewBox="([^"]+)"/.exec(svg)[1], inner = svg.replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "").replace(/\bid="([^"]+)"/g, `id="${name}-$1"`).replace(/url\(#([^)]+)\)/g, `url(#${name}-$1)`).replace(/href="#([^"]+)"/g, `href="#${name}-$1"`);
        symbolOf.set(svg, { name, box }); symbols.push(`<symbol id="${name}" viewBox="${box}" preserveAspectRatio="none">${inner}</symbol>`);
      }
      const { name } = symbolOf.get(svg), place = drawn[0].place;
      return `<${tag}${before}${after}><svg class="ground"${place ? ` style="left:${place[0]}px;top:${place[1]}px;width:${place[2]}px;height:${place[3]}px"` : ""} aria-hidden="true"><use href="#${name}"/></svg>`;
    });
    return html.replace(/^<div class="(slide[^"]*)"/, `<section class="$1" data-slide-title="${esc(slide.title)}"`).replace(/<\/div>$/, "</section>").replace(/>\s*\n\s*</g, ">\n<").replace(/(<\/(?:div|p|h1|h2|h3|ul|table|svg)>)(?=<div)/g, "$1\n");
  });

  // Only the rules these slides use, in their order.
  const used = new Set(palettes.flatMap(palette => read4[palette].flatMap(one => one.used))), probe = await browser.newPage();
  const rules4 = await Promise.all(palettes.map(async palette => {
    const text = TEMPLATES.css(id, palette).split("\n").filter(line => !line.startsWith(":root,.slide{") && line.includes("{")), sheet = text.join("\n");
    const selectors = await probe.evaluate(css => { const style = document.createElement("style"); style.textContent = css; document.head.append(style); const list = [...style.sheet.cssRules].map(rule => rule.selectorText || ""); style.remove(); return list; }, sheet);
    if (selectors.length !== text.length) throw new Error(`${id}: ${selectors.length} rules in ${text.length} lines`);
    return text.map((line, index) => ({ line:line.replace(/url\("data:[^"]*"\)(?: no-repeat[^;}]*)?/g, "").replace(/background:\s*(?=[;}])/g, "background:none"), on:used.has(selectors[index]) }));
  }));
  await probe.close();
  const css = [];
  rules4[0].forEach((rule, index) => {
    if (/^(html,body|body)\{/.test(rule.line)) return;
    const all = rules4.map(list => list[index]); if (!all.some(one => one.on)) return;
    const joined = paint.join(all.map(one => one.line), "rule");
    if (joined !== null) css.push(joined); else all.forEach((one, at) => css.push(one.line.replace(/^([^{]+)/, selectors => selectors.split(",").map(selector => `:where(html[data-palette="${palettes[at]}"]) ${selector.trim()}`).join(","))));
  });
  const text = [...markup, ...symbols, ...css, part("css")].join("\n"), uses = name => text.includes(`var(${name})`) || text.includes(`var(${name},`);
  const always = new Set(["--bg", "--surface", "--ink", "--accent", "--muted"]);
  const blocks = palettes.map((palette, at) => {
    const set = names.filter(name => always.has(name) || uses(name)).map(name => [name, variables[at][name]]);
    for (const [name, values] of chartNames) if (uses(name)) set.push([name, values[at]]);
    paint.extra.forEach((values, index) => set.push([`--tone-${index + 1}`, values[at]]));
    return `${at === 0 ? ":root, " : ""}html[data-palette="${palette}"] {\n  ${set.map(([name, value]) => `${name}: ${value};`).join(" ")}${TEMPLATES.palette(id, palette).dark ? " color-scheme: dark;" : ""}\n}`;
  });
  const swatches = Object.fromEntries((about?.palettes || []).map(one => [one.id, one]));
  const dots = palettes.map((palette, at) => `<button type="button" class="pal" data-pal="${palette}" aria-label="${esc(swatches[palette]?.label || palette)}" style="--a:${variables[at]["--bg"]};--b:${variables[at]["--accent"]}"></button>`).join("\n  ");
  const html = `<!doctype html>
<!-- MIT License · PenEcho slide template. Made by tooling/slides/build-gallery.cjs from tooling/slides/samples/${id}.html -->
<html lang="en" data-palette="${palettes[0]}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(about?.label || id)}</title>
<style>
${blocks.join("\n")}
${css.join("\n")}
${part("css").trim()}
</style>
</head>
<body>
${symbols.length ? `<svg width="0" height="0" class="ground" aria-hidden="true"><defs>\n${symbols.join("\n")}\n</defs></svg>\n` : ""}<main class="view"><div class="view-scale" id="scale">
${markup.join("\n\n")}
</div></main>
${part("nav").replace("<!-- palettes -->", dots).trim()}
${part("script").replace("/* palettes */", JSON.stringify(palettes).slice(1, -1)).trim()}
</body>
</html>
`;
  fs.writeFileSync(path.join(OUT, `${id}.html`), html);
  return { id, html, slides, palettes, shots, about };
}

// The finished page must look like the real slides, in every palette.
async function compare(browser, deck) {
  let worst = { off:0 };
  await Promise.all(deck.palettes.map(async palette => {
    const page = await browser.newPage({ viewport:{ width:1280, height:720 } });
    for (let index = 0; index < deck.slides.length; index++) {
      await page.goto(`file://${path.join(OUT, `${deck.id}.html`)}?thumb=1&slide=${index + 1}&palette=${palette}`); await page.waitForTimeout(420);
      const [a, b] = await Promise.all([page.screenshot(), deck.shots[palette][index]].map(async shot => sharp(await shot).removeAlpha().resize(640, 360).raw().toBuffer()));
      let sum = 0; for (let at = 0; at < a.length; at++) sum += Math.abs(a[at] - b[at]);
      const off = sum / a.length; if (off > worst.off) worst = { off, at:`${palette} ${index + 1}` };
      if (off > 0.6) { console.log(`  ${deck.id} ${palette} ${index + 1} differs by ${off.toFixed(2)}`); }
    }
    await page.close();
  }));
  return worst;
}

// The gallery picture (the first slide) and the contact sheet (all five and the deck's name) an agent or a person can look at.
async function pictures(browser, deck) {
  const [first] = deck.palettes, jpeg = { quality:82, mozjpeg:true, chromaSubsampling:"4:4:4" };
  await sharp(deck.shots[first][0]).resize(640, 360).jpeg(jpeg).toFile(path.join(OUT, `${deck.id}.jpg`));
  const page = await browser.newPage({ viewport:{ width:396, height:223 }, deviceScaleFactor:1 });
  await page.setContent(`<!doctype html><style>body{margin:0;height:223px;box-sizing:border-box;padding:22px 24px;display:flex;flex-direction:column;background:#111318;color:#f4f5f7;font-family:-apple-system,"Segoe UI",Arial,sans-serif}b{font-size:22px;letter-spacing:-.02em}p{margin:6px 0 0;font-size:13px;line-height:1.45;color:#a9aeb9}div{margin-top:auto;display:flex;gap:8px}i{width:34px;height:20px;border-radius:10px;border:1px solid #3a3f4a;box-sizing:border-box}</style><b>${esc(deck.about?.label || deck.id)}</b><p>${esc(deck.about?.usage || "")}</p><div>${
    deck.palettes.map(palette => { const p = TEMPLATES.palette(deck.id, palette); return `<i style="background:linear-gradient(90deg,${p.bg} 50%,${p.accent} 50%)"></i>`; }).join("")}</div>`);
  const name = await page.screenshot(); await page.close();
  const tiles = await Promise.all([...deck.shots[first].map(shot => sharp(shot).resize(396, 223).toBuffer()), name]), gap = 3;
  await sharp({ create:{ width:1200, height:452, channels:3, background:"#2a2d34" } }).composite(tiles.map((input, index) => ({ input, left:gap + (index % 3) * (396 + gap), top:gap + Math.floor(index / 3) * (223 + 2) })))
    .jpeg(jpeg).toFile(path.join(OUT, `${deck.id}-sheet.jpg`));
}

(async () => {
  const ids = process.argv.slice(2).length ? process.argv.slice(2) : TEMPLATES.names, browser = await chromium.launch();
  for (const id of ids) {
    const deck = await buildDeck(browser, id), worst = await compare(browser, deck); await pictures(browser, deck);
    console.log(`${id.padEnd(20)} ${(deck.html.length / 1024).toFixed(1)} KB   furthest from the real slide: ${worst.off.toFixed(2)} of 255 (${worst.at || "none"})`);
  }
  await browser.close();
})().catch(error => { console.error(error); process.exit(1); });
