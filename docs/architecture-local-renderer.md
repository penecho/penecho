# Architecture JSON and local rendering

Architecture diagrams use a semantic `architecture/1` object. The model chooses
entities, ownership, boundaries, relationships and explanatory text. It does not
write node coordinates, routing points, SVG, CSS or a viewer. This integration is
scoped to architecture; other Visual Explorer rules and professional formats keep
their existing paths.

## Delivery and editable source

`penecho_present_widget` accepts exactly one of `html`, `architecture` and
`sequence` (see [sequence documentation](sequence-local-renderer.md)).
The architecture object requires `version:1`, `title`, `nodes` and `edges`; the lazy
`architecture` guidance documents optional domains, groups, details and notes.
`packages/diagrams/architecture/schema.js` checks references, nesting, types and bounded sizes.
It converts the semantic object into a small HTML envelope. It does **not** load
ELK or run layout on the server.

Canvas AI (for example the Make diagram suggestion) uses the same objects. The
model returns `{tool:"html_widget",pluginId:"general",…,architecture:{…}}` (or
`sequence`/`workflow`), described by `LOCAL_DIAGRAM_CONTRACT_PROMPT` in
`apps/server/main.js`. `normalizedLocalDiagramCommand` validates it with the same
schema module, builds the same envelope and asks the model once to correct an
invalid object. Service dependency graphs, network or deployment topology and
data lineage are architecture diagrams too. Graphviz DOT and Cytoscape JSON are
no longer offered for new Professional Diagrams; saved widgets in those formats
still render and can be refined.

The envelope is persisted as the existing virtual
`objects/<objectId>/widget.html`. Its `application/json` script marked
`data-architecture-source` is the editable canonical source; it is not a physical
file on the model's computer. Existing version/hash/idempotency and `read_file` /
`patch_file` operations continue to apply. Adding/removing nodes and incident
edges causes local layout on the next Widget document load.

Mixed content uses the same Widget document:

```html
<h1>Report</h1>
<p>Ordinary explanatory content.</p>
<section data-penecho-architecture>
  <script type="application/json" data-architecture-source>
    {"version":1,"title":"Request","nodes":[{"id":"a","label":"Client"},{"id":"b","label":"API"}],"edges":[{"from":"a","to":"b"}]}
  </script>
</section>
<footer>Ordinary report notes.</footer>
```

Escape `<` inside JSON strings as `\u003c`. The graph does not add another iframe
inside the existing Widget sandbox. Several marked architecture sections can be
rendered serially in one document. Ordinary HTML contains no architecture marker
and therefore receives no architecture scripts or additional download permission.

## Editing on the Canvas

While a person works inside the Widget (entered, or Hand mode) and the Canvas may
be edited, the diagram header shows *Add*, *Rename*, *Remove*, *Undo* and *Redo*.
The same edit code serves architecture, sequence and workflow diagrams.

- `packages/diagrams/editor/edit.mjs` makes the change on the semantic JSON. It then runs the
  kind's own validator, so a change that would break the diagram is refused with a
  short message and nothing changes. Examples are more than 60 components or 16
  participants, removing the last box, or leaving no messages.
- `packages/diagrams/editor/editor.mjs` draws the result. It then posts
  `penecho-diagram-change` with `{kind,index,revision,baseHash,source}`.
  `widget-host.js` forwards that only from the inner frame while
  `widgetState.interactive && widgetState.editable`.
  `apps/web/canvas/app/diagram-edit.js` replaces exactly that
  `<script data-*-source>` text in `widget.html` (located by FNV-1a hash), adds one
  Canvas history entry, and replies with `penecho-diagram-saved`. A refusal, or no
  reply within 5 s, puts the diagram back.
- Agents read the same JSON from `objects/<id>/widget.html`. Edits are not written
  back to a project `.diagram.json` file; the Canvas is the record.
- Keyboard: Delete/Backspace removes the selected box, F2 or a double-click renames
  it, and Ctrl/⌘+Enter adds one after it. Ctrl/⌘+Z undoes and Shift+Ctrl/⌘+Z or
  Ctrl+Y redoes.
- The controls are hidden in View mode, in the read-only viewer, for live-canvas
  viewers without edit rights, in MCP previews, and on standalone pages.
- Checks: `node --test test/diagrams/diagram-edit.test.js test/diagrams/diagram-edit-save.test.js`
  and `tooling/verify/verify-diagram-edit.cjs` (Playwright, isolated state).

## Arranging on the Canvas

Under the header, an editable diagram also shows *Auto / Across / Down*,
*Arrange to fit*, *Every time I resize* and *Reset*, and its boxes can be dragged.
Everything is saved in the same source JSON, through the same save and undo path
as the edits above.

- **Theme** is the optional top-level `theme` field: `slate` (the default, stored
  by leaving the field out), `ocean` or `sand`; any other value is refused.
- **Direction** is the existing `direction` field (`RIGHT`, `DOWN`, or absent for
  Auto). A sequence always reads across, so its switch is off.
