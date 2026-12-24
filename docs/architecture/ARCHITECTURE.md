# How PenEcho is built

PenEcho is one program made of parts that can be understood, tested and replaced one at a time. It runs as one process on a person's
computer (the command line, the desktop app) and the same parts run on penecho.ai. Heavy work goes to worker threads or processes, not
to more services.

```
 apps/        the programs people start: server, command line, desktop, mobile, and the pages they open
   ▲
 plugins/     what adds to PenEcho without being part of it: ours use the same door as everybody else's
   ▲
 modules/     one folder for each part of the business: projects, agents, canvas, workflows …
   ▲
 packages/    tools that know nothing about PenEcho's business: the kernel, the platform, providers, diagrams
```

An arrow means "may use". Nothing uses what is above it.

## The rules

1. **A part owns one thing.** `modules/skills` knows about Skills and nobody else does. When two parts need the same thing, it moves
   to the lowest part that can own it, or to `packages/` when it is no longer about the business.
2. **Down, never up, never in a circle.** `packages/` uses only `packages/`. A module uses packages and the modules of earlier rows in
   `tooling/architecture/layers.cjs`. Apps use everything; nobody uses an app.
3. **One place says what PenEcho can do.** A thing a person, a page, an agent or another program can ask for is a *capability*: an id, a
   title, the shape of its input and what it needs permission for. The HTTP API, MCP, the command line, plugins and pages can all
   call the same capability, so a new one appears in all of them at once and the permission check is written once. (The Plugins page
   does so today; the older pages still use their own addresses and move over when they are next worked on.)
4. **Tell, don't call, when nobody waits.** What a part does after something happened elsewhere (write statistics, sync, notify) hangs
   on an *event*. The part that did the thing does not know who listens.
5. **The outside world sits behind an adapter.** Git, the file system, SQLite, agent programs, model providers and the Cloud each have
   one package or one file that talks to them. Tests put a small stand-in there.
6. **Files on disk are the truth.** Markdown and JSON in a project's folder are what a person owns. Indexes and caches can always be
   thrown away and made again.
7. **Nothing repeats without saying what it costs.** A timer or a loop is a *job* with a written idle cost and stop condition, or it
   does not start. A request never reads a whole project. See [performance.md](performance.md).

`test/platform/architecture.test.js` checks 2 and the size of files on every run. The others are checked by the kernel when it starts.

## Where things are

| Folder | What it holds |
| --- | --- |
| `apps/server` | Starts the parts and answers HTTP. `cli.js` and `server.js` at the top are its two front doors. |
| `apps/cli` | The `penecho` command. |
| `apps/desktop` | The Electron app; `packaging/` holds what only the build needs. |
| `apps/mobile` | The iPad and Android shell around the same Canvas. |
| `apps/web` | Page sources: `canvas` (the editor), `lines` (projects), `access`, `widget-host`, `playground`. |
| `modules/*` | The business modules. Projects, Task commands, agent runs, Canvas and plugins declare their dependencies and capabilities in their own `module.mjs`. |
| `packages/kernel` | Modules, capabilities, events, jobs and the HTTP and MCP doors. |
| `packages/plugin-sdk` | What a plugin author uses: the manifest's shape, checks and types. |
| `packages/shared` | Code that runs both in a page and in the server. |
| `plugins/*` | Plugins that come with PenEcho. |
| `public` | Pages and pictures served as they are. `public/build` is made by `npm run build` and is not committed. |
| `tooling` | What only developers run: the page build, checks, benchmarks, release scripts. |
| `test/<area>` | Tests, by the part they cover. `test/helpers/safety.js` comes first in every file. |

`docs/architecture/moved-files.json` says where every file of 1.5.2 and earlier went. `node tooling/architecture/move.cjs --root
<checkout>` converts a branch that was started before the move, so it can still be merged.

## Adding something

**A thing PenEcho can do** ("list my Tasks", "draw on a Canvas"): add a capability to the module that owns it.

```js
capability({
  id:"tasks.list",
  title:"List tasks",
  description:"The tasks of one project, newest first.",
  input:{ type:"object", properties:{ project:{ type:"string" } }, required:["project"], additionalProperties:false },
  effect:"read",                       // read, write or danger
  doors:["http", "mcp", "cli", "ui", "plugin"],
  run:({ project }) => lines.tasks(project),
});
```

It is now `POST /api/v2/capabilities/tasks.list`, `penecho call tasks.list`, something a plugin may ask for, and a tool named
`penecho_tasks_list` for agents that were given `penecho mcp tasks`. (The Canvas tools of `penecho mcp` stay a list of their own: every
tool an agent is given costs it words to read.) Anything but a read must name the permission it needs (`scopes`).

**A part of the business**: a new folder in `modules/` with a `module.mjs`. Put it in the order in `tooling/architecture/layers.cjs`.

**Something that needs no change to PenEcho**: a plugin. See [plugins.md](plugins.md).

**A page**: a file in `apps/web`, named in `apps/web/outputs.cjs`. `npm run build` makes it.

## Starting

`apps/server/main.js` makes the parts that live as long as the server (projects at work, the Canvas agent, MCP, the Cloud link), joins
them and answers every address; each kind of address has its own file in `apps/server/routes`. Once it listens, `apps/server/kernel.js`
starts the kernel with those parts as services and adds the modules on top. The kernel puts them in order by what they need, refuses to
start when a need is missing or goes in a circle (it names the parts), and starts each one. A module marked `lazy` starts on first use;
one marked `optional` may fail without stopping the others. On stop, the last one started stops first.

A part moves from `main.js` into a module of its own when it is next worked on: its `module.mjs` then makes it instead of receiving it.

## What we decided, and why

- [1. One program in parts, not many services](decisions/0001-one-program-in-parts.md)
- [2. JavaScript with written contracts, no compile step for the server](decisions/0002-javascript-with-contracts.md)
- [3. Page files are built, not committed](decisions/0003-pages-are-built.md)
- [4. Plugins run apart, with only the permissions they were given](decisions/0004-plugins-run-apart.md)
- [5. One list of capabilities behind every door](decisions/0005-one-list-of-capabilities.md)
- [6. Separate Task reads, commands and AI integrations](decisions/0006-tasks-and-agent-adapters.md)
- [7. One source of Task changes and independent read models](decisions/0007-incremental-project-reads.md)
