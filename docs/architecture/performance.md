# Staying fast

PenEcho runs beside the person's own work, all day, on whatever computer they have. It should be ready at once, cost nothing while
nobody uses it, and never make a page wait for something that could have been done later.

## Rules

1. **A request does the work of its own answer.** It never reads a whole project, encodes a whole store or starts a program for each row
   of a list. What others need afterwards hangs on an event.
2. **Nothing repeats for free.** Prefer an event to a look every few seconds. A timer says what it costs when nothing happens and what
   ends it: `jobs.every` in `packages/kernel/jobs.mjs` refuses one without `idleCost` and `stops`, and
   `test/platform/recurring-work.test.js` lists every other interval in the project.
3. **More than 50 ms of thinking does not happen on the main thread.** Cut it into slices (`inSlices`) or give it to a worker
   (`createWorkerPool` in `packages/kernel/node.mjs`).
4. **A cache can always be thrown away.** It has a size limit, says what it was made from, and is made again when that changed. The next
   read after a write sees the write.
5. **A page loads what it shows.** Libraries, languages and panels come when somebody opens them.
6. **Measure before and after, on something large**, and write down both, with what was not measured.

## How to measure

| Question | Command |
| --- | --- |
| Rules that a test can hold | `npm run test:performance` |
| Sending an Ask in a project with 2,000 Tasks | `npm run bench:task-send` |
| The same send with all 2,000 Tasks on one real Git branch | `npm run bench:task-send:git` |
| Changing one of 32 simulated active runs and fetching the light delta on that branch | `npm run bench:task-refresh` |
| The project list and one project, cold and warm | `node tooling/bench/bench-cli-perf.cjs --synthetic --no-browser` |
| Startup, project page resources and idle CPU on two alternating checkouts | `node tooling/bench/bench-start.cjs --runs=7 --idle-ms=12000 <other-checkout>` |
| Local or CI acceptance, including structural tests | `npm run check:performance` |
| Page files | `node tooling/build/web.cjs --check` prints each size |

Send times are cumulative from the HTTP request through acknowledgement, opening the Task in the service, and receiving a full light list. The agent is a fixture. Refresh measures one HTTP delta, checks its sole changed Task and checks that the next unchanged read returns `same`. Use the same machine, project size and Node version for comparisons. Neither benchmark measures model time or rendering.

The external Task visibility test in `npm run test:performance` uses 2,000 real Markdown Tasks, a controlled watcher and the production light routes without a socket. It checks that a trusted single addition scans one header, reuses the other rows and emits one insertion. It separately exercises expiration and unnamed-event recovery. Its diagnostic includes parsing and applying the row patch in the test consumer. It excludes OS delivery, transport and browser painting.

### Reading the acceptance report

Build the web assets first with `npm run build`. The acceptance command uses temporary state, a loopback server and simulated model runs. It checks the complete light list after an HTTP send and the delta for one changed active run. It verifies startup configuration, the HTML page and referenced resources, samples server process CPU over a bounded interval, then requests configuration again. The server is shut down after each sample. This measures server readiness. Browser rendering, inference time and loading a user's history are separate measurements.

Use `npm run check:performance -- --help` for budgets and `--out=<path>` for raw samples. The absolute ceilings are guardrails for varied CI hardware. For release decisions compare the same fixtures on the same machine and inspect the bounded-work tests as well. A passing ceiling alone does not establish a speedup. The workflow runs on relevant pull requests, pushes to main, and manual dispatch.

### December 24, 2026 measurements

macOS arm64, Node 26.8.1, SQLite, 2,000 Tasks, five samples in each of two runs per case. Times are medians in milliseconds. The same fixture ran against each version. The old and original v2 comparison used their original implementations. The final column was measured again after separating the modules.

| Workload | 1.5.2 baseline f811347a | v2 830a1e14 | Separated modules |
| --- | ---: | ---: | ---: |
| HTTP delta for one of 32 live runs, single Git branch | 140 | 134.5 | 19 |
| Send acknowledgement, single Git branch | 50.5 | 48.5 | 15.5 |
| Send through full light list, single Git branch | 237.5 | 231 | 66 |
| Send acknowledgement without Git | 35.5 | 31 | 16.5 |
| Send through full light list without Git | 128 | 112 | 67 |

After deferring the native image codec, eight alternating starts on previously initialized isolated homes measured 230 ms for 1.5.2 and 254 ms for the changed server. Startup still costs more. The first start with a new home took 293 and 333 ms respectively. WebP preflight and the first WebP request still check the actual codec.

In a copy of the project's Task and Run records, single-Task HTTP reads 120 ms after an external edit fell from 93 to 8 ms over seven samples. A light list delta after an external addition took about 150 ms both times. The copy excluded the code repository and attachments. Idle process CPU over 12 seconds measured 0.13 s before and 0.15 s after, with two additional windows of 0.30 and 0.23 s after. The measurements do not show an idle improvement. These observations do not cover multi-day use, remote filesystems, Windows or live model latency.

### Second pass on the same day

The table below uses the same set of measured HTTP operations for each version. It pools 15 samples per case from 1.5.2 and 20 each from the first and second pass, including the first send of each round. The 1.5.2 fixture uses its own server harness and omits the structural assertions for new internals. Timings vary with machine load. These medians are in milliseconds.

| Operation, 2,000 Tasks | 1.5.2 | First pass | Second pass |
| --- | ---: | ---: | ---: |
| Refresh one of 32 active Tasks | 226 | 29 | 17.5 |
| Git send acknowledgement | 69 | 21 | 16 |
| Git send through detail | 76 | 24.5 | 21.5 |
| Git send through full light list | 328 | 84 | 75.5 |
| Plain send acknowledgement | 42 | 19.5 | 18 |
| Plain send through detail | 47 | 22.5 | 24 |
| Plain send through full light list | 160 | 89 | 73 |

Two isolated copies per version with 2,149 real Task records and nine external additions each measured a median light delta of 123 ms before and 40.5 ms after this pass. Each timed read followed a controlled named notification and an excluded 120 ms wait. Real watcher delivery was checked separately. The bus reached a connected client in 91–94 ms over eight new Task writes. An existing maintenance tick can also publish later metadata changes.

Alternating seven warm starts per version gave 193.93 ms before and 195.01 ms after this pass for the page and its assets. The two isolated servers used 3.47 ms and 4.00 ms of CPU respectively in 12-second idle windows. Neither startup nor idle showed a meaningful speedup. Restart, file ordering and a complete transfer still need separate budgets from a single row update.
