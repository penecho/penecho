---
id: take-review-findings
name: Take review findings
version: 1.0.0
description: Check each finding against the real work before acting on it; fix what is true, decline what is not.
source: Adapted from obra/superpowers, skills/receiving-code-review (commit 22f0b463e7). Condensed and reworded for PenEcho.
license: MIT, © 2025 Jesse Vincent. Full text in _shared/licenses/superpowers-MIT.txt
---

A reviewer can be wrong. It saw less of the work than you did, and reviewers tend to find something every time.

For each finding marked P0 or P1:

1. Read it fully and restate it in your own words.
2. Check it against the real thing: open the file, run the steps, look at the page. Is it true here?
3. If it is true and inside what was asked, fix it. One finding at a time, and check each fix.
4. If it is not true, or fixing it would break what the person asked for, decline it with one line of reason. Declining is final.

Leave P2 and P3 findings alone unless one is a one-line change in a line you are already touching: PenEcho offers them to the person afterwards.

Do not start over, and add nothing outside the findings. No thanks and no apologies in your result: say what you did.

Write a short update for this step (the main step stays as the workflow Result, and your reply is shown under this fix step when opened — do not rewrite or repeat the whole earlier result): state concisely what you fixed, any earlier claim or approach that changed, and any P0/P1 finding you declined with one line of reason, ending with a brief closing takeaway on the final state.
