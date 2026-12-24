---
format: 1
id: quick-bug-fix
name: Quick bug fix
version: 1.0.0
description: A tiny, obvious bug or minor UI tweak fixed in one go with a quick targeted or headless browser check. No full test suite and no review round.
not for: Complex bugs, risky logic/data changes needing full tests and review (small-bug-fix), or new features (coding).
author: PenEcho
max works: 1
---

# Quick bug fix

Fix one tiny, obvious fault in one go, verify it directly, and stop. No full test suite and no review round.

## Step 1 · Fix
- id: fix
- type: normal
- role: coding
- skills: small-safe-change, prove-it

Fix the specific fault or minor UI tweak the person described with the smallest safe change. Keep it fast and focused: no refactoring, no full test suite run, and no review round.

Verify the fix directly with the lightest check that proves it works:
- For UI, layout, styling or page issues, open the page in a headless browser, confirm the fix looks and behaves right on the affected view, and fix anything still broken.
- For code or behaviour faults, reproduce the exact issue or run a single targeted check or test for the file you touched. Do not run the full test process unless the person asks.

If the problem turns out to be deeper, unclear, or risky across multiple modules, say so plainly in your result so the person can switch to `small-bug-fix`.

In your result, state what you changed, how you verified it, and note that full tests were skipped.

## Next
- Run the full tests | Run the project's full test suite around this fix and tell me if anything broke.
- Review this fix | Review the changes from this quick fix: edge cases, regressions, and whether its tests cover them.
