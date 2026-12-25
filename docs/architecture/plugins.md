# Plugins

A plugin adds to PenEcho without being part of it. It can answer events ("a Task finished"), add capabilities that a person, an agent, the
command line and other plugins can call, and bring Skills. The two in `plugins/` come with PenEcho and use the same door as everybody
else's.

## Make one

```
penecho plugin new task-report
penecho plugin add task-report      uses the folder where it is, so changes count after off and on
penecho plugin on task-report       shows what it asks for first
penecho call task-report.count
```

A plugin is a folder with `penecho.plugin.json` and, when it does something, one main file:

```json
{
  "api": 1,
  "id": "task-report",
  "name": "Task report",
  "version": "1.0.0",
  "description": "Counts the Tasks that wait for you.",
  "main": "main.mjs",
  "permissions": ["projects:read"],
  "settings": { "address": { "type": "address", "title": "Webhook address" } },
  "contributes": {
    "events": ["task.finished"],
    "capabilities": [
      { "id": "task-report.count", "title": "Count waiting Tasks", "description": "How many Tasks wait, by project.", "button": "Count" }
    ],
    "skills": ["skills/short-answers.md"]
  }
}
```

```js
import { definePlugin } from "@penecho/plugin-sdk";

export default definePlugin({
  on:{ "task.finished":async (task, { settings, fetch, store, log }) => { … } },
  capabilities:{ "task-report.count":async (input, { call }) => { const { projects } = await call("projects.list"); … } },
});
```

`packages/plugin-sdk/index.d.mts` has every type. `call(id, input)` asks PenEcho for a capability; `penecho call` lists them. A
capability's `input` is JSON Schema and is checked before your function runs. Give back plain data; `text` is what a person is shown.
A `button` puts it on the plugin's card in Settings.

| Permission | What it allows |
| --- | --- |
| `projects:read` | See projects, Tasks and their results |
| `projects:write` | Add Tasks and notes |
| `agents:run` | Start AI agents, which uses the person's accounts |
| `canvas:read`, `canvas:write` | See Canvases, draw on them |
| `network` | Reach the hosts listed in `hosts`, over https, and the addresses the person filled in |
| `storage` | Keep up to 256 KB of its own on this computer |

| Event | Tells |
| --- | --- |
| `task.added` | project, task, title |
| `task.started` | also work, agent |
| `task.finished` | also result (`done` or `stopped`), minutes, summary, why |
| `task.asked` | also question |

Try it without PenEcho in a test of your own:

```js
import { loadPlugin } from "@penecho/plugin-sdk/testing";
const plugin = await loadPlugin(folder, { answers:{ "projects.list":() => ({ projects:[] }) } });
await plugin.run("task-report.count");
```

## Hand it on

`penecho plugin check` says what is wrong. `penecho plugin pack` makes one file, `task-report-1.0.0.penecho-plugin`, and prints its
digest. Anybody can add that file with `penecho plugin add <file>` or in Settings → Plugins.

## How it runs

- Off until a person turns it on, after seeing each permission. A new version that asks for more is off again until they agree.
- In a process of its own. It starts with the first event or call and ends a minute after the last, so a plugin that waits costs nothing.
- That process has no environment, no files but the plugin's own, no network and no way to start programs. It asks PenEcho, and PenEcho
  checks each question against the permissions. An installed plugin runs only as the exact files that were allowed.
- Three crashes in ten minutes and it is paused, and its card says why. PenEcho itself goes on.

What this protects against is a plugin that is careless or curious. It is built on Node's permission model, which its makers do not call a
wall against hostile code, so the name of the maker still matters. See [decision 4](decisions/0004-plugins-run-apart.md).

Drawing plugins of the Canvas (`public/plugins/general/plugin.md` and the like) are older and stay as they are: text that teaches the
Canvas agent a kind of Widget, with no code that runs on the computer.
