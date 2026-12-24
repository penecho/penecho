---
format: 2
id: feature-dev
name: Feature development
version: 1.0.0
description: Build a full feature end to end on one Task: clarify requirements, write a spec and design doc, then iterate build and independent review.
not for: Tiny single-file fixes, advice-only discussions, or multi-module splits needing parallel Subtasks.
author: PenEcho
max runs: 10
---

# Feature development

Clarify requirements, design the solution, then implement and verify iteratively until every acceptance check passes.

## Step 1 · Clarify requirements
- id: requirements
- type: grill
- role: planning
- skills: done-when-list

Clarify user goals, non-goals, constraints, edge cases, and testable acceptance criteria (C1, C2, ...). Ask concise clarifying questions with `<!-- penecho: ask="Question? | Option A | Option B" -->` only where real ambiguity exists. Once requirements are settled, output the final numbered acceptance checklist with zero open questions.

## Step 2 · Spec and design
- id: spec
- type: normal
- role: planning
- inputs: requirements
- skills: follow-what-is-there, plan-in-parts

Inspect the existing codebase conventions and produce a concrete technical design: files to add or modify, data structures, edge cases, backward compatibility, and verification plan mapped to every requirement in `<criteria>`.

## Loop · Build and verify
- id: build-loop
- max rounds: 3
- until: verify checks pass
- on limit: pause

### Step 1 · Implement and test
- id: build
- type: normal
- role: coding
- inputs: requirements, spec
- continues: self
- skills: test-first, prove-it

Implement the feature cleanly following the design in `spec` and satisfying every requirement in `<criteria>`. Write and run targeted tests, verify edge cases, and on Round 2+ resolve every `[FAIL]` or `[UNVERIFIED]` item from the previous review.

### Step 2 · Independent verification
- id: verify
- type: review
- role: review
- checks: build
- verdict: checklist
- challengers: code-review, acceptance-review, memory

Independently inspect the code changes, run verification checks, and verify every criterion in `<criteria>`. Report line-start `[PASS]`, `[FAIL]`, `[UNVERIFIED]`, or `[BLOCKED]` bullets with observed evidence and end with `Checks: pass=<n> fail=<n> unverified=<n> blocked=<n>`.
