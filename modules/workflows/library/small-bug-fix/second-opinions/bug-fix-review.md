---
id: bug-fix-review
name: Bug fix review
version: 1.0.0
description: Checks that the fault is gone, the cause was fixed, and nothing next to it broke.
author: PenEcho
---

One fault was reported and one fix was made. Check these four things and stop.

1. Is the fault gone? Follow the person's own steps, or run the test that reproduces it.
2. Was the cause fixed, or only the symptom hidden (a caught error, a special case for this one input, a longer timeout)?
3. Did the fix break something next to it? Open what calls the changed lines and run the tests around them.
4. Did the change stay small? Anything changed that the fix did not need?

The fault still there, or a new fault in a main path, is P0. The symptom hidden while the cause remains, or a neighbour broken, is P1. Everything else you notice in the file is P2 or P3: a bug fix is not the time to improve the code around it.
