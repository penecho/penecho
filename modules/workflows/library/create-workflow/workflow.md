---
format: 2
id: create-workflow
name: Create workflow
version: 1.0.0
auto: yes
description: Create a new PenEcho workflow or update an existing one: clarify triggers, steps, roles, and checks, then save and verify it via PenEcho Workflows.
not for: Running an existing workflow on a job, answering general questions about workflows, or creating a Routine, Skill, or Challenger.
author: PenEcho
max runs: 8
---

# Create workflow

Clarify when the workflow should run and what each step does, then save and verify it in PenEcho Workflows.

## Step 1 · Clarify workflow plan
- id: clarify
- type: grill
- role: planning
- skills: workflow-authoring

First call `$PENECHO_WORKFLOW_URL` with `{"do":"list"}` (and `{"do":"get","id":"..."}` if updating an existing workflow) to inspect existing workflows, reusable Skills and Challengers, and available roles so you avoid duplicates. Review any requirements or filled blanks the person already provided. If key details are blank or ambiguous (when to trigger and what it is not for, ordered steps, reviews or verify-fix loops, roles and helpers, or what done looks like), ask 1–3 short clarifying questions per round using `<!-- penecho: ask="Question? | Option A | Option B" -->` and wait for their reply. Skip grilling if the request is already complete or the person says to just make it. Once settled, output the concise final workflow plan (create vs. update, id, name, format, triggers, steps with types/roles/helpers, and output) with zero open questions. Do not write project files or save the workflow in this step.

## Step 2 · Save and verify workflow
- id: save
- type: normal
- role: coding
- inputs: clarify
- skills: workflow-authoring, prove-it

Create or update the workflow through `$PENECHO_WORKFLOW_URL` (`create` or `update`, plus any bundled `skills` or `challengers`) following the settled plan in `<criteria>`. Make sure `workflow.md` is valid and non-hollow with concrete `description`, `not for`, and step briefs; if a save is refused with validation errors, fix every listed error and resend. After saving, call `{"do":"get","id":"<id>"}` to verify the workflow is saved, parses `valid: true`, and report its `enabled` state and step summary. Do not write loose project files or paste internal file paths.
