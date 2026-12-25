---
format: 1
id: coding
name: Coding task
version: 1.0.0
description: A contained change to code that one agent can build in one go: a new function, endpoint, page, option or refactor touching a handful of files.
not for: A single fault (quick-bug-fix, small-bug-fix), or work that needs a plan and several builders (large-feature).
author: PenEcho
max works: 3
---

# Coding task

Build it with tests, review once, fix only what is serious.

## Step 1 · Build
- id: build
- type: normal
- role: coding
- skills: follow-what-is-there, done-when-list, test-first, prove-it

Build what the person asked for, the way this project already does such things. Write your Done-when list first, build with tests, and finish with what you checked.

## Step 2 · Review
- id: review
- type: review
- role: review
- checks: build
- challengers: code-review, acceptance-review, memory

## Step 3 · Fix what the review found
- id: fix-findings
- type: normal
- role: coding
- when: review found P0 or P1
- continues: build
- skills: take-review-findings, prove-it

Deal with the P0 and P1 findings from the review, and nothing else.

## Next
- Try it for me | Run what was built the way a user would and show me what happens, with a screenshot where there is a page.
