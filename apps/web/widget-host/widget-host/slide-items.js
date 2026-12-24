"use strict";
// Reads a slide as it is drawn and says it as items for PowerPoint: texts with their real line ends, shapes, pictures, and the data of SC charts.
// It runs in one closure with widget-host.js (apps/web/outputs.cjs), so the page never sees its name.
async function slideItems(root) {
  const px = value => parseFloat(value) || 0;
  const color = value => {
    const match = value && String(value).match(/rgba?\(([^)]+)\)/);
    if (!match) return null;
    const parts = match[1].split(/[ ,/]+/).filter(Boolean).map(Number), alpha = parts.length > 3 ? parts[3] : 1;
    if (!(alpha > 0)) return null;
    return { hex:parts.slice(0, 3).map(n => Math.round(n).toString(16).padStart(2, "0")).join("").toUpperCase(), alpha };
  };
  // The first typeface of the list that this computer has, so PowerPoint gets the one that was drawn.
  const families = new Map(), probe = document.createElement("canvas").getContext("2d");
  const installed = name => {
    if (!families.has(name)) {
      const width = family => { probe.font = `72px ${family}`; return probe.measureText("mmWwLliI0O&1").width; };
      families.set(name, ["monospace", "serif"].some(base => width(`"${name}", ${base}`) !== width(base)));
    }
    return families.get(name);
  };
  const font = cs => {
    const names = cs.fontFamily.split(",").map(name => name.replace(/["']/g, "").trim()).filter(name => name && !/^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-.+|-apple-system|BlinkMacSystemFont)$/i.test(name));
    return names.find(name => probe && installed(name)) || names[0] || "Arial";
  };
  const cased = (text, cs) => cs.textTransform === "uppercase" ? text.toUpperCase() : cs.textTransform === "lowercase" ? text.toLowerCase() : cs.textTransform === "capitalize" ? text.replace(/\b\w/g, c => c.toUpperCase()) : text;
  // `style` is the picture's own style: a cropped picture (object-fit) and its round corners stay as they are on the slide.
  // "auto" keeps transparency as PNG and stores an opaque picture as the smaller of JPEG and PNG, so photographs and soft grounds stay light.
  const encoded = (canvas, context, type) => {
    if (type === "image/jpeg") return canvas.toDataURL("image/jpeg", 0.9);
    const png = canvas.toDataURL("image/png");
    if (type !== "auto") return png;
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    for (let index = 3; index < data.length; index += 28) if (data[index] < 255) return png;
    const jpeg = canvas.toDataURL("image/jpeg", 0.92);
    return jpeg.length < png.length ? jpeg : png;
  };
  const raster = (url, width, height, scale = 2, type = "image/png", style = null, under = "") => new Promise(resolve => {
    const image = new Image();
    image.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.ceil(width * scale)); canvas.height = Math.max(1, Math.ceil(height * scale));
        const context = canvas.getContext("2d"); context.scale(scale, scale);
        if (under) { context.fillStyle = under; context.fillRect(0, 0, width, height); }
        const fit = style?.objectFit, corners = style ? ["TopLeft", "TopRight", "BottomRight", "BottomLeft"].map(corner => parseFloat(style[`border${corner}Radius`]) || 0) : [];
        if (corners.some(corner => corner > 0) && context.roundRect) { context.beginPath(); context.roundRect(0, 0, width, height, corners); context.clip(); }
        const ratio = (fit === "cover" ? Math.max : Math.min)(width / image.naturalWidth, height / image.naturalHeight);
        if ((fit === "cover" || fit === "contain") && ratio > 0 && Number.isFinite(ratio)) {
          const w = image.naturalWidth * ratio, h = image.naturalHeight * ratio, at = String(style.objectPosition || "50% 50%").split(" ").map(part => (/%$/.test(part) ? parseFloat(part) / 100 : 0.5));
          context.drawImage(image, (width - w) * at[0], (height - h) * (at[1] ?? 0.5), w, h);
        } else context.drawImage(image, 0, 0, width, height);
        resolve(encoded(canvas, context, type));
      } catch { resolve(null); }
    };
    image.onerror = () => resolve(null);
    image.src = url;
  });
  // `leave` names elements kept out of the picture (a chart's marks that PowerPoint gets as shapes on top).
  const svgPicture = (svg, width, height, leave = null) => {
    const clone = svg.cloneNode(true), from = svg.querySelectorAll("*"), to = clone.querySelectorAll("*");
    const props = ["fill", "stroke", "stroke-width", "stroke-dasharray", "stroke-linecap", "stroke-linejoin", "opacity", "fill-opacity", "stroke-opacity", "font-family", "font-size", "font-weight", "font-style", "text-anchor", "dominant-baseline", "letter-spacing", "paint-order"];
    for (let index = 0; index < from.length; index++) {
      const cs = getComputedStyle(from[index]);
      for (const prop of props) { const value = cs.getPropertyValue(prop); if (value) to[index].style.setProperty(prop, value); }
    }
    if (leave) for (let index = 0; index < from.length; index++) if (leave.has(from[index])) to[index].remove();
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg"); clone.setAttribute("width", width); clone.setAttribute("height", height);
    return raster("data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(clone)), width, height);
  };
  // CSS gradients are redrawn as SVG gradients (linear exactly, others as their first colour), then pictured.
  const backgroundPicture = (element, rect) => {
    const cs = getComputedStyle(element), image = cs.backgroundImage, width = rect.width, height = rect.height;
    // A ground the template drew itself (a frame, a landscape) covers its box.
    const drawn = /^url\("(data:image\/[^"]+)"\)$/.exec(image.trim());
    const solid = color(cs.backgroundColor)?.alpha === 1 && !parseFloat(cs.borderTopLeftRadius);
    if (drawn) return raster(drawn[1], width, height, 2, "auto", null, solid ? cs.backgroundColor : "");
    const linear = /^linear-gradient\((.*)\)$/i.exec(image.trim()), parts = [];
    let depth = 0, current = "";
    for (const char of (linear ? linear[1] : /\((.*)\)/.exec(image)?.[1] || "")) {
      if (char === "(") depth++;
      if (char === ")") depth--;
      if (char === "," && depth === 0) { parts.push(current.trim()); current = ""; } else current += char;
    }
    if (current.trim()) parts.push(current.trim());
    let angle = 180;
    if (parts.length && /^(-?[\d.]+)(deg|turn|rad)$|^to /i.test(parts[0])) {
      const head = parts.shift(), unit = /^(-?[\d.]+)(deg|turn|rad)$/i.exec(head);
      if (unit) angle = Number(unit[1]) * (unit[2] === "turn" ? 360 : unit[2] === "rad" ? 180 / Math.PI : 1);
      else angle = { "to top":0, "to right":90, "to bottom":180, "to left":270, "to top right":45, "to right top":45, "to bottom right":135, "to right bottom":135, "to bottom left":225, "to left bottom":225, "to top left":315, "to left top":315 }[head.toLowerCase()] ?? 180;
    }
    const stops = parts.map((part, index) => {
      const found = /^(rgba?\([^)]*\)|#[0-9a-f]{3,8}|[a-z]+)\s*([\d.]+%)?/i.exec(part);
      return found ? { color:found[1], at:found[2] || `${parts.length > 1 ? (index / (parts.length - 1)) * 100 : 0}%` } : null;
    }).filter(Boolean);
    if (!stops.length) return Promise.resolve(null);
    const rad = angle * Math.PI / 180, dx = Math.sin(rad), dy = -Math.cos(rad), half = Math.abs(width / 2 * dx) + Math.abs(height / 2 * dy);
    const paint = linear
      ? `<defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="${width / 2 - dx * half}" y1="${height / 2 - dy * half}" x2="${width / 2 + dx * half}" y2="${height / 2 + dy * half}">${stops.map(stop => `<stop offset="${stop.at}" stop-color="${stop.color}"/>`).join("")}</linearGradient></defs>`
      : "";
    const radius = Math.min(parseFloat(cs.borderTopLeftRadius) || 0, width / 2, height / 2), base = color(cs.backgroundColor);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${paint}${base ? `<rect width="${width}" height="${height}" rx="${radius}" fill="rgb(${parseInt(base.hex.slice(0, 2), 16)},${parseInt(base.hex.slice(2, 4), 16)},${parseInt(base.hex.slice(4), 16)})"/>` : ""}<rect width="${width}" height="${height}" rx="${radius}" fill="${linear ? "url(#g)" : stops[0].color}"/></svg>`;
    return raster("data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg), width, height, 2, "auto");
  };
  const base = root.getBoundingClientRect(), items = [];
  const place = rect => ({ x:rect.left - base.left, y:rect.top - base.top, w:rect.width, h:rect.height });
  const runsOf = element => {
    const runs = [], lineHeight = px(getComputedStyle(element).lineHeight) || px(getComputedStyle(element).fontSize) * 1.2;
    let lineTop = null;
    // A balanced title breaks in PowerPoint where the browser broke it: its words, line by line.
    const drawnLines = node => {
      const lines = [""], words = /\s*\S+/g, range = document.createRange();
      let word;
      while ((word = words.exec(node.textContent))) {
        const lead = word[0].length - word[0].trimStart().length;
        range.setStart(node, word.index + lead); range.setEnd(node, word.index + lead + 1);
        const top = range.getBoundingClientRect().top, next = lineTop !== null && top > lineTop + lineHeight * 0.6;
        if (next) lines.push(word[0].trimStart()); else lines[lines.length - 1] += word[0];
        if (next || lineTop === null) lineTop = top;
      }
      if (/\s$/.test(node.textContent)) lines[lines.length - 1] += " ";
      return lines;
    };
    const walk = node => {
      for (const child of node.childNodes) {
        if (child.nodeType === 3) {
          if (!child.textContent.trim() && !runs.length) continue;
          const cs = getComputedStyle(child.parentElement), style = { bold:parseInt(cs.fontWeight) >= 600, weight:parseInt(cs.fontWeight) || 400, italic:cs.fontStyle === "italic", color:(color(cs.color) || { hex:"000000" }).hex, size:px(cs.fontSize), font:font(cs), spacing:px(cs.letterSpacing), sup:cs.verticalAlign === "super" };
          (/balance/.test(cs.textWrap || cs.textWrapStyle || "") && child.textContent.trim() ? drawnLines(child) : [child.textContent]).forEach((line, index) => {
            if (index) runs.push({ br:true });
            if (line) runs.push({ text:cased(line.replace(/\s+/g, " "), cs), ...style });
          });
        } else if (child.nodeType === 1) {
          if (child.tagName === "BR") { runs.push({ br:true }); continue; }
          const cs = getComputedStyle(child);
          if (cs.display === "none") continue;
          if (["block", "list-item", "flex"].includes(cs.display)) { if (runs.length) runs.push({ br:true }); walk(child); runs.push({ br:true }); }
          else walk(child);
        }
      }
    };
    walk(element);
    while (runs.length && runs.at(-1).br) runs.pop();
    if (runs[0]?.text) runs[0].text = runs[0].text.replace(/^\s+/, "");
    return runs;
  };
  const textOnly = element => {
    let text = false;
    for (const child of element.childNodes) {
      if (child.nodeType === 3 && child.textContent.trim()) text = true;
      if (child.nodeType !== 1) continue;
      const cs = getComputedStyle(child);
      if (cs.display === "none") continue;
      if ((!["inline", "inline-block"].includes(cs.display) && child.tagName !== "BR") || ["svg", "IMG", "CANVAS"].includes(child.tagName)) return false;
      if (color(cs.backgroundColor) || px(cs.borderTopWidth) || (cs.backgroundImage && cs.backgroundImage !== "none")) return false;
      if (child.textContent.trim()) text = true;
    }
    return text;
  };
  const textItem = (element, cs, rect, runs) => {
    const range = document.createRange(); range.selectNodeContents(element);
    const textRect = range.getBoundingClientRect(), size = px(cs.fontSize), spaced = px(cs.lineHeight) || size * 1.2, lines = Math.max(1, Math.round(textRect.height / spaced)),
      // One line in a line box much taller than its type (a number in a circle) is centred by that line box.
      centred = lines === 1 && spaced > size * 1.7, left = px(cs.paddingLeft), right = px(cs.paddingRight), top = px(cs.paddingTop), bottom = px(cs.paddingBottom);
    return { type:"text", ...place({ left:rect.left + left, top:rect.top + top, width:rect.width - left - right, height:rect.height - top - bottom }), textTop:textRect.top - base.top, textH:textRect.height, runs,
      // Flexbox centring counts as centred text, so a number in a circle stays in the middle in PowerPoint.
      align:cs.textAlign === "center" || (/flex/.test(cs.display) && cs.justifyContent === "center") ? "center" : ["right", "end"].includes(cs.textAlign) ? "right" : "left",
      valign:centred || (/flex/.test(cs.display) && cs.alignItems === "center") ? "middle" : "top", lineHeight:centred ? size * 1.2 : spaced, letterSpacing:px(cs.letterSpacing),
      // Every line ends where the slide ended it, so PowerPoint has nothing left to wrap.
      broken:runs.filter(run => run.br).length + 1 >= lines,
      vertical:cs.writingMode !== "horizontal-tb" ? cs.writingMode : null, rotate:cs.transform && cs.transform !== "none" ? cs.transform : null };
  };
  // A drawn ground with its own size and place, such as a figure on a cover, is a picture there and not over the whole box.
  const placedGround = async (element, rect, box) => {
    const cs = getComputedStyle(element), drawn = /^url\("(data:image\/[^"]+)"\)$/.exec(cs.backgroundImage.trim());
    const size = /^([\d.]+)px ([\d.]+)px$/.exec(cs.backgroundSize), at = /^(-?[\d.]+)px (-?[\d.]+)px$/.exec(cs.backgroundPosition);
    if (!drawn || !size || !at || cs.backgroundRepeat !== "no-repeat") return null;
    const w = Number(size[1]), h = Number(size[2]), data = await raster(drawn[1], w, h, 2, "auto");
    return data && { type:"image", x:box.x + Number(at[1]), y:box.y + Number(at[2]), w, h, data };
  };
  const visit = async element => {
    const cs = getComputedStyle(element);
    if (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0") return;
    const rect = element.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    const tag = element.tagName.toLowerCase(), box = place(rect);
    // A chart drawn by PenEcho's chart library carries its specification: PowerPoint rebuilds it as a native chart,
    // with the picture as a fallback and the marks drawn over the plot (forecast box, callouts) placed on top.
    const specIndex = element.getAttribute?.("data-sc"), spec = specIndex != null ? globalThis.SC?.specs?.[Number(specIndex)] : null, chartSvg = spec ? element.querySelector("svg") : null;
    if (spec && chartSvg) {
      const svgRect = chartSvg.getBoundingClientRect(), overlays = [], placed = new Set();
      // A template may draw its charts larger and in its own typeface.
      const drawnAt = svgRect.width / (chartSvg.viewBox?.baseVal?.width || svgRect.width) || 1, chartFont = font(getComputedStyle(chartSvg));
      for (const mark of chartSvg.querySelectorAll(".sc-over")) {
        const markRect = mark.getBoundingClientRect(), markStyle = getComputedStyle(mark), name = mark.tagName.toLowerCase();
        if (markRect.width < 0.5 && markRect.height < 0.5) continue;
        const count = overlays.length;
        if (name === "text") {
          const anchor = mark.getAttribute("text-anchor");
          overlays.push({ type:"text", ...place(markRect), textTop:markRect.top - base.top, textH:markRect.height, lineHeight:markRect.height, align:anchor === "middle" ? "center" : anchor === "end" ? "right" : "left",
            runs:[{ text:mark.textContent, bold:parseInt(markStyle.fontWeight) >= 600, italic:false, color:(color(markStyle.fill) || { hex:"2B333B" }).hex, size:(px(markStyle.fontSize) || 12) * drawnAt, font:chartFont }] });
        } else if (name === "rect" || name === "circle") {
          const fill = markStyle.fill === "none" ? null : color(markStyle.fill), stroke = markStyle.stroke === "none" ? null : color(markStyle.stroke), opacity = Number(markStyle.fillOpacity || 1);
          overlays.push({ type:"rect", ...place(markRect), fill:fill?.hex, fillAlpha:fill ? Math.min(fill.alpha, opacity) : undefined, line:stroke ? { color:stroke.hex, width:px(markStyle.strokeWidth) || 1 } : null, radius:name === "circle" ? markRect.width / 2 : 0, ellipse:name === "circle" });
        } else if (name === "line") {
          const stroke = color(markStyle.stroke);
          if (stroke) overlays.push({ type:"line", ...place(markRect), color:stroke.hex, width:px(markStyle.strokeWidth) || 1, dash:markStyle.strokeDasharray && markStyle.strokeDasharray !== "none" });
        }
        if (overlays.length > count) placed.add(mark);
      }
      // The chart's picture, for apps that cannot draw native charts, leaves out the marks placed on top, so none shows twice.
      const fallback = await svgPicture(chartSvg, svgRect.width, svgRect.height, placed);
      const category = chartSvg.querySelector("text.cat");
      items.push({ type:"chart", ...place(svgRect), spec:JSON.parse(JSON.stringify(spec)), fallback, plain:true, overlays, catBold:category ? parseInt(getComputedStyle(category).fontWeight) >= 600 : false });
      return;
    }
    if (tag === "svg") { const data = await svgPicture(element, rect.width, rect.height); if (data) items.push({ type:"image", ...box, data }); return; }
    if (tag === "img" || tag === "canvas") {
      let data = null;
      try { data = tag === "canvas" ? element.toDataURL("image/png") : await raster(element.currentSrc || element.src, rect.width, rect.height, 2, "auto", cs); } catch { data = null; }
      if (data) items.push({ type:"image", ...box, data });
      return;
    }
    if (element !== root) {
      const fill = color(cs.backgroundColor), widths = ["Top", "Right", "Bottom", "Left"].map(side => px(cs[`border${side}Width`])), colors = ["Top", "Right", "Bottom", "Left"].map(side => color(cs[`border${side}Color`]));
      const uniform = widths.every(width => width === widths[0]) && colors.every(value => value?.hex === colors[0]?.hex), radius = /%$/.test(cs.borderTopLeftRadius) ? parseFloat(cs.borderTopLeftRadius) / 100 * Math.min(rect.width, rect.height) : px(cs.borderTopLeftRadius);
      if (cs.backgroundImage && cs.backgroundImage !== "none") { const data = await backgroundPicture(element, rect); if (data) items.push({ type:"image", ...box, data }); }
      else if (fill || (uniform && widths[0] > 0 && colors[0])) items.push({ type:"rect", ...box, fill:fill?.hex, fillAlpha:fill?.alpha, line:uniform && widths[0] > 0 && colors[0] ? { color:colors[0].hex, width:widths[0] } : null, radius:Math.min(radius, rect.height / 2, rect.width / 2), ellipse:radius >= Math.min(rect.width, rect.height) / 2 - 0.5 && Math.abs(rect.width - rect.height) < 2 });
      if (!uniform) [[0, box.x, box.y, box.w, 0], [1, box.x + box.w, box.y, 0, box.h], [2, box.x, box.y + box.h, box.w, 0], [3, box.x, box.y, 0, box.h]].forEach(([side, x, y, w, h]) => { if (widths[side] > 0 && colors[side]) items.push({ type:"line", x, y, w, h, color:colors[side].hex, width:widths[side] }); });
    }
    if (textOnly(element)) {
      const runs = runsOf(element);
      if (runs.some(run => run.text?.trim())) { items.push(textItem(element, cs, rect, runs)); return; }
    }
    for (const child of element.childNodes) {
      if (child.nodeType === 1) await visit(child);
      else if (child.nodeType === 3 && child.textContent.trim()) {
        // Words sitting directly beside other boxes, such as a legend swatch and its label.
        const range = document.createRange(); range.selectNodeContents(child);
        const textRect = range.getBoundingClientRect();
        if (textRect.width < 1) continue;
        const lineHeight = px(cs.lineHeight) || px(cs.fontSize) * 1.2;
        items.push({ type:"text", ...place(textRect), textTop:textRect.top - base.top, textH:textRect.height, align:"left", lineHeight:Math.max(px(cs.fontSize), textRect.height / Math.max(1, Math.round(textRect.height / lineHeight))), letterSpacing:px(cs.letterSpacing),
          runs:[{ text:cased(child.textContent.replace(/\s+/g, " ").trim(), cs), bold:parseInt(cs.fontWeight) >= 600, italic:cs.fontStyle === "italic", color:(color(cs.color) || { hex:"000000" }).hex, size:px(cs.fontSize), font:font(cs) }] });
      }
    }
  };
  const rootStyle = getComputedStyle(root);
  if (rootStyle.backgroundImage && rootStyle.backgroundImage !== "none") {
    const figure = await placedGround(root, base, { x:0, y:0 }), data = figure ? null : await backgroundPicture(root, base);
    if (figure) items.push(figure); else if (data) items.push({ type:"image", x:0, y:0, w:base.width, h:base.height, data });
  }
  await visit(root);
  const background = color(rootStyle.backgroundColor) || color(getComputedStyle(document.body).backgroundColor);
  return { version:1, width:base.width, height:base.height, background:background?.hex || "FFFFFF", items:items.slice(0, 4000) };
}
