"use strict";
// What the pages load: every built file and what it is made of, in the order the files run. tooling/build/web.cjs builds it into public/build/.
// To add a file to a page, write its name where it should run. A file that has become large is a folder of parts (LARGE).

// A large file, cut into parts: apps/web/lines/line.js is apps/web/lines/line/workflow-bar.js, then head.js, and so on. The parts of one
// file share its names, so a part may use what another part declares.
const LARGE = {
  "apps/web/lines/line.js":`workflow-bar head asks questions reviews nodes panel panel-workflow panel-body sent-words activity scroll-restore page review-actions answers queue menus
    reviewed quick-start layout result-pane task-words next-words tasks outputs old-works result-words recall result relay findings workflow-steps runs brief feed feed-actions`,
  "apps/web/lines/pages.js":`rail rail-cards rail-paint kept-page project-bar home examples vault lightbox memory docs archive switch-project`,
  "apps/web/lines/make.js":`kinds names-zh helper-names-zh templates box ui-gallery template-editor slide-gallery showcase paste helpers-page helpers-actions`,
  "apps/web/lines/settings.js":`controls agents providers canvas-ai window sections shortcuts workflows plugins paint`,
  "apps/web/lines/composer.js":`box line-box saving send drawings drawing-saves`,
  "apps/web/lines/skills.js":`state box page workflow-files workflow-editor workflow-page workflow-actions helper-lines helpers`,
  "apps/web/lines/quick-line.js":`start folders page navigation add-panel flyouts submit`,
  "apps/web/lines/orchestrator.js":`page drafts start settings record load`,
  "apps/web/lines/state.js":`state load telemetry projects files canvas-page visits`,
  "apps/web/lines/files.js":`shelf load previews cards more page actions`,
  "apps/web/lines/desk.js":`needs recent home statistics tokens autopilot`,
  "apps/web/lines/main.js":`events address render telemetry start`,
  "apps/web/canvas/app/canvas-runtime.js":`text-boxes images hand-toolbar image-edit widgets widget-mount widget-pictures widget-messages widget-edit widget-drafts
    animations animation-view view paint paint-objects refine widget-download object-buttons object-toolbar interaction new-ink
    text-editor touch`,
  "apps/web/canvas/app/core.js":`start words saved-choices state hints models connections connection-editor settings toolbar plugins looks`,
  "apps/web/canvas/app/persistence.js":`store place community pictures bundle save load delete new-canvas rename projects library library-window strokes undo selection`,
  "apps/web/canvas/app/ai-runtime.js":`ask pictures answer drafts draft-paint draft-actions draft-start plots animations`,
  "apps/web/canvas/app/smart-suggestions.js":`setup info watch picture marks run bar placement actions shapes`,
  "apps/web/canvas/app/ui-bootstrap.js":`touch view-mode pointer tools paste colors plugins actions`,
  "apps/web/canvas/app/note-cards.js":`insert capture chooser library-store library-open library-list library-note review`,
  "apps/web/canvas/app/project-lines-bridge.js":`cache open save leave view reload origin panel rail switch`,
  "apps/web/canvas/app/canvas-agent-runtime.js":`state session events connect read create edit tools`,
  "apps/web/canvas/app/canvas-documents.js":`place drafts show files open background run list`,
  "apps/web/canvas/styles/style.css":`base library library-cards dialogs theme ai settings view-mode controls windows library-manager library-grid objects toolbar
    colors presentation suggestions`,
  "apps/web/canvas/styles/studio-shell.css":`frame windows account chrome projects flat`,
  "apps/web/lines/line.css":`nodes words reviews workbench conversation feed relay panel result-pane`,
  "apps/web/lines/lines.css":`frame tables real-page new-project`,
};
const partsOf = file => LARGE[file] ? LARGE[file].trim().split(/\s+/).map(name => file.replace(/\.\w+$/, end => `/${name}${end}`)) : [file];

const inFolder = (folder, names, end) => names.trim().split(/\s+/).flatMap(name => partsOf(`${folder}/${name}${end}`));
const kit = names => inFolder("apps/web/canvas/kit", names, ".js");
const app = names => inFolder("apps/web/canvas/app", names, ".js");
const shared = names => inFolder("packages/shared", names, ".js");
const lines = names => inFolder("apps/web/lines", names, ".js");
const canvasStyles = names => inFolder("apps/web/canvas/styles", names, ".css");
const linesStyles = names => inFolder("apps/web/lines", names, ".css");

// ONE PLACE FOR THE PERSONAL AGENT IN THE BUILD. It is paused while modules/projects/legacy-flags.js has personalAgent:false: its page
// code and styles stay in apps/web/lines but nothing of them is built (every caller already checks that they exist).
const PERSONAL_AGENT = new Set(["apps/web/lines/personal.css", "apps/web/lines/personal.js"]);

// Files whose own text is used while the page runs: Widgets are made from it, and saved ones are recognised by it. Never minified.
const VERBATIM = new Set(["packages/shared/living-ink-model.js", "packages/shared/smart-suggest.js"]);

