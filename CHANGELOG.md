# Changelog

## 1.5.2

- **Workflows v2, Challengers & Skills:** plain-Markdown multi-step pipelines (16 built-in Workflows, 31 Skills, and 29 independent cross-model Challengers across Idea, Plan, Make, Check, Finish, and Changes) with fast zero-tool workflow selection, per-step role model routing, automatic P0/P1 self-fix loops, community workflow publishing and browsing, and built-in `create-workflow` authoring.
- **Bots (Project & Canvas):** dedicated chat interfaces scoped to a project or your Canvases that clarify real gaps, create, steer, or queue Tasks, monitor active Tasks with live blocker alerts (without extra LLM calls), and relay replies straight back to the right Task.
- **Code Map:** map repository subsystems, modules, and cross-boundary dependencies once, inspect which modules and files each Task edits in real time, and review per-file diffs by Run.
- **AI Team & Autopilot updates:** unified **Task / Subtask / Run** terminology across prompts, UI, and errors, Quality × Time agent routing with Settings → Models role rules and automatic quota failover, redesigned Home and Statistics views, streamlined **New** launch flow, **Routines** (one-click & scheduled Tasks), and upgraded v3 example projects.
- **Canvas, Prototypes & Templates:** left-rail docked Canvas toolbar layout, 29 UI Design templates (plus custom UI and slide template management), real-time layout defect checking for design prototypes, reliable background Canvas preview rendering and widget file sync, and refreshed local diagram renderers.
- **PenEcho for iPad & Mobile Packaging:** bundled Capacitor 8 iPad app with offline Canvas, Apple Pencil input contract, iCloud Drive & Files integration, Share Extension signing support, and Android APK packaging.
- **Cloud Sync & Performance:** active-tasks-v1 projected Cloud sync (`lines/` projection, zero-sentinel wire isolation, incremental refresh, and takeover safety), SQLite-backed project and shelf indexing, bounded recurring background work, and non-blocking cold-start and large-project responsiveness.
- **Docs:** a **Docs** tab beside Orchestrator holds the project's knowledge: `MEMORY.md` (each line with how often agents used it over 7 or 30 days, **Unused** marks, **Keep** and a one-click **Delete** that asks first), the agent rule files, plain Markdown docs in `docs/` and `runbooks/`, and the agents' own memories, marked as kept by each agent itself. What goes into every prompt is shown at the top. Pin a doc **In every prompt** (and unpin it again), write one yourself or have an agent write it with **New doc**. The box under a doc adds your note to it, with **Remove** on each part you added, or **Ask an agent** to change it. Agents get one short line saying where the docs are and read one when their task needs it; each Work shows which docs were in its prompt and which it read. Read counts cost no tokens, and a hidden tag an agent shows as an example inside code in its reply now stays visible instead of being taken out.
- **Routines on a schedule:** a third entrance under **New Line** and **My Canvases** keeps saved triggers: the instructions (the only thing you must write; the first run names it), when (every hour, every day, weekdays, chosen days, an interval or once), the project (or none, for **Quick Lines**), the saved agent, whether it may use the embedded browser, and under Advanced the run mode, spend caps and notifications. Each run is a fresh Line in its project, told in a few lines what the last runs did, their task outcomes and where their files are, so its context never grows; **Continue one Line** adds each run to one Line instead. **Run now** starts one at once without moving the next time. Runs show a small clock in the sidebar, where older finished runs of a schedule fold under the latest, and a run Line's header pill pauses, runs or turns off its schedule. Agents can make schedules with `$PENECHO_SCHEDULE_URL` (shown as a card in their Line, with Pause). A missed time runs once when the computer wakes, and only the computer a schedule was made on runs it. Scheduled runs have nobody watching: Claude Code and Codex never get Full access there, residual permission requests are refused, and agents are told never to post, push, delete or buy. A **spend cap** per run (and per month) stops a Work at the saved model price, and Claude Code also gets `--max-budget-usd`. The desktop app shows a system notification when a run finishes, needs you, stops or hits a cap. Results can hold **Tasks for you** cards with Copy, Done (with an optional link) and Skip, kept in the Markdown, and in the desktop browser a scheduled run may fill in a post but must `hand_over` to you instead of pressing Post.
- **Desktop & embedded browser:** Web links in a Line, the Orchestrator or New line open in that Line's embedded browser (Cmd/Ctrl-click opens your default browser; PenEcho CLI in a web browser opens a new tab), and right-click now offers Copy, Cut, Paste, Select All, Open Link in Default Browser, Copy Link Address, Copy Image and Search with Google on PenEcho's pages and in the embedded browser (which adds Open Link in New Tab, Back, Forward and Reload). Right-clicking a browser tab offers Reload, Duplicate, Close other tabs and Close tabs to the right, and the desktop server has a memory limit of its own.
- **New architecture & plugins:** the code now lives in `apps/`, `modules/`, `packages/` and `plugins/` with a test that holds the order between them (see `docs/architecture/ARCHITECTURE.md`), **Settings → Plugins** shows what each plugin may do and turns it on or off, and the pages are built from their sources when the server starts.
- **Claude Code runs:** a Task that finished is no longer marked Stopped because Claude Code's auto mode could not check an earlier command.

