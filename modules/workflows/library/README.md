# Default workflows

The workflows PenEcho ships with. Each folder is one workflow: `workflow.md`, and the Skills and Challengers only it uses in `skills/` and `challengers/` (older bundles use `second-opinions/`). Those used by several workflows are in `_shared/`.

A step names its Skills and Challengers by id. PenEcho looks for the id in the workflow's own folder first, then in `_shared/`.

These files are content, not code: Markdown with a small front matter. The format is described in the Workflows design document.

| Workflow | For |
| --- | --- |
| `small-bug-fix` | One clear fault, fixed with a small change |
| `quick-bug-fix` | A tiny, obvious bug or minor UI tweak fixed in one go, no full tests or review |
| `coding` | A contained change one agent can build in one go |
| `large-feature` | A capability planned first and built as parts on Subtasks |
| `ui-design` | A page, screen or prototype people will use |
| `quick-design` | A small design in one go: one page, no review round |
| `art` | An original visual piece, drawn or generated with code |
| `finance` | Financial analysis with sourced figures that add up |
| `study` | Learning a subject: a map, lessons, practice |
| `research` | A question or comparison that ends in a recommendation |
| `slides` | A slide deck with a story and checked figures |
| `document` | A document for readers who saw none of the work |
| `data` | Data analysis or a spreadsheet with working formulas |
| `goal-loop` | Define criteria and iterate work and independent checklist verification until every check passes |
| `feature-dev` | End-to-end feature development on one Task: grill requirements, design spec, then build/verify loop |
| `create-workflow` | Create a new workflow or update an existing one: clarify triggers and steps, then save and verify via PenEcho Workflows |

## Credits

Some Skills are adapted from open-source skills. Each such file names its source and licence in its front matter, and the licence texts are in `_shared/licenses/`.

| File | Adapted from | Licence |
| --- | --- | --- |
| `_shared/skills/find-the-root-cause.md` | obra/superpowers, `skills/systematic-debugging` | MIT, © 2025 Jesse Vincent |
| `_shared/skills/test-first.md` | obra/superpowers, `skills/test-driven-development` | MIT, © 2025 Jesse Vincent |
| `_shared/skills/prove-it.md` | obra/superpowers, `skills/verification-before-completion` | MIT, © 2025 Jesse Vincent |
| `_shared/skills/plan-in-parts.md` | obra/superpowers, `skills/writing-plans` | MIT, © 2025 Jesse Vincent |
| `_shared/skills/take-review-findings.md` | obra/superpowers, `skills/receiving-code-review` | MIT, © 2025 Jesse Vincent |
| `_shared/skills/distinct-design.md` | anthropics/skills, `skills/frontend-design` | Apache-2.0, © Anthropic, PBC |
| `art/skills/art-direction.md` | anthropics/skills, `skills/canvas-design` | Apache-2.0, © Anthropic, PBC |
| `art/skills/generative-art.md` | anthropics/skills, `skills/algorithmic-art` | Apache-2.0, © Anthropic, PBC |

Sources: https://github.com/obra/superpowers (commit 22f0b463e7) and https://github.com/anthropics/skills (commit c82f95bc9d), both read on 2026-12-09. Each adapted file was condensed and rewritten for PenEcho; none is a copy. All other files were written for PenEcho.
