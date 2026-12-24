---
id: find-the-root-cause
name: Find the root cause
version: 1.0.0
description: Reproduce the fault and prove its cause before changing anything.
source: Adapted from obra/superpowers, skills/systematic-debugging (commit 22f0b463e7). Condensed and reworded for PenEcho.
license: MIT, © 2025 Jesse Vincent. Full text in _shared/licenses/superpowers-MIT.txt
---

Do not change code until you can say what causes the fault and show it.

1. Read the whole error: message, stack trace, file and line. The answer is often already there.
2. Reproduce it. Write down the exact steps or the command. If you cannot make it happen, gather more evidence (logs, inputs, the state around it); do not guess.
3. Look at what changed recently: the diff, new dependencies, settings, the environment.
4. Where several parts hand data to each other, check what goes in and what comes out at each hand-over, so you know which part breaks before you read its code.
5. Follow the bad value back to where it is first wrong. Fix it there, not where the symptom shows.
6. Find something similar in this project that works, and list every difference from the broken case.
7. State one cause: "X causes this, because Y." Test it with the smallest change that could prove it wrong, one thing at a time.

When a fix does not work, stop and go back to step 1 with what you learned. After three failed fixes, the design is the question, not the next patch: say so in your result instead of trying a fourth.

In your result, name the root cause in one sentence and how you proved it.
