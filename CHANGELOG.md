# Changelog

## 1.5.1

- **Embedded Browser (Desktop):** interactive Chromium pane docked beside any Line so you and your agents can inspect pages, test localhost apps, and sign in together. Each Line keeps its own tabs while normal panes share one persistent session, with per-Line Incognito mode and one-click external Chrome/Edge private windows.
- **Quick Start & Quick Lines:** start a new Line immediately from `#start` in your last project, another chosen project and branch, or standalone without a project (Quick Lines), saved directly as a draft or note and opened right away. **Orchestrator** starts on by default and remembers your choice; **Additional settings** in `#start` opens branch and code-folder flyouts with a **New worktree** switch; an Orchestrator started there takes its open browser along and begins sub-lines in its own folder and branch; and the sidebar's create card offers just **New Line**.
- **Multi-folder projects & standing instructions:** link multiple code folders to one project—each with its own trunk, branches, merges, and per-folder sync—and add standing project instructions shared with agents and reviewers.
- **Line & Work controls:** stop an individual running Work without halting sibling or queued Works, run queued Works in parallel with **Start now**, dismiss open agent questions without replying, and edit unsent Asks back in the composer. **Copy to project** copies a whole Line, branched Lines included, into another project while the original stays where it is.
- **Sidebar & Work panel polish:** instant optimistic Archive with Undo, **Mark unread**, a unified **Pinned** group, hover Pin/Archive actions and status previews, a single-row Work toolbar, and an auto-folding Line detail left panel. Read marks now live in the docs folder (`.penecho/reads.json`), so every window and the desktop app agree, and finishing a review no longer marks a Line unread.
- **Work results & Markdown reader:** display LaTeX blocks and `\boldsymbol` / `\bm` formulas, and render `*italic*` in results and link labels.
- **Agent steering, Orchestrator & token accuracy:** mid-turn steering over ACP for Antigravity, more reliable Claude Code result recovery across background turns and restarts, Chinese folder-name support across agents, smarter reviewer highlights with reviewer token usage, and accurate ACP token tracking.
- **Agent setup & compatibility:** detect the `dsh` CLI inside the Windows DeepSeek Harness app (PR #84 by @jiajun-xu), choose **ACP** or **stream-json** for Antigravity in Settings, keep ACP and HTTP 404 errors from marking a run Done, shorten missing-CLI install prompts to one plain ask, and hide the drawing-skill banner once the user-level skill is installed.
- **Canvas, Settings & Window updates:** Canvas **View mode** (pan, zoom, select, and download without accidental edits), unified top-bar Back/Forward navigation and **Share** menu, **AI color** and **Keyboard shortcuts** in Settings, an explicit Manual/Auto Canvas AI switch, stray-dot filtering for Auto AI, hover read-ahead with live Canvas sync, off-screen AI widget auto-focus, non-overlapping diagram placement, and Desktop **Window → Move to display**. Local `penecho_draw` pictures wrap labels at word boundaries, end connectors on the drawn shape edge with side-by-side pairs and labels, and align text without drifting when a hidden Canvas updates it; diagrams fit a narrow sidebar, and inactive companion tabs close on hover.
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
