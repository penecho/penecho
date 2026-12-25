---
format: 1
id: large-feature
name: Large feature
version: 1.0.0
description: A new capability that spans several modules or needs server, page and data work together; big enough to plan first and build as separate parts.
not for: Anything one agent can finish in one go (coding), or a single fault (small-bug-fix, quick-bug-fix).
author: PenEcho
max works: 5
---

# Large feature

Plan it as independent parts, build the parts side by side on Subtasks, review them with different models, and fix only what is serious.

## Step 1 · Plan
- id: plan
- type: normal
- role: planning
- skills: follow-what-is-there, done-when-list, plan-in-parts

Read the project and write the plan for this feature as two to six independent parts, each with its files, its interface to the others and its Done-when checks. Save the plan as a file and link it. Do not build yet.

## Step 2 · Build the parts
- id: build
- type: auto
- role: coding
- skills: split-into-parts, test-first, prove-it

Build the feature from the plan of step 1. Give each part of the plan to its own Subtask, start the parts that do not wait on each other together, then put the parts together and check the whole against the plan's Done-when checks.

## Step 3 · Review the parts
- id: review
- type: auto
- role: review
- checks: build
- challengers: code-review, acceptance-review, memory

Have each built part reviewed on its own Subtask by a different model from the one that built it, and have one more review of the whole against the person's request. Collect the findings into one list, drop the duplicates, and keep each finding's severity.

## Step 4 · Fix what the reviews found
- id: fix-findings
- type: auto
- role: coding
- when: review found P0 or P1
- skills: take-review-findings, prove-it

Send each P0 and P1 finding to the Subtask that built that part. Then check the whole once more against the plan's Done-when checks.

## Next
- Run the release check | Check what was built is ready to ship: every text in every language the app has, data from the version before loads, and every part is complete.
- Walk me through it | Show me what was built, part by part, with where to click or what to run to see each one.
