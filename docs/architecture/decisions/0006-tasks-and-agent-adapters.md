# 6. Separate Task reads, commands and AI integrations

December 2026. In use for the kernel Task API, CLI agent launchers and asynchronous project state.

The desktop process owns the local files and the running agents. Most operations stay in that process. We want to change the models, their protocols, and what the project page shows independently. We also need to stop a change to a single Task from making every other Task expensive.

## Application boundaries

| Owner | Public operations | Dependencies |
| --- | --- | --- |
| `modules/projects/module.mjs` | List projects, list Tasks, read one Task | `projectQueries` |
| `modules/lines/module.mjs` | Add an Ask and publish Task lifecycle events | `taskCommands`, `taskEvents` |
| `modules/agents/module.mjs` | Start and stop a Run | `runControl` |

`apps/server/kernel.js` binds these contracts once. Only the compatibility adapter in `modules/lines/task-ports.mjs` knows how those operations map to the existing Lines service. Replacing the reader does not change the command module or the public capability names. A query has no launcher. A Run still needs the agent permission. Waiting for a write means waiting for the existing owner and durable Task write, never just an event.

Declare eager dependencies in `needs` and dependencies resolved on demand in `uses`. The kernel checks the dependency graph on start and restricts each module's resolver, including routes, jobs, events and capabilities. Nested capability calls retain the original caller, door and cancellation. This is a code boundary for trusted modules. Third-party code still runs under the plugin host.

## Adding a CLI agent

Implement the version 1 contract in `packages/agent-core/adapter-catalog.d.ts`. Put a trusted adapter in `modules/agents/adapters/` and add one loader to `index.js`. For an embedding or test, pass manifests to `createAgents({ adapters })`. There is no search for executable code in project folders. A loader returns a description. Its `resolve` finds a launch, and `command` describes one run. The host retains environment preparation, process ownership and stop/recovery. Model discovery, effort selection and transport negotiation are optional adapter hooks.

Registration checks ids and versions without loading providers. Direct selection loads one provider. Discovery explicitly requests the available set. A load failure is isolated until reset. There is no discovery interval. Existing process protocols can be reused. A genuinely new wire protocol also needs a decoder, cancellation semantics and replay tests before accepting real work.

## The project read model

Markdown remains authoritative. A direct Task lookup reads the requested file and its linked evidence. Short codes retain ordered resolution. `modules/projects/task-snapshot.js` owns the reusable Markdown view. The watcher supplies a clean stamp, bounded journal and immutable file entries. Only unchanged entries can supply previous rows. Missing watches, overflow, changes during a scan, deletes and partial reads force revalidation. Reuse expires on demand after one second and never extends its own deadline. The reader starts no timer. A separate projection maps the result to the rebuildable project index.

This is an incremental migration. The older page routes still use the Lines service. The full light list still materializes the project, sorts rows and builds shelf and token summaries. Run launch and recovery still contain protocol-specific branches. Keep those dependencies out of new kernel modules. To migrate another operation, implement a narrow contract, compare the two results on the same files and redirect callers before retiring the old implementation.

## Acceptance

The kernel and Task tests run the query and Run modules against independent substitutes. A fixture adapter goes through a real child process and Task lifecycle. The folder tests compare changed rows with a fresh disk scan and force watcher loss. See [performance checks](../performance.md) for the three large-project workloads. No single workload is a guarantee for the whole product.
