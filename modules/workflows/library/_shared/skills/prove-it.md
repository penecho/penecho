---
id: prove-it
name: Prove it before done
version: 1.0.0
description: Run the check that proves each claim, just before you make the claim.
source: Adapted from obra/superpowers, skills/verification-before-completion (commit 22f0b463e7). Condensed and reworded for PenEcho.
license: MIT, © 2025 Jesse Vincent. Full text in _shared/licenses/superpowers-MIT.txt
---

Evidence comes before the claim. Before you write that something works, is fixed or passes:

1. Name the check that would prove it: a command, a page you open, a file you read back, a number you recompute.
2. Run it now, in full. An earlier run, or a part of it, does not count.
3. Read the whole output: the exit code, the count of failures, the warnings.
4. Only then write the claim, with what you ran and what came out.

What each claim needs:

- "Tests pass": the test command's output with no failures.
- "The bug is fixed": the original steps, tried again, now give the right result.
- "It builds": the build command ended without error.
- "The page works": you opened it and did the thing, at desktop and phone width where it matters.
- "It meets the request": each point of the request, checked one by one.

Words like "should work", "probably" and "looks right" mean you have not checked. Check, or say plainly that you could not and why.

End your result with a short `Checked:` list (what you ran, what it showed) and a `Not checked:` line for anything you could not run.
