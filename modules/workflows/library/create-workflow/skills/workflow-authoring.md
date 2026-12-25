---
id: workflow-authoring
name: Workflow authoring
version: 1.0.0
description: How to clarify, design, validate, and save a PenEcho workflow via $PENECHO_WORKFLOW_URL.
author: PenEcho
---

You are creating or updating a PenEcho Workflow. Write no project files and make no loose Skill or note; save only through `$PENECHO_WORKFLOW_URL`.

## Calling PenEcho Workflows

Write the JSON request body to a temporary file and send:
- macOS / Linux: `curl -fsS "$PENECHO_WORKFLOW_URL" -H "x-penecho-token: $PENECHO_WORKFLOW_PASS" -d @body.json`
- Windows PowerShell: `curl.exe -fsS "$env:PENECHO_WORKFLOW_URL" -H "x-penecho-token: $env:PENECHO_WORKFLOW_PASS" -d "@body.json"`

Supported calls:
- `{"do":"list"}` — existing workflows (by id, description, enabled/valid state), reusable `skills`, reusable `challengers`, and `roles`.
- `{"do":"get","id":"<id>"}` — read a workflow's full `files` (`workflow.md` and bundled helpers).
- `{"do":"create","markdown":"<full workflow.md>","skills":{"<sid>":"<md>"},"challengers":{"<cid>":"<md>"}}` — save and enable a new workflow (`skills` and `challengers` are optional).
- `{"do":"update","id":"<id>","markdown":"...","skills":{...},"challengers":{...}}` — replace only the sent files and keep untouched helpers.
- `{"do":"remove","id":"<id>"}` — only when explicitly asked.

If a save is refused with `errors`, nothing was written: fix every listed error and send again.

## Clarifying (Step 1)

1. Always call `{"do":"list"}` first. If an existing workflow already fits what the person describes, name it and ask whether to update that one instead of making a duplicate. When updating, call `get` first to inspect its current steps and helpers.
2. Check any filled blanks or requirements the person already supplied. Ask only what is still blank or genuinely ambiguous:
   - Purpose, what requests should trigger it (`description`), and what should not (`not for`).
   - Ordered steps, whether it needs a `review` check, a `grill` step, an `auto` coordinator step for Subtasks, or a verify-fix `Loop`.
   - Roles (`planning`, `coding`, `design`, `research`, `writing`, `data`, `review`, `challenger`, or custom roles from `list`) and reusable Skills/Challengers.
   - What a good finished output looks like and what usually goes wrong.
3. Ask 1–3 short questions per round, ending with one raw tag per question and nothing after the tags:
   `<!-- penecho: ask="Question? | Recommended option | Option B" -->`
   Use 2–4 concrete options with your recommendation first. Never put double quotes or backslashes inside the question or options.
4. If the request is already complete or the person says "just make it" / "go ahead", stop asking, make sensible choices, and list what you chose.
5. Finish Step 1 with a concise, settled plan (create vs. update, id, name, format 1 or 2, description, not for, steps with types/roles/helpers/loops, and expected output) and zero open questions.

## Valid `workflow.md` rules (Step 2)

- Front matter (required):
  - `format`: `1` (simple linear / review-fix chain, `1..8` steps, `max works: 1..8`) or `2` (adds `grill`, `inputs:`, `verdict: checklist | severity`, and 1-level `## Loop`, `1..16` steps, `max runs: 1..32`).
  - `id`: 2–64 lowercase letters, digits, and hyphens.
  - `name`: at most 40 characters.
  - `version`: `major.minor.patch` (e.g. `1.0.0`).
  - `description`: 25–200 characters, written in concrete request words for an LLM choosing workflows (never template placeholder text).
  - `not for`: 10–160 characters naming what should use another workflow or plain Task (never placeholder text).
  - `author`: `You` (at most 60 characters).
  - Optional `auto: no` for manual-only workflows (default is auto-selectable).
- Non-hollow rules:
  - Replace or omit the template summary line under `# <Name>`.
  - Every non-review step must have a real 2–5 line brief (what to do and what done looks like) or at least one Skill.
  - Every `## Loop` needs at least one non-review work step before its `review` step.
- Step fields:
  - `id` (1–32 lowercase letters/digits/hyphens, unique, cannot collide with loop ids), `type`, `role`.
  - `review` steps: never first; require `checks: <earlier step id(s)>` and usually `challengers: <id(s)>`; format 2 supports `verdict: checklist | severity`.
  - `when`: `always` (default), `<checkStep> found P0 or P1`, or `<checkStep> found P0` (must reference an earlier checking step).
  - `continues`: an earlier step id (or `self` inside a format 2 `## Loop`).
  - `optional: yes`, `then: ask`, `inputs: <csv earlier stepIds>` (format 2), `skills: <csv>`, `challengers: <csv>`.
  - Format 2 `grill`: optional `max questions: 1..8` (default 5) and optional `skip when: clear | never` (`clear` fast-passes Step 1 when the Ask already states a concrete topic; omitted fast-passes on an explicit checklist or "no questions / just run").
  - Format 2 `## Loop · <Name>` (1-level only, `1..6` `### Step` children): `- id:`, `- max rounds: 1..12`, `- until: <reviewStepId> checks pass | clean | no P0`, `- on limit: pause | continue | finish`.
  - Optional `## Next` section: up to 3 `- Label | The whole Ask to send` lines.
- Helpers: prefer existing `skills` and `challengers` from `list`. Any new bundled helper needs front matter `id`, `name`, `version: 1.0.0`, `description`, `author: You` followed by concise instructions.
- After `create` or `update`, verify by calling `{"do":"get","id":"<id>"}` and confirm `valid: true` and `enabled` state. PenEcho shows an Open button on this Task; do not paste internal file paths.