// What is built, in the order the files run.
//   joined: one script or style; its files see each other's names, and its first file says whether it is strict.
//           closure: from its first file to its second, the files run in one closure and add no name to the page.
//   apart:  every file in a closure of its own, with its own "use strict"; one that fails does not stop the next.
const OUTPUTS = {
  // The Canvas. first runs before anything is painted, app.js is the editor, more is what joins it afterwards.
  "canvas-first.js":{ kind:"joined", files:[...shared("page-scale"), ...kit("mathjax-config project-lines-cover")] },
  "canvas.css":{ kind:"style", files:[
    ...canvasStyles("style canvas-agent-activity cloud-connect cloud-mcp remote-canvas viewer playground example-canvases"),
    ...linesStyles("project-lines-entry"), ...canvasStyles("studio-shell"),
  ] },
  "canvas-kit.js":{ kind:"apart", files:[
    ...kit("remote-canvas mcp-cloud-transport"), "apps/web/canvas/locales/zh.js", ...shared("draw fill selection"), ...kit("tour"),
    ...shared("mixed-text animation scene-spec plugins"), ...kit("summon"), ...shared("living-ink-model"),
    ...kit("living-ink example-ink example-scenarios"), ...shared("live-ops smart-suggest pen-intel note-card"),
  ] },
  "app.js":{ kind:"joined", closure:[app("core")[0], app("ui-bootstrap").at(-1)], start:"canvas-file-patch", files:[
    "packages/providers/api-presets.js", ...shared("finish-drawing sketch-puppet illustration-style"),
    ...app(`client-activity pdf-document core canvas-runtime visual-explainer persistence canvas-fill library-pagination ai-runtime
      canvas-agent-runtime mcp-primitives mcp-troubleshoot mcp-runtime document-identity canvas-merge canvas-documents project-lines-bridge
      companion-canvases folder-project companion-project-bridge live-canvas studio-navigator keyboard-shortcuts canvas-navigation playground
      desktop-menu assist-agent smart-suggestions widget-assist pen-intelligence canvas-index note-cards example-canvases living-ink diagram-edit`),
    ...shared("slides-pptx"), ...app("slides-export ui-bootstrap"),
  ] },
  "canvas-more.js":{ kind:"apart", files:[
    ...kit("canvas-agent-activity cloud-mcp cloud-connect mcp-settings"), ...lines("start"), ...kit("viewer-fetch viewer studio-shell"),
  ] },

  // The Projects pages. dark.css, rail.css and opening.css come last: they change what the others draw.
  "lines.css":{ kind:"style", files:linesStyles(`project-lines-entry lines desk code-map line study schedules challengers bots skills strip-chip
    personal browser-pane project-order deck live merge topics-page find canvases files cloud meetcue make embed hosted stats orchestrator prices
    update quick-line quotas dark rail opening`) },
  "lines-first.js":{ kind:"joined", files:[...shared("page-scale"), ...lines("theme scrollbars opening")] },
  "lines.js":{ kind:"joined", files:[
    ...lines("start i18n core embed hosted canvas-shell visuals"), ...shared("line-status"),
    ...lines(`state project-order markdown pdf sheet panorama composer pages code-map-board code-map code-map-impact code-map-markup ppt deck make desk
      live line study schedules challengers skills workflow-market personal browser-pane/address browser-pane merge topics-page find setup settings desktop-update share
      cloud quotas canvases files files-view`),
    ...shared("work-pricing work-times"), ...lines("stats orchestrator prices"), "packages/diagrams/meeting-map/meetcue-map.js",
    ...lines("meetcue quick-line navigation history bots main desktop-menu"),
  ] },

  // Signing in from another device and choosing which may, the frame a Widget runs in, and the desktop app's own update card.
  "access.css":{ kind:"style", files:["apps/web/access/access.css"] },
  "access.js":{ kind:"joined", files:["apps/web/access/access.js"] },
  "devices.css":{ kind:"style", files:["apps/web/access/access.css", "apps/web/access/devices.css"] },
  "devices.js":{ kind:"joined", files:["apps/web/access/devices.js"] },
  "widget-host.js":{ kind:"joined", closure:["apps/web/widget-host/widget-host/slide-items.js", "apps/web/widget-host/widget-host.js"],
    files:["apps/web/widget-host/widget-host/slide-items.js", "apps/web/widget-host/widget-host.js"] },
  "desktop-update.css":{ kind:"style", files:canvasStyles("desktop-update") },
};

// The same list with every large file named once, as it was before it was cut.
const wholeOf = new Map(Object.keys(LARGE).flatMap(file => partsOf(file).map(part => [part, file])));
const wholeFiles = name => [...new Set(OUTPUTS[name].files.map(file => wholeOf.get(file) || file))];

module.exports = { LARGE, OUTPUTS, PERSONAL_AGENT, VERBATIM, partsOf, wholeFiles };
