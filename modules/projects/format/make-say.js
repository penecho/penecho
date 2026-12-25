"use strict";
// What an agent is told about what to make.
const fs = require("node:fs");
const path = require("node:path");
const UI_TEMPLATES = require("../../design/ui-templates.js");
const SLIDE_TEMPLATES = require("../../design/slide-templates-catalog.js");
const TemplateMatch = require("../../design/template-match.js");
const { DOC_SHAPES, cleanMake, uiSubsFor } = require("./make.js");

const PAGE_DESIGN_ROUTING = "For page-only UI designs, mockups and prototypes, work directly in the requested app or page; for standalone UI designs or prototypes (not standalone images or illustrations), save self-contained .html pages marked with <html data-penecho-prototype> in the Task's files folder and link them in your result. Put the result on Canvas only if the person asks for a Canvas deliverable or edit.";
// The one instruction a choice turns into, with a separate staging folder for an attached Canvas.
function makeSay(make, dir, slideRules, noteContract = "", prototypeRules = "", uiRules = "", { canvasDir = dir, docsDir = path.join(path.dirname(path.dirname(dir)), "docs"), askText = "", suggestTemplates = true, semanticEncoder = null, scope = "", uiTemplates = null, slideTemplates = null } = {}) {
  const m = cleanMake(make, { uiTemplates, slideTemplates }); if (!m) return "";
  if (m.kind === "doc") return `They chose a project doc, written ${DOC_SHAPES[m.sub] || DOC_SHAPES.auto}. Save it as one Markdown file in ${docsDir}, named for its subject (<name>.md), with a # title, short sections, and tables or code blocks where they help. If a doc on this subject is already there, update it instead of adding another. Base it on what you can check in the project, keep it accurate because agents read it later, and link it in your result.`;
  const where = `in ${canvasDir}`, only = "That is what they chose to get back, so make that and no other kind of picture.";
  const protoRules = prototypeRules || (typeof slideRules === "string" && /ppt-slides\.md$/.test(slideRules) ? slideRules.replace(/ppt-slides\.md$/, "design-prototype.md") : "");
  const canvasPrototype = `If they explicitly ask to design or revise on Canvas, ${protoRules ? `read ${protoRules} and ` : ""}follow the Canvas workflow for a marked .explorer.html prototype.`;
  if (m.kind === "diagram") return m.sub === "auto"
    ? `They chose a diagram. Write one name.diagram.json ${where}, of whichever type fits best (architecture, workflow or sequence), as the picture formats say. ${only}`
    : `They chose a ${m.sub} diagram. Write one name.diagram.json ${where} with "type":"${m.sub}", as the picture formats say. ${only}`;
  if (m.kind === "explorer") {
    if (m.sub === "prototype") {
      return `They chose a clickable prototype. By default, write one self-contained name.html in ${dir}, marked with <html data-penecho-prototype>, with no network requests. Link the page in your result so they can try it. ${canvasPrototype} Say when it is ready and stop, because the person looks at it first.`;
    }
    const veLayout = "Design it as a PenEcho Visual Explorer modular analytical infographic (title + key facts, Level 1 global overview, Level 2 detailed A/B/C mechanism panels, and Level 3 summary table/micro details on a crisp light surface with semantic colors, not a generic web dashboard).";
    if (m.sub === "process") return `They chose a Process & flow Visual Explorer. Write one name.explorer.html ${where}, self-contained with no network requests. ${veLayout} Trace the stages, handoffs, rules, and timing step by step with light interactive inspection. ${only}`;
    if (m.sub === "try") return `They chose an Interactive model Visual Explorer. Write one name.explorer.html ${where}, self-contained with no network requests. ${veLayout} Include compact live controls (sliders, toggles, inputs) inside the analytical panels so they can test parameters and see outcomes react. ${only}`;
    return `They chose a System breakdown Visual Explorer. Write one name.explorer.html ${where}, self-contained with no network requests. ${veLayout} Break down the architecture, key mechanisms, formulas/dimensions, and trade-offs at a glance with light interactive inspection. ${only}`;
  }
  if (m.kind === "ui") {
    const uiGuide = uiRules || (typeof slideRules === "string" && /ppt-slides\.md$/.test(slideRules) ? slideRules.replace(/ppt-slides\.md$/, "ui-templates.md") : "");
    const readGuide = uiGuide ? `Read ${uiGuide} first` : "Follow the UI design template";
    const outputRule = `If they asked to edit project code, apply this design directly in their app. For standalone design, write self-contained name.html pages in ${dir}, marked with <html data-penecho-prototype>, with no network requests. Link each page in your result. ${canvasPrototype}`;
    if (m.sub === "auto") {
      const tplHint = suggestTemplates !== false && scope !== "light" && askText
        ? TemplateMatch.templateHintSentence("ui", askText, { explicitSub:m.sub, semanticEncoder, uiTemplates })
        : "";
      return `They chose a UI design, with the visual template left to you. ${readGuide}, pick the closest template for their requirement, inspect its reference HTML file, and say which template you chose.${tplHint} Apply its exact visual language (palette, typography, surfaces, spacing, borders, and interaction feel) using real content for their request (no placeholder or meta labels). ${outputRule}`;
    }
    const tpl = uiTemplates ? uiTemplates.get(m.sub) : UI_TEMPLATES.templateById(m.sub);
    const tplFile = tpl ? (uiTemplates ? uiTemplates.templateFile(tpl.id) : UI_TEMPLATES.templateFile(tpl.id)) : "";
    const inspectRef = tplFile && fs.existsSync(tplFile) ? ` and inspect the reference template HTML at ${tplFile}` : "";
    const label = tpl?.label || uiSubsFor(uiTemplates)[m.sub] || m.sub;
    const pal = uiTemplates
      ? ((m.color && uiTemplates.paletteById(m.sub, m.color)) || uiTemplates.defaultPalette(m.sub))
      : ((m.color && UI_TEMPLATES.paletteById(m.sub, m.color)) || UI_TEMPLATES.defaultPalette(m.sub));
    const colorNote = pal ? ` Use the "${pal.label}" color palette (data-palette="${pal.id}"; bg ${pal.swatches[0]}, surface ${pal.swatches[1]}, ink ${pal.swatches[2]}, accent ${pal.swatches[3]}).` : "";
    return `They chose the "${label}" UI design template (id: "${m.sub}").${colorNote} ${readGuide}${inspectRef} so you match its exact visual language (palette, typography, surfaces, spacing, borders, and interaction feel). Replace all demo content with real content for their requirement — let the UI itself speak without meta labels, third-party brands, or duplicate filler. ${outputRule}`;
  }
  if (m.kind === "slides") {
    const slideDir = typeof slideRules === "string" && /ppt-slides\.md$/.test(slideRules) ? slideRules.replace(/\/?ppt-slides\.md$/, "") : "";
    const slideGuide = slideDir ? `${slideDir}/${SLIDE_TEMPLATES.RULES_NAME}` : "";
    if (m.sub === "auto") {
      const catalogNote = slideGuide ? ` Also check ${slideGuide} to pick from the slide templates (built-in templates have compact cards in ${slideDir}/${SLIDE_TEMPLATES.CARDS_DIR_NAME}/<id>.md, and custom templates list their Reference HTML paths).` : "";
      const tplHint = suggestTemplates !== false && scope !== "light" && askText
        ? TemplateMatch.templateHintSentence("slides", askText, { slideDir, explicitSub:m.sub, semanticEncoder, slideTemplates })
        : "";
      return `They chose slides, with the template left to you: pick the closest and say which. Read ${slideRules} first, then write name.slide-01.html, name.slide-02.html, … ${where}.${catalogNote}${tplHint} Use only their data. ${only}`;
    }
    const tpl = slideTemplates ? slideTemplates.get(m.sub) : SLIDE_TEMPLATES.templateById(m.sub);
    const pal = slideTemplates
      ? ((m.color && slideTemplates.paletteById(m.sub, m.color)) || slideTemplates.defaultPalette(m.sub))
      : ((m.color && SLIDE_TEMPLATES.paletteById(m.sub, m.color)) || SLIDE_TEMPLATES.defaultPalette(m.sub));
    if (tpl?.custom) {
      const tplFile = slideTemplates ? slideTemplates.templateFile(tpl.id) : "";
      const inspectRef = tplFile && fs.existsSync(tplFile) ? ` Inspect its reference slide template HTML at ${tplFile}` : "";
      const guideNote = slideGuide ? ` (also listed in ${slideGuide})` : "";
      const colorNote = pal
        ? ` Use the "${pal.label}" color palette (data-palette="${pal.id}"; bg ${pal.swatches[0]}, surface ${pal.swatches[1]}, ink ${pal.swatches[2]}, accent ${pal.swatches[3]}).`
        : "";
      return `They chose slides in the custom "${tpl.label}" template (id: "${m.sub}"). Read ${slideRules} first, then write name.slide-01.html, name.slide-02.html, … ${where}.${colorNote}${inspectRef}${guideNote} so you match its exact 16:9 visual language, typography, palette, and layout rhythm. Use only their data and replace all sample text with their real content (no third-party brands). ${only}`;
    }
    const cardPath = tpl && slideDir ? `${slideDir}/${SLIDE_TEMPLATES.CARDS_DIR_NAME}/${tpl.id}.md` : "";
    const colorNote = pal
      ? ` Use data-penecho-template="${m.sub}" data-penecho-palette="${pal.id}" ("${pal.label}": bg ${pal.swatches[0]}, surface ${pal.swatches[1]}, ink ${pal.swatches[2]}, accent ${pal.swatches[3]}) — PenEcho auto-injects the Master CSS and palette tokens.`
      : ` Use data-penecho-template="${m.sub}" — PenEcho auto-injects its Master CSS.`;
    const refNote = cardPath
      ? ` Read its compact design card at ${cardPath} for the 5-page semantic HTML skeletons (do not read the large gallery HTML).`
      : (slideGuide ? ` Also check ${slideGuide} for style tokens.` : "");
    return `They chose slides in the ${m.sub} template. Read ${slideRules} first, then write name.slide-01.html, name.slide-02.html, … ${where}.${colorNote}${refNote} Use only their data and replace all sample text with their real content (no third-party brands). ${only}`;
  }
  const style = m.sub === "work" ? "a work note: one note object with \"style\":\"note\"" : m.sub === "flashcards" ? "flashcards: {\"cards\":[…]} with one note object per card, each with \"style\":\"card\" and a qa block (question and answer)" : "a knowledge card: one note object with \"style\":\"card\"";
  return `They chose ${style}. Write it as one name.note.json ${where}. ${noteContract ? `${noteContract} ` : ""}${only}`;
}

module.exports = { PAGE_DESIGN_ROUTING, makeSay };
