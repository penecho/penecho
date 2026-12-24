---
format: 2
id: goal-loop
name: Goal Loop
version: 2.0.0
description: Achieve a goal through repeated work and independent checklist verification until every required check passes. Works on any Task.
not for: Routine single-pass edits, simple questions, or advice-only discussions.
author: PenEcho
auto: no
max runs: 9
---

# Goal Loop

Define verifiable outcomes, then iterate build and independent checklist review until every check passes.

## Step 1 · Define done
- id: criteria
- type: grill
- role: planning
- skills: done-when-list

Translate the request into a concise numbered checklist of observable acceptance criteria (C1, C2, ...). For each criterion, specify exactly what an independent reviewer can open, run, or verify. If critical scope, constraints, or success criteria are genuinely ambiguous, ask short targeted questions using `<!-- penecho: ask="Question? | Option A | Option B" -->` and wait for the person's answers. Once criteria are clear and agreed, output the final checklist with zero open questions.

## Loop · Work and verify
- id: work-loop
- max rounds: 4
- until: verify checks pass
- on limit: pause

### Step 1 · Do the work
- id: work
- type: normal
- role: coding
- continues: self
- skills: prove-it

Complete the authorized work against every pinned acceptance criterion in `<criteria>`. On Round 2+, fix every `[FAIL]` and `[UNVERIFIED]` item from the previous review without regressing passing checks. Report the exact files changed, commands run, and reproducible evidence for each criterion.

### Step 2 · Check evidence
- id: verify
- type: review
- role: review
- checks: work
- verdict: checklist
- challengers: acceptance-review, memory

Independently verify every criterion in `<criteria>` against the actual files, diffs, tests, or rendered output. Mark each criterion `[PASS]`, `[FAIL]`, `[UNVERIFIED]`, or `[BLOCKED]` with observed evidence and end with `Checks: pass=<n> fail=<n> unverified=<n> blocked=<n>`.
