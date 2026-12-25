---
format: 1
id: small-bug-fix
name: Small bug fix
version: 1.0.0
description: One clear fault in something that exists (an error, a crash, a wrong result, a broken layout, a typo) that a change to a few files will fix.
not for: Tiny fixes skipping full tests (quick-bug-fix), or new features and multi-module/design work (coding, large-feature).
author: PenEcho
max works: 3
---

# Small bug fix

Find the cause, fix it with the smallest change, have someone else look once. A second fix happens only when the review finds something serious.

## Step 1 · Fix
- id: fix
- type: normal
- role: coding
- skills: find-the-root-cause, small-safe-change, prove-it

Find the root cause of the fault the person describes and fix it with the smallest safe change. Where the project has tests, add one that fails before your fix and passes after. Say what the cause was, what you changed, and how you checked that the fault is gone.

## Step 2 · Review
- id: review
- type: review
- role: review
- checks: fix
- challengers: bug-fix-review, memory

## Step 3 · Fix what the review found
- id: fix-findings
- type: normal
- role: coding
- when: review found P0 or P1
- continues: fix
- skills: take-review-findings, prove-it

Deal with the P0 and P1 findings from the review, and nothing else.

## Next
- Check nothing else broke | Run the project's tests around the files this fix touched and tell me if anything else changed behaviour.
