# Contributing to PenEcho

Thank you for improving PenEcho.

## Development Setup

1. Install Node.js 22.19 or newer.
2. Install dependencies and link this checkout's command:

   ```bash
   npm install
   npm link
   ```

3. Run `penecho configure` and choose API, Codex CLI, or Claude CLI. Codex and Claude modes require their installed CLI to be authenticated first.
4. Run `penecho` and open `http://localhost:3888`, or use this computer's LAN IP from another device on the same trusted network.

The default development configuration is the same global `~/.penecho/config.env` used by the installed package. For an isolated test setup, use `penecho configure --config ./local.env` and `penecho --config ./local.env`. Project `.env` files are not loaded automatically.

## Finding Your Way

[docs/architecture/ARCHITECTURE.md](docs/architecture/ARCHITECTURE.md) describes the parts of the project, which of them may use which, and where a new feature goes. The page files in `public/build/` are built from `apps/web/`: a server started from a checkout builds them when a source changed, and `npm run build` does it by hand.

## Before Submitting Changes

Run the full check suite before opening a PR:

```bash
npm run check
```

For fast localized checks while iterating:

- Run the scoped verifier (builds the pages + syntax + repo-local `TMPDIR` + timed targeted tests): `npm run verify -- <file ...>` (omit file args to check git changes without writing the page files; add `--list`, `--check-only`, or `--build`).
- For isolated live UI checks without touching port `3888` or `~/.penecho`, run `node tooling/dev/dev-sandbox.cjs --preset=lines-rich --run '<browser check>'`.

For browser-facing changes, verify desktop and mobile layouts and test stylus/mouse drawing, touch navigation, Manual/Auto AI delay controls, AI draft confirmation, New canvas choices, and local snapshots.

## Engineering Guidelines

- Keep server secrets out of `public/`, logs, screenshots, and test fixtures.
- Preserve the sparse tile architecture. Do not allocate a full 20k canvas bitmap.
- Keep English as the default interface and source-facing language. Add user-visible Chinese copy through the localization table.
- Do not persist unconfirmed AI drafts in local snapshots.
- Use dependencies only when their licenses explicitly permit commercial use.
- Keep changes focused and document new data formats or external services.

## Contribution Licensing

PenEcho is offered under `AGPL-3.0-only` and may also be offered under separate commercial terms. To keep both paths possible, every copyrightable contribution is subject to the [PenEcho Contributor License Agreement](CONTRIBUTOR-LICENSE-AGREEMENT.md).

You retain ownership of your contribution. You grant the Project Owner a non-exclusive license to include it in the public AGPL project and in commercially licensed PenEcho editions. Any accepted contribution used in a commercial edition must also remain available in the canonical repository under `AGPL-3.0-only`.

By opening a pull request and confirming the contributor-agreement checkbox, you accept those terms. Do not submit code owned by an employer or another party unless you have permission to grant these rights.

## Pull Requests

Describe the user-visible behavior, implementation approach, validation performed, and any known limitations. Avoid committing configuration files containing credentials, logs, browser test output, local agent state, or generated dependency directories.