- **Moved boxes** are `arrange.moved: {nodeId: [dx, dy]}`: the offset from the box's
  automatic place. ELK still lays out the whole diagram; `packages/diagrams/editor/arrange.mjs`
  then shifts the moved boxes, routes the lines touching them again with plain
  right-angle paths, and resizes the frames around them. Removing a box, choosing a
  direction or *Reset* drops the offsets. Arrow keys move the focused box.
- **A sequence participant** is dragged left or right to change the order of
  `participants`; nothing else is stored.
- **Every time I resize** off stores `arrange.width`. The diagram is then laid out
  at that width whatever the Widget's size, shows "The box changed size", and
  *Arrange to fit* stores the new width.
- `packages/diagrams/editor/drag.mjs` handles the pointer; the change is made once, on release.

Live check: `tooling/verify/verify-diagram-arrange.cjs`. Tests: `test/diagrams/diagram-arrange.test.js`.

## Minimal renderer composition

- Archify 2.17: adapted SVG/geometry helpers, semantic sigils, rounded orthogonal
  path painting and frame/routes/nodes/labels layering. License/source hashes are
  retained under `packages/diagrams/architecture/vendor/archify/`.
- ELK/elkjs 0.12.0: automatic placement of entities and compound boundaries, edge
  labels and orthogonal routing. This is an addition: Archify's original grid
  renderer expects authored placement and is not an automatic layout engine.
- PenEcho: the semantic contract, light domain palette, matching detail cards,
  floating node inspector, keyboard activation and SVG/PNG export.

This is **not the complete upstream Archify renderer or Viewer**. Its CLI, complete
IR validators, brand registry, recording/animation and other chart formats are
not imported. Direct node drag editing and a comprehensive visual editor are not
part of this increment; semantic edits use the existing virtual source mechanism.

`npm run build:architecture` produces the runtime, worker source asset and license
file under `public/vendor/`. `npm run check:architecture` verifies generated files.
Both are part of the normal package build/check flow. ELK and esbuild are build/test development dependencies; production uses the generated assets. The ordinary server serves
the two same-origin assets, with a one-day cache. Runtime changes require a cache
version bump in `apps/web/widget-host/widget-host.js`; Worker changes require its version bump.

The Widget host loads these assets only for the explicit marker. The worker asset
is a quoted source string loaded via a trusted local script, because opaque iframe
origins cannot reliably `importScripts` from an HTTP loopback origin. ELK executes
in a Blob Worker, not on the UI thread. Workers have a 12-second deadline and are
terminated on completion/error/page exit. Layout is not repeated on canvas pan or
zoom. Text is measured in the browser; placement stays outside the model.

The longest call/data path receives direction/straightness priority. Return and
optional edges cannot override the main path merely because they form a cycle.
Actual geometry is checked for diagonal segments, entity overlap, edge/entity
intersection, label collision and routes through boundary titles. A detected
failure is visible; the capture readiness barrier waits for layout success/error
rather than capturing an unfinished placeholder. There is no guarantee that every
arbitrary dense topology will be readable; split genuinely separate subjects into
views rather than shrinking labels indefinitely. Width-aware layout tries a
wrapped or downward arrangement before falling back to local map scrolling.

## Width-aware layout

The architecture section measures its own content width in CSS pixels. A
`ResizeObserver` schedules reflow after 180 ms of stable width; 16 px buckets avoid
pixel-level churn. Canvas pan/zoom transforms and height-only changes do not
trigger layout. The last three widths are cached and computations across multiple
graphs in one document are serialized. Stale work is cancelled and cannot replace
the current layout.

The semantic direction is a preference. If the natural layout cannot fit at a
minimum scale of 0.9, ELK tries multi-row wrapping, downward placement and, where
needed, compact downward placement (at most four candidates). Only geometry-valid
candidates are preferred; scoring considers height, route length, bends and width
overflow, including when none of the candidates fits. A readable fit normally
wins; an overflowing candidate may compete only if its routing cost is at least
25% lower than the best fitting candidate. This allows a shorter downward graph
to beat a heavily wrapped or excessively tall graph without making ordinary
diagrams scroll just to reduce their height. Group titles reserve enough header
height to wrap beside downward entry routes. A topology that cannot fit at a
readable scale retains a local map scroller instead of shrinking indefinitely or
losing nodes/relationships. Wide layouts keep the requested direction (RIGHT by
default); this is adaptive selection, not a new global DOWN default.

Reflow replaces only the map SVG. The mixed HTML document, detail cards, open node
inspector and selected node survive. Snapshot and SVG/PNG export wait for the
current width's pending layout. Widget fit-content measurement leaves the map's
overflow under architecture control, preventing a layout/auto-size feedback loop.
No JSON field or prompt change is required. Other Visual Explorer content and
professional diagrams do not receive this layout controller.

## Lazy prompting

The full semantic contract remains in
`modules/canvas-agent/visual-rules/architecture.md`. The general Visual Explorer
contract is unchanged. Its catalog links
to the architecture rule; no layout algorithms or renderer code enter the prompt.
The MCP tool schema adds only the small optional `architecture` field and the
mutual-exclusion constraint. The same server schema is used by Agent tools.

