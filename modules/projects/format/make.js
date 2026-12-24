"use strict";
// What an Ask wants made: a page, slides, a diagram, a document.
const UI_TEMPLATES = require("../../design/ui-templates.js");
const SLIDE_TEMPLATES = require("../../design/slide-templates-catalog.js");

// What the person chose to get back, picked in the box, never written as prompt text (PE-404). One line under the words:
//   > Make · Slides · Investor update
const MAKE_KINDS = {
  diagram:{ label:"Diagram", subs:{ auto:"AI picks", architecture:"Architecture", workflow:"Workflow", sequence:"Sequence" } },
  explorer:{ label:"Explorer", subs:{ explain:"System breakdown", process:"Process & flow", try:"Interactive model", prototype:"Prototype" } },
  slides:{ label:"Slides", subs:SLIDE_TEMPLATES.SLIDE_TEMPLATE_SUBS },
  card:{ label:"Note card", subs:{ knowledge:"Knowledge card", flashcards:"Flashcards", work:"Work note" } },
  ui:{ label:"UI Design", subs:UI_TEMPLATES.UI_TEMPLATE_SUBS },
  // A Markdown doc in the docs folder's docs/, which agents read later as project knowledge (project-docs.js, PE-1619).
  doc:{ label:"Project doc", subs:{ auto:"AI picks", runbook:"Runbook", guide:"Guide", architecture:"Architecture", notes:"Notes" } },
};
const DOC_SHAPES = {
  auto:"in whichever shape fits best (a runbook, a guide, an architecture doc or notes)",
  runbook:"as a runbook: what it is for, what is needed first, numbered steps with the exact commands, how to check it worked, and how to undo it",
  guide:"as a guide: what it is for, how it works, the rules to follow, and examples",
  architecture:"as an architecture doc: the parts, how they connect, how data flows, and the key decisions with their reasons",
  notes:"as notes: short headed sections of facts and decisions",
};
const MAKE_ID_COMMENT = /\s*<!--\s*id:([a-z0-9-]+)\s*-->\s*$/;
const MAKE = /^>\s*Make · ([^·\n]+?)(?: · ([^·\n]+?))?(?: · ([^·\n]+?))?\s*$/;
const isMakeLine = line => MAKE.test(String(line || "").replace(MAKE_ID_COMMENT, ""));
function paletteForMake(kind, sub, color, { uiTemplates = null, slideTemplates = null } = {}) {
  if (!color || sub === "auto") return null;
  if (kind === "ui") return uiTemplates ? uiTemplates.paletteById(sub, color) : UI_TEMPLATES.paletteById(sub, color);
  if (kind === "slides") return slideTemplates ? slideTemplates.paletteById(sub, color) : SLIDE_TEMPLATES.paletteById(sub, color);
  return null;
}
function uiSubsFor(uiTemplates = null) {
  return uiTemplates && typeof uiTemplates.subsMap === "function" ? uiTemplates.subsMap() : MAKE_KINDS.ui.subs;
}
function slideSubsFor(slideTemplates = null) {
  return slideTemplates && typeof slideTemplates.subsMap === "function" ? slideTemplates.subsMap() : MAKE_KINDS.slides.subs;
}
function subsForMake(kind, { uiTemplates = null, slideTemplates = null } = {}) {
  if (kind === "ui") return uiSubsFor(uiTemplates);
  if (kind === "slides") return slideSubsFor(slideTemplates);
  return MAKE_KINDS[kind]?.subs || {};
}
function cleanMake(make, { uiTemplates = null, slideTemplates = null } = {}) {
  const kind = MAKE_KINDS[make?.kind] ? make.kind : "";
  if (!kind) return null;
  const subs = subsForMake(kind, { uiTemplates, slideTemplates });
  let sub = Object.hasOwn(subs, make.sub) ? make.sub : "";
  if (!sub && !make?.pinnedId && kind === "ui" && uiTemplates && make?.subLabel) {
    const byLbl = uiTemplates.byLabel(make.subLabel);
    if (byLbl) sub = byLbl.id;
  }
  if (!sub && !make?.pinnedId && kind === "slides" && slideTemplates && make?.subLabel) {
    const byLbl = slideTemplates.byLabel(make.subLabel);
    if (byLbl) sub = byLbl.id;
  }
  if (!sub) sub = Object.keys(subs)[0];
  const pal = paletteForMake(kind, sub, make?.color, { uiTemplates, slideTemplates }) || paletteForMake(kind, sub, make?.colorLabel, { uiTemplates, slideTemplates });
  if (pal) return { kind, sub, color:pal.id };
  return { kind, sub };
}
function makeLine(make, { uiTemplates = null, slideTemplates = null } = {}) {
  const m = cleanMake(make, { uiTemplates, slideTemplates });
  if (!m) return "";
  const subs = subsForMake(m.kind, { uiTemplates, slideTemplates });
  const pal = paletteForMake(m.kind, m.sub, m.color, { uiTemplates, slideTemplates });
  const isCustom = (m.kind === "ui" || m.kind === "slides") && m.sub !== "auto" && !Object.hasOwn(MAKE_KINDS[m.kind].subs, m.sub);
  return `> Make · ${MAKE_KINDS[m.kind].label} · ${subs[m.sub]}${pal ? ` · ${pal.label}` : ""}${isCustom ? ` <!-- id:${m.sub} -->` : ""}`;
}
const EXPLORER_LEGACY_SUBS = { explain:"explain", "let me try":"try" };
function makeOfBody(body, { uiTemplates = null, slideTemplates = null } = {}) {
  const rawLine = String(body || "").split("\n").find(line => isMakeLine(line));
  if (!rawLine) return null;
  const explicitId = (rawLine.match(MAKE_ID_COMMENT)?.[1] || "").trim().toLowerCase();
  const m = rawLine.replace(MAKE_ID_COMMENT, "").match(MAKE);
  if (!m) return null;
  const kind = Object.keys(MAKE_KINDS).find(k => MAKE_KINDS[k].label.toLowerCase() === m[1].trim().toLowerCase()); if (!kind) return null;
  const subs = subsForMake(kind, { uiTemplates, slideTemplates });
  const rawLabel = String(m[2] || "").trim(), rawSub = rawLabel.toLowerCase();
  let sub = "";
  let subLabel = "";
  if (explicitId && (kind === "ui" || kind === "slides")) {
    if (Object.hasOwn(subs, explicitId)) {
      sub = explicitId;
      subLabel = subs[explicitId];
    } else if (explicitId !== "auto") {
      sub = explicitId;
      subLabel = rawLabel || explicitId;
    }
  }
  if (!sub) {
    sub = Object.keys(subs).find(k => subs[k].toLowerCase() === rawSub) || (kind === "explorer" && EXPLORER_LEGACY_SUBS[rawSub]) || "";
    subLabel = sub ? subs[sub] : "";
  }
  if (!sub && (kind === "ui" || kind === "slides") && rawLabel && rawSub !== "auto" && rawSub !== "ai picks") {
    const slugFn = kind === "slides" ? SLIDE_TEMPLATES.slugifyId : UI_TEMPLATES.slugifyId;
    const slug = slugFn ? slugFn(rawLabel) : rawSub.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    sub = slug || "custom";
    subLabel = rawLabel;
  }
  if (!sub) {
    sub = Object.keys(subs)[0];
    subLabel = subs[sub];
  }
  const pal = paletteForMake(kind, sub, m[3], { uiTemplates, slideTemplates });
  const rawColor = String(m[3] || "").trim();
  const isCustomSub = (kind === "ui" || kind === "slides") && sub !== "auto" && !Object.hasOwn(MAKE_KINDS[kind].subs, sub);
  const slugFn = kind === "slides" ? SLIDE_TEMPLATES.slugifyId : UI_TEMPLATES.slugifyId;
  const extraColor = pal
    ? { color:pal.id, colorLabel:pal.label }
    : (isCustomSub && rawColor
        ? { color:(slugFn ? slugFn(rawColor) : "") || rawColor.toLowerCase(), colorLabel:rawColor }
        : {});
  const pinned = Boolean(explicitId && (kind === "ui" || kind === "slides") && explicitId !== "auto");
  return { kind, sub, label:MAKE_KINDS[kind].label, subLabel, ...(pinned ? { pinnedId:true } : {}), ...extraColor };
}

module.exports = { MAKE_KINDS, DOC_SHAPES, MAKE, isMakeLine, uiSubsFor, cleanMake, makeLine, makeOfBody };
