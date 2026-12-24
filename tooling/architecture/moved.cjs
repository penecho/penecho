"use strict";
// Where every file of the old layout (up to 1.5.2) went. to(old) gives its new path, or the same path when it stayed.
// move.cjs uses this to convert a branch that was started before the move; docs/architecture/moved-files.json is the full list.
const LINES = "src/server/project-lines/", SERVER = "src/server/", PAGES = "public/lines/";

const places = {
  [LINES]:{
    // About this computer and the words people write. No knowledge of PenEcho's business.
    "packages/platform":"sqlite git line-split picture-size file-thumb open-folder pick-folder notify windows-processes event-bus",
    "packages/language":"helper-lexicon helper-text semantic-encoder text-search job-kind job-scope",
    // Files on disk are the truth: folders, Lines, Works, Asks, memory.
    "modules/projects":"format store layout shelf-index shelf-view line-reads project-docs project-files project-index find folder-watch branches work-outputs deleted-preview upgrade library canvas-file canvas-move memory memory-home knowledge topics-guide examples ask-guard stop-why legacy-flags import-repair import-state agent-help computer-asks task-sync-projection light-state always-yours",
    "modules/agents":"agents agent-check agent-keeper agent-memory agent-model agent-presets agent-process agent-quotas agent-self-update agent-sessions agent-updates acp-server antigravity-sessions claude-results codex-history codex-server conversations dsh-models kept-child kimi-sessions opencode-db penecho-runner permission-escalation pi-checkpoint run-watch runtime-owner windows-workbuddy workbuddy-sessions activity ask orch-call router",
    "modules/skills":"skills challengers helper-db playbooks ask-intent",
    "modules/ratings":"experience-signal next-ask-label agent-index model-rule",
    "modules/workflows":"workflow-context workflow-contract workflow-market workflow-run workflow-talk workflow-verdict workflows autopilot",
    "modules/orchestration":"orchestrator orch-review task-context",
    "modules/browser":"browser-auth-handoff browser-ax browser-call browser-capture browser-drafting browser-engine browser-proxy browser-workspace page-picture prototype-check",
    "modules/cloud":"cloud-share cloud-sync cloud-view computer sync-scope summary",
    "modules/meetcue":"meetcue meetcue-examples",
    "modules/insights":"home-metrics-db home-statistics dashboard stats-view token-backfill token-evidence",
    "modules/schedules":"schedules repeat",
    "modules/study":"study-practice",
    "modules/design":"template-match",
    "modules/personal":"personal",
    "modules/lines":"service http line-grouping",
  },
  [SERVER]:{
    "apps/server":"main static-response",
    "packages/platform":"desktop-link instance-control temp-cache qr-svg http1-fetch public-fetch activity-timeout",
    "modules/access":"local-access network-access",
    "modules/usage":"usage-stats local-request-usage",
    "modules/models":"api-config api-stream connection-store model-content model-evaluation",
    "modules/canvas":"folder-projects note-library widget-patch draw canvas-command-prompt typeset community-metadata scene-contract jevision jevision-request-trace suggestion-transport cloud-live-bridge",
    "modules/design":"ui-templates prototype-rules slides slide-templates-catalog",
    "modules/documents":"pptx-extract",
    "modules/browser":"browser",
    "modules/cloud":"cloud-connector",
  },
  // Browser code. What the server also runs is shared; the rest belongs to one page and is built into public/.
  [PAGES]:{ "packages/shared":"line-status work-pricing bots-core assistant-core" },
  "public/":{
    "packages/shared":"draw fill selection mixed-text animation plugins scene-spec note-card smart-suggest pen-intel live-ops living-ink-model page-scale",
    "apps/web/canvas/kit":"tour summon living-ink example-ink example-scenarios canvas-agent-activity cloud-mcp cloud-connect mcp-settings mcp-cloud-transport remote-canvas studio-shell viewer viewer-fetch project-lines-cover",
    "apps/web/access":"access",
    "apps/web/widget-host":"widget-host scene-runtime",
  },
  "scripts/":{
    "tooling/build":"build-architecture build-canvas-file-patch build-harness-backports build-ink-lab build-meetcue-map build-playground build-project-line-examples build-readme-diagram-previews build-semantic-pack build-sequence build-visual-explainer-vendor build-workflow generate-icons make-brand-master prepare-brand-logo shrink-pictures stamp-diagram-assets vendor-mathjax manim-web-third-party-notices",
    "tooling/release":"build-cli-windows build-desktop-windows collect-artifacts create-desktop-build-snapshot package-cli-zip package-penecho-cloud prepare-penecho-marketplaces run-windows-installer-sandbox snapshot-desktop verify-desktop-package verify-desktop-windows verify-windows-installer verify-windows-cli-bundle verify-windows-agent-launch verify-workbuddy-windows",
    "tooling/bench":"bench-cli-perf benchmark-agent-reasoning benchmark-finish-drawing benchmark-lines-plots benchmark-option-b benchmark-pen-delete benchmark-shared-imports benchmark-suggestion-keepalive measure-bot-first-word measure-stroke-latency audit-canvas-agent-performance",
    "tooling/dev":"dev-sandbox run-changed-tests verify-changed ink-lab-preview project-layout repair-duplicate-imports",
  },
};
const styles = {
  "public/":{
    "apps/web/canvas/styles":"style canvas-agent-activity cloud-connect cloud-mcp remote-canvas viewer playground example-canvases studio-shell desktop-update",
    "apps/web/lines":"project-lines-entry",
    "apps/web/access":"access",
  },
};
const folders = [
  [LINES + "bots/", "modules/bots/"], [LINES + "code-map/", "modules/code-map/"], [LINES + "sync/", "modules/cloud/sync/"], [LINES + "examples/", "modules/projects/examples/"], [LINES + "workflows/", "modules/workflows/library/"],
  [SERVER + "canvas-agent/vendor/", "packages/agent-core/vendor/"], [SERVER + "canvas-agent/", "modules/canvas-agent/"], [SERVER + "mcp/", "modules/mcp/"], [SERVER + "agent-core/", "packages/agent-core/"],
  ["src/providers/", "packages/providers/"], ["src/shared/", "packages/shared/"], ["src/diagrams/", "packages/diagrams/editor/"], ["src/architecture/", "packages/diagrams/architecture/"],
  ["src/sequence/", "packages/diagrams/sequence/"], ["src/workflow/", "packages/diagrams/workflow/"], ["src/meetcue-map/", "packages/diagrams/meeting-map/"],
  ["src/cli/", "apps/cli/"], ["src/client/app/", "apps/web/canvas/app/"], ["src/client/", "apps/web/canvas/kit/"], ["src/playground/", "apps/web/playground/"],
  ["desktop/", "apps/desktop/"], ["tools/electron/", "apps/desktop/packaging/"], ["tools/windows-cli/", "apps/cli/windows/"], ["tools/mobile/", "apps/mobile/"],
  ["spec/", "docs/spec/"], ["testcase/", "docs/testcases/"], ["build/brand/", "assets/brand/"], ["build/icons/", "assets/icons/"],
];
// Files shared by two features that sat inside one of them.
const single = {
  [SERVER + "canvas-agent/model-timeout.mjs"]:"packages/agent-core/model-timeout.mjs",
  [SERVER + "canvas-agent/image-attachments.mjs"]:"packages/agent-core/image-attachments.mjs",
  [SERVER + "canvas-agent/managed-file-retention.mjs"]:"packages/agent-core/managed-file-retention.mjs",
  "public/locales/zh.js":"apps/web/canvas/locales/zh.js",
  "public/mathjax-config.js":"apps/web/canvas/kit/mathjax-config.js",
  "public/visual-explainer-runtime.js":"apps/web/widget-host/visual-explainer-runtime.js",
  [PAGES + "meetcue-map.js"]:"packages/diagrams/meeting-map/meetcue-map.js",
  [PAGES + "devices.js"]:"apps/web/access/devices.js", [PAGES + "devices.css"]:"apps/web/access/devices.css",
  "build/entitlements.mac.plist":"apps/desktop/packaging/entitlements.mac.plist",
  "fixtures/professional-diagrams.js":"test/fixtures/professional-diagrams.js",
  "test/fake-cloud-lines.js":"test/helpers/fake-cloud-lines.js", "test/project-line-sync-isolation.test.js":"test/lines/project-line-sync-isolation.test.js",
  // Pages and pictures keep their address.
  ...Object.fromEntries(["devices.html", "meetcue-icon.png", "penecho-lines-architecture.svg"].map(name => [PAGES + name, PAGES + name])),
};
// Built files that were committed and no longer are: npm run build makes them in public/build/.
const built = { "public/app.js":"app.js", [PAGES + "bundle.js"]:"lines.js", [PAGES + "bundle.css"]:"lines.css", [PAGES + "head-bundle.js"]:"lines-first.js" };
// Files whose work another one does now: one builder makes all page files.
const replaced = { "scripts/build-client.js":"tooling/build/web.cjs", "scripts/build-lines.cjs":"tooling/build/web.cjs", "scripts/build-canvas-command-prompt.cjs":"modules/canvas/canvas-command-prompt.js" };
// The tests sit by the part they cover. The first pattern that fits wins.
const tests = [
  ["platform", /^(kernel|event-bus|line-split|crash-guards|recurring-work|server-security|test-safety|run-changed-tests|verify-changed|dev-sandbox|bench-cli-perf-smoke)\b/],
  ["apps", /^(cli|node-version|desktop|embedded-browser|electron|mobile-package|brand-and-redirect|project-startup|local-access|network-access|usage-stats)\b/],
  ["bots", /^bots-/], ["code-map", /^code-map-/], ["study", /^study-/], ["schedules", /^schedules\b/],
  ["workflows", /^(workflow-(?!runtime)|workflows-|autopilot|past-workflow|delete-workflow|model-rule|auto-review)/],
  ["orchestration", /^(orch|lines-orchestrator|project-line-orchestrator|ask-app-tags)/],
  ["mcp", /^mcp-/], ["canvas-agent", /^canvas-agent/],
  ["diagrams", /^(diagram-|architecture-runtime|sequence-runtime|workflow-runtime)/],
  ["cloud", /^(cloud-|linked-device|sync-|task-sync|hosted-|handon-sync|project-line-cloud|project-line-sync|lines-sse|project-lines-shared-import)/],
  ["browser", /^browser-/],
  ["agents", /^(agent-|codex-|claude-|kimi-|windows-|permission-escalation|project-line-agent|project-line-antigravity|project-line-penecho|run-recall|unqueue)/],
  ["models", /^(api-|connection-|activity-timeout|reasoning-effort|models-settings)/],
  ["skills", /^(helpers-|anti-slop|semantic-encoder|project-line-skills|lines-skills|memory-challenger|quick-start|custom-ui|ui-template|design-prototype|prototype)/],
  ["insights", /^(home-(metrics|overview|statistics|visits|flat)|stats-|experience-|next-ask|line-dashboard|project-lines-dashboard|usage-)/],
  ["canvas", /^(canvas-|draw|fill|selection|living-ink|liveclay|note-|widget-|typeset|smart-suggest|remote-canvas|studio-|tablet-|pdf-document|plugin|visual-explainer|ppt-|pptx-|folder-project\b|option-b-canvas)/],
];