The shared Agent/MCP rule sets a soft ceiling of 20 entity nodes in the main
architecture view, counted across groups. Models choose a viewpoint first and
aggregate subordinate files, helpers and implementation mechanics into node
details or shared detail cards. Essential paths and boundaries remain explicit.
User-requested detail or accuracy can justify more nodes, with a short explanation
in notes; the schema's 60-node safety limit is unchanged. The guideline neither
truncates valid input nor removes required content from existing diagrams during
unrelated edits. Guidance hashes change with the document; a running server that
already cached the rule needs a restart before it returns the updated text.

A new MCP server must be released with the matching Widget host and assets. Old
HTML widgets continue working. An old client cannot render the new semantic
marker merely because its server accepts JSON. Deploy Canvas source and any Cloud
copy through the official synchronized release process; do not ship this server
schema/rule separately from the browser runtime.

## Actual acceptance, 2026-09-18

This accepted implementation is the `baseline1` reference. The Git tag records
the complete working version, including the existing desktop localization, MCP
logging, professional diagram changes, plugin packaging and historical test
artifacts. It is a local source baseline; it does not represent a pushed release
or a deployment. Later renderer comparisons should retain these fixtures and
captures as the reference rather than overwrite them.

Curated, reproducible semantic inputs live in
`test/fixtures/diagrams/architecture/`. Raw model requests/responses, layout
iterations and captures are local-only evidence, excluded from version control.

- Reference fixture: 13 entities, 12 edges, Node/browser boundaries, independent
  guidance/binding branches, optional Agent and browser-owned storage. No authored
  coordinates. It is a curated semantic fixture derived from the agreed reference,
  not a claim that a fresh model independently authored it.
- Real `glm-5.3-flash` calls use the previously gathered MCP facts. The default
  reasoning request took 227.25 seconds and 11,181 output tokens. With this test's
  `thinking:{type:"disabled"}` setting, the initial JSON took 32.94 seconds and
  1,808 output tokens. A factual review/correction took another 39.56 seconds and
  2,678 output tokens. Raw requests/responses/usage remain in local evidence, not
  in the source checkout. The speed difference is not attributed solely to JSON: the
  reasoning setting changed. Application-wide model settings were not changed.
- Fast raw JSON confused the optional Cloud bridge's ownership/path and a return
  direction. The reviewed JSON corrects those facts. Rendering cannot repair an
  incorrect semantic graph; the model remains responsible for facts/abstraction.
- The actual 071 application was started on loopback port 8771 with isolated
  state/registry. The repository MCP bridge sent `architecture` (no authored HTML)
  through `present_widget`. Reference creation took 36 ms, and first artifact
  capture including browser readiness took 768 ms. A model-authored graph creation
  took 49 ms and capture 810 ms. These are local single-run measurements, not an SLA.
- Earlier cold browser Worker measurements were 231 ms for layout / 243 ms until
  render; document readiness was 490 ms. Normal Node test layout is about 20–60 ms.
  Browser Worker startup, font measurement and capture account for additional time.
- Node click/keyboard inspector was checked in the actual Widget sandbox. SVG and
  PNG exports downloaded successfully; exported PNG was 4096×863. Only the main
  SVG is exported, not surrounding report content. Exports are bounded to 4096 px
  per edge and 12 megapixels.
- The user's existing connected Canvas receives locally compiled compatibility
  previews, because its installed desktop/Cloud host is still the old version.
  The real JSON/Worker integration is separately verified in the 071 local app.
  Preview source and semantic source are retained; these two test paths must not
  be represented as a deployed update.

Current assets: runtime 35,447 bytes (14,461 gzip); Worker source asset 1,603,643
bytes (467,489 gzip). About 480 KB gzip is a compression measurement, **not a claim
that the local server currently compresses this response**. Local raw transfer is
about 1.63 MB on a cold architecture load and is cached afterward. The main weight
is ELK, not the retained Archify helpers. Ordinary widgets load none of these bytes.

Final checks: `npm run check` passed all 2,002 tests. The actual mixed-document sandbox showed its ordinary header and footer with the graph in the same iframe (298 ms local render, 678 ms document-ready). A plain HTML Widget had zero architecture script elements and remained functional.

Width-adaptation follow-up: `npm run check` passes 2,008 tests. Browser validation
used the actual Widget host/sandbox with the same reference JSON at 2200, 1000 and
640 px container widths; its SVG changed from 2030×465 to 764×1226 and 460×1846.
Local reflow took roughly 0.3–0.4 seconds including Worker startup in these runs.
These are local observations, not a performance guarantee. Resize-then-capture,
SVG/PNG export, retained node inspector, height/transform stability and a complex
model-authored graph at 200% browser zoom were checked. Browser captures remain
local-only. Reflow and routing inputs are retained in
`test/fixtures/diagrams/architecture/` for reproducible automated checks.
This follow-up is local source work, not a deployment.
