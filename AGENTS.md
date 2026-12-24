# Working in this repository

Rules for coding agents and contributors. Setup, layout and pull requests are covered in [CONTRIBUTING.md](CONTRIBUTING.md).

## Where things are

[docs/architecture/ARCHITECTURE.md](docs/architecture/ARCHITECTURE.md) says how the project is put together and where new code goes: read it before adding a file or a dependency between parts. In short: `packages/` knows nothing about PenEcho's business, `modules/` each own one part of it, `apps/` are the programs people start, `plugins/` add to them through the same door as anybody's plugin. A part never reaches into one above it; `test/platform/architecture.test.js` checks this.

The page files in `public/build/` are built from `apps/web/` and are not committed. A server started from this folder builds them itself when a source changed; `npm run build` does it by hand.

## Recurring work and interactive latency

Before changing timers, polling, cache invalidation, Task sends, Git refresh or project state, read [docs/architecture/performance.md](docs/architecture/performance.md) and the relevant prior fixes. Prefer events and bounded per-change work. Never add a synchronous full-project read, full-store serialization or per-row process spawn on a request or timer. Preserve next-read freshness, replay safety and recovery. Document the idle cost and stop condition of each new loop. Run `npm run test:performance` and compare large-project send, visibility and idle measurements before and after changes to these paths. Include the evidence and unverified cases in the result.

## Running tests

For small bug fixes and localized changes, run **targeted tests only**, not the full `npm test` or `npm run check` suite:
- Run the specific test file(s) for what you changed: `node --test test/<area>/<name>.test.js`
- Or auto-select tests for changed files: `npm run test:changed -- <file ...>` (omit file args to match current git changes; add `--list` to preview)
- For page edits (`apps/web/`), check that the pages can be built with `npm run check:pages`.
- For changes touching spawns, Windows, Electron, auth, or archiving, run `npm run test:safety`.
- Or run the scoped verifier (builds the pages + syntax + repo-local `TMPDIR` + timed targeted tests): `npm run verify -- <file ...>` (omit file args to check git changes without writing the page files; add `--list`, `--check-only`, or `--build`).
- For isolated live UI checks without touching a running PenEcho or `~/.penecho`, run `node tooling/dev/dev-sandbox.cjs --preset=lines-rich --run '<browser check>'`.

Reserve full `npm test` and `npm run check` for CI, releases, cross-cutting refactors, or when explicitly requested.

Never run a bare `node --test`: it also picks up test copies under ignored folders such as `build/`, `local/` and `tmp/`. Make scratch copies of this repo outside its folder. Every test file starts with `require("../helpers/safety.js")`.