const EXT = /\.(js|mjs|cjs|md|json|ps1|py|css|html)$/;
const byStem = new Map(), byStyle = new Map();
for (const [root, groups] of Object.entries(places)) for (const [folder, names] of Object.entries(groups)) for (const name of names.split(" ")) byStem.set(root + name, `${folder}/${name}`);
for (const [root, groups] of Object.entries(styles)) for (const [folder, names] of Object.entries(groups)) for (const name of names.split(" ")) byStyle.set(root + name, `${folder}/${name}`);

function to(file) {
  if (Object.hasOwn(built, file)) return `public/build/${built[file]}`;
  if (Object.hasOwn(replaced, file)) return replaced[file];
  if (Object.hasOwn(single, file)) return single[file];
  const ext = EXT.exec(file)?.[0] || "", stem = ext ? file.slice(0, -ext.length) : file;
  if (ext === ".css" && byStyle.has(stem)) return byStyle.get(stem) + ext;
  if (/^\.([mc]?js|md|ps1|py)$/.test(ext) && byStem.has(stem)) return byStem.get(stem) + ext;
  if (file.startsWith("scripts/fixtures/")) return `tooling/verify/${file.slice(8)}`;
  if (file.startsWith("scripts/")) return `tooling/verify/${file.slice(8)}`;
  for (const [from, into] of folders) if (file.startsWith(from)) return into + file.slice(from.length);
  if (new RegExp(`^${PAGES}[^/]+\\.(?:js|css)$`).test(file)) return `apps/web/lines/${file.slice(PAGES.length)}`;
  const test = /^test\/([^/]+)\.test\.(js|mjs)$/.exec(file);
  if (test) return `test/${(tests.find(([, name]) => name.test(test[1])) || ["lines"])[0]}/${test[1]}.test.${test[2]}`;
  return file;
}

module.exports = { built, replaced, to };
