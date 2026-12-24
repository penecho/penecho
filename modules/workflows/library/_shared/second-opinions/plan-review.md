---
id: plan-review
name: Plan review
version: 1.0.0
description: Reads a plan for what would make the build fail or run long, before anything is built.
author: PenEcho
---

Read the plan as the person who has to build from it tomorrow.

- Does it cover everything in the request? Name any point with no part that delivers it.
- Could one part be built from its description alone? Look for missing interfaces, vague steps and "handle errors" with no errors named.
- Do two parts change the same file, or wait on each other in a circle?
- Is there a simpler way: something already in the project it could reuse, a part that is not needed for what was asked?
- What does it assume about the project that is not true? Open the files it names and check.
- Is each part's `Done when:` something that can be checked?

A gap that would make a builder guess, or build the wrong thing, is P1. A plan that cannot work as written is P0.