## 1.5.1

- **UI Design, PPT Slide & Live Showcase Templates:** choose from **20 MIT-licensed UI Design templates** and **13 MIT-licensed 5-slide PPT templates**—each with **4 color palettes**—plus **9 interactive live showcases** for Diagrams (Architecture, Workflow, Sequence), Visual Explorers (System breakdown, Process & flow, Interactive model), and Note cards (Knowledge card, Flashcards, Work note). Preview every template live in Quick Start's unified `+` gallery, generate decks with auto-injected Master CSS, palette tokens, light/dark SC charts, and editable PowerPoint export, and inspect standalone designed HTML pages as live visual preview cards inside Line results.
- **Embedded Browser (Desktop):** interactive Chromium pane docked beside any Line so you and your agents can inspect pages, test localhost apps, and sign in together. Each Line keeps its own tabs while normal panes share one persistent session, with per-Line Incognito mode and one-click external Chrome/Edge private windows.
- **Quick Start & Quick Lines:** calm `#start` redesign with a unified expandable **`+` gallery** below the composer (auto-expanded once on first visit), smooth hero-morph transitions straight into the new Line (including **Add for later** and Orchestrator launches), remembered last project and New Line selections, composer refocus & cursor preservation, and compact `Agent · model · effort` labels. Start immediately in your last project, another chosen project and branch, or standalone without a project (Quick Lines); **Orchestrator** starts on by default and remembers your choice; **Additional settings** opens branch and code-folder flyouts with a **New worktree** switch; an Orchestrator started there takes its open browser along and begins sub-lines in its own folder and branch; and the sidebar's create card offers just **New Line**.
- **Multi-folder projects & standing instructions:** link multiple code folders to one project—each with its own trunk, branches, merges, and per-folder sync—and add standing project instructions shared with agents and reviewers.
- **Line & Work controls:** stop an individual running Work without halting sibling or queued Works, run queued Works in parallel with **Start now**, dismiss open agent questions without replying, and edit unsent Asks back in the composer. **Copy to project** copies a whole Line, branched Lines included, into another project while the original stays where it is, and merging a branch marks the Line **Merged** while keeping it active on Home until you archive it.
- **Sidebar, Line rail & Work panel polish:** Work nodes in the Line rail display each agent's avatar inside the status ring, step thumbnails open in a clickable lightbox viewer, and standalone HTML pages render as interactive preview cards (with `https:` media support). Instant optimistic Archive with Undo, **Mark unread**, a unified **Pinned** group, hover Pin/Archive actions and status previews, a single-row Work toolbar, and an auto-folding Line detail left panel. Read marks now live in the docs folder (`.penecho/reads.json`), so every window and the desktop app agree, and finishing a review no longer marks a Line unread.
- **Work results & Markdown reader:** display LaTeX blocks and `\boldsymbol` / `\bm` formulas, and render `*italic*` in results and link labels.
- **Agent steering, Orchestrator & token accuracy:** mid-turn steering over ACP for Antigravity, live `Thinking` indicators and mid-turn output-token-limit retry notices from Antigravity transcripts, billed `ERROR`-step token accounting, a tuned **140k-token** Gemini warm-session keep threshold, more reliable Claude Code result recovery across background turns and restarts, Chinese folder-name support across agents, smarter reviewer highlights with reviewer token usage, and accurate ACP token tracking.
- **Agent setup & compatibility:** detect the `dsh` CLI inside the Windows DeepSeek Harness app (PR #84 by @jiajun-xu), choose **ACP** or **stream-json** for Antigravity in Settings, pick API models from a scrollable combobox list, keep ACP and HTTP 404 errors from marking a run Done, shorten missing-CLI install prompts to one plain ask, and hide the drawing-skill banner once the user-level skill is installed.
- **Unified Homepage, Canvas & Interactive Examples:** `/` now opens directly into the persistent Projects shell with a prompt-free first-launch blank Canvas in **My Canvases** (no macOS `~/Documents` permission prompt on startup) and a smoother opening animation. Streamlined Canvas top bar with a single **Auto** AI toggle + delay badge, uncovered top-bar controls during maximized widget interaction, Canvas **View mode** (pan, zoom, select, and download without accidental edits), unified top-bar Back/Forward navigation and **Share** menu, **AI color** and **Keyboard shortcuts** in Settings, stray-dot filtering for Auto AI, hover read-ahead with live Canvas sync, off-screen AI widget auto-focus, and non-overlapping diagram placement. Interactive Canvas examples now include **12 new saved instant results**, capability badges (**Works now**, **Canvas AI**, **Lines**), a direct **Run** button, and Lines examples that save an editable unsent Ask beside the Canvas. Local `penecho_draw` pictures wrap labels at word boundaries, end connectors on the drawn shape edge with side-by-side pairs and labels, and align text without drifting when a hidden Canvas updates it; diagrams fit a narrow sidebar, and inactive companion tabs close on hover.
- **Desktop (Windows & macOS):** closing the window (`X`) on Windows hides PenEcho to the **system tray** so agents keep running (click to reopen, right-click to Open or Quit in the app language), **Check for updates** is accessible directly in **Settings → App**, plus **Window → Move to display**.
- **Cloud (penecho.ai) & MCP:** penecho.ai leaves out Slides from the **+** menu, `/slides`, the Orchestrator deck starter and the Excel-to-PPT example; **My Canvases** sits above **New line** with unimported Library Canvases merged in, and **Bring in from the Library** moves to Project settings; Cloud MCP connections show when they were authorized and last used, and the revoke dialog names the exact connection.
- **Performance & reliability:** incremental folder rescanning, much faster sync-scope and conversation matching on large repositories (20,000+ files), lower memory use by avoiding full activity-log loads, and safer concurrent Canvas saves.

## 1.5.0

- **Collaborate:** one click starts a link anyone can draw on with you, live, with no account. A link stays 7 days after its last change unless you sign in and save; stopping it ends it for everyone.
- **Share and PDF:** view-only links update live as you work, and any Canvas downloads as a PDF.
- **Folder projects:** AI agents working in one folder share one page (`penecho_open_workspace` with the folder), its Canvases are tabs, and each saves itself a few seconds after a change, taking in newer saves from other pages without losing either edit. Unnamed Canvases are named from their content.
- **Where they are kept:** signed out, in a project of this computer's Library named after the folder; signed in, in your Cloud project for the folder, and signing in moves the Library's Canvases there.
- **One-line agent setup:** "Set up PenEcho for me by following https://penecho.ai/agents.md".
- **Tell us what's next:** after upgrading, PenEcho asks once what to improve next.
- **Codex CLI 0.166.0:** PenEcho Agent's Codex moves from 0.159.1 to 0.166.0, adding GPT-6.1 Terra.

## 1.4.0

- **Smart Assist:** context-aware actions for handwriting, text and images, with quick answers, visual creation and follow-up questions.
- **Lasso AI:** circle any part of the canvas to solve, visualize, animate or organize just the selected content.
- **Notes & Cards:** turn canvas content into reusable notes and knowledge cards; browse, search and bring them into other canvases.
- **Widget refinement:** refine results through written feedback and contextual actions, with clearer controls and better content fitting.
- **Canvas polish:** improved pen gestures, stroke deletion, navigation and collaboration with Agent and MCP.

## 1.3.5

- **UI:** minor interface fixes.
- **Concurrent canvas editing:** support Canvas AI, Agent, and MCP modifying the same canvas simultaneously.
- **Community imports:** imported canvases receive an independent document identity and workspace, preserving newer edits in the original canvas.
- **Save and restore reliability:** keep small images saveable and fractional images at canvas boundaries reopenable; discard superseded text restores and prevent canceled snapshot loads from retaking a new canvas.
- **Canvas names:** preserve the existing name when saving a copy to Device, Server, or Cloud unless a new name is entered.

## 1.3.3

### Professional diagrams on the Canvas

- **Architecture diagrams:** draw services, dependencies, and nested system boundaries. Automatic layout and connection routing keep complex structures readable.
- **Sequence diagrams:** describe participants and ordered messages, including replies, self-calls, activations, and conditional, loop, or parallel fragments.
- **Workflows:** map steps, decisions, labeled branches, loops, and parallel paths with fork/join points.

Create these diagrams with PenEcho Agent or an MCP-connected agent. Inspect details on the Canvas, refine the result through feedback or source edits, and export SVG or PNG. Layout and rendering run locally in the browser.

The README includes two examples of each diagram type, with aligned WebP previews linked to full-resolution WebP images.

Implementation notes: [architecture](docs/architecture-local-renderer.md), [sequences](docs/sequence-local-renderer.md), and [workflows](docs/workflow-local-renderer.md).

### Other improvements and fixes

- **Canvas Library:** browse large libraries with pagination, search, project filters, and sorting; load previews as cards become visible.
- **AI connections:** choose from additional API provider presets, fetch available models, and keep custom endpoints and model IDs editable.
- **Desktop updates:** keep the update window and its menu entry in sync with the Canvas language.
- **Existing diagrams:** restore rendering for saved Mermaid diagrams while retaining their source.
- **Documentation:** refresh multilingual README galleries with aligned WebP examples and document the diagram implementation and attribution.

## 1.3.2

| Update | What it adds |
| --- | --- |
| **MCP workspace** | Canvas discovery, captures, object editing, interactive Widgets, virtual source files, and user feedback for external agents. Supports opted-in local, LAN, and linked-device Cloud browsers. |
| **Cloud MCP** | Connect external AI agents directly to your enabled PenEcho Cloud canvases to read content, create and edit results, and follow handwritten feedback. Cloud MCP and Local MCP are optional connection paths. |
| **PenEcho Cloud Credits API** | Use PenEcho-hosted models with account credits, alongside your own API and CLI connections. View available models, rates, and balance in Settings. |
| **Connection management** | Save multiple AI connections and choose the active connection for each client. |
| **Canvas and workbench** | More responsive drawing and navigation, refined Studio controls, an adaptive Agent panel, and customizable keyboard shortcuts. |
